'use strict';

/*
 * Tests de la logique du Chasseur 3090 (lecture, analyse, mémoire, messages).
 * Aucune dépendance : `node --test tests/analyse.test.js`.
 * Aucun accès réseau : toutes les annonces sont fabriquées ici.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../chasseur-3090.user.js');

const NBSP = String.fromCharCode(0xa0);
const NNBSP = String.fromCharCode(0x202f);
const DAY = 24 * 60 * 60 * 1000;
// « Maintenant » fixe, en heure locale : 16 décembre 2026, 12 h.
const NOW = new Date(2026, 11, 16, 12, 0, 0).getTime();
const SETTINGS = { ...c.DEFAULT_SETTINGS, webhookUrl: 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABCDEF' };

function lbcDate(time) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

let nextId = 2700000000;
/** Annonce brute au format Leboncoin (celui de __NEXT_DATA__). */
function rawAd(overrides = {}) {
  nextId += 1;
  const id = overrides.list_id || nextId;
  const published = overrides.publishedAt != null ? overrides.publishedAt : NOW - 2 * 3600000;
  const raw = {
    list_id: id,
    first_publication_date: lbcDate(published),
    index_date: lbcDate(published),
    status: 'active',
    category_id: '15',
    category_name: 'Informatique',
    subject: 'RTX 3090 Gigabyte Gaming OC 24 Go',
    body: '',
    ad_type: 'offer',
    url: `https://www.leboncoin.fr/ad/informatique/${id}`,
    price: [1000],
    price_cents: 100000,
    images: { thumb_url: `https://img.leboncoin.fr/api/v1/lbcpb1/images/aa/bb/${id}.jpg?rule=ad-thumb` },
    attributes: [],
    location: { city_label: 'Lyon 69003', city: 'Lyon', zipcode: '69003' },
    owner: { type: 'private', name: 'Vendeur' },
    ...overrides,
  };
  delete raw.publishedAt;
  return raw;
}

function ad(overrides = {}) {
  return c.adFromRaw(rawAd(overrides));
}

function analyze(overrides = {}, settings = SETTINGS) {
  return c.analyzeAd(ad(overrides), settings, NOW);
}

// ---------------------------------------------------------------------------
// Texte, prix, dates
// ---------------------------------------------------------------------------

test('normalize : minuscules, sans accents, ponctuation en séparateur', () => {
  assert.equal(c.normalize('Carte RTX-3090 « Très bon état », facturée !'), 'carte rtx 3090 , tres bon etat , facturee');
  assert.equal(c.normalize('RTX 3090 H.S.'), 'rtx 3090 hs');
  assert.equal(c.normalize("Pas d'affichage"), 'pas d affichage');
});

test('mentionState : distingue « aucun artefact » de « artefacts en jeu »', () => {
  const re = /\bartefacts?\b/;
  assert.equal(c.mentionState(c.normalize('Aucun artefact, testée'), re), 'negated');
  assert.equal(c.mentionState(c.normalize("Quelques artefacts en jeu"), re), 'yes');
  assert.equal(c.mentionState(c.normalize('Rien à signaler'), re), null);
  // La négation ne déborde pas sur la phrase suivante.
  assert.equal(c.mentionState(c.normalize('Jamais ouverte, facture fournie'), /\bfactures?\b/), 'yes');
});

test('parsePriceText : formats de prix français', () => {
  assert.equal(c.parsePriceText('1 100 €'), 1100);
  assert.equal(c.parsePriceText(`1${NBSP}100${NBSP}€`), 1100);
  assert.equal(c.parsePriceText(`1${NNBSP}100 €`), 1100);
  assert.equal(c.parsePriceText('950€'), 950);
  assert.equal(c.parsePriceText('1.100,00 €'), 1100);
  assert.equal(c.parsePriceText('RTX 3090 900 €'), 900);
  assert.equal(c.parsePriceText('850 euros'), 850);
  assert.equal(c.parsePriceText('1200'), 1200);
  assert.equal(c.parsePriceText('Prix à débattre'), null);
});

