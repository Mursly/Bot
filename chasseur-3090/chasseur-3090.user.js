// ==UserScript==
// @name         Chasseur 3090 — veille Leboncoin
// @namespace    https://github.com/mursly/bot
// @version      1.0.0
// @description  Surveille une recherche Leboncoin ouverte dans ton navigateur et te prévient (Discord + notification) quand une RTX 3090 intéressante est publiée.
// @match        https://www.leboncoin.fr/recherche*
// @match        https://www.leboncoin.fr/c/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_notification
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @grant        GM_openInTab
// @connect      discord.com
// @connect      discordapp.com
// @run-at       document-idle
// @noframes
// @homepageURL  https://github.com/mursly/bot/tree/HEAD/chasseur-3090
// @downloadURL  https://raw.githubusercontent.com/mursly/bot/HEAD/chasseur-3090/chasseur-3090.user.js
// @updateURL    https://raw.githubusercontent.com/mursly/bot/HEAD/chasseur-3090/chasseur-3090.user.js
// ==/UserScript==

/*
 * Chasseur 3090
 * =============
 *
 * Ce script tourne DANS ton navigateur, sur la page de recherche Leboncoin que
 * tu as ouverte. Il ne fait rien de plus que toi : il recharge la page de temps
 * en temps (10 minutes par défaut) et lit les annonces qu'elle affiche.
 *
 * Pour chaque annonce, il se demande :
 *   1. Est-ce bien une RTX 3090 (24 Go) vendue seule, en état de marche ?
 *   2. A-t-elle été publiée il y a moins de 2 mois ?
 *   3. Son prix tient-il dans le budget ? Est-il anormalement bas ?
 *   4. Le texte contient-il des signaux d'arnaque ou des points rassurants ?
 *
 * Les annonces intéressantes et jamais signalées partent sur Discord (si un
 * webhook est configuré) et en notification sur l'ordinateur.
 *
 * Ce qu'il ne fait PAS : se faire passer pour autre chose qu'un navigateur,
 * contourner un captcha ou appeler l'API interne de Leboncoin. Si Leboncoin
 * demande un captcha, le script s'arrête et te prévient : c'est à toi de le
 * résoudre.
 *
 * Le fichier est découpé en deux :
 *   - la logique « pure » (lecture des données, analyse, messages), sans accès
 *     au navigateur : elle est testée sous Node (voir tests/) ;
 *   - la partie navigateur (panneau, minuterie, stockage, envois), qui ne
 *     démarre que dans Tampermonkey.
 */

