'use strict';

/*
 * Test de bout en bout : le vrai script tourne dans Chromium, sur une FAUSSE
 * page Leboncoin fabriquée ici.
 *
 * Aucune requête ne sort de la machine : toutes les adresses sont interceptées
 * par Playwright (les pages de recherche sont servies par ce fichier, tout le
 * reste est bloqué), et les fonctions de Tampermonkey (stockage, notification,
 * envoi Discord) sont remplacées par des imitations qui notent ce qu'on leur
 * demande.
 *
 * Lancement : `npm run test:navigateur` (nécessite Playwright et Chromium).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
} catch (error) {
  chromium = null;
}

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', 'chasseur-3090.user.js'), 'utf8');
// Midi à Paris, le 16 décembre 2026 (UTC+1 en hiver).
const NOW = Date.UTC(2026, 11, 16, 11, 0, 0);
const HOUR = 3600000;
const MINUTE = 60000;
const SEARCH_URL = 'https://www.leboncoin.fr/recherche?text=3090&price=300-1200&sort=time&order=desc';
const WEBHOOK = 'https://discord.com/api/webhooks/123456789012345678/faux_webhook_de_test_abcdefghijklmnop';

const parisFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});
const parisDate = (ms) => parisFormat.format(new Date(ms));

function makeAd(id, { title, price, publishedAt, body = '', city = 'Lyon 69003' }) {
  return {
    list_id: id,
    first_publication_date: parisDate(publishedAt),
    index_date: parisDate(publishedAt),
    subject: title,
    body,
    ad_type: 'offer',
    url: `https://www.leboncoin.fr/ad/informatique/${id}`,
    price: [price],
    images: { thumb_url: `https://img.leboncoin.fr/api/v1/lbcpb1/images/${id}.jpg` },
    attributes: [],
    location: { city_label: city },
    owner: { type: 'private' },
  };
}

/**
 * 80 annonces, de la plus récente (0 h) à la plus ancienne (66 jours),
 * réparties en pages de 35 comme sur Leboncoin. Quatre sont intéressantes.
 */
function buildCatalog() {
  const special = {
    0: { title: 'RTX 3090 Founders Edition', price: 980 },
    3: { title: 'RTX 3090 MSI Suprim X', price: 1150 },
    10: { title: 'Recherche RTX 3090', price: 900 },
    12: { title: 'RTX 3090 HS pour pièces', price: 300 },
    20: { title: 'RTX 3090 neuve, envoi uniquement', price: 950, body: 'Contact sur WhatsApp.' },
    40: { title: 'RTX 3090 Asus TUF', price: 1000 },
    75: { title: 'RTX 3090 Zotac Trinity', price: 900 },
  };
  return Array.from({ length: 80 }, (_, i) => {
    const spec = special[i] || { title: `RTX 3090 Gigabyte Vision ${i}`, price: 1350 };
    return makeAd(2700000100 + i, { ...spec, publishedAt: NOW - i * 20 * HOUR });
  });
}

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function card(ad) {
  const hhmm = parisDate(NOW - 30 * MINUTE).slice(11, 16);
  return `<a data-qa-id="aditem_container" href="/ad/informatique/${ad.list_id}">
    <img src="${escapeHtml(ad.images.thumb_url)}" alt="">
    <p data-qa-id="aditem_title">${escapeHtml(ad.subject)}</p>
    <p data-qa-id="aditem_price">${ad.price[0]} €</p>
    <p data-qa-id="aditem_location">${escapeHtml(ad.location.city_label)}</p>
    <p>Aujourd'hui, ${hhmm}</p>
  </a>`;
}

const CAPTCHA_HTML = '<!DOCTYPE html><html><head><title>leboncoin.fr</title></head><body><iframe src="https://geo.captcha-delivery.com/captcha/?initialCid=test" width="100%" height="100%"></iframe></body></html>';