test('parsePriceValue : formats rencontrés dans les données', () => {
  assert.equal(c.parsePriceValue([800]), 800);
  assert.equal(c.parsePriceValue(800), 800);
  assert.equal(c.parsePriceValue('1 200 €'), 1200);
  assert.equal(c.parsePriceValue({ value: 500 }), 500);
  assert.equal(c.parsePriceValue(null), null);
  assert.equal(c.parsePriceValue([]), null);
  assert.equal(c.parsePriceValue(-5), null);
});

test('parseLbcDate : date Leboncoin, horodatages, ISO', () => {
  assert.equal(c.parseLbcDate('2026-12-15 18:21:42'), new Date(2026, 11, 15, 18, 21, 42).getTime());
  assert.equal(c.parseLbcDate(1765000000), 1765000000000);
  assert.equal(c.parseLbcDate(1765000000000), 1765000000000);
  assert.equal(c.parseLbcDate('2026-12-15T17:21:42Z'), Date.UTC(2026, 11, 15, 17, 21, 42));
  assert.equal(c.parseLbcDate(''), null);
  assert.equal(c.parseLbcDate('n\'importe quoi'), null);
});

test('parseFrenchDate : dates affichées sur les cartes', () => {
  assert.equal(c.parseFrenchDate("Aujourd'hui, 14:32", NOW), new Date(2026, 11, 16, 14, 32).getTime());
  assert.equal(c.parseFrenchDate('Aujourd’hui à 9h05', NOW), new Date(2026, 11, 16, 9, 5).getTime());
  assert.equal(c.parseFrenchDate('Hier, 09:15', NOW), new Date(2026, 11, 15, 9, 15).getTime());
  assert.equal(c.parseFrenchDate('Avant-hier, 20:00', NOW), new Date(2026, 11, 14, 20, 0).getTime());
  assert.equal(c.parseFrenchDate('12 déc. 2026, 18:02', NOW), new Date(2026, 11, 12, 18, 2).getTime());
  assert.equal(c.parseFrenchDate('3 novembre', NOW), new Date(2026, 10, 3, 12, 0).getTime());
  assert.equal(c.parseFrenchDate('5 janv.', NOW), new Date(2026, 0, 5, 12, 0).getTime());
  // « 28 déc. » sans année, lu le 3 janvier 2027 : c'est le mois de décembre précédent.
  assert.equal(c.parseFrenchDate('28 déc.', new Date(2027, 0, 3, 10, 0).getTime()), new Date(2026, 11, 28, 12, 0).getTime());
  assert.equal(c.parseFrenchDate('12/11/2026', NOW), new Date(2026, 10, 12, 12, 0).getTime());
  assert.equal(c.parseFrenchDate('il y a 3 h', NOW), NOW - 3 * 3600000);
  assert.equal(c.parseFrenchDate('Lyon 69003', NOW), null);
});

test('formatPrice et formatAge', () => {
  assert.match(c.formatPrice(1200), /^1\s200 €$/u);
  assert.equal(c.formatPrice(null), 'prix non indiqué');
  assert.equal(c.formatAge(10 / 1440), 'il y a 10 min');
  assert.equal(c.formatAge(0.5), 'il y a 12 h');
  assert.equal(c.formatAge(1), 'il y a 1 jour');
  assert.equal(c.formatAge(12.4), 'il y a 12 jours');
});

// ---------------------------------------------------------------------------
// Lecture des annonces
// ---------------------------------------------------------------------------

test('adresses : seules celles de leboncoin.fr en https sont gardées', () => {
  assert.equal(c.idFromUrl('https://www.leboncoin.fr/ad/informatique/2712345678'), '2712345678');
  assert.equal(c.idFromUrl('/informatique/2712345678.htm'), '2712345678');
  assert.equal(c.safeAdUrl('/ad/informatique/2712345678', '2712345678'), 'https://www.leboncoin.fr/ad/informatique/2712345678');
  assert.equal(c.safeAdUrl('javascript:alert(1)', '2712345678'), 'https://www.leboncoin.fr/ad/informatique/2712345678');
  assert.equal(c.safeAdUrl('https://arnaque.example/ad/1', '2712345678'), 'https://www.leboncoin.fr/ad/informatique/2712345678');
  assert.equal(c.safeImageUrl('https://img.leboncoin.fr/x.jpg'), 'https://img.leboncoin.fr/x.jpg');
  assert.equal(c.safeImageUrl('http://img.leboncoin.fr/x.jpg'), null);
  assert.equal(c.safeImageUrl('https://pistage.example/x.gif'), null);
});