(function () {
  'use strict';

  const VERSION = '1.0.0';

  const DEFAULT_SETTINGS = Object.freeze({
    /** Budget maximum, en euros, pour UNE carte. Au-dessus : ignorée. */
    maxPrice: 1200,
    /** Sous ce prix : « très bonne affaire ». */
    goodDealPrice: 1050,
    /** Sous ce prix : trop beau pour être vrai, arnaque possible. */
    suspiciousBelow: 600,
    /** Âge maximum d'une annonce, en jours, compté depuis sa première publication. */
    maxAgeDays: 60,
    /** Délai entre deux vérifications, en minutes. */
    intervalMinutes: 10,
    /** Compter aussi les 3090 Ti (24 Go également). */
    includeTi: true,
    /** Signaler aussi les PC complets équipés d'une 3090 (une base possible pour un PC d'IA). */
    includePc: true,
    /** Adresse du webhook Discord. Vide : pas d'envoi sur Discord. */
    webhookUrl: '',
    /** Afficher une notification sur l'ordinateur. */
    desktopNotifications: true,
  });

  /** En dessous, on recharge trop souvent : on reste poli avec Leboncoin. */
  const MIN_INTERVAL_MINUTES = 5;
  const MAX_INTERVAL_MINUTES = 240;
  /** Sous ce prix, ce n'est pas une carte qui fonctionne (pièce, accessoire, prix fictif). */
  const UNREALISTIC_PRICE = 250;
  /** Une baisse de prix d'au moins ce montant relance une alerte. */
  const PRICE_DROP_MIN_EUROS = 30;
  /** Bilan de départ : nombre maximum de pages lues, et pause entre deux pages. */
  const BACKLOG_MAX_PAGES = 10;
  const CATCHUP_MAX_PAGES = 5;
  const PAGE_FETCH_DELAY_MS = 15000;
  const SEEN_RETENTION_DAYS = 120;
  const SEEN_MAX_ENTRIES = 5000;
  const DISCORD_MAX_EMBEDS = 10;
  /** Discord refuse un message dont les embeds dépassent 6 000 caractères au total. */
  const DISCORD_MAX_EMBED_CHARS = 5500;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const GUIDE_URL = 'https://github.com/mursly/bot/blob/HEAD/chasseur-3090/README.md';

  const VERDICT_EMOJI = Object.freeze({ top: '🔥', ok: '✅', suspect: '🚩', ignore: '·' });
  const VERDICT_COLOR = Object.freeze({ top: 0x2ecc71, ok: 0x3498db, suspect: 0xe74c3c, ignore: 0x95a5a6 });
  const VERDICT_RANK = Object.freeze({ top: 0, ok: 1, suspect: 2, ignore: 3 });

  // ===========================================================================
  // 1. Texte, prix et dates
  // ===========================================================================

  /** Minuscules, sans accents, apostrophes unifiées. La ponctuation est gardée. */
  function fold(text) {
    return String(text == null ? '' : text)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'")
      .toLowerCase();
  }

  /**
   * Prépare un texte pour la recherche de mots-clés : uniquement des lettres,
   * des chiffres et des espaces. Les séparateurs de phrase (, . ; …) deviennent
   * une virgule isolée, pour qu'une négation ne déborde pas sur la phrase
   * suivante (« jamais ouverte, facture » ne nie pas la facture).
   */
  function normalize(text) {
    return fold(text)
      .replace(/\bh\s*\.\s*s\b\.?/g, 'hs')
      .replace(/[\u00a0\u202f]/g, ' ')
      .replace(/['\-_]+/g, ' ')
      .replace(/[.,;:!?()[\]{}\n\r\t/|+*~"«»<>=]+/g, ' , ')
      .replace(/[^a-z0-9, ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/(?: ,)+/g, ' ,')
      .replace(/^[ ,]+|[ ,]+$/g, '');
  }

  const NEGATIONS = new Set(['aucun', 'aucune', 'pas', 'sans', 'zero', '0', 'jamais', 'ni', 'non', 'hors', 'plus']);

  /** Vrai si l'un des 3 mots qui précèdent `index` (dans la même phrase) est une négation. */
  function isNegatedAt(norm, index) {
    const words = norm.slice(0, index).trim().split(' ');
    const lookback = [];
    for (let i = words.length - 1; i >= 0 && lookback.length < 3; i -= 1) {
      if (words[i] === ',') break;
      if (words[i]) lookback.push(words[i]);
    }
    return lookback.some((word) => NEGATIONS.has(word));
  }

  /**
   * Cherche un motif dans un texte normalisé.
   * Renvoie 'yes' (au moins une mention affirmative), 'negated' (seulement des
   * mentions niées, ex. « aucun artefact ») ou null (aucune mention).
   */
  function mentionState(norm, pattern) {
    const re = new RegExp(pattern.source, 'g');
    let positive = false;
    let negated = false;
    let match;
    while ((match = re.exec(norm)) !== null) {
      if (isNegatedAt(norm, match.index)) negated = true;
      else positive = true;
      if (match[0].length === 0) re.lastIndex += 1;
    }
    if (positive) return 'yes';
    return negated ? 'negated' : null;
  }

  /** Transforme ce que Leboncoin met dans « price » en nombre d'euros (ou null). */
  function parsePriceValue(value) {
    if (value == null || value === '') return null;
    if (Array.isArray(value)) return parsePriceValue(value[0]);
    if (typeof value === 'object') return parsePriceValue(value.value != null ? value.value : value.amount);
    if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
    return parsePriceText(String(value));
  }

  /** « 1 100 € », « 1.100,00 € », « 950€ » → nombre d'euros. */
  function parsePriceText(text) {
    const source = String(text == null ? '' : text).replace(/[\u00a0\u202f]/g, ' ');
    // (?<!\d) : dans « RTX 3090 900 € », le prix est 900, pas « 090 900 ».
    const match = source.match(/(?<![\d.,])(\d{1,3}(?:[ .]\d{3})+|\d+)(?:,(\d{1,2}))?\s*(?:€|eur)/i) || source.match(/^\s*(\d{1,3}(?:[ .]\d{3})+|\d+)(?:,(\d{1,2}))?\s*$/);
    if (!match) return null;
    const euros = Number(match[1].replace(/[ .]/g, ''));
    return Number.isFinite(euros) ? euros : null;
  }

  /**
   * Date fournie par Leboncoin (« 2026-12-15 18:21:42 », heure de Paris) →
   * horodatage en millisecondes. La date est lue dans l'heure locale du
   * navigateur, qui est celle de Paris pour un utilisateur en France.
   */
  function parseLbcDate(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || value <= 0) return null;
      return value > 1e12 ? value : value * 1000;
    }
    const text = String(value).trim();
    const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (match) {
      const [, y, mo, d, h, mi, s] = match;
      return new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s || 0)).getTime();
    }
    const parsed = Date.parse(text);
    return Number.isNaN(parsed) ? null : parsed;
  }

  const FRENCH_MONTHS = {
    janv: 0, janvier: 0, fevr: 1, fev: 1, fevrier: 1, mars: 2, avr: 3, avril: 3, mai: 4, juin: 5,
    juil: 6, juillet: 6, aout: 7, sept: 8, septembre: 8, oct: 9, octobre: 9, nov: 10, novembre: 10,
    dec: 11, decembre: 11,
  };

  /**
   * Dates telles qu'affichées sur les cartes d'annonce : « Aujourd'hui, 14:32 »,
   * « Hier, 09:15 », « 12 déc. 2026, 18:02 », « 12/12/2026 », « il y a 3 h ».
   * Sert uniquement au plan B (lecture de la page sans les données JSON).
   */
  function parseFrenchDate(text, now = Date.now()) {
    const s = fold(text).replace(/[\u00a0\u202f]/g, ' ');
    const base = new Date(now);
    const at = (dayOffset, hours, minutes) => {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, hours, minutes, 0);
      return d.getTime();
    };
    let m = s.match(/il y a (\d+) ?(min|minutes?|h|heures?|j|jours?)\b/);
    if (m) {
      const n = Number(m[1]);
      const unit = m[2][0];
      const ms = unit === 'm' ? n * 60000 : unit === 'h' ? n * 3600000 : n * DAY_MS;
      return now - ms;
    }
    const TIME = "[^0-9]{0,8}(\\d{1,2})\\s?[:h]\\s?(\\d{2})";
    if ((m = s.match(new RegExp(`aujourd'?\\s?hui${TIME}`)))) return at(0, Number(m[1]), Number(m[2]));
    if (/aujourd'?\s?hui/.test(s)) return now;
    if ((m = s.match(new RegExp(`avant[- ]hier${TIME}`)))) return at(-2, Number(m[1]), Number(m[2]));
    if ((m = s.match(new RegExp(`\\bhier${TIME}`)))) return at(-1, Number(m[1]), Number(m[2]));
    if ((m = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/))) {
      const year = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
      return new Date(year, Number(m[2]) - 1, Number(m[1]), 12, 0, 0).getTime();
    }
    m = s.match(/\b(\d{1,2})(?:er)? (janv|janvier|fevr|fevrier|fev|mars|avr|avril|mai|juin|juil|juillet|aout|sept|septembre|oct|octobre|nov|novembre|dec|decembre)\b\.?(?: (\d{4}))?(?:[^0-9]{0,8}(\d{1,2})\s?[:h]\s?(\d{2}))?/);
    if (m) {
      const month = FRENCH_MONTHS[m[2]];
      const hours = m[4] != null ? Number(m[4]) : 12;
      const minutes = m[5] != null ? Number(m[5]) : 0;
      let year = m[3] ? Number(m[3]) : base.getFullYear();
      let time = new Date(year, month, Number(m[1]), hours, minutes, 0).getTime();
      if (!m[3] && time > now + DAY_MS) {
        year -= 1;
        time = new Date(year, month, Number(m[1]), hours, minutes, 0).getTime();
      }
      return time;
    }
    return null;
  }

  const PRICE_FORMAT = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });

  function formatPrice(euros) {
    return euros == null ? 'prix non indiqué' : `${PRICE_FORMAT.format(euros)} €`;
  }

  /** 0,02 → « il y a 29 min », 0,5 → « il y a 12 h », 3 → « il y a 3 jours ». */
  function formatAge(days) {
    const minutes = Math.max(0, Math.round(days * 1440));
    if (minutes < 60) return `il y a ${Math.max(1, minutes)} min`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `il y a ${hours} h`;
    const wholeDays = Math.max(1, Math.round(days));
    return `il y a ${wholeDays} jour${wholeDays > 1 ? 's' : ''}`;
  }

  function truncate(text, max) {
    const value = String(text == null ? '' : text);
    return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
  }

  // ===========================================================================
  // 2. Lecture des annonces
  // ===========================================================================

  function str(value) {
    return value == null ? '' : String(value).trim();
  }

  /** Identifiant d'annonce tiré d'une adresse : /ad/informatique/2712345678 ou /informatique/2712345678.htm */
  function idFromUrl(url) {
    const match = String(url || '').match(/\/(\d{6,})(?:\.htm)?(?:[/?#]|$)/);
    return match ? match[1] : null;
  }

  function isLeboncoinHost(hostname) {
    return hostname === 'leboncoin.fr' || hostname.endsWith('.leboncoin.fr');
  }

  /** Lien vers l'annonce, uniquement s'il pointe vraiment vers leboncoin.fr en https. */
  function safeAdUrl(raw, id) {
    if (raw) {
      try {
        const url = new URL(String(raw), 'https://www.leboncoin.fr');
        if (url.protocol === 'https:' && isLeboncoinHost(url.hostname)) return url.href;
      } catch (error) {
        /* adresse invalide : on reconstruit plus bas */
      }
    }
    return id ? `https://www.leboncoin.fr/ad/informatique/${id}` : null;
  }

  /** Photo de l'annonce, uniquement si elle est hébergée par Leboncoin en https. */
  function safeImageUrl(raw) {
    if (!raw) return null;
    try {
      const url = new URL(String(raw));
      return url.protocol === 'https:' && isLeboncoinHost(url.hostname) ? url.href : null;
    } catch (error) {
      return null;
    }
  }

  function firstImage(images) {
    if (!images) return null;
    if (typeof images === 'string') return images;
    if (Array.isArray(images)) return firstImage(images[0]);
    return images.thumb_url || images.small_url || (Array.isArray(images.urls_thumb) && images.urls_thumb[0])
      || (Array.isArray(images.urls) && images.urls[0]) || (Array.isArray(images.urls_large) && images.urls_large[0]) || null;
  }

  /** Vrai pour un objet qui ressemble à une annonce Leboncoin. */
  function looksLikeAd(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const hasTitle = typeof value.subject === 'string' || typeof value.title === 'string';
    const hasId = value.list_id != null || value.listId != null || value.ad_id != null
      || (typeof value.url === 'string' && idFromUrl(value.url) != null);
    return hasTitle && hasId;
  }

  /** Convertit une annonce brute (format Leboncoin) en objet simple et prévisible. */
  function adFromRaw(raw) {
    const id = str(raw.list_id != null ? raw.list_id : raw.listId != null ? raw.listId : raw.ad_id != null ? raw.ad_id : idFromUrl(raw.url));
    const location = raw.location && typeof raw.location === 'object' ? raw.location : {};
    const owner = raw.owner && typeof raw.owner === 'object' ? raw.owner : {};
    const cityLabel = str(location.city_label || location.cityLabel) || [location.city, location.zipcode].filter(Boolean).join(' ');
    const priceCents = raw.price_cents != null ? Number(raw.price_cents) / 100 : null;
    const publishedAt = parseLbcDate(raw.first_publication_date != null ? raw.first_publication_date
      : raw.firstPublicationDate != null ? raw.firstPublicationDate : raw.publication_date != null ? raw.publication_date
        : raw.index_date != null ? raw.index_date : raw.date);
    return {
      id,
      title: str(raw.subject != null ? raw.subject : raw.title),
      body: str(raw.body != null ? raw.body : raw.description),
      price: parsePriceValue(raw.price != null ? raw.price : priceCents),
      url: safeAdUrl(raw.url, id),
      publishedAt,
      indexedAt: parseLbcDate(raw.index_date != null ? raw.index_date : raw.indexDate) || publishedAt,
      city: str(cityLabel),
      image: safeImageUrl(firstImage(raw.images)),
      ownerType: str(owner.type || raw.owner_type).toLowerCase(),
      adType: str(raw.ad_type || raw.adType).toLowerCase(),
      attributes: Array.isArray(raw.attributes)
        ? raw.attributes.map((attribute) => ({
          key: str(attribute && attribute.key),
          label: str(attribute && (attribute.value_label != null ? attribute.value_label : attribute.valueLabel != null ? attribute.valueLabel : attribute.value)),
        }))
        : [],
    };
  }

  /** Parcourt n'importe quel JSON et ramasse les objets qui ressemblent à des annonces, dans l'ordre. */
  function findAdObjects(root) {
    const found = [];
    const visited = new Set();
    const stack = [root];
    let steps = 0;
    while (stack.length > 0 && steps < 200000) {
      const node = stack.pop();
      steps += 1;
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);
      if (looksLikeAd(node)) {
        found.push(node);
        continue;
      }
      const children = Array.isArray(node) ? node : Object.values(node);
      for (let i = children.length - 1; i >= 0; i -= 1) {
        if (children[i] && typeof children[i] === 'object') stack.push(children[i]);
      }
    }
    return found;
  }

  function dedupeAds(ads) {
    const seen = new Set();
    const out = [];
    for (const ad of ads) {
      if (!ad || !ad.id || seen.has(ad.id)) continue;
      seen.add(ad.id);
      out.push(ad);
    }
    return out;
  }

  /**
   * Plan A : les données JSON que Leboncoin glisse dans la page (__NEXT_DATA__).
   * Renvoie { ads, extra, total, source } :
   *  - ads   : résultats principaux, dans l'ordre de la page ;
   *  - extra : autres annonces de la recherche (ex. « à la une ») ;
   *  - total : nombre total de résultats annoncé, s'il est connu.
   */
  function extractAdsFromNextData(json) {
    const pageProps = (json && json.props && json.props.pageProps) || {};
    const searchData = pageProps.searchData || (pageProps.initialProps && pageProps.initialProps.searchData) || null;
    if (searchData && Array.isArray(searchData.ads)) {
      const extraRaw = Object.keys(searchData)
        .filter((key) => key !== 'ads' && Array.isArray(searchData[key]))
        .reduce((all, key) => all.concat(searchData[key].filter(looksLikeAd)), []);
      const total = Number(searchData.total);
      return {
        ads: dedupeAds(searchData.ads.filter(looksLikeAd).map(adFromRaw)),
        extra: dedupeAds(extraRaw.map(adFromRaw)),
        total: Number.isFinite(total) ? total : null,
        source: 'next-data',
      };
    }
    const found = findAdObjects(json);
    return { ads: dedupeAds(found.map(adFromRaw)), extra: [], total: null, source: found.length > 0 ? 'next-data-scan' : 'none' };
  }

  function extractNextDataJson(html) {
    const match = String(html || '').match(/<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!match) return null;
    try {
      return JSON.parse(match[1]);
    } catch (error) {
      return null;
    }
  }

  /**
   * Plan B : lire directement les cartes d'annonce affichées dans la page.
   * Moins précis (pas d'état, pas de type de vendeur), mais il survit à un
   * changement du format JSON.
   */
  function extractAdsFromDom(doc, now = Date.now()) {
    const anchors = Array.from(doc.querySelectorAll('a[href]'))
      .filter((anchor) => /\/ad\/[a-z_-]+\/\d{6,}|\/\d{6,}\.htm/.test(anchor.getAttribute('href') || ''));
    const ads = [];
    const ids = new Set();
    for (const anchor of anchors) {
      const href = anchor.getAttribute('href');
      const id = idFromUrl(href);
      if (!id || ids.has(id)) continue;
      const card = anchor.closest('[data-qa-id="aditem_container"], [data-test-id="ad"], article, li') || anchor;
      const pick = (selector) => {
        const element = card.querySelector(selector);
        return element ? element.textContent.trim() : '';
      };
      const headings = Array.from(card.querySelectorAll('h2, h3, p'))
        .map((element) => element.textContent.trim())
        .filter((text) => /[a-z]/i.test(text) && parsePriceText(text) == null);
      const title = pick('[data-qa-id="aditem_title"], [data-test-id="adcard-title"]')
        || anchor.getAttribute('title') || anchor.getAttribute('aria-label') || headings[0] || '';
      const priceText = pick('[data-qa-id="aditem_price"], [data-test-id="price"]') || card.textContent;
      const locationText = pick('[data-qa-id="aditem_location"], [data-test-id="adcard-location"]');
      const image = card.querySelector('img');
      ids.add(id);
      ads.push(adFromRaw({
        list_id: id,
        subject: title,
        price: parsePriceText(priceText),
        url: new URL(href, 'https://www.leboncoin.fr').href,
        first_publication_date: parseFrenchDate(card.textContent, now),
        location: { city_label: locationText.split(/[\u00b7\n]/)[0].trim() },
        images: image ? { thumb_url: image.getAttribute('src') || image.getAttribute('data-src') } : undefined,
      }));
    }
    const bodyText = fold(doc.body ? doc.body.textContent : '');
    const empty = ads.length === 0 && /aucune annonce|aucun resultat|0 annonce/.test(bodyText);
    return { ads, extra: [], total: empty ? 0 : null, source: ads.length > 0 ? 'dom' : 'none' };
  }

  /** Lit les annonces d'une page HTML téléchargée (pages suivantes de la recherche). */
  function extractAdsFromHtml(html, DomParserImpl, now = Date.now()) {
    const json = extractNextDataJson(html);
    if (json) {
      const result = extractAdsFromNextData(json);
      if (result.ads.length > 0 || result.extra.length > 0 || result.total === 0) return result;
    }
    if (DomParserImpl) {
      const doc = new DomParserImpl().parseFromString(String(html || ''), 'text/html');
      return extractAdsFromDom(doc, now);
    }
    return { ads: [], extra: [], total: null, source: 'none' };
  }

  /** Lit les annonces de la page affichée. */
  function extractAdsFromDocument(doc, now = Date.now()) {
    const script = doc.getElementById('__NEXT_DATA__');
    if (script) {
      try {
        const result = extractAdsFromNextData(JSON.parse(script.textContent));
        if (result.ads.length > 0 || result.extra.length > 0 || result.total === 0) return result;
      } catch (error) {
        /* JSON illisible : plan B */
      }
    }
    return extractAdsFromDom(doc, now);
  }

  /** Vrai si la réponse est une page de captcha (protection anti-robots de Leboncoin). */
  function detectBlockedHtml(html, status) {
    if (status === 403 || status === 429) return true;
    const text = String(html || '');
    return /captcha-delivery\.com/i.test(text) && !/__NEXT_DATA__/.test(text);
  }

  function isCaptchaDocument(doc) {
    if (doc.querySelector('iframe[src*="captcha-delivery.com"]')) return true;
    if (doc.getElementById('__NEXT_DATA__')) return false;
    const html = doc.documentElement ? doc.documentElement.innerHTML.slice(0, 50000) : '';
    return /captcha-delivery\.com/i.test(html);
  }

  function sortTime(ad) {
    return ad.indexedAt != null ? ad.indexedAt : ad.publishedAt;
  }

  /**
   * La recherche est-elle triée de la plus récente à la plus ancienne ?
   * true / false, ou null s'il n'y a pas assez de dates pour le dire.
   */
  function isSortedByDate(ads) {
    const times = ads.map(sortTime).filter((time) => typeof time === 'number');
    if (times.length < 4) return null;
    let ordered = 0;
    for (let i = 0; i + 1 < times.length; i += 1) {
      if (times[i] >= times[i + 1] - 60000) ordered += 1;
    }
    return ordered / (times.length - 1) >= 0.75;
  }

  function oldestSortTime(ads) {
    const times = ads.map(sortTime).filter((time) => typeof time === 'number');
    return times.length > 0 ? Math.min(...times) : null;
  }

  // ===========================================================================
  // 3. Adresses de recherche, réglages
  // ===========================================================================

  /** Recherche conseillée : « 3090 », de 300 € au budget, les plus récentes d'abord. */
  function buildSearchUrl(settings) {
    const params = new URLSearchParams({
      text: '3090',
      price: `300-${Math.round(settings.maxPrice)}`,
      sort: 'time',
      order: 'desc',
    });
    return `https://www.leboncoin.fr/recherche?${params.toString()}`;
  }

  /** Même recherche, écrite toujours pareil (sans numéro de page ni ancre). */
  function canonicalSearchUrl(href) {
    const url = new URL(href);
    url.hash = '';
    url.searchParams.delete('page');
    url.searchParams.sort();
    const query = url.searchParams.toString();
    return `${url.origin}${url.pathname}${query ? `?${query}` : ''}`;
  }

  /** Ajoute le tri « plus récentes d'abord » si la recherche n'a aucun tri. */
  function withDateSort(href) {
    const url = new URL(href);
    if (!url.searchParams.has('sort')) {
      url.searchParams.set('sort', 'time');
      url.searchParams.set('order', 'desc');
    }
    return canonicalSearchUrl(url.href);
  }

  function sameSearch(a, b) {
    if (!a || !b) return false;
    try {
      return canonicalSearchUrl(a) === canonicalSearchUrl(b);
    } catch (error) {
      return false;
    }
  }

  function pageUrl(href, page) {
    const url = new URL(href);
    if (page > 1) url.searchParams.set('page', String(page));
    else url.searchParams.delete('page');
    return url.href;
  }

  function isSearchPath(pathname) {
    return pathname.startsWith('/recherche') || pathname.startsWith('/c/');
  }

  const WEBHOOK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d{5,30}\/[\w-]{20,200}$/;

  function isValidWebhookUrl(url) {
    return WEBHOOK_RE.test(String(url || '').trim());
  }

  function clampNumber(value, fallback, min, max) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.round(number)));
  }

  /** Remet des réglages dans des bornes raisonnables, quoi qu'on y ait saisi. */
  function sanitizeSettings(input) {
    const raw = { ...DEFAULT_SETTINGS, ...(input && typeof input === 'object' ? input : {}) };
    const maxPrice = clampNumber(raw.maxPrice, DEFAULT_SETTINGS.maxPrice, 100, 10000);
    const goodDealPrice = clampNumber(raw.goodDealPrice, DEFAULT_SETTINGS.goodDealPrice, 0, maxPrice);
    const suspiciousBelow = clampNumber(raw.suspiciousBelow, DEFAULT_SETTINGS.suspiciousBelow, 0, goodDealPrice);
    const webhookUrl = str(raw.webhookUrl);
    return {
      maxPrice,
      goodDealPrice,
      suspiciousBelow,
      maxAgeDays: clampNumber(raw.maxAgeDays, DEFAULT_SETTINGS.maxAgeDays, 1, 365),
      intervalMinutes: clampNumber(raw.intervalMinutes, DEFAULT_SETTINGS.intervalMinutes, MIN_INTERVAL_MINUTES, MAX_INTERVAL_MINUTES),
      includeTi: raw.includeTi !== false,
      includePc: raw.includePc !== false,
      webhookUrl: isValidWebhookUrl(webhookUrl) ? webhookUrl : '',
      desktopNotifications: raw.desktopNotifications !== false,
    };
  }

  // ===========================================================================
  // 4. Analyse d'une annonce
  // ===========================================================================

  const RE_3090 = /(?:^|[^0-9])3090(?:[^0-9]|$)/;
  const RE_3090_TI = /3090 ?ti\b/;
  const RE_OTHER_GPU = /(?:^|[^0-9])(1050|1060|1070|1080|1650|1660|2060|2070|2080|3050|3060|3070|3080|4060|4070|4080|4090|5060|5070|5080|5090|6700|6750|6800|6900|6950|7600|7700|7800|7900|9060|9070)(?:[^0-9]|$)/g;

  const RE_WANTED_START = /^(?:je )?(?:recherche|cherche|achete|rachete|rachat|achat|wtb|wanted)\b/;
  const RE_WANTED_ANY = /\b(?:je recherche|je cherche|j achete|je rachete|recherche (?:une|un|carte|rtx|gpu)|cherche (?:une|un|carte|rtx|gpu))\b/;

  const RE_GPU_WORDS = /\b(?:carte graphique|carte video|gpu)\b/;
  const RE_LAPTOP = /\b(?:laptop|pc portable|ordinateur portable|portable gamer|gaming laptop)\b/;
  const RE_PC = /\b(?:pc|ordinateur|ordi|tour|config|configuration|unite centrale|setup|workstation|station de travail|desktop|mini pc)\b/;
  /** « RTX 3090 pour PC gamer » parle d'une carte, pas d'un PC. */
  const RE_FOR_PC = /\bpour (?:un |une |le |la |ton |votre |mon )?(?:pc|ordinateur|ordi|tour|config|configuration|setup)\b/g;
  const RE_CPU = /\b(?:ryzen|threadripper|xeon|intel|core i[3579]|i[3579] ?\d{4,5}[a-z]*)\b/;
  const RE_PC_PARTS = /\b(?:ssd|hdd|nvme|ddr4|ddr5|\d{1,3} ?go (?:de )?ram|ram \d{1,3} ?go)\b/;

  const RE_BROKEN = /\b(?:hs|h s|hors service|pour pieces?|pieces detachees|defectueu(?:x|se)|ne fonctionne (?:pas|plus)|ne marche (?:pas|plus)|ne demarre (?:pas|plus)|ne s allume (?:pas|plus)|pas d affichage|plus d affichage|aucun affichage|no display|a reparer|carte morte|for parts|not working)\b/;
  /** Ces mots peuvent être niés : « aucun artefact », « jamais tombée en panne ». */
  const RE_BROKEN_NEGATABLE = /\b(?:en panne|panne|artefacts?|artifacts?|ecran noir|grillee?|cramee?)\b/;

  const RE_ACCESSORY = /\b(?:waterblock|water block|backplate|boite|carton|emballage|ventilateurs?|fans?|bracket|support|riser|cables?|adaptateur|pads?|radiateur|dissipateur|coque|shroud)\b/;
  const RE_ACCESSORY_START = /^(?:lot de )?(?:waterblock|water block|backplate|boite|carton|emballage|ventilateurs?|fans?|bracket|support|riser|cables?|adaptateur|pads?|radiateur|dissipateur|coque|shroud)\b/;

  const RE_SHIPPING_ONLY = /\b(?:envoi uniquement|uniquement (?:en |par )?envoi|livraison uniquement|uniquement (?:en |par )?livraison|pas de (?:remise en )?main propre|pas de rmp)\b/;
  const RE_HAND_DELIVERY = /\b(?:main propre|rmp)\b/;
  // « crypto » seul ne suffit pas : « a servi au minage de crypto » est fréquent et sans rapport avec le paiement.
  const RE_RISKY_PAYMENT = /\b(?:paypal (?:entre )?amis?|amis (?:et )?proches|western union|mandat cash|neosurf|transcash|coupons? pcs|(?:paiement|payer|paye|regler|reglement) (?:en |par )?(?:crypto|bitcoin|btc|usdt)|cheque de banque|cheque banque)\b/;
  const RE_OFF_PLATFORM = /\b(?:whatsapp|whats app|telegram|wechat|viber|par mail|par e mail|par email|mon mail|mon email|adresse mail|gmail|hotmail|outlook|yahoo|icloud)\b/;

  const RE_MINING = /\b(?:minage|mining|minee|mineur|miner)\b/;
  const RE_INVOICE = /\bfactures?\b/;
  const RE_WARRANTY = /\bgaranti(?:e|es)?\b/;
  const RE_MAINTENANCE = /\b(?:pads? (?:thermiques? )?(?:changes?|neufs?|remplaces?|refaits?)|repaste|pate thermique (?:changee|neuve|refaite|remplacee))\b/;
  const RE_ORIGINAL_BOX = /\b(?:(?:boite|carton|emballage) d origine|avec (?:sa )?boite|en boite)\b/;
  const RE_FOUNDERS = /\b(?:founders?(?: edition)?|fe)\b/;
  const RE_BLOWER = /\b(?:blower|turbo)\b/;
  const RE_WATERCOOLING = /\b(?:watercooling|water cooling|watercool|waterblock|water block|wc|custom loop)\b/;
  const RE_EXCHANGE = /\b(?:echange|echanger|troc)\b/;

  /** Nombre de cartes vendues ensemble (« lot de 2 », « 2x 3090 »). 1 par défaut. */
  function detectCount(normTitle) {
    const match = normTitle.match(/\blot (?:de )?(\d)\b/)
      || normTitle.match(/\b(\d) ?x (?:rtx |nvidia )?3090\b/)
      || normTitle.match(/\b(\d) (?:rtx |nvidia )?3090s?\b/);
    const count = match ? Number(match[1]) : 1;
    return count >= 2 && count <= 8 ? count : 1;
  }

  function otherModelsIn(normTitle) {
    const models = new Set();
    let match;
    const re = new RegExp(RE_OTHER_GPU.source, 'g');
    while ((match = re.exec(normTitle)) !== null) {
      models.add(match[1]);
      re.lastIndex = match.index + 1;
    }
    return Array.from(models);
  }

  /**
   * Analyse une annonce. Renvoie :
   *  - verdict : 'top' (très bonne affaire), 'ok' (dans le budget),
   *              'suspect' (intéressante mais à vérifier de près) ou 'ignore' ;
   *  - reasons : pourquoi elle est ignorée, ou pourquoi elle est suspecte ;
   *  - good / warn / info : points rassurants, points d'attention, détails.
   */
  function analyzeAd(ad, settingsInput, now = Date.now()) {
    const settings = sanitizeSettings(settingsInput);
    const title = normalize(ad.title);
    const attributesText = (ad.attributes || []).map((attribute) => attribute.label).join(' , ');
    const all = normalize(`${ad.title} , ${ad.body || ''} , ${attributesText}`);
    const reasons = [];
    const good = [];
    const warn = [];
    const info = [];

    const isTi = RE_3090_TI.test(title);
    const is3090 = RE_3090.test(title);
    const model = is3090 ? (isTi ? '3090 Ti' : '3090') : null;
    const count = detectCount(title);
    const unitPrice = ad.price != null ? Math.round(ad.price / count) : null;
    const ageDays = ad.publishedAt != null ? Math.max(0, (now - ad.publishedAt) / DAY_MS) : null;

    // --- Ce n'est pas ce qu'on cherche ---------------------------------------
    if (!is3090) reasons.push("pas de « 3090 » dans le titre");
    if (isTi && !settings.includeTi) reasons.push('3090 Ti exclue dans tes réglages');
    if (ad.adType === 'demand' || RE_WANTED_START.test(title) || RE_WANTED_ANY.test(title)) {
      reasons.push("quelqu'un cherche à acheter, ce n'est pas une vente");
    }
    const titleWithoutForPc = title.replace(RE_FOR_PC, ' ');
    const isPc = !RE_GPU_WORDS.test(title) && (RE_PC.test(titleWithoutForPc) || RE_CPU.test(title) || RE_PC_PARTS.test(title));
    if (RE_LAPTOP.test(title)) reasons.push("PC portable (il n'existe pas de 3090 pour portable)");
    else if (isPc && !settings.includePc) reasons.push('PC complet, exclu dans tes réglages');
    else if (isPc) info.push("PC complet avec une 3090 : peut servir de base à ton PC d'IA (vérifie le modèle exact de la carte)");
    if (RE_BROKEN.test(all) || mentionState(all, RE_BROKEN_NEGATABLE) === 'yes') {
      reasons.push('carte en panne ou vendue pour pièces');
    }
    if (RE_ACCESSORY_START.test(title) || (RE_ACCESSORY.test(title) && unitPrice != null && unitPrice < 400)) {
      reasons.push('accessoire seul (boîte, waterblock, ventilateur…)');
    }
    if (ad.price == null) reasons.push('prix non indiqué');
    else if (unitPrice < UNREALISTIC_PRICE) reasons.push(`prix irréaliste (${formatPrice(unitPrice)}) : pièce, accessoire ou prix fictif`);
    else if (unitPrice > settings.maxPrice) reasons.push(`au-dessus de ton budget (${formatPrice(settings.maxPrice)})`);
    if (ageDays != null && ageDays > settings.maxAgeDays) reasons.push(`publiée il y a ${Math.floor(ageDays)} jours (plus de ${settings.maxAgeDays} jours)`);

    // --- Signaux d'arnaque ----------------------------------------------------
    let scamSignals = 0;
    if (RE_SHIPPING_ONLY.test(all)) {
      warn.push("envoi uniquement : impossible de tester la carte avant d'acheter");
      scamSignals += 1;
    }
    if (RE_RISKY_PAYMENT.test(all)) {
      warn.push('paiement sans protection (PayPal « entre proches », mandat, crypto…) : à refuser');
      scamSignals += 1;
    }
    if (RE_OFF_PLATFORM.test(all)) {
      warn.push("veut continuer la discussion hors Leboncoin (WhatsApp, e-mail) : grand classique des arnaques");
      scamSignals += 1;
    }

    // --- Points rassurants et détails ---------------------------------------
    if (mentionState(all, RE_HAND_DELIVERY) === 'yes') good.push('remise en main propre possible : tu pourras la voir tourner');
    if (mentionState(all, RE_INVOICE) === 'yes') good.push('facture mentionnée');
    else if (mentionState(all, RE_INVOICE) === 'negated') info.push('sans facture');
    if (mentionState(all, RE_WARRANTY) === 'yes') good.push('garantie mentionnée');
    if (RE_MAINTENANCE.test(all)) good.push('entretien fait (pads ou pâte thermique)');
    if (mentionState(all, RE_ORIGINAL_BOX) === 'yes') good.push("boîte d'origine");
    const mining = mentionState(all, RE_MINING);
    if (mining === 'yes') info.push('a servi au minage : vérifie les ventilateurs et la température de la mémoire');
    else if (mining === 'negated') good.push('jamais utilisée pour miner (selon le vendeur)');
    if (RE_FOUNDERS.test(title)) info.push('Founders Edition (le modèle de NVIDIA)');
    if (RE_BLOWER.test(title)) info.push('modèle « turbo » : bruyant, mais pratique pour mettre plusieurs cartes');
    if (RE_WATERCOOLING.test(all)) info.push("refroidissement liquide : demande si le ventilateur d'origine est fourni");
    if (mentionState(title, RE_EXCHANGE) === 'yes') warn.push('échange proposé : vérifie que la carte est bien à vendre');
    if (ad.ownerType === 'pro') info.push('vendeur professionnel : garantie légale');
    const condition = (ad.attributes || []).find((attribute) => /condition|etat/.test(fold(attribute.key)));
    if (condition && condition.label) info.push(`état indiqué : ${condition.label}`);
    const others = otherModelsIn(title);
    if (is3090 && others.length > 0) info.push(`autre carte citée dans le titre (${others.join(', ')}) : lis bien l'annonce`);
    if (count > 1 && unitPrice != null) info.push(`lot de ${count} cartes : environ ${formatPrice(unitPrice)} la carte`);
    if (ageDays == null) info.push('date de publication inconnue');

    // --- Verdict -------------------------------------------------------------
    let verdict;
    if (reasons.length > 0) {
      verdict = 'ignore';
    } else if (unitPrice < settings.suspiciousBelow) {
      verdict = 'suspect';
      reasons.push(`prix anormalement bas (moins de ${formatPrice(settings.suspiciousBelow)}) : arnaque possible`);
    } else if (scamSignals >= 2) {
      verdict = 'suspect';
      reasons.push("plusieurs signaux d'arnaque");
    } else {
      verdict = unitPrice <= settings.goodDealPrice ? 'top' : 'ok';
    }

    return { ad, model, verdict, reasons, good, warn, info, count, unitPrice, ageDays };
  }

  function compareAnalyses(a, b) {
    return (VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict])
      || ((a.unitPrice == null ? Infinity : a.unitPrice) - (b.unitPrice == null ? Infinity : b.unitPrice))
      || ((a.ageDays == null ? Infinity : a.ageDays) - (b.ageDays == null ? Infinity : b.ageDays));
  }

  function sortAnalyses(analyses) {
    return analyses.slice().sort(compareAnalyses);
  }

  function verdictLine(analysis, settingsInput) {
    const settings = sanitizeSettings(settingsInput);
    if (analysis.verdict === 'top') return `🔥 Très bonne affaire : sous ${formatPrice(settings.goodDealPrice)}`;
    if (analysis.verdict === 'ok') return `✅ Dans ton budget (${formatPrice(settings.maxPrice)} maximum)`;
    if (analysis.verdict === 'suspect') return `🚩 À vérifier de près : ${analysis.reasons.join(' ; ')}`;
    return `Ignorée : ${analysis.reasons.join(' ; ')}`;
  }

  // ===========================================================================
  // 5. Mémoire des annonces déjà vues
  // ===========================================================================

  /**
   * Décide quoi signaler. `seen` associe à chaque identifiant :
   *   p : dernier prix vu, n : prix au moment de la dernière alerte (ou null),
   *   t : première fois vue, u : dernière fois vue.
   * Une annonce intéressante est signalée une seule fois, puis de nouveau
   * seulement si son prix baisse d'au moins PRICE_DROP_MIN_EUROS.
   */
  function selectNotifications(analyses, seenInput, now = Date.now()) {
    const seen = { ...(seenInput || {}) };
    const notify = [];
    for (const analysis of analyses) {
      const id = analysis.ad.id;
      if (!id) continue;
      const previous = seen[id];
      const price = analysis.ad.price;
      let kind = null;
      let previousPrice = null;
      if (analysis.verdict !== 'ignore') {
        if (!previous || previous.n == null) {
          if (previous && previous.p != null && price != null && previous.p > price) {
            kind = 'drop';
            previousPrice = previous.p;
          } else {
            kind = 'new';
          }
        } else if (price != null && previous.n - price >= PRICE_DROP_MIN_EUROS) {
          kind = 'drop';
          previousPrice = previous.n;
        }
      }
      if (kind) notify.push({ analysis, kind, previousPrice });
      seen[id] = {
        p: price,
        n: kind ? price : previous ? (previous.n != null ? previous.n : null) : null,
        t: previous && previous.t ? previous.t : now,
        u: now,
      };
    }
    notify.sort((a, b) => compareAnalyses(a.analysis, b.analysis));
    return { notify, seen };
  }

  /** Oublie les annonces trop anciennes pour que la mémoire reste petite. */
  function pruneSeen(seenInput, now = Date.now()) {
    const entries = Object.entries(seenInput || {})
      .filter(([, entry]) => entry && typeof entry.u === 'number' && now - entry.u <= SEEN_RETENTION_DAYS * DAY_MS)
      .sort((a, b) => b[1].u - a[1].u)
      .slice(0, SEEN_MAX_ENTRIES);
    return Object.fromEntries(entries);
  }

  // ===========================================================================
  // 6. Messages (Discord et notification de l'ordinateur)
  // ===========================================================================

  /** Empêche un titre d'annonce de mettre en forme (ou casser) le message Discord. */
  function escapeMarkdown(text) {
    return String(text == null ? '' : text).replace(/([\\*_~`|>#[\]()])/g, '\\$1');
  }

  function stripMarkdown(text) {
    return String(text == null ? '' : text).replace(/[\\*_~`|]/g, '').replace(/\s+/g, ' ').trim();
  }

  function buildEmbed(item, settingsInput) {
    const { analysis, kind, previousPrice } = item;
    const { ad } = analysis;
    const head = [`**${formatPrice(ad.price)}**`];
    if (ad.city) head.push(escapeMarkdown(ad.city));
    if (analysis.ageDays != null) head.push(`publiée ${formatAge(analysis.ageDays)}`);
    const lines = [head.join(' · ')];
    if (kind === 'drop' && previousPrice != null) lines.push(`💸 Baisse de prix : ${formatPrice(previousPrice)} → ${formatPrice(ad.price)}`);
    lines.push(verdictLine(analysis, settingsInput));
    for (const text of analysis.good) lines.push(`👍 ${text}`);
    for (const text of analysis.warn) lines.push(`⚠️ ${text}`);
    for (const text of analysis.info) lines.push(`ℹ️ ${escapeMarkdown(text)}`);
    const embed = {
      title: truncate(`${VERDICT_EMOJI[analysis.verdict]} ${stripMarkdown(ad.title) || 'Annonce sans titre'}`, 200),
      description: truncate(lines.join('\n'), 600),
      color: VERDICT_COLOR[analysis.verdict],
      footer: { text: 'Chasseur 3090 · teste toujours la carte avant de payer' },
    };
    if (ad.url) embed.url = ad.url;
    if (ad.image) embed.thumbnail = { url: ad.image };
    if (ad.publishedAt != null) embed.timestamp = new Date(ad.publishedAt).toISOString();
    return embed;
  }

  function embedSize(embed) {
    return (embed.title || '').length + (embed.description || '').length + (embed.footer ? embed.footer.text.length : 0);
  }

  function basePayload(content, embeds) {
    return {
      username: 'Chasseur 3090',
      content: truncate(content, 1900),
      embeds,
      // Un titre d'annonce contenant « @everyone » ne doit notifier personne.
      allowed_mentions: { parse: [] },
    };
  }

  /** Répartit des embeds en messages qui respectent les limites de Discord. */
  function chunkEmbeds(embeds) {
    const chunks = [];
    let current = [];
    let size = 0;
    for (const embed of embeds) {
      const length = embedSize(embed);
      if (current.length > 0 && (current.length >= DISCORD_MAX_EMBEDS || size + length > DISCORD_MAX_EMBED_CHARS)) {
        chunks.push(current);
        current = [];
        size = 0;
      }
      current.push(embed);
      size += length;
    }
    if (current.length > 0) chunks.push(current);
    return chunks;
  }

  /**
   * Construit les messages Discord.
   * mode : 'alerts' (nouvelles annonces), 'summary-start' (bilan de départ)
   *        ou 'summary-catchup' (rattrapage après une coupure).
   * meta : { read, maxAgeDays }.
   */
  function buildDiscordMessages(items, mode, meta, settingsInput) {
    const settings = sanitizeSettings(settingsInput);
    const info = meta || {};
    if (mode === 'alerts') {
      if (items.length === 0) return [];
      const content = items.length === 1
        ? (items[0].kind === 'drop' ? '💸 **Baisse de prix sur une 3090 !**' : '🔔 **Nouvelle 3090 intéressante !**')
        : `🔔 **${items.length} nouvelles annonces intéressantes !**`;
      return chunkEmbeds(items.map((item) => buildEmbed(item, settings)))
        .map((embeds, index) => basePayload(index === 0 ? content : '(suite)', embeds));
    }

    const shown = items.slice(0, DISCORD_MAX_EMBEDS);
    const lines = [];
    if (mode === 'summary-start') {
      lines.push(`📋 **Bilan de départ** : ${items.length} annonce${items.length > 1 ? 's' : ''} intéressante${items.length > 1 ? 's' : ''} publiée${items.length > 1 ? 's' : ''} ces ${settings.maxAgeDays} derniers jours (${info.read || 0} annonces lues).`);
      if (items.length === 0) lines.push("Aucune pour l'instant. Je surveille et je te préviens dès qu'une arrive.");
    } else {
      lines.push(`🕒 **Pendant que la surveillance était coupée**, ${items.length} annonce${items.length > 1 ? 's intéressantes sont sorties' : ' intéressante est sortie'}.`);
    }
    if (items.length > shown.length) lines.push(`Voici les ${shown.length} meilleures. La liste complète est dans le panneau du Chasseur 3090, dans ton navigateur.`);
    if (items.length > 0) lines.push(`Avant d'acheter : [la fiche anti-arnaque](<${GUIDE_URL}#7-avant-dacheter--la-fiche-anti-arnaque>).`);
    const chunks = chunkEmbeds(shown.map((item) => buildEmbed(item, settings)));
    if (chunks.length === 0) return [basePayload(lines.join('\n'), [])];
    return chunks.map((embeds, index) => basePayload(index === 0 ? lines.join('\n') : '(suite)', embeds));
  }

  /** Notification de l'ordinateur : courte, une seule même s'il y a plusieurs annonces. */
  function buildDesktopNotification(items, mode) {
    if (mode === 'alerts' && items.length === 0) return null;
    if (mode === 'alerts' && items.length === 1) {
      const { analysis, kind } = items[0];
      const { ad } = analysis;
      const label = kind === 'drop' ? 'Baisse de prix' : `RTX ${analysis.model || '3090'}`;
      return {
        title: `${VERDICT_EMOJI[analysis.verdict]} ${label} à ${formatPrice(ad.price)}${ad.city ? ` — ${ad.city}` : ''}`,
        text: `${truncate(ad.title, 120)}${analysis.ageDays != null ? `\nPubliée ${formatAge(analysis.ageDays)}` : ''}`,
        url: ad.url,
      };
    }
    if (mode === 'alerts') {
      const best = items[0].analysis;
      return {
        title: `🔔 ${items.length} nouvelles 3090 intéressantes`,
        text: `La moins chère : ${formatPrice(best.ad.price)}${best.ad.city ? ` à ${best.ad.city}` : ''}. Détails sur Discord et dans le panneau.`,
        url: best.ad.url,
      };
    }
    const prefix = mode === 'summary-start' ? '📋 Bilan de départ' : '🕒 Rattrapage';
    if (items.length === 0) {
      return { title: `${prefix} : aucune 3090 intéressante`, text: "Je surveille et je te préviens dès qu'une arrive.", url: null };
    }
    const best = items[0].analysis;
    return {
      title: `${prefix} : ${items.length} 3090 intéressante${items.length > 1 ? 's' : ''}`,
      text: `La moins chère : ${formatPrice(best.ad.price)}${best.ad.city ? ` à ${best.ad.city}` : ''}. Détails sur Discord et dans le panneau.`,
      url: best.ad.url,
    };
  }

  /** Messages de service : captcha, page illisible, reprise. */
  function buildServiceMessage(kind) {
    const texts = {
      captcha: '⚠️ **Leboncoin demande un captcha.** La surveillance est en pause : va sur l\'onglet Leboncoin et prouve que tu es humain. Elle reprendra toute seule ensuite.',
      unreadable: "⚠️ **Le Chasseur 3090 n'arrive plus à lire les annonces.** Leboncoin a peut-être changé sa page. Ouvre le panneau du script et clique sur « Copier le diagnostic ».",
      resumed: '▶️ **Surveillance reprise.** Merci pour le captcha !',
      test: '✅ **Le Chasseur 3090 est bien relié à ce salon.** Tu recevras ici les RTX 3090 intéressantes.',
    };
    return basePayload(texts[kind] || String(kind), []);
  }

  /** Résumé léger d'une analyse, pour l'afficher dans le panneau. */
  function toPanelResult(analysis) {
    return {
      id: analysis.ad.id,
      verdict: analysis.verdict,
      title: analysis.ad.title,
      price: analysis.ad.price,
      unitPrice: analysis.unitPrice,
      city: analysis.ad.city,
      url: analysis.ad.url,
      publishedAt: analysis.ad.publishedAt,
      reasons: analysis.reasons,
    };
  }

  /**
   * Liste du panneau : les annonces intéressantes repérées, les plus récentes
   * informations l'emportant. On oublie celles qui ont dépassé l'âge maximum.
   */
  function mergePanelResults(previous, fresh, settingsInput, now = Date.now(), limit = 30) {
    const settings = sanitizeSettings(settingsInput);
    const byId = new Map();
    for (const result of [...(previous || []), ...(fresh || [])]) {
      if (result && result.id) byId.set(result.id, result);
    }
    const rank = (result) => VERDICT_RANK[result.verdict] != null ? VERDICT_RANK[result.verdict] : 9;
    const price = (result) => (result.unitPrice != null ? result.unitPrice : result.price != null ? result.price : Infinity);
    return Array.from(byId.values())
      .filter((result) => result.verdict !== 'ignore')
      .filter((result) => result.publishedAt == null || now - result.publishedAt <= settings.maxAgeDays * DAY_MS)
      .sort((a, b) => (rank(a) - rank(b)) || (price(a) - price(b)) || ((b.publishedAt || 0) - (a.publishedAt || 0)))
      .slice(0, limit);
  }

  /**
   * Diagnostic à envoyer quand le script n'arrive plus à lire la page :
   * il décrit la STRUCTURE de la page (balises, attributs), sans le texte des
   * annonces ni la localisation de la recherche.
   */
  function buildDiagnostic(doc, locationHref, extra) {
    const url = new URL(locationHref);
    url.searchParams.delete('locations');
    const script = doc.getElementById('__NEXT_DATA__');
    let nextDataKeys = null;
    if (script) {
      try {
        const json = JSON.parse(script.textContent);
        const pageProps = (json.props && json.props.pageProps) || {};
        nextDataKeys = {
          pageProps: Object.keys(pageProps).slice(0, 40),
          searchData: pageProps.searchData ? Object.keys(pageProps.searchData).slice(0, 40) : null,
          firstAdKeys: pageProps.searchData && Array.isArray(pageProps.searchData.ads) && pageProps.searchData.ads[0]
            ? Object.keys(pageProps.searchData.ads[0]).slice(0, 60) : null,
        };
      } catch (error) {
        nextDataKeys = 'JSON illisible';
      }
    }
    const qaIds = Array.from(new Set(Array.from(doc.querySelectorAll('[data-qa-id], [data-test-id]'))
      .map((element) => element.getAttribute('data-qa-id') || element.getAttribute('data-test-id')))).slice(0, 80);
    const adLinks = Array.from(doc.querySelectorAll('a[href]')).filter((anchor) => /\/ad\/|\.htm/.test(anchor.getAttribute('href') || ''));
    const skeleton = (element, depth) => {
      if (!element || depth > 3) return null;
      const attrs = ['data-qa-id', 'data-test-id'].map((name) => element.getAttribute(name)).filter(Boolean);
      return {
        tag: element.tagName.toLowerCase(),
        attrs,
        children: Array.from(element.children).slice(0, 8).map((child) => skeleton(child, depth + 1)).filter(Boolean),
      };
    };
    const firstCard = adLinks[0] ? (adLinks[0].closest('article, li') || adLinks[0]) : null;
    return JSON.stringify({
      script: `Chasseur 3090 v${VERSION}`,
      date: new Date().toISOString(),
      page: `${url.pathname}?${url.searchParams.toString()}`,
      title: doc.title,
      captcha: isCaptchaDocument(doc),
      nextData: script ? nextDataKeys : 'absent',
      adLinks: adLinks.length,
      qaIds,
      firstCard: skeleton(firstCard, 0),
      ...(extra || {}),
    }, null, 2);
  }

  const api = {
    VERSION,
    DEFAULT_SETTINGS,
    MIN_INTERVAL_MINUTES,
    PRICE_DROP_MIN_EUROS,
    fold,
    normalize,
    mentionState,
    parsePriceValue,
    parsePriceText,
    parseLbcDate,
    parseFrenchDate,
    formatPrice,
    formatAge,
    idFromUrl,
    safeAdUrl,
    safeImageUrl,
    looksLikeAd,
    adFromRaw,
    findAdObjects,
    extractAdsFromNextData,
    extractNextDataJson,
    extractAdsFromHtml,
    extractAdsFromDom,
    extractAdsFromDocument,
    detectBlockedHtml,
    isSortedByDate,
    oldestSortTime,
    buildSearchUrl,
    canonicalSearchUrl,
    withDateSort,
    sameSearch,
    pageUrl,
    isValidWebhookUrl,
    sanitizeSettings,
    detectCount,
    analyzeAd,
    sortAnalyses,
    verdictLine,
    selectNotifications,
    pruneSeen,
    escapeMarkdown,
    buildEmbed,
    buildDiscordMessages,
    buildDesktopNotification,
    buildServiceMessage,
    toPanelResult,
    mergePanelResults,
    buildDiagnostic,
  };

  // ===========================================================================
  // 7. Partie navigateur (uniquement dans Tampermonkey)
  // ===========================================================================

  const DEFAULT_WATCH = Object.freeze({
    active: false,
    url: null,
    tabId: null,
    beatAt: null,
    startedAt: null,
    backlogDoneAt: null,
    lastCheckAt: null,
    nextAt: null,
    lastStats: null,
    blockedSince: null,
    blockedNotified: false,
    unreadableNotifiedAt: null,
    sortWarning: false,
    discordError: null,
  });

  const TAB_KEY = 'chasseur3090.tab';
  const EXPECT_KEY = 'chasseur3090.expect';

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function gmGet(key, fallback) {
    try {
      const value = GM_getValue(key);
      return value === undefined || value === null ? fallback : value;
    } catch (error) {
      return fallback;
    }
  }

  function gmSet(key, value) {
    try {
      GM_setValue(key, value);
    } catch (error) {
      console.warn('[Chasseur 3090] Enregistrement impossible :', error);
    }
  }

  function sessionGet(key) {
    try {
      return window.sessionStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function sessionSet(key, value) {
    try {
      if (value == null) window.sessionStorage.removeItem(key);
      else window.sessionStorage.setItem(key, value);
    } catch (error) {
      /* stockage de session indisponible */
    }
  }

  /** Identifiant de l'onglet : il survit aux rechargements, pas à la fermeture de l'onglet. */
  function getTabId() {
    let id = sessionGet(TAB_KEY);
    if (!id) {
      id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      sessionSet(TAB_KEY, id);
    }
    return id;
  }

  /** À appeler juste avant de recharger : le prochain chargement vient de la surveillance. */
  function markExpectedLoad() {
    sessionSet(EXPECT_KEY, String(Date.now()));
  }

  function consumeExpectedLoad() {
    const value = sessionGet(EXPECT_KEY);
    sessionSet(EXPECT_KEY, null);
    return value != null && Date.now() - Number(value) < 5 * 60000;
  }

  function openTab(url) {
    if (!url) return;
    if (typeof GM_openInTab === 'function') GM_openInTab(url, { active: true });
    else window.open(url, '_blank', 'noopener');
  }

  function showDesktop(notification) {
    if (!notification || typeof GM_notification !== 'function') return;
    try {
      GM_notification({
        title: notification.title,
        text: notification.text || ' ',
        onclick: () => openTab(notification.url),
      });
    } catch (error) {
      console.warn('[Chasseur 3090] Notification impossible :', error);
    }
  }

  function postDiscord(webhookUrl, payload) {
    return new Promise((resolve) => {
      if (typeof GM_xmlhttpRequest !== 'function') {
        resolve({ ok: false, status: 0, body: 'GM_xmlhttpRequest indisponible' });
        return;
      }
      GM_xmlhttpRequest({
        method: 'POST',
        url: webhookUrl,
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify(payload),
        timeout: 20000,
        onload: (response) => resolve({ ok: response.status >= 200 && response.status < 300, status: response.status, body: response.responseText }),
        onerror: () => resolve({ ok: false, status: 0, body: '' }),
        ontimeout: () => resolve({ ok: false, status: 0, body: 'délai dépassé' }),
      });
    });
  }

  async function sendDiscord(webhookUrl, payload) {
    let result = await postDiscord(webhookUrl, payload);
    if (result.status === 429) {
      let waitMs = 2000;
      try {
        waitMs = Math.ceil(Number(JSON.parse(result.body).retry_after) * 1000) || waitMs;
      } catch (error) {
        /* délai par défaut */
      }
      await sleep(Math.min(waitMs, 10000));
      result = await postDiscord(webhookUrl, payload);
    }
    return result;
  }

  function discordErrorText(result) {
    if (result.status === 404 || result.status === 401) return "Discord ne reconnaît pas l'adresse du webhook (a-t-il été supprimé ?). Recolle-la dans ⚙ Réglages.";
    if (result.status === 0) return "Impossible de joindre Discord (connexion coupée ?). Je réessaierai à la prochaine vérification.";
    return `Discord a refusé le message (code ${result.status}). Je réessaierai à la prochaine vérification.`;
  }

  const PANEL_CSS = `
    :host { all: initial; }
    .card { position: fixed; right: 16px; bottom: 16px; z-index: 2147483000; width: 340px; max-height: 80vh;
      display: flex; flex-direction: column; background: #ffffff; color: #1d1d1f; border-radius: 12px;
      box-shadow: 0 8px 30px rgba(0,0,0,.25); font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; overflow: hidden; }
    .card.collapsed { width: auto; }
    .card.editing .status, .card.editing .main, .card.editing [data-role="results"] { display: none; }
    header { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: #1d3557; color: #fff; cursor: pointer; user-select: none; }
    header strong { flex: 1; font-size: 14px; }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: #adb5bd; }
    .dot.on { background: #2ecc71; } .dot.warn { background: #f39c12; } .dot.err { background: #e74c3c; }
    .body { padding: 10px 12px; overflow: auto; }
    .collapsed .body, .collapsed footer { display: none; }
    .status { margin: 0 0 8px; white-space: pre-line; }
    .note { margin: 0 0 8px; padding: 8px; border-radius: 8px; background: #fff4e5; color: #8a4b00; white-space: pre-line; }
    .note.err { background: #fdecea; color: #8a1c13; }
    [hidden] { display: none !important; }
    .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
    .actions.spaced { margin-top: 8px; }
    button { font: inherit; padding: 6px 10px; border-radius: 8px; border: 1px solid #ced4da; background: #f8f9fa; color: #1d1d1f; cursor: pointer; }
    button.primary { background: #1d3557; border-color: #1d3557; color: #fff; }
    button:hover { filter: brightness(.95); }
    ul { list-style: none; margin: 0; padding: 0; }
    li { padding: 6px 0; border-top: 1px solid #eee; }
    li a, li span.title { color: #1d3557; text-decoration: none; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    li a:hover { text-decoration: underline; }
    li small { color: #6c757d; }
    h4 { margin: 8px 0 4px; font-size: 13px; }
    .settings label { display: block; margin: 6px 0 2px; font-weight: 600; }
    .settings input[type=number], .settings input[type=password] { width: 100%; box-sizing: border-box; padding: 6px; border: 1px solid #ced4da; border-radius: 6px; font: inherit; }
    .settings label.check { font-weight: 400; display: flex; gap: 6px; align-items: center; }
    .settings .hint { color: #6c757d; font-size: 12px; margin: 2px 0 0; }
    footer { display: flex; justify-content: space-between; align-items: center; padding: 6px 12px; border-top: 1px solid #eee; color: #6c757d; font-size: 11px; }
    footer button { padding: 2px 6px; font-size: 11px; }
  `;

  const PANEL_HTML = `
    <div class="card">
      <header data-role="toggle" title="Réduire / agrandir">
        <span class="dot" data-role="dot"></span><strong>🎯 Chasseur 3090</strong><span data-role="chevron">▾</span>
      </header>
      <div class="body">
        <p class="status" data-role="status"></p>
        <p class="note" data-role="note" hidden></p>
        <div class="actions main">
          <button class="primary" data-act="start">▶ Surveiller cette recherche</button>
          <button data-act="check">🔄 Vérifier maintenant</button>
          <button data-act="back">↩ Revenir à la recherche suivie</button>
          <button data-act="stop">⏸ Arrêter</button>
          <button data-act="open">🔎 Recherche conseillée</button>
          <button data-act="preview">👀 Aperçu de cette page</button>
          <button data-act="settings">⚙ Réglages</button>
        </div>
        <form class="settings" data-role="settings" hidden>
          <label for="c3-webhook">Adresse du webhook Discord</label>
          <input id="c3-webhook" name="webhookUrl" type="password" autocomplete="off" spellcheck="false" placeholder="https://discord.com/api/webhooks/…">
          <p class="hint">Laisse vide pour ne pas utiliser Discord. Ne partage jamais cette adresse.</p>
          <label for="c3-max">Budget maximum pour une 3090 (€)</label>
          <input id="c3-max" name="maxPrice" type="number" min="100" max="10000" step="10">
          <label for="c3-good">« Très bonne affaire » en dessous de (€)</label>
          <input id="c3-good" name="goodDealPrice" type="number" min="0" max="10000" step="10">
          <label for="c3-sus">« Trop beau pour être vrai » en dessous de (€)</label>
          <input id="c3-sus" name="suspiciousBelow" type="number" min="0" max="10000" step="10">
          <label for="c3-age">Âge maximum d'une annonce (jours)</label>
          <input id="c3-age" name="maxAgeDays" type="number" min="1" max="365" step="1">
          <label for="c3-int">Vérifier toutes les (minutes, 5 minimum)</label>
          <input id="c3-int" name="intervalMinutes" type="number" min="5" max="240" step="1">
          <label class="check"><input name="includeTi" type="checkbox"> Compter aussi les 3090 Ti</label>
          <label class="check"><input name="includePc" type="checkbox"> Signaler aussi les PC complets avec une 3090</label>
          <label class="check"><input name="desktopNotifications" type="checkbox"> Notifications sur l'ordinateur</label>
          <div class="actions spaced">
            <button class="primary" type="submit">💾 Enregistrer</button>
            <button type="button" data-act="test-discord">📨 Tester Discord</button>
            <button type="button" data-act="forget">🧹 Oublier les annonces vues</button>
            <button type="button" data-act="close-settings">Fermer</button>
          </div>
        </form>
        <div data-role="results"></div>
      </div>
      <footer><span data-role="version"></span><button data-act="diagnostic" title="Copie la structure de la page, sans le texte des annonces">📋 Copier le diagnostic</button></footer>
    </div>
  `;

  function createApp() {
    const tabId = getTabId();
    const loadedByWatch = consumeExpectedLoad();
    // En test, le panneau est ouvert aux outils d'inspection ; jamais dans Tampermonkey.
    const testMode = typeof GM_info === 'object' && GM_info !== null && GM_info.chasseurTest === true;
    let settings = sanitizeSettings(gmGet('settings', {}));
    let nextTimer = null;
    let pulseTimer = null;
    let cycleRunning = false;
    let busyText = null;
    let flash = null;
    let preview = null;

    const host = document.createElement('div');
    host.id = 'chasseur-3090-panel';
    // Racine « fermée » : les scripts de la page ne peuvent pas lire le panneau,
    // qui affiche l'adresse du webhook pendant les réglages.
    const root = host.attachShadow({ mode: testMode ? 'open' : 'closed' });
    root.innerHTML = PANEL_HTML;
    let styled = false;
    try {
      // Feuille de style construite en JavaScript : elle passe même si la page interdit les <style>.
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(PANEL_CSS);
      root.adoptedStyleSheets = [sheet];
      styled = true;
    } catch (error) {
      styled = false;
    }
    if (!styled) {
      const style = document.createElement('style');
      style.textContent = PANEL_CSS;
      root.prepend(style);
    }
    const $ = (selector) => root.querySelector(selector);
    const card = $('.card');
    const form = $('[data-role="settings"]');
    $('[data-role="version"]').textContent = `v${VERSION}`;

    function getWatch() {
      return { ...DEFAULT_WATCH, ...gmGet('watch', {}) };
    }

    function setWatch(patch) {
      const next = { ...getWatch(), ...patch };
      gmSet('watch', next);
      return next;
    }

    function staleAfterMs() {
      return (settings.intervalMinutes + 3) * 60000;
    }

    function onWatchedSearch(watch) {
      return isSearchPath(location.pathname) && sameSearch(location.href, watch.url);
    }

    /**
     * 'idle' : aucune surveillance ; 'watcher' : cet onglet surveille ;
     * 'other' : une surveillance existe, mais pas dans cet onglet.
     * Si l'onglet surveillant a disparu (fermé, navigateur redémarré), un
     * onglet ouvert sur la même recherche reprend le flambeau.
     */
    function role() {
      const watch = getWatch();
      if (!watch.active) return 'idle';
      const here = onWatchedSearch(watch);
      if (watch.tabId === tabId && here) return 'watcher';
      const stale = !watch.beatAt || Date.now() - watch.beatAt > staleAfterMs();
      if (stale && here) {
        setWatch({ tabId, beatAt: Date.now() });
        return 'watcher';
      }
      return 'other';
    }

    /** Leboncoin peut réécrire l'adresse après un rechargement : on adopte la sienne. */
    function adoptCurrentUrl() {
      const watch = getWatch();
      if (loadedByWatch && watch.active && watch.tabId === tabId && isSearchPath(location.pathname) && !sameSearch(location.href, watch.url)) {
        setWatch({ url: canonicalSearchUrl(location.href) });
      }
    }

    function setNote(text, isError) {
      const note = $('[data-role="note"]');
      note.hidden = !text;
      note.textContent = text || '';
      note.className = isError ? 'note err' : 'note';
    }

    function show(act, visible) {
      const button = root.querySelector(`[data-act="${act}"]`);
      if (button) button.hidden = !visible;
    }

    function formatClock(time) {
      return new Date(time).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    }

    function renderResults(results, heading) {
      const box = $('[data-role="results"]');
      box.textContent = '';
      if (!results || results.length === 0) return;
      const title = document.createElement('h4');
      title.textContent = heading;
      box.appendChild(title);
      const list = document.createElement('ul');
      for (const result of results.slice(0, 15)) {
        const item = document.createElement('li');
        const label = document.createElement(result.url ? 'a' : 'span');
        label.className = 'title';
        if (result.url) {
          label.href = result.url;
          label.target = '_blank';
          label.rel = 'noopener noreferrer';
        }
        label.textContent = `${VERDICT_EMOJI[result.verdict] || '·'} ${formatPrice(result.price)} · ${result.title}`;
        label.title = result.verdict === 'ignore' ? `Ignorée : ${(result.reasons || []).join(' ; ')}` : result.title;
        const details = document.createElement('small');
        const bits = [];
        if (result.city) bits.push(result.city);
        if (result.publishedAt != null) bits.push(formatAge((Date.now() - result.publishedAt) / DAY_MS));
        if (result.verdict === 'ignore' && result.reasons && result.reasons[0]) bits.push(result.reasons[0]);
        details.textContent = bits.join(' · ');
        item.append(label, details);
        list.appendChild(item);
      }
      box.appendChild(list);
    }

    function render() {
      const watch = getWatch();
      const currentRole = role();
      const here = onWatchedSearch(watch);
      const status = [];
      let dotClass = 'dot';

      if (currentRole === 'idle') {
        status.push('⏸ Surveillance arrêtée.');
        status.push('Ouvre ta recherche de 3090 (ou clique sur « Recherche conseillée »), puis sur « Surveiller cette recherche ».');
      } else if (currentRole === 'watcher') {
        dotClass = watch.blockedSince ? 'dot warn' : 'dot on';
        status.push(`🟢 Surveillance active : cet onglet se recharge tout seul toutes les ${settings.intervalMinutes} min.`);
        status.push('Laisse-le ouvert et navigue dans un AUTRE onglet.');
        if (busyText) status.push(`⏳ ${busyText}`);
        else if (watch.nextAt && !watch.blockedSince) {
          const minutes = Math.max(0, Math.ceil((watch.nextAt - Date.now()) / 60000));
          status.push(`Prochaine vérification dans ${minutes} min.`);
        }
      } else {
        const stale = !watch.beatAt || Date.now() - watch.beatAt > staleAfterMs();
        dotClass = stale ? 'dot warn' : 'dot on';
        status.push(stale
          ? "🟠 Une recherche est suivie, mais aucun onglet ne l'affiche : la surveillance est en pause."
          : '🟢 La surveillance tourne dans un autre onglet.');
        if (!here) status.push('« Revenir à la recherche suivie » la relance ici. Tu peux aussi surveiller cette page à la place.');
      }
      if (currentRole !== 'idle' && watch.lastCheckAt && watch.lastStats) {
        const stats = watch.lastStats;
        status.push(`Dernière vérification à ${formatClock(watch.lastCheckAt)} : ${stats.read} annonces lues, ${stats.interesting} intéressante${stats.interesting > 1 ? 's' : ''}.`);
      }
      $('[data-role="status"]').textContent = status.join('\n');
      $('[data-role="dot"]').className = dotClass;

      // Bandeau d'information : le plus important d'abord.
      if (flash) setNote(flash.text, flash.error);
      else if (currentRole !== 'idle' && watch.blockedSince) {
        setNote("🧩 Leboncoin demande de prouver que tu es humain.\nRésous le captcha dans l'onglet surveillé : la surveillance reprendra toute seule.", true);
      } else if (currentRole !== 'idle' && watch.unreadableNotifiedAt && watch.lastStats && watch.lastStats.read === 0) {
        setNote("🔴 Je n'arrive pas à lire les annonces de cette page.\nClique sur « 📋 Copier le diagnostic » (en bas) et envoie-le à Claude.", true);
      } else if (currentRole !== 'idle' && watch.discordError) {
        setNote(`📨 ${watch.discordError}`, true);
      } else if (currentRole !== 'idle' && watch.sortWarning) {
        setNote("↕️ Ta recherche n'est pas triée par date : les nouvelles annonces risquent de m'échapper.\nDans Leboncoin, choisis le tri « Plus récentes », puis reclique sur « Surveiller cette recherche ».");
      } else if (!settings.webhookUrl) {
        setNote("📨 Discord n'est pas encore configuré : clique sur « ⚙ Réglages » pour coller l'adresse du webhook.");
      } else {
        setNote('');
      }

      show('start', currentRole !== 'watcher');
      root.querySelector('[data-act="start"]').textContent = currentRole === 'other' && here ? '▶ Surveiller dans cet onglet' : '▶ Surveiller cette recherche';
      show('check', currentRole === 'watcher');
      show('back', currentRole === 'other' && !here);
      show('stop', currentRole !== 'idle');
      show('open', currentRole !== 'watcher');
      show('preview', currentRole !== 'watcher');

      if (preview) renderResults(preview, 'Aperçu de cette page (aucune alerte envoyée)');
      else renderResults(gmGet('results', []), 'Annonces intéressantes repérées');

      const ui = gmGet('ui', {});
      card.classList.toggle('collapsed', Boolean(ui.collapsed));
      $('[data-role="chevron"]').textContent = ui.collapsed ? '▴' : '▾';
    }

    function setFlash(text, error, durationMs) {
      flash = text ? { text, error: Boolean(error) } : null;
      render();
      if (text && durationMs) {
        setTimeout(() => {
          if (flash && flash.text === text) {
            flash = null;
            render();
          }
        }, durationMs);
      }
    }

    // --- Envois ---------------------------------------------------------------

    async function sendPayloads(payloads) {
      if (!settings.webhookUrl || payloads.length === 0) return;
      const outbox = gmGet('outbox', []);
      let error = null;
      for (let i = 0; i < payloads.length; i += 1) {
        if (i > 0) await sleep(1200);
        const result = await sendDiscord(settings.webhookUrl, payloads[i]);
        if (!result.ok) {
          error = discordErrorText(result);
          // Webhook supprimé : inutile de garder le message, il ne passera jamais.
          if (result.status !== 404 && result.status !== 401 && outbox.length < 20) outbox.push(payloads[i]);
        }
      }
      gmSet('outbox', outbox);
      setWatch({ discordError: error });
    }

    async function flushOutbox() {
      const pending = gmGet('outbox', []);
      if (!settings.webhookUrl || pending.length === 0) return;
      gmSet('outbox', []);
      await sendPayloads(pending);
    }

    async function deliver(items, mode, meta) {
      if (settings.desktopNotifications) showDesktop(buildDesktopNotification(items, mode));
      await sendPayloads(buildDiscordMessages(items, mode, meta, settings));
    }

    async function serviceMessage(kind, desktopTitle, desktopText) {
      if (settings.desktopNotifications && desktopTitle) showDesktop({ title: desktopTitle, text: desktopText, url: null });
      await sendPayloads([buildServiceMessage(kind)]);
    }

    // --- Cycle de surveillance ---------------------------------------------------

    function scheduleNext(delayMs) {
      clearTimeout(nextTimer);
      const delay = delayMs != null ? delayMs : settings.intervalMinutes * 60000;
      setWatch({ nextAt: Date.now() + delay });
      cycleRunning = true;
      nextTimer = setTimeout(tick, delay);
    }

    /** Recharge la recherche suivie. Le contrôle se fait au chargement suivant. */
    function tick() {
      const watch = getWatch();
      if (!watch.active || role() !== 'watcher') {
        cycleRunning = false;
        render();
        return;
      }
      setWatch({ beatAt: Date.now() });
      markExpectedLoad();
      if (location.href === watch.url) location.reload();
      else location.assign(watch.url);
    }

    function startPulse() {
      clearInterval(pulseTimer);
      pulseTimer = setInterval(() => {
        const currentRole = role();
        if (currentRole === 'watcher') {
          setWatch({ beatAt: Date.now() });
          // Onglet qui vient de reprendre la surveillance : on relance le cycle.
          if (!cycleRunning) scheduleNext(3000);
        } else if (cycleRunning && !busyText) {
          // Surveillance arrêtée ou reprise ailleurs : cet onglet ne recharge plus.
          clearTimeout(nextTimer);
          cycleRunning = false;
        }
        render();
      }, 30000);
    }

    /**
     * Lit les pages suivantes de la recherche, avec une pause entre chacune,
     * jusqu'à atteindre des annonces plus anciennes que `untilTime`.
     */
    async function scanMorePages(watchUrl, firstPageAds, untilTime, maxPages) {
      const collected = [];
      const ids = new Set(firstPageAds.map((ad) => ad.id));
      let oldest = oldestSortTime(firstPageAds);
      if (oldest == null || oldest < untilTime) return { ads: collected, blocked: false };
      for (let page = 2; page <= maxPages; page += 1) {
        busyText = `Lecture des annonces plus anciennes : page ${page}…`;
        render();
        await sleep(PAGE_FETCH_DELAY_MS);
        if (role() !== 'watcher') break;
        let response;
        let html;
        try {
          response = await fetch(pageUrl(watchUrl, page), { credentials: 'include', headers: { Accept: 'text/html' } });
          html = await response.text();
        } catch (error) {
          break;
        }
        if (detectBlockedHtml(html, response.status)) return { ads: collected, blocked: true };
        const result = extractAdsFromHtml(html, typeof DOMParser === 'function' ? DOMParser : null);
        const fresh = dedupeAds([...result.ads, ...result.extra]).filter((ad) => !ids.has(ad.id));
        if (fresh.length === 0) break;
        fresh.forEach((ad) => ids.add(ad.id));
        collected.push(...fresh);
        oldest = oldestSortTime(result.ads);
        if (oldest == null || oldest < untilTime) break;
      }
      return { ads: collected, blocked: false };
    }

    async function handleBlocked() {
      const watch = getWatch();
      setWatch({ blockedSince: watch.blockedSince || Date.now(), beatAt: Date.now() });
      // Pas de rechargement automatique : c'est à toi de résoudre le captcha.
      clearTimeout(nextTimer);
      if (!watch.blockedNotified) {
        setWatch({ blockedNotified: true });
        await serviceMessage('captcha', '🧩 Leboncoin demande un captcha', "La surveillance est en pause : résous le captcha dans l'onglet Leboncoin.");
      }
      render();
    }

    async function runCheck() {
      const now = Date.now();
      let watch = setWatch({ beatAt: now });
      cycleRunning = true;
      busyText = 'Lecture des annonces…';
      render();

      if (isCaptchaDocument(document)) {
        busyText = null;
        await handleBlocked();
        return;
      }

      const page = extractAdsFromDocument(document, now);
      const pageAds = dedupeAds([...page.ads, ...page.extra]);
      if (pageAds.length === 0 && page.total !== 0) {
        busyText = null;
        const shouldWarn = !watch.unreadableNotifiedAt || now - watch.unreadableNotifiedAt > DAY_MS;
        setWatch({
          lastCheckAt: now,
          lastStats: { read: 0, interesting: 0, notified: 0, source: page.source },
          unreadableNotifiedAt: shouldWarn ? now : watch.unreadableNotifiedAt,
        });
        if (shouldWarn) await serviceMessage('unreadable', "🔴 Le Chasseur 3090 n'arrive plus à lire Leboncoin", 'Ouvre le panneau du script et copie le diagnostic.');
        scheduleNext();
        render();
        return;
      }

      if (watch.blockedSince) {
        const wasNotified = watch.blockedNotified;
        watch = setWatch({ blockedSince: null, blockedNotified: false });
        if (wasNotified) await serviceMessage('resumed', null, null);
      }
      await flushOutbox();

      const sorted = isSortedByDate(page.ads);
      const firstRun = !watch.backlogDoneAt;
      const missedCycles = Boolean(watch.lastCheckAt) && now - watch.lastCheckAt > (2 * settings.intervalMinutes + 10) * 60000;
      const morePages = page.total != null ? page.total > page.ads.length : page.ads.length >= 25;
      let olderAds = [];
      if (sorted !== false && morePages && (firstRun || missedCycles)) {
        const until = firstRun ? now - settings.maxAgeDays * DAY_MS : watch.lastCheckAt - 10 * 60000;
        const scan = await scanMorePages(watch.url, page.ads, until, firstRun ? BACKLOG_MAX_PAGES : CATCHUP_MAX_PAGES);
        olderAds = scan.ads;
        if (scan.blocked) setFlash("🧩 Leboncoin a demandé un captcha pendant la lecture des pages suivantes : j'ai gardé ce que j'avais déjà lu.", true, 60000);
      }
      if (role() !== 'watcher') {
        busyText = null;
        cycleRunning = false;
        render();
        return;
      }

      const ads = dedupeAds([...pageAds, ...olderAds]);
      const analyses = ads.map((ad) => analyzeAd(ad, settings, now));
      const { notify, seen } = selectNotifications(analyses, gmGet('seen', {}), now);
      gmSet('seen', pruneSeen(seen, now));
      const interesting = sortAnalyses(analyses.filter((analysis) => analysis.verdict !== 'ignore'));
      gmSet('results', mergePanelResults(gmGet('results', []), interesting.map(toPanelResult), settings, now));

      const meta = { read: ads.length };
      if (firstRun) await deliver(notify, 'summary-start', meta);
      else if (missedCycles && notify.length > 3) await deliver(notify, 'summary-catchup', meta);
      else if (notify.length > 0) await deliver(notify, 'alerts', meta);

      busyText = null;
      setWatch({
        lastCheckAt: now,
        backlogDoneAt: firstRun ? now : watch.backlogDoneAt,
        lastStats: { read: ads.length, interesting: interesting.length, notified: notify.length, source: page.source },
        unreadableNotifiedAt: null,
        sortWarning: sorted === false,
      });
      scheduleNext();
      render();
      console.info(`[Chasseur 3090] ${ads.length} annonces lues (${page.source}), ${interesting.length} intéressantes, ${notify.length} signalées.`);
    }

    // --- Actions du panneau ------------------------------------------------------

    function startWatching() {
      const url = withDateSort(location.href);
      const previous = getWatch();
      const sameAsBefore = Boolean(previous.url) && sameSearch(previous.url, url);
      gmSet('watch', {
        ...DEFAULT_WATCH,
        active: true,
        url,
        tabId,
        startedAt: Date.now(),
        beatAt: Date.now(),
        backlogDoneAt: sameAsBefore && previous.backlogDoneAt && Date.now() - previous.backlogDoneAt < DAY_MS ? previous.backlogDoneAt : null,
        lastCheckAt: sameAsBefore ? previous.lastCheckAt : null,
      });
      // Rechargement complet : on repart de données fraîches.
      markExpectedLoad();
      if (location.href === url) location.reload();
      else location.assign(url);
    }

    function stopWatching() {
      clearTimeout(nextTimer);
      cycleRunning = false;
      busyText = null;
      setWatch({ active: false, nextAt: null });
      setFlash('⏸ Surveillance arrêtée. Tes réglages et la liste des annonces déjà vues sont conservés.', false, 15000);
    }

    function fillForm() {
      for (const element of form.elements) {
        if (!element.name) continue;
        if (element.type === 'checkbox') element.checked = Boolean(settings[element.name]);
        else element.value = settings[element.name] == null ? '' : settings[element.name];
      }
    }

    function readForm() {
      const values = {};
      for (const element of form.elements) {
        if (!element.name) continue;
        values[element.name] = element.type === 'checkbox' ? element.checked : element.value;
      }
      return values;
    }

    function openSettings() {
      fillForm();
      form.hidden = false;
      card.classList.add('editing');
    }

    function closeSettings() {
      form.hidden = true;
      card.classList.remove('editing');
      // On ne laisse pas l'adresse du webhook traîner dans la page.
      form.elements.webhookUrl.value = '';
    }

    async function testDiscord() {
      const url = form.elements.webhookUrl.value.trim();
      if (!isValidWebhookUrl(url)) {
        setFlash('Cette adresse ne ressemble pas à un webhook Discord.\nElle doit commencer par https://discord.com/api/webhooks/', true, 15000);
        return;
      }
      setFlash('📨 Envoi du message de test…', false);
      const result = await sendDiscord(url, buildServiceMessage('test'));
      if (result.ok) setFlash('✅ Message reçu par Discord ! Pense à cliquer sur « Enregistrer ».', false, 15000);
      else setFlash(`❌ ${discordErrorText(result)}`, true, 20000);
    }

    async function copyDiagnostic() {
      const { url, ...watchWithoutUrl } = getWatch();
      const text = buildDiagnostic(document, location.href, {
        watch: { ...watchWithoutUrl, hasUrl: Boolean(url) },
        settings: { ...settings, webhookUrl: settings.webhookUrl ? '(configuré)' : '' },
      });
      try {
        if (typeof GM_setClipboard === 'function') GM_setClipboard(text, 'text');
        else await navigator.clipboard.writeText(text);
        setFlash('📋 Diagnostic copié. Colle-le dans ta conversation avec Claude (Ctrl+V).', false, 15000);
      } catch (error) {
        console.info('[Chasseur 3090] Diagnostic :\n', text);
        setFlash('Copie impossible. Ouvre la console du navigateur (touche F12) : le diagnostic y est affiché.', true, 15000);
      }
    }

    function showPreview() {
      const now = Date.now();
      const page = extractAdsFromDocument(document, now);
      const ads = dedupeAds([...page.ads, ...page.extra]);
      const analyses = sortAnalyses(ads.map((ad) => analyzeAd(ad, settings, now)));
      preview = analyses.map(toPanelResult);
      const count = analyses.filter((analysis) => analysis.verdict !== 'ignore').length;
      setFlash(ads.length === 0
        ? 'Je ne trouve aucune annonce sur cette page. Si tu en vois pourtant, clique sur « 📋 Copier le diagnostic ».'
        : `👀 ${ads.length} annonces sur cette page, ${count} intéressante${count > 1 ? 's' : ''}. Survole une annonce ignorée pour savoir pourquoi.`, false, 30000);
    }

    async function onAction(act) {
      switch (act) {
        case 'start':
          startWatching();
          break;
        case 'stop':
          stopWatching();
          break;
        case 'check':
          if (busyText) setFlash('⏳ Patiente : je suis en train de lire les annonces.', false, 8000);
          else tick();
          break;
        case 'back':
          markExpectedLoad();
          location.assign(getWatch().url);
          break;
        case 'open':
          location.assign(buildSearchUrl(settings));
          break;
        case 'preview':
          showPreview();
          break;
        case 'settings':
          if (form.hidden) openSettings();
          else closeSettings();
          break;
        case 'close-settings':
          closeSettings();
          break;
        case 'test-discord':
          await testDiscord();
          break;
        case 'forget':
          if (window.confirm('Oublier toutes les annonces déjà vues ? Au prochain passage, tu recevras un nouveau bilan de départ.')) {
            gmSet('seen', {});
            gmSet('results', []);
            setWatch({ backlogDoneAt: null });
            setFlash("🧹 C'est fait. Le prochain passage refera un bilan complet.", false, 15000);
          }
          break;
        case 'diagnostic':
          await copyDiagnostic();
          break;
        default:
          break;
      }
    }

    // --- Branchements ----------------------------------------------------------

    root.addEventListener('click', (event) => {
      const target = event.target.closest('[data-act], [data-role="toggle"]');
      if (!target) return;
      if (target.getAttribute('data-role') === 'toggle') {
        const ui = gmGet('ui', {});
        gmSet('ui', { ...ui, collapsed: !ui.collapsed });
        render();
        return;
      }
      event.preventDefault();
      onAction(target.getAttribute('data-act')).catch((error) => {
        console.error('[Chasseur 3090]', error);
        setFlash(`Erreur inattendue : ${error && error.message ? error.message : error}`, true, 15000);
      });
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const values = readForm();
      const typedWebhook = String(values.webhookUrl || '').trim();
      if (typedWebhook && !isValidWebhookUrl(typedWebhook)) {
        setFlash('Cette adresse ne ressemble pas à un webhook Discord.\nElle doit commencer par https://discord.com/api/webhooks/', true, 15000);
        return;
      }
      const previousInterval = settings.intervalMinutes;
      settings = sanitizeSettings({ ...values, webhookUrl: typedWebhook });
      gmSet('settings', settings);
      setWatch({ discordError: null });
      closeSettings();
      setFlash('💾 Réglages enregistrés.', false, 10000);
      if (role() === 'watcher' && previousInterval !== settings.intervalMinutes && !busyText) scheduleNext();
    });

    return {
      start() {
        (document.body || document.documentElement).appendChild(host);
        adoptCurrentUrl();
        startPulse();
        if (role() === 'watcher') {
          runCheck().catch((error) => {
            busyText = null;
            console.error('[Chasseur 3090] Erreur pendant la vérification :', error);
            setFlash(`Erreur inattendue : ${error && error.message ? error.message : error}. Nouvel essai au prochain passage.`, true);
            scheduleNext();
          });
        } else {
          render();
        }
      },
    };
  }

  function main() {
    if (window.top !== window.self) return;
    if (document.getElementById('chasseur-3090-panel')) return;
    createApp().start();
  }

  const runningUnderNode = typeof module === 'object' && module !== null && typeof module.exports === 'object' && typeof window === 'undefined';
  if (runningUnderNode) {
    module.exports = api;
  } else if (typeof GM_getValue === 'function') {
    main();
  }
})();