/** Faux serveur Leboncoin : il ne répond qu'aux pages de recherche. */
function createFakeLeboncoin() {
  const state = { ads: buildCatalog(), mode: 'normal', pageRequests: [], blocked: [] };
  const pageSize = 35;

  function render(pageNumber) {
    const ads = state.ads.slice((pageNumber - 1) * pageSize, pageNumber * pageSize);
    const cards = ads.map(card).join('\n');
    if (state.mode === 'dom-only') {
      return `<!DOCTYPE html><html><head><title>3090 - leboncoin</title></head><body><main>${cards}</main></body></html>`;
    }
    if (state.mode === 'broken') {
      return '<!DOCTYPE html><html><head><title>3090 - leboncoin</title></head><body><main><div class="nouveau-format">Contenu chargé autrement</div></main></body></html>';
    }
    const nextData = { props: { pageProps: { searchData: { total: state.ads.length, ads } } }, page: '/recherche' };
    return `<!DOCTYPE html><html><head><title>3090 - leboncoin</title></head><body><div id="__next"><main>${cards}</main></div><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script></body></html>`;
  }

  async function handle(route) {
    const url = new URL(route.request().url());
    if (url.hostname === 'www.leboncoin.fr' && url.pathname === '/recherche') {
      const pageNumber = Number(url.searchParams.get('page') || 1);
      state.pageRequests.push(pageNumber);
      if (state.mode === 'captcha') {
        await route.fulfill({ status: 403, contentType: 'text/html; charset=utf-8', body: CAPTCHA_HTML });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: render(pageNumber) });
      return;
    }
    state.blocked.push(url.hostname);
    await route.abort();
  }

  return { state, handle };
}

/** Imitations des fonctions Tampermonkey, branchées sur le stockage local de la page. */
function shims(seedSettings) {
  // Comme Tampermonkey avec @noframes : rien dans les cadres (le cadre du captcha, bloqué, n'a même pas le droit de lire le stockage).
  return `
    if (window.top === window.self) (() => {
      const read = (key) => { const value = localStorage.getItem('gm:' + key); return value == null ? undefined : JSON.parse(value); };
      const log = (key, value) => { const list = JSON.parse(localStorage.getItem(key) || '[]'); list.push(value); localStorage.setItem(key, JSON.stringify(list)); };
      if (localStorage.getItem('gm:settings') == null && ${JSON.stringify(Boolean(seedSettings))}) {
        localStorage.setItem('gm:settings', ${JSON.stringify(JSON.stringify(seedSettings || {}))});
      }
      window.GM_info = { chasseurTest: true };
      window.GM_getValue = (key) => read(key);
      window.GM_setValue = (key, value) => localStorage.setItem('gm:' + key, JSON.stringify(value));
      window.GM_notification = (details) => log('test:notifications', { title: details.title, text: details.text });
      window.GM_xmlhttpRequest = (details) => {
        log('test:discord', { url: details.url, payload: JSON.parse(details.data) });
        setTimeout(() => details.onload({ status: 204, responseText: '' }), 0);
      };
      window.GM_setClipboard = (text) => localStorage.setItem('test:clipboard', text);
      window.GM_openInTab = (url) => log('test:tabs', url);
      window.confirm = () => true;
      document.addEventListener('DOMContentLoaded', () => {
        ${SCRIPT}
      });
    })();
  `;
}

async function setup({ seedSettings = { webhookUrl: WEBHOOK } } = {}) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ timezoneId: 'Europe/Paris', locale: 'fr-FR' });
  await context.clock.install({ time: NOW });
  const server = createFakeLeboncoin();
  await context.route('**/*', server.handle);
  await context.addInitScript({ content: shims(seedSettings) });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return { browser, context, server, page, errors };
}

async function evaluateSafely(page, fn, arg) {
  try {
    return await page.evaluate(fn, arg);
  } catch (error) {
    return undefined; // page en cours de rechargement
  }
}