test('adFromRaw : convertit le format Leboncoin', () => {
  const converted = c.adFromRaw(rawAd({ list_id: 2799999999, price: [1050], owner: { type: 'pro' }, attributes: [{ key: 'condition', value: '2', value_label: 'Très bon état' }] }));
  assert.equal(converted.id, '2799999999');
  assert.equal(converted.title, 'RTX 3090 Gigabyte Gaming OC 24 Go');
  assert.equal(converted.price, 1050);
  assert.equal(converted.city, 'Lyon 69003');
  assert.equal(converted.ownerType, 'pro');
  assert.equal(converted.adType, 'offer');
  assert.equal(converted.url, 'https://www.leboncoin.fr/ad/informatique/2799999999');
  assert.match(converted.image, /^https:\/\/img\.leboncoin\.fr\//);
  assert.deepEqual(converted.attributes, [{ key: 'condition', label: 'Très bon état' }]);
  assert.equal(converted.publishedAt, NOW - 2 * 3600000);
  // Variante : prix en centimes seulement, pas de localisation.
  const minimal = c.adFromRaw({ list_id: 1234567, subject: 'RTX 3090', price_cents: 95000 });
  assert.equal(minimal.price, 950);
  assert.equal(minimal.city, '');
  assert.equal(minimal.publishedAt, null);
});

test('extractAdsFromNextData : chemin connu, annonces « à la une », total', () => {
  const json = { props: { pageProps: { searchData: { total: 80, ads: [rawAd(), rawAd()], ads_alu: [rawAd()] } } } };
  const result = c.extractAdsFromNextData(json);
  assert.equal(result.source, 'next-data');
  assert.equal(result.ads.length, 2);
  assert.equal(result.extra.length, 1);
  assert.equal(result.total, 80);
});

test('extractAdsFromNextData : ancien chemin initialProps et format inconnu', () => {
  const old = { props: { pageProps: { initialProps: { searchData: { ads: [rawAd()] } } } } };
  assert.equal(c.extractAdsFromNextData(old).ads.length, 1);
  // Structure jamais vue : les annonces sont retrouvées par exploration, dans l'ordre.
  const a = rawAd({ subject: 'RTX 3090 A' });
  const b = rawAd({ subject: 'RTX 3090 B' });
  const unknown = { props: { pageProps: { newLayout: { blocks: [{ items: [a] }, { items: [b] }] } } } };
  const result = c.extractAdsFromNextData(unknown);
  assert.equal(result.source, 'next-data-scan');
  assert.deepEqual(result.ads.map((x) => x.title), ['RTX 3090 A', 'RTX 3090 B']);
  assert.equal(c.extractAdsFromNextData({ props: {} }).source, 'none');
});

test('extractAdsFromHtml : lit __NEXT_DATA__ dans une page téléchargée', () => {
  const json = { props: { pageProps: { searchData: { total: 1, ads: [rawAd({ subject: 'RTX 3090 FE' })] } } } };
  const html = `<!DOCTYPE html><html><body><div id="__next"></div><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(json)}</script></body></html>`;
  const result = c.extractAdsFromHtml(html, null);
  assert.equal(result.ads.length, 1);
  assert.equal(result.ads[0].title, 'RTX 3090 FE');
  assert.equal(c.extractAdsFromHtml('<html><body>rien</body></html>', null).source, 'none');
});

test('detectBlockedHtml : reconnaît la page de captcha, pas une page normale', () => {
  assert.equal(c.detectBlockedHtml('<html></html>', 403), true);
  assert.equal(c.detectBlockedHtml('<html><iframe src="https://geo.captcha-delivery.com/captcha/?x=1"></iframe></html>', 200), true);
  const normal = '<html><script src="https://js.datadome.co/tags.js"></script><script id="__NEXT_DATA__">{}</script></html>';
  assert.equal(c.detectBlockedHtml(normal, 200), false);
});

test('isSortedByDate et oldestSortTime', () => {
  const sorted = [5, 4, 3, 2, 1].map((h) => ad({ publishedAt: NOW - h * 3600000 })).reverse();
  assert.equal(c.isSortedByDate(sorted), true);
  const shuffled = [3, 1, 5, 2, 4, 6].map((h) => ad({ publishedAt: NOW - h * 3600000 }));
  assert.equal(c.isSortedByDate(shuffled), false);
  assert.equal(c.isSortedByDate(sorted.slice(0, 3)), null);
  assert.equal(c.oldestSortTime(sorted), NOW - 5 * 3600000);
});

// ---------------------------------------------------------------------------
// Adresses de recherche et réglages
// ---------------------------------------------------------------------------

test('recherche conseillée et comparaison de recherches', () => {
  const url = new URL(c.buildSearchUrl(SETTINGS));
  assert.equal(url.origin + url.pathname, 'https://www.leboncoin.fr/recherche');
  assert.equal(url.searchParams.get('text'), '3090');
  assert.equal(url.searchParams.get('price'), '300-1200');
  assert.equal(url.searchParams.get('sort'), 'time');
  assert.equal(url.searchParams.get('order'), 'desc');
  assert.equal(c.sameSearch(
    'https://www.leboncoin.fr/recherche?text=3090&sort=time&page=3#top',
    'https://www.leboncoin.fr/recherche?sort=time&text=3090',
  ), true);
  assert.equal(c.sameSearch('https://www.leboncoin.fr/recherche?text=3090', 'https://www.leboncoin.fr/recherche?text=4090'), false);
  assert.equal(c.pageUrl('https://www.leboncoin.fr/recherche?text=3090', 2), 'https://www.leboncoin.fr/recherche?text=3090&page=2');
});

test('withDateSort : ajoute le tri par date seulement s\'il manque', () => {
  const added = new URL(c.withDateSort('https://www.leboncoin.fr/recherche?text=3090'));
  assert.equal(added.searchParams.get('sort'), 'time');
  assert.equal(added.searchParams.get('order'), 'desc');
  const kept = new URL(c.withDateSort('https://www.leboncoin.fr/recherche?text=3090&sort=price&order=asc'));
  assert.equal(kept.searchParams.get('sort'), 'price');
});

test('isValidWebhookUrl', () => {
  assert.equal(c.isValidWebhookUrl(SETTINGS.webhookUrl), true);
  assert.equal(c.isValidWebhookUrl('https://discordapp.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz'), true);
  assert.equal(c.isValidWebhookUrl('http://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz'), false);
  assert.equal(c.isValidWebhookUrl('https://evil.example/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz'), false);
  assert.equal(c.isValidWebhookUrl(''), false);
});

test('sanitizeSettings : bornes et valeurs par défaut', () => {
  assert.deepEqual(c.sanitizeSettings({}), { ...c.DEFAULT_SETTINGS });
  const s = c.sanitizeSettings({ maxPrice: '1300', goodDealPrice: 5000, suspiciousBelow: -10, intervalMinutes: 1, maxAgeDays: 'abc', webhookUrl: 'pas une adresse', includeTi: false });
  assert.equal(s.maxPrice, 1300);
  assert.equal(s.goodDealPrice, 1300, 'la bonne affaire ne dépasse pas le budget');
  assert.equal(s.suspiciousBelow, 0);
  assert.equal(s.intervalMinutes, c.MIN_INTERVAL_MINUTES);
  assert.equal(s.maxAgeDays, 60);
  assert.equal(s.webhookUrl, '');
  assert.equal(s.includeTi, false);
  assert.equal(s.includePc, true);
});

// ---------------------------------------------------------------------------
// Analyse d'une annonce
// ---------------------------------------------------------------------------

test('verdicts de prix : très bonne affaire, budget, trop cher, trop beau', () => {
  assert.equal(analyze({ price: [980] }).verdict, 'top');
  assert.equal(analyze({ price: [1050] }).verdict, 'top');
  assert.equal(analyze({ price: [1150] }).verdict, 'ok');
  assert.equal(analyze({ price: [1200] }).verdict, 'ok');
  const tooExpensive = analyze({ price: [1300] });
  assert.equal(tooExpensive.verdict, 'ignore');
  assert.match(tooExpensive.reasons.join(), /budget/);
  const tooGood = analyze({ price: [450] });
  assert.equal(tooGood.verdict, 'suspect');
  assert.match(tooGood.reasons.join(), /anormalement bas/);
  const fake = analyze({ price: [1] });
  assert.equal(fake.verdict, 'ignore');
  assert.match(fake.reasons.join(), /irréaliste/);
  assert.equal(analyze({ price: null, price_cents: null }).verdict, 'ignore');
});

test('modèle : 3090, 3090 Ti, autres cartes', () => {
  const fe = analyze({ subject: 'Nvidia RTX 3090 Founders Edition' });
  assert.equal(fe.model, '3090');
  assert.ok(fe.info.some((x) => /Founders/.test(x)));
  const ti = analyze({ subject: 'RTX 3090 Ti MSI Suprim X' });
  assert.equal(ti.model, '3090 Ti');
  assert.notEqual(ti.verdict, 'ignore');
  assert.equal(analyze({ subject: 'RTX 3090Ti' }, { ...SETTINGS, includeTi: false }).verdict, 'ignore');
  assert.equal(analyze({ subject: 'RTX 3060 12 Go' }).verdict, 'ignore');
  assert.equal(analyze({ subject: 'Asus Strix 13090' }).verdict, 'ignore', '13090 n\'est pas une 3090');
  const exchange = analyze({ subject: 'RTX 3090 échange possible contre 4090' });
  assert.ok(exchange.info.some((x) => /4090/.test(x)));
  assert.ok(exchange.warn.some((x) => /échange/.test(x)));
});

test('ce qui n\'est pas une vente de carte qui marche est ignoré', () => {
  assert.equal(analyze({ subject: 'Recherche RTX 3090' }).verdict, 'ignore');
  assert.equal(analyze({ subject: 'Je cherche une 3090 sur Paris' }).verdict, 'ignore');
  assert.equal(analyze({ ad_type: 'demand' }).verdict, 'ignore');
  assert.equal(analyze({ subject: 'RTX 3090 HS pour pièces' }).verdict, 'ignore');
  assert.equal(analyze({ subject: 'RTX 3090', body: 'Ne démarre plus depuis une coupure.' }).verdict, 'ignore');
  assert.equal(analyze({ subject: 'RTX 3090', body: 'Quelques artefacts en jeu.' }).verdict, 'ignore');
  assert.equal(analyze({ subject: 'RTX 3090', attributes: [{ key: 'condition', value_label: 'Pour pièces' }] }).verdict, 'ignore');
  assert.equal(analyze({ subject: 'Waterblock EK RTX 3090', price: [120] }).verdict, 'ignore');
  assert.equal(analyze({ subject: 'Boîte vide RTX 3090', price: [20] }).verdict, 'ignore');
  assert.equal(analyze({ subject: 'PC portable RTX 3090', price: [900] }).verdict, 'ignore');
});

test('les négations ne font pas rejeter une bonne carte', () => {
  const clean = analyze({ subject: 'RTX 3090 Asus TUF', body: 'Aucun artefact, jamais tombée en panne, jamais minée.' });
  assert.notEqual(clean.verdict, 'ignore');
  assert.ok(clean.good.some((x) => /miner/.test(x)));
});

test('PC complets : signalés avec une mention, ou exclus selon le réglage', () => {
  const pc = { subject: 'PC Gamer Ryzen 7 5800X RTX 3090 32Go RAM', price: [1100] };
  const included = analyze(pc);
  assert.equal(included.verdict, 'ok');
  assert.ok(included.info.some((x) => /PC complet/.test(x)));
  assert.equal(analyze(pc, { ...SETTINGS, includePc: false }).verdict, 'ignore');
  // « pour PC gamer » décrit une carte, pas un PC.
  const card = analyze({ subject: 'RTX 3090 Zotac pour PC gamer', price: [1000] });
  assert.equal(card.verdict, 'top');
  assert.ok(!card.info.some((x) => /PC complet/.test(x)));
});

test('âge de l\'annonce : 2 mois maximum', () => {
  assert.equal(analyze({ publishedAt: NOW - 10 * DAY }).verdict, 'top');
  const old = analyze({ publishedAt: NOW - 70 * DAY });
  assert.equal(old.verdict, 'ignore');
  assert.match(old.reasons.join(), /70 jours/);
  assert.equal(analyze({ publishedAt: NOW - 70 * DAY }, { ...SETTINGS, maxAgeDays: 90 }).verdict, 'top');
  const unknown = c.analyzeAd({ ...ad(), publishedAt: null }, SETTINGS, NOW);
  assert.notEqual(unknown.verdict, 'ignore');
  assert.ok(unknown.info.some((x) => /inconnue/.test(x)));
});

test('lots de plusieurs cartes : prix par carte', () => {
  assert.equal(c.detectCount(c.normalize('Lot de 2 RTX 3090')), 2);
  assert.equal(c.detectCount(c.normalize('2x RTX 3090 FE')), 2);
  assert.equal(c.detectCount(c.normalize('RTX 3090 24 Go')), 1);
  const lot = analyze({ subject: 'Lot de 2 RTX 3090', price: [1900] });
  assert.equal(lot.unitPrice, 950);
  assert.equal(lot.verdict, 'top');
  assert.ok(lot.info.some((x) => /2 cartes/.test(x)));
});

test('signaux d\'arnaque et points rassurants', () => {
  const risky = analyze({ subject: 'RTX 3090 neuve', body: 'Envoi uniquement, contactez-moi sur WhatsApp.' });
  assert.equal(risky.verdict, 'suspect');
  assert.equal(risky.warn.length, 2);
  const crypto = analyze({ subject: 'RTX 3090', body: 'Paiement en crypto accepté.' });
  assert.ok(crypto.warn.some((x) => /paiement/.test(x)));
  const mining = analyze({ subject: 'RTX 3090', body: 'A servi au minage de crypto pendant un an.' });
  assert.equal(mining.warn.length, 0, 'parler de minage de crypto n\'est pas un paiement risqué');
  assert.ok(mining.info.some((x) => /minage/.test(x)));
  const reassuring = analyze({ subject: 'RTX 3090 FE', body: 'Remise en main propre. Facture et garantie. Pads thermiques changés. Boîte d\'origine.' });
  assert.equal(reassuring.verdict, 'top');
  assert.equal(reassuring.good.length, 5);
  const noInvoice = analyze({ subject: 'RTX 3090', body: 'Pas de facture.' });
  assert.ok(noInvoice.info.includes('sans facture'));
  assert.ok(!noInvoice.good.includes('facture mentionnée'));
  const noHandDelivery = analyze({ subject: 'RTX 3090', body: 'Pas de main propre.' });
  assert.ok(noHandDelivery.warn.some((x) => /envoi uniquement/.test(x)));
  assert.ok(!noHandDelivery.good.some((x) => /main propre/.test(x)));
  const pro = analyze({ owner: { type: 'pro' }, attributes: [{ key: 'condition', value_label: 'Très bon état' }] });
  assert.ok(pro.info.some((x) => /professionnel/.test(x)));
  assert.ok(pro.info.some((x) => /Très bon état/.test(x)));
});

// ---------------------------------------------------------------------------
// Mémoire des annonces déjà vues
// ---------------------------------------------------------------------------

test('selectNotifications : une alerte par annonce, puis seulement si le prix baisse', () => {
  const good = analyze({ list_id: 2711111111, price: [1000] });
  const ignored = analyze({ list_id: 2722222222, price: [1500] });
  const first = c.selectNotifications([good, ignored], {}, NOW);
  assert.deepEqual(first.notify.map((n) => [n.analysis.ad.id, n.kind]), [['2711111111', 'new']]);
  assert.deepEqual(first.seen['2711111111'], { p: 1000, n: 1000, t: NOW, u: NOW });
  assert.deepEqual(first.seen['2722222222'], { p: 1500, n: null, t: NOW, u: NOW });

  const again = c.selectNotifications([good, ignored], first.seen, NOW + 600000);
  assert.equal(again.notify.length, 0, 'déjà signalée : pas de doublon');

  const smallDrop = analyze({ list_id: 2711111111, price: [990] });
  assert.equal(c.selectNotifications([smallDrop], first.seen, NOW).notify.length, 0);

  const bigDrop = analyze({ list_id: 2711111111, price: [940] });
  const dropped = c.selectNotifications([bigDrop], first.seen, NOW);
  assert.deepEqual(dropped.notify.map((n) => [n.kind, n.previousPrice]), [['drop', 1000]]);
  assert.equal(dropped.seen['2711111111'].n, 940);

  // Trop chère hier, dans le budget aujourd'hui : alerte « baisse de prix ».
  const nowCheaper = analyze({ list_id: 2722222222, price: [1150] });
  const back = c.selectNotifications([nowCheaper], first.seen, NOW);
  assert.deepEqual(back.notify.map((n) => [n.kind, n.previousPrice]), [['drop', 1500]]);
});

test('selectNotifications : les meilleures affaires d\'abord', () => {
  const list = [
    analyze({ price: [1150] }),
    analyze({ price: [450] }),
    analyze({ price: [990] }),
    analyze({ price: [900] }),
  ];
  const { notify } = c.selectNotifications(list, {}, NOW);
  assert.deepEqual(notify.map((n) => n.analysis.verdict), ['top', 'top', 'ok', 'suspect']);
  assert.deepEqual(notify.map((n) => n.analysis.ad.price), [900, 990, 1150, 450]);
});

test('pruneSeen : oublie les vieilles annonces', () => {
  const seen = {
    a: { p: 1, n: null, t: NOW, u: NOW },
    b: { p: 1, n: null, t: NOW, u: NOW - 200 * DAY },
  };
  assert.deepEqual(Object.keys(c.pruneSeen(seen, NOW)), ['a']);
});

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

function items(count, overrides = {}) {
  return c.selectNotifications(Array.from({ length: count }, (_, i) => analyze({ price: [900 + i * 10], ...overrides })), {}, NOW).notify;
}

test('Discord : une nouvelle annonce', () => {
  const [payload, ...rest] = c.buildDiscordMessages(items(1), 'alerts', { read: 35 }, SETTINGS);
  assert.equal(rest.length, 0);
  assert.match(payload.content, /Nouvelle 3090 intéressante/);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.equal(payload.username, 'Chasseur 3090');
  const [embed] = payload.embeds;
  assert.match(embed.title, /^🔥 RTX 3090/);
  assert.match(embed.url, /^https:\/\/www\.leboncoin\.fr\/ad\//);
  assert.match(embed.description, /900 €/);
  assert.match(embed.description, /Lyon 69003/);
  assert.match(embed.description, /Très bonne affaire/);
  assert.match(embed.thumbnail.url, /^https:\/\/img\.leboncoin\.fr\//);
  assert.equal(embed.timestamp, new Date(NOW - 2 * 3600000).toISOString());
});

test('Discord : baisse de prix', () => {
  const first = c.selectNotifications([analyze({ list_id: 2733333333, price: [1100] })], {}, NOW);
  const { notify } = c.selectNotifications([analyze({ list_id: 2733333333, price: [1000] })], first.seen, NOW);
  const [payload] = c.buildDiscordMessages(notify, 'alerts', {}, SETTINGS);
  assert.match(payload.content, /Baisse de prix/);
  assert.match(payload.embeds[0].description, /1\s100 € → 1\s000 €/u);
});

test('Discord : beaucoup d\'annonces respectent les limites (10 embeds, taille)', () => {
  const long = 'Très longue description '.repeat(40);
  const payloads = c.buildDiscordMessages(items(23, { body: long }), 'alerts', {}, SETTINGS);
  assert.ok(payloads.length >= 3);
  for (const payload of payloads) {
    assert.ok(payload.embeds.length <= 10);
    const size = payload.embeds.reduce((sum, e) => sum + e.title.length + e.description.length + e.footer.text.length, 0);
    assert.ok(size <= 6000, `taille ${size}`);
    assert.ok(payload.content.length <= 2000);
  }
  assert.equal(payloads.reduce((sum, p) => sum + p.embeds.length, 0), 23);
});

test('Discord : bilan de départ, vide ou chargé', () => {
  const [empty] = c.buildDiscordMessages([], 'summary-start', { read: 70 }, SETTINGS);
  assert.match(empty.content, /Bilan de départ/);
  assert.match(empty.content, /70 annonces lues/);
  assert.match(empty.content, /Aucune pour l'instant/);
  assert.deepEqual(empty.embeds, []);
  const full = c.buildDiscordMessages(items(15), 'summary-start', { read: 105 }, SETTINGS);
  assert.match(full[0].content, /15 annonces intéressantes/);
  assert.match(full[0].content, /Voici les 10 meilleures/);
  assert.match(full[0].content, /fiche anti-arnaque/);
  assert.equal(full.reduce((sum, p) => sum + p.embeds.length, 0), 10);
  const [catchup] = c.buildDiscordMessages(items(4), 'summary-catchup', {}, SETTINGS);
  assert.match(catchup.content, /surveillance était coupée/);
});

test('Discord : un titre piégé ne met pas en forme et ne mentionne personne', () => {
  const [payload] = c.buildDiscordMessages(items(1, { subject: '@everyone **RTX 3090** [lien](https://x.example)', location: { city_label: '*Paris*' } }), 'alerts', {}, SETTINGS);
  assert.ok(!payload.embeds[0].title.includes('**'));
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.match(payload.embeds[0].description, /\\\*Paris\\\*/);
});

test('notification de l\'ordinateur', () => {
  const single = c.buildDesktopNotification(items(1), 'alerts');
  assert.match(single.title, /^🔥 RTX 3090 à 900 € — Lyon 69003$/);
  assert.match(single.text, /Publiée il y a 2 h/);
  assert.match(single.url, /leboncoin\.fr/);
  const several = c.buildDesktopNotification(items(3), 'alerts');
  assert.match(several.title, /3 nouvelles 3090/);
  assert.equal(c.buildDesktopNotification([], 'alerts'), null);
  assert.match(c.buildDesktopNotification([], 'summary-start').title, /aucune 3090/);
  assert.match(c.buildDesktopNotification(items(2), 'summary-start').title, /2 3090 intéressantes/);
});

test('messages de service', () => {
  assert.match(c.buildServiceMessage('captcha').content, /captcha/);
  assert.match(c.buildServiceMessage('test').content, /bien relié/);
  assert.deepEqual(c.buildServiceMessage('resumed').allowed_mentions, { parse: [] });
});

test('liste du panneau : fusion, tri, oubli des annonces trop vieilles', () => {
  const fresh = [analyze({ list_id: 2744444444, price: [1100] }), analyze({ list_id: 2755555555, price: [950] })].map(c.toPanelResult);
  const previous = [
    { id: '2744444444', verdict: 'ok', title: 'ancienne version', price: 1180, publishedAt: NOW - DAY },
    { id: '2766666666', verdict: 'ok', title: 'trop vieille', price: 1000, publishedAt: NOW - 90 * DAY },
    { id: '2777777777', verdict: 'ignore', title: 'ignorée', price: 2000, publishedAt: NOW },
  ];
  const merged = c.mergePanelResults(previous, fresh, SETTINGS, NOW);
  assert.deepEqual(merged.map((r) => r.id), ['2755555555', '2744444444']);
  assert.equal(merged[1].price, 1100, 'la version la plus récente l\'emporte');
});