/** Attend qu'une condition soit vraie, en faisant éventuellement avancer l'horloge de la page. */
async function waitFor(page, fn, arg, { timeout = 30000, advanceMs = 0, label = 'condition' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await evaluateSafely(page, fn, arg);
    if (value) return value;
    if (advanceMs) {
      try {
        await page.clock.runFor(advanceMs);
      } catch (error) {
        /* la page se recharge : on réessaie */
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Délai dépassé en attendant : ${label}`);
}

const gm = (page, key) => evaluateSafely(page, (k) => JSON.parse(localStorage.getItem(`gm:${k}`) || 'null'), key);
const discordLog = async (page) => (await evaluateSafely(page, () => JSON.parse(localStorage.getItem('test:discord') || '[]'))) || [];
const notificationLog = async (page) => (await evaluateSafely(page, () => JSON.parse(localStorage.getItem('test:notifications') || '[]'))) || [];
const panelText = (page, role) => page.locator(`#chasseur-3090-panel [data-role="${role}"]`).textContent();

async function waitForDiscordCount(page, count, label) {
  return waitFor(page, (n) => JSON.parse(localStorage.getItem('test:discord') || '[]').length >= n, count, { label });
}

/** Saute dans le temps, comme un ordinateur qui sort de veille : les minuteries dues se déclenchent. */
async function jump(page, ms) {
  try {
    await page.clock.fastForward(ms);
  } catch (error) {
    /* la page se recharge pendant le saut */
  }
}

async function lastCheckAt(page) {
  const watch = await gm(page, 'watch');
  return watch && watch.lastCheckAt ? watch.lastCheckAt : 0;
}

/** Attend qu'un contrôle se termine (les chiffres sont enregistrés et le suivant est programmé). */
async function waitForCheckAfter(page, previous, label) {
  return waitFor(page, (prev) => ((JSON.parse(localStorage.getItem('gm:watch') || '{}')).lastCheckAt || 0) > prev, previous, { label });
}

/** Avance de 10 minutes et attend la fin du contrôle déclenché par le rechargement. */
async function nextCheck(page, label) {
  const previous = await lastCheckAt(page);
  await jump(page, 10 * MINUTE);
  await waitForCheckAfter(page, previous, label);
}

const skip = chromium ? false : 'Playwright n\'est pas installé';

test('parcours complet : bilan de départ, nouvelle annonce, baisse de prix, captcha, arrêt', { skip, timeout: 180000 }, async () => {
  const { browser, server, page, errors } = await setup();
  try {
    await page.goto(SEARCH_URL);
    await page.locator('#chasseur-3090-panel [data-act="start"]').waitFor();
    assert.match(await panelText(page, 'status'), /Surveillance arrêtée/);

    // 1. Démarrage : rechargement, lecture de la page 1, puis des pages 2 et 3 (bilan des 2 mois).
    await page.locator('#chasseur-3090-panel [data-act="start"]').click();
    await waitFor(page, () => Boolean((JSON.parse(localStorage.getItem('gm:watch') || '{}')).lastCheckAt), null, { advanceMs: 16000, label: 'premier contrôle' });
    assert.deepEqual(server.state.pageRequests, [1, 1, 2, 3], 'page 1 (ouverture + démarrage), puis pages 2 et 3, une seule fois');

    let discord = await discordLog(page);
    assert.equal(discord.length, 1, 'un seul message pour le bilan de départ');
    assert.equal(discord[0].url, WEBHOOK);
    const summary = discord[0].payload;
    assert.match(summary.content, /Bilan de départ/);
    assert.match(summary.content, /4 annonces intéressantes/);
    assert.match(summary.content, /80 annonces lues/);
    assert.deepEqual(summary.embeds.map((e) => e.title), [
      '🔥 RTX 3090 Founders Edition',
      '🔥 RTX 3090 Asus TUF',
      '✅ RTX 3090 MSI Suprim X',
      '🚩 RTX 3090 neuve, envoi uniquement',
    ]);
    assert.deepEqual(summary.allowed_mentions, { parse: [] });
    const notifications = await notificationLog(page);
    assert.equal(notifications.length, 1);
    assert.match(notifications[0].title, /Bilan de départ : 4 3090 intéressantes/);

    const watch = await gm(page, 'watch');
    assert.equal(watch.active, true);
    assert.ok(watch.backlogDoneAt);
    assert.equal(watch.lastStats.read, 80);
    assert.equal(watch.lastStats.interesting, 4);
    const status = await panelText(page, 'status');
    assert.match(status, /Surveillance active/);
    assert.match(status, /Prochaine vérification dans 10 min/);
    assert.match(status, /80 annonces lues, 4 intéressantes/);
    const results = await page.locator('#chasseur-3090-panel [data-role="results"] li').allTextContents();
    assert.equal(results.length, 4);
    assert.match(results[0], /980/);

    // 2. Dix minutes plus tard, une nouvelle 3090 est publiée.
    server.state.ads.unshift(makeAd(2700009001, { title: 'RTX 3090 EVGA FTW3 Ultra', price: 1040, publishedAt: NOW + 5 * MINUTE, body: 'Facture et remise en main propre.' }));
    await nextCheck(page, 'contrôle avec une nouvelle annonce');
    discord = await discordLog(page);
    assert.equal(discord.length, 2, 'une seule alerte');
    const alert = discord[1].payload;
    assert.match(alert.content, /Nouvelle 3090 intéressante/);
    assert.equal(alert.embeds.length, 1);
    assert.equal(alert.embeds[0].title, '🔥 RTX 3090 EVGA FTW3 Ultra');
    assert.match(alert.embeds[0].description, /facture mentionnée/);
    assert.equal(alert.embeds[0].url, 'https://www.leboncoin.fr/ad/informatique/2700009001');
    assert.deepEqual(server.state.pageRequests.slice(4), [1], 'un contrôle normal ne relit que la page 1');
    assert.match((await notificationLog(page))[1].title, /RTX 3090 à 1\s040 € — Lyon 69003/u);

    // 3. Le vendeur de la MSI baisse son prix de 1 150 € à 1 050 €.
    server.state.ads.find((x) => x.subject === 'RTX 3090 MSI Suprim X').price = [1050];
    await nextCheck(page, 'contrôle avec une baisse de prix');
    discord = await discordLog(page);
    assert.equal(discord.length, 3, 'une seule alerte');
    assert.match(discord[2].payload.content, /Baisse de prix/);
    assert.match(discord[2].payload.embeds[0].description, /1\s150 € → 1\s050 €/u);

    // 4. Rien de neuf : aucun message.
    await nextCheck(page, 'contrôle sans nouveauté');
    assert.equal((await discordLog(page)).length, 3, 'pas de doublon');

    // 5. Leboncoin demande un captcha : pause et message, plus aucun rechargement.
    server.state.mode = 'captcha';
    await jump(page, 10 * MINUTE);
    await waitForDiscordCount(page, 4, 'message captcha');
    discord = await discordLog(page);
    assert.match(discord[3].payload.content, /captcha/);
    await page.locator('#chasseur-3090-panel [data-role="note"]').waitFor();
    assert.match(await panelText(page, 'note'), /prouver que tu es humain/);
    const requestsDuringCaptcha = server.state.pageRequests.length;
    await jump(page, 30 * MINUTE);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(server.state.pageRequests.length, requestsDuringCaptcha, 'aucun rechargement pendant le captcha');
    assert.ok(server.state.blocked.includes('geo.captcha-delivery.com'), 'le cadre du captcha a bien été bloqué, pas chargé');

    // 6. Captcha résolu (la page se recharge) : la surveillance reprend et le dit.
    server.state.mode = 'normal';
    const beforeResume = await lastCheckAt(page);
    await page.reload();
    await waitForDiscordCount(page, 5, 'message de reprise');
    discord = await discordLog(page);
    assert.match(discord[4].payload.content, /Surveillance reprise/);
    await waitForCheckAfter(page, beforeResume, 'contrôle après le captcha');
    assert.equal((await gm(page, 'watch')).blockedSince, null);
    assert.equal((await discordLog(page)).length, 5, 'rien d\'autre que le message de reprise');

    // 7. Arrêt : plus aucun rechargement.
    await page.locator('#chasseur-3090-panel [data-act="stop"]').click();
    assert.equal((await gm(page, 'watch')).active, false);
    const requestsAfterStop = server.state.pageRequests.length;
    await jump(page, 30 * MINUTE);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(server.state.pageRequests.length, requestsAfterStop);
    assert.match(await panelText(page, 'status'), /Surveillance arrêtée/);

    assert.ok(!server.state.blocked.includes('discord.com'), 'aucune requête réelle vers Discord');
    assert.deepEqual(errors, [], 'aucune erreur JavaScript dans la page');
  } finally {
    await browser.close();
  }
});

test('onglet fermé : un autre onglet sur la même recherche reprend la surveillance', { skip, timeout: 120000 }, async () => {
  const { browser, context, server, page, errors } = await setup();
  try {
    await page.goto(SEARCH_URL);
    await page.locator('#chasseur-3090-panel [data-act="start"]').click();
    await waitFor(page, () => Boolean((JSON.parse(localStorage.getItem('gm:watch') || '{}')).lastCheckAt), null, { advanceMs: 16000, label: 'premier contrôle' });

    const second = await context.newPage();
    second.on('pageerror', (error) => errors.push(error.message));
    await second.goto(SEARCH_URL);
    await second.locator('#chasseur-3090-panel [data-role="status"]').waitFor();
    assert.match(await panelText(second, 'status'), /tourne dans un autre onglet/);

    await page.close();
    server.state.ads.unshift(makeAd(2700009002, { title: 'RTX 3090 Palit GameRock', price: 1020, publishedAt: NOW + 5 * MINUTE }));
    const before = (await discordLog(second)).length;
    // Le premier onglet ne donne plus de nouvelles : au bout de 13 min, le second prend le relais.
    await jump(second, 14 * MINUTE);
    try {
      await second.clock.runFor(31000);
    } catch (error) {
      /* rechargement */
    }
    await waitForDiscordCount(second, before + 1, 'alerte envoyée par le second onglet');
    const discord = await discordLog(second);
    assert.equal(discord[discord.length - 1].payload.embeds[0].title, '🔥 RTX 3090 Palit GameRock');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('plan B : sans données JSON, les annonces sont lues sur les cartes (aperçu)', { skip, timeout: 60000 }, async () => {
  const { browser, server, page, errors } = await setup();
  try {
    server.state.mode = 'dom-only';
    await page.goto(SEARCH_URL);
    await page.locator('#chasseur-3090-panel [data-act="preview"]').click();
    const note = await panelText(page, 'note');
    assert.match(note, /35 annonces sur cette page, 3 intéressantes/);
    const items = await page.locator('#chasseur-3090-panel [data-role="results"] li').allTextContents();
    // Sans le texte de l'annonce, « WhatsApp » est invisible : un seul signal d'arnaque, donc pas « 🚩 ».
    assert.match(items[0], /^🔥 950 € · RTX 3090 neuve, envoi uniquement/);
    assert.match(items[1], /^🔥 980 € · RTX 3090 Founders Edition/);
    assert.match(items[1], /Lyon 69003 · il y a 30 min/);
    assert.match(items[2], /^✅ 1\s150 € · RTX 3090 MSI Suprim X/u);
    assert.equal((await discordLog(page)).length, 0, 'un aperçu n\'envoie rien');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('page illisible : prévient une fois et fournit un diagnostic sans données personnelles', { skip, timeout: 60000 }, async () => {
  const { browser, server, page, errors } = await setup();
  try {
    await page.goto(`${SEARCH_URL}&locations=Lyon__45.75_4.85_10000`);
    server.state.mode = 'broken';
    await page.locator('#chasseur-3090-panel [data-act="start"]').click();
    await waitForDiscordCount(page, 1, 'message page illisible');
    assert.match((await discordLog(page))[0].payload.content, /n'arrive plus à lire/);
    await page.locator('#chasseur-3090-panel [data-act="diagnostic"]').click();
    const diagnostic = JSON.parse(await evaluateSafely(page, () => localStorage.getItem('test:clipboard')));
    assert.equal(diagnostic.adLinks, 0);
    assert.equal(diagnostic.nextData, 'absent');
    assert.ok(!JSON.stringify(diagnostic).includes('Lyon'), 'la localisation de la recherche est retirée');
    assert.ok(!JSON.stringify(diagnostic).includes('discord.com/api/webhooks'), 'le webhook n\'apparaît pas');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('réglages : webhook, test Discord et budget', { skip, timeout: 60000 }, async () => {
  const { browser, page, errors } = await setup({ seedSettings: null });
  try {
    await page.goto(SEARCH_URL);
    assert.match(await panelText(page, 'note'), /Discord n'est pas encore configuré/);
    await page.locator('#chasseur-3090-panel [data-act="settings"]').click();
    await page.locator('#chasseur-3090-panel input[name="webhookUrl"]').fill('https://exemple.fr/pas-un-webhook');
    await page.locator('#chasseur-3090-panel [data-act="test-discord"]').click();
    assert.match(await panelText(page, 'note'), /ne ressemble pas à un webhook/);
    await page.locator('#chasseur-3090-panel input[name="webhookUrl"]').fill(WEBHOOK);
    await page.locator('#chasseur-3090-panel [data-act="test-discord"]').click();
    await waitForDiscordCount(page, 1, 'message de test');
    assert.match((await discordLog(page))[0].payload.content, /bien relié/);
    await page.locator('#chasseur-3090-panel input[name="maxPrice"]').fill('1100');
    await page.locator('#chasseur-3090-panel input[name="intervalMinutes"]').fill('15');
    await page.locator('#chasseur-3090-panel button[type="submit"]').click();
    const settings = await gm(page, 'settings');
    assert.equal(settings.webhookUrl, WEBHOOK);
    assert.equal(settings.maxPrice, 1100);
    assert.equal(settings.goodDealPrice, 1050);
    assert.equal(settings.intervalMinutes, 15);
    assert.equal(await page.locator('#chasseur-3090-panel input[name="webhookUrl"]').inputValue(), '', 'le webhook ne reste pas affiché');
    // « Recherche conseillée » suit le nouveau budget.
    await page.locator('#chasseur-3090-panel [data-act="open"]').click();
    await page.waitForURL(/price=300-1100/);
    assert.match(page.url(), /text=3090/);
    assert.match(page.url(), /sort=time/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
