/**
 * SXADV-6304 — calendario dei campi Data, Data/ora e Ora: prova end-to-end
 * indipendente (chi prova non e' chi implementa: qui c'e' il comportamento
 * PROMESSO dal ticket, non quello del codice).
 *
 * 6304.1  scelto il giorno con UN clic (o OK su Data/ora e Ora, o Oggi/Adesso)
 *         il fuoco torna nell'input del campo — non su <body>, non sul pannello —
 *         e un Tab porta al campo successivo della maschera.
 * 6304.2  col pannello aperto, il mouse sopra un giorno o un'ora NON cambia il
 *         testo dell'input (niente anteprima, niente classe
 *         ant-picker-input-placeholder, niente grigio); il valore scelto, dopo
 *         la scelta, ha il colore normale del testo.
 * Invariato (SXADV-5740): scrivere una data e uscire col Tab o col mouse la
 *         conferma.
 *
 * Rende il VERO client (Shell -> ViewRenderer -> DateControl/TimestampControl/
 * TimeControl) dal dev server Vite, contro un server simulato con page.route:
 * nessun DB, nessun Tomcat. Stesso impianto di e2e/sxadv5740-date.e2e.mjs.
 * Ogni clic e passaggio del mouse e' VERO (page.mouse / locator.click/hover):
 * il fuoco nativo cambia solo cosi'.
 *
 * Uso:
 *   node e2e/sxadv6304-picker.e2e.mjs [--only <sottostringa>] [--headed] [--list]
 *   BASE=http://localhost:5174/entrasp/app/  (default)
 *   PLAYWRIGHT_DIR=<cartella node_modules con playwright>
 * Esce con codice 1 se almeno un controllo fallisce.
 */
import { createRequire } from 'node:module';

const require = createRequire(
  (process.env.PLAYWRIGHT_DIR || '/home/luca/.npm/_npx/7f4967a1621aa3dc/node_modules').replace(/\/?$/, '/'),
);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://localhost:5174/entrasp/app/';
const argv = process.argv.slice(2);
const ONLY = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
const HEADED = argv.includes('--headed');
const LIST_ONLY = argv.includes('--list');

// ─────────────────────────────────────────────────────────────────── esiti
const FAILED = [];
let nPass = 0;
let current = '';
function check(what, ok, why = '') {
  if (ok) {
    nPass += 1;
    console.log(`  PASS ${what}`);
  } else {
    FAILED.push(`${current} · ${what}${why ? ' — ' + why : ''}`);
    console.log(`  FAIL ${what}${why ? ': ' + why : ''}`);
  }
  return ok;
}
const info = (t) => console.log(`  ..   ${t}`);
const eq = (what, got, want) =>
  check(what, JSON.stringify(got) === JSON.stringify(want),
    `atteso ${JSON.stringify(want)}, ottenuto ${JSON.stringify(got)}`);

async function attendi(cond, ms = 5000, passo = 50) {
  const fine = Date.now() + ms;
  for (;;) {
    if (await cond()) return true;
    if (Date.now() > fine) return false;
    await new Promise((r) => setTimeout(r, passo));
  }
}

const p2 = (n) => String(n).padStart(2, '0');
const oggi = () => {
  const d = new Date();
  return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
};
/** Un giorno del mese mostrato diverso dal 5 (valore iniziale) e da oggi. */
const GIORNO = 20;
const GIORNO_HOVER = 22;

// ───────────────────────────────────────────────────────── la maschera finta
const SID = 'S1';
const VS = `${SID}-0`;
const wire = (n) => `${n}.${VS}`;

/** In ordine di tabulazione: [nome, tipo, format Java, valore iniziale, reload].
 *  Dopo ciascuno c'e' un campo di testo `dopo_<nome>`. */
const CAMPI = [
  ['data', 'date', 'dd/MM/yyyy', '05/08/2026', false],
  ['ts', 'timestamp', 'dd/MM/yyyy HH:mm', '05/08/2026 10:30', false],
  ['ora', 'time', undefined, '09:00', false],
  // Come "Data doc" in fattura: la scelta fa partire un Post di reload.
  ['dataR', 'date', 'dd/MM/yyyy', '05/08/2026', true],
];

const idOf = (n) => `id_${n}`;
const dopoDi = (n) => `dopo_${n}`;
const INIZIO = 'inizio';

function testo(name, value) {
  return { type: 'text', name: wire(name), id: idOf(name), editable: true, size: 12, value: value ?? '' };
}
function riga(i, prompt, control) {
  return { id: `r${i}`, cells: [{ elementType: 0, prompt }, { elementType: 1, control }] };
}
function detailUi(stato) {
  const rows = [];
  let i = 0;
  // Un campo di testo in testa: il fuoco iniziale della pagina (SXADV-5803) va
  // li', non dentro un campo data.
  rows.push(riga(i++, 'Inizio:', testo(INIZIO, stato[INIZIO])));
  for (const [n, tipo, format, , reload] of CAMPI) {
    const c = { type: tipo, name: wire(n), id: idOf(n), editable: true, size: 10, value: stato[n] ?? null };
    if (format) c.format = format;
    if (reload) { c.reload = 'true'; c.command = 'Post'; c.navpath = VS; }
    rows.push(riga(i++, `${n}:`, c));
    rows.push(riga(i++, `Dopo ${n}:`, testo(dopoDi(n), stato[dopoDi(n)])));
  }
  return { pageType: 2, viewName: 'sxadv6304Detail', title: 'Prova picker', path: VS, breadcrumbs: 'Prova picker', rows };
}
const TOOLBAR = [{ id: 'tb-salva', text: 'Salva', handler: 'Save', disabled: false }];
const jsonBody = (obj) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(obj) });

function leggiParametri(req) {
  const raw = req.method() === 'POST' ? (req.postData() || '') : new URL(req.url()).search.slice(1);
  const out = {};
  for (const [k, v] of new URLSearchParams(raw).entries()) out[k] = out[k] === undefined ? v : [].concat(out[k], v);
  return out;
}

// ───────────────────────────────────────────────────────────── banco di prova
const APERTO = '.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)';
/** Fughe: richieste sotto /entrasp/ che non sono ne' il client ne' il controller. */
const FUGHE = [];

async function apriApp(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1200 } });
  const page = await ctx.newPage();
  const errori = [];
  page.on('pageerror', (e) => errori.push(String(e)));

  const stato = { [INIZIO]: '' };
  for (const [n, , , v] of CAMPI) stato[n] = v;
  const chiamate = [];

  await page.route('**/entrasp/controller2**', async (route) => {
    const p = leggiParametri(route.request());
    if (p.action === 'GetConfig') return route.fulfill(jsonBody({ loggedIn: true }));
    if (p.action === 'JSONMenu') {
      return route.fulfill(jsonBody({
        loginfo: { login: '44AMM', profile: 'Amministratore', customerKey: '02409720', changePassword: false, copyright: 'Sixtema Spa' },
        children: [{ id: 'menu.x', text: 'Prove', children: [] }],
        panels: [{ id: SID, title: 'Prova picker' }],
        sessionLimit: 0,
      }));
    }
    return route.fulfill(jsonBody({}));
  });

  await page.route('**/entrasp/controller**', async (route) => {
    const req = route.request();
    if (/controller2/.test(req.url())) return route.fallback();
    const p = leggiParametri(req);
    chiamate.push({ t: Date.now(), ...p });
    for (const [n] of CAMPI) if (p[wire(n)] !== undefined) stato[n] = p[wire(n)] === '' ? null : p[wire(n)];
    return route.fulfill(jsonBody({ ui: detailUi(stato), toolbar: TOOLBAR, uiData: {} }));
  });

  // Ultima registrata = prima a vedere la richiesta (Playwright le prova in
  // ordine inverso): lascia passare il client e il controller simulato, conta
  // tutto il resto come fuga verso un server che qui non c'e'.
  await page.route('**/entrasp/**', async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname.startsWith('/entrasp/app/')) return route.fallback();
    if (/^\/entrasp\/controller2?$/.test(u.pathname)) return route.fallback();
    // Statici del server (loghi, plugin dei controlli entrasp): la Shell li chiede
    // a ogni apertura. Si rispondono qui con un 404 senza toccare la rete; non
    // sono chiamate al server applicativo e non contano come fughe.
    if (/^\/entrasp\/(images|app-plugins)\//.test(u.pathname)) return route.fulfill({ status: 404, body: '' });
    FUGHE.push(`${current} :: ${route.request().method()} ${u.pathname}${u.search}`);
    return route.fulfill({ status: 404, body: '' });
  });

  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  const pronto = await attendi(async () => (await page.locator(`#${idOf('data')}`).count()) > 0, 30000);
  if (!pronto) {
    const testoPagina = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
    await ctx.close();
    throw new Error(`la maschera finta non si e' resa: richieste ${chiamate.length}, errori ${JSON.stringify(errori).slice(0, 200)}, pagina "${testoPagina}"`);
  }
  // Il fuoco iniziale (SXADV-5803) arriva in differita: si aspetta che sia arrivato.
  await attendi(async () => (await page.evaluate(() => document.activeElement?.id || '')) === idOf(INIZIO), 3000);
  await page.waitForTimeout(400);
  const base = chiamate.length;

  const t = {
    page, ctx, errori, chiamate, stato,
    dopoApertura: () => chiamate.slice(base),
    input: (n) => page.locator(`#${idOf(n)}`),
    async valore(n) { return page.locator(`#${idOf(n)}`).inputValue(); },
    async calendarioAperto() {
      const l = page.locator(APERTO);
      const c = await l.count();
      for (let i = 0; i < c; i++) if (await l.nth(i).isVisible()) return true;
      return false;
    },
    async chiusoEntro(ms = 1500) { return attendi(async () => !(await t.calendarioAperto()), ms); },
    /** id dell'elemento col fuoco; altrimenti tag + classi (es. BODY, o una cella del pannello). */
    async fuocoSu() {
      return page.evaluate(() => {
        const a = document.activeElement;
        if (!a) return null;
        if (a.id) return a.id;
        return `${a.tagName}${a.className && typeof a.className === 'string' ? '.' + a.className.trim().split(/\s+/).join('.') : ''}`;
      });
    },
    /** Testo, classi e colore dell'input del campo e del suo involucro antd. */
    async aspetto(n) {
      return page.evaluate((id) => {
        const el = document.getElementById(id);
        const wrap = el && el.closest('.ant-picker-input');
        return {
          value: el ? el.value : null,
          inputCls: el ? el.className : null,
          wrapCls: wrap ? wrap.className : null,
          color: el ? getComputedStyle(el).color : null,
        };
      }, idOf(n));
    },
    /** Apre il pannello col clic nel testo del campo (gesto dell'utente, C2 di 5740). */
    async apri(n) {
      await t.input(n).click();
      await page.waitForTimeout(300);
      return t.calendarioAperto();
    },
    dropdown() { return page.locator(APERTO).last(); },
    cellaGiorno(gg) {
      return t.dropdown().locator('td.ant-picker-cell-in-view').filter({ hasText: new RegExp(`^${gg}$`) }).first();
    },
    /** Cella `testo` della colonna `col` (0 = ore, 1 = minuti) del pannello ora. */
    cellaOra(col, testoCella) {
      return t.dropdown().locator('.ant-picker-time-panel-column').nth(col)
        .locator('li.ant-picker-time-panel-cell').filter({ hasText: new RegExp(`^${testoCella}$`) }).first();
    },
    /** Clic come lo fa una persona: il mouse arriva sull'elemento, ci resta un
     *  attimo (quanto basta perche' antd reagisca al passaggio), poi preme e
     *  rilascia. Un locator.click preme nello stesso istante in cui arriva e
     *  non da' il tempo all'anteprima di comparire: il difetto di 6304.1 nasce
     *  proprio da quell'anteprima letta dal blur del mousedown. */
    async clicUmano(loc, sosta = 350) {
      await loc.scrollIntoViewIfNeeded();
      const box = await loc.boundingBox();
      if (!box) throw new Error('elemento da cliccare non visibile');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
      await page.waitForTimeout(sosta);
      await page.mouse.down();
      await page.waitForTimeout(60);
      await page.mouse.up();
    },
    bottoneOk() { return t.dropdown().locator('.ant-picker-ok button').first(); },
    bottoneOggi() { return t.dropdown().locator('.ant-picker-now-btn, .ant-picker-today-btn').first(); },
    async salva() {
      const prima = chiamate.length;
      await page.locator('button').filter({ hasText: 'Salva' }).first().click();
      await attendi(() => chiamate.length > prima, 5000);
      await page.waitForTimeout(200);
      return chiamate.filter((c) => c.action === 'Save').at(-1);
    },
    posts() { return t.dopoApertura().filter((c) => c.action === 'Post'); },
  };
  return t;
}

const meseIniziale = '08/2026'; // il valore iniziale e' 05/08/2026: il calendario apre su agosto 2026
const meseCorrente = () => { const d = new Date(); return `${p2(d.getMonth() + 1)}/${d.getFullYear()}`; };
const adesso = () => { const d = new Date(); return { hh: d.getHours(), mm: d.getMinutes() }; };
/** "HH:mm" vicino ad adesso (tolleranza 2 minuti, per il passaggio del minuto). */
function oraVicinaAdesso(s) {
  const m = /(\d\d):(\d\d)$/.exec(s || '');
  if (!m) return false;
  const { hh, mm } = adesso();
  const diff = Math.abs((+m[1] * 60 + +m[2]) - (hh * 60 + mm));
  return diff <= 2 || diff >= 24 * 60 - 2;
}

/** Dopo la scelta: pannello chiuso, fuoco nell'input, poi un Tab va al campo dopo. */
async function fuocoETab(t, n) {
  check('dopo la scelta il pannello si chiude', await t.chiusoEntro());
  await t.page.waitForTimeout(200);
  const f = await t.fuocoSu();
  eq('dopo la scelta il fuoco e\' nell\'input del campo (non su BODY ne\' sul pannello)', f, idOf(n));
  await t.page.keyboard.press('Tab');
  await t.page.waitForTimeout(400);
  eq('UN Tab porta al campo successivo della maschera', await t.fuocoSu(), idOf(dopoDi(n)));
}

// ─────────────────────────────────────────────────────────────────── le prove
const PROVE = [];
const prova = (nome, fn) => PROVE.push([nome, fn]);

// ---------- 6304.1 Data: un clic sul giorno
for (const n of ['data', 'dataR']) {
  prova(`6304.1 Data${n === 'dataR' ? ' con reload' : ''} (${n}): clic nel campo, UN clic sul ${GIORNO}: fuoco sull'input, Tab al campo dopo`, async (b) => {
    const t = await apriApp(b);
    check('il clic nel testo apre il calendario', await t.apri(n));
    await t.clicUmano(t.cellaGiorno(GIORNO));
    await t.page.waitForTimeout(400);
    eq('il campo mostra il giorno scelto', await t.valore(n), `${GIORNO}/${meseIniziale}`);
    await fuocoETab(t, n);
    eq('dopo il Tab il campo mostra ancora il giorno scelto', await t.valore(n), `${GIORNO}/${meseIniziale}`);
    if (n === 'dataR') {
      await attendi(() => t.posts().length > 0, 3000);
      eq('il reload porta il giorno scelto, una volta', t.posts().map((c) => c[wire(n)]), [`${GIORNO}/${meseIniziale}`]);
    } else {
      const s = await t.salva();
      eq('Salva manda il giorno scelto', s && s[wire(n)], `${GIORNO}/${meseIniziale}`);
    }
    await t.ctx.close();
  });
}

prova('6304.1 Data: clic nel campo, poi "Oggi": fuoco sull\'input, Tab al campo dopo', async (b) => {
  const n = 'data';
  const t = await apriApp(b);
  check('il clic nel testo apre il calendario', await t.apri(n));
  const btn = t.bottoneOggi();
  check('c\'e\' il bottone Oggi', (await btn.count()) > 0 && (await btn.isVisible()));
  await t.clicUmano(btn);
  await t.page.waitForTimeout(400);
  eq('il campo mostra oggi', await t.valore(n), oggi());
  await fuocoETab(t, n);
  await t.ctx.close();
});

// ---------- 6304.1 Data/ora: giorno + OK, e "Adesso"
prova(`6304.1 Data/ora (ts): clic nel campo, giorno ${GIORNO}, OK: fuoco sull'input, Tab al campo dopo`, async (b) => {
  const n = 'ts';
  const t = await apriApp(b);
  check('il clic nel testo apre il calendario', await t.apri(n));
  await t.clicUmano(t.cellaGiorno(GIORNO));
  await t.page.waitForTimeout(200);
  const ok = t.bottoneOk();
  check('c\'e\' il bottone OK', (await ok.count()) > 0 && (await ok.isVisible()));
  await t.clicUmano(ok);
  await t.page.waitForTimeout(400);
  eq('il campo mostra il giorno scelto con l\'ora di prima', await t.valore(n), `${GIORNO}/${meseIniziale} 10:30`);
  await fuocoETab(t, n);
  const s = await t.salva();
  eq('Salva manda il valore scelto', s && s[wire(n)], `${GIORNO}/${meseIniziale} 10:30`);
  await t.ctx.close();
});

prova('6304.1 Data/ora (ts): clic nel campo, "Adesso": fuoco sull\'input, Tab al campo dopo', async (b) => {
  const n = 'ts';
  const t = await apriApp(b);
  check('il clic nel testo apre il calendario', await t.apri(n));
  const btn = t.bottoneOggi();
  check('c\'e\' il bottone Adesso', (await btn.count()) > 0 && (await btn.isVisible()));
  await t.clicUmano(btn);
  await t.page.waitForTimeout(400);
  const v = await t.valore(n);
  check('il campo mostra oggi con l\'ora di adesso', v.startsWith(oggi() + ' ') && oraVicinaAdesso(v), JSON.stringify(v));
  await fuocoETab(t, n);
  await t.ctx.close();
});

// ---------- 6304.1 Ora: ora + OK, e "Adesso"
prova('6304.1 Ora (ora): clic nel campo, ore 14, OK: fuoco sull\'input, Tab al campo dopo', async (b) => {
  const n = 'ora';
  const t = await apriApp(b);
  check('il clic nel testo apre il pannello', await t.apri(n));
  await t.clicUmano(t.cellaOra(0, '14'));
  await t.page.waitForTimeout(200);
  const ok = t.bottoneOk();
  check('c\'e\' il bottone OK', (await ok.count()) > 0 && (await ok.isVisible()));
  await t.clicUmano(ok);
  await t.page.waitForTimeout(400);
  eq('il campo mostra 14:00', await t.valore(n), '14:00');
  await fuocoETab(t, n);
  const s = await t.salva();
  eq('Salva manda 14:00', s && s[wire(n)], '14:00');
  await t.ctx.close();
});

prova('6304.1 Ora (ora): clic nel campo, "Adesso": fuoco sull\'input, Tab al campo dopo', async (b) => {
  const n = 'ora';
  const t = await apriApp(b);
  check('il clic nel testo apre il pannello', await t.apri(n));
  const btn = t.bottoneOggi();
  check('c\'e\' il bottone Adesso', (await btn.count()) > 0 && (await btn.isVisible()));
  await t.clicUmano(btn);
  await t.page.waitForTimeout(400);
  const v = await t.valore(n);
  check('il campo mostra l\'ora di adesso', oraVicinaAdesso(v), JSON.stringify(v));
  await fuocoETab(t, n);
  await t.ctx.close();
});

// ---------- 6304.2 niente anteprima al passaggio del mouse
function senzaAnteprima(prefisso, a, testoAtteso) {
  eq(`${prefisso}: il testo dell'input non cambia`, a.value, testoAtteso);
  check(`${prefisso}: niente classe ant-picker-input-placeholder`,
    !/ant-picker-input-placeholder/.test(`${a.wrapCls} ${a.inputCls}`), `classi: "${a.wrapCls}" / "${a.inputCls}"`);
}

prova(`6304.2 Data: mouse sul giorno ${GIORNO} (fermo), poi clic: niente anteprima, poi colore normale`, async (b) => {
  const n = 'data';
  const t = await apriApp(b);
  const prima = await t.aspetto(n);
  check('il clic nel testo apre il calendario', await t.apri(n));
  await t.cellaGiorno(GIORNO).hover();
  await t.page.waitForTimeout(500);
  senzaAnteprima(`mouse fermo sul ${GIORNO}`, await t.aspetto(n), '05/08/2026');
  await t.cellaGiorno(GIORNO_HOVER).hover();
  await t.page.waitForTimeout(300);
  senzaAnteprima(`mouse passato sul ${GIORNO_HOVER}`, await t.aspetto(n), '05/08/2026');
  await t.cellaGiorno(GIORNO).click({ timeout: 3000 });
  await t.chiusoEntro();
  await t.page.waitForTimeout(300);
  const dopo = await t.aspetto(n);
  eq('dopo la scelta il campo mostra il giorno scelto', dopo.value, `${GIORNO}/${meseIniziale}`);
  check('dopo la scelta niente classe placeholder', !/ant-picker-input-placeholder/.test(`${dopo.wrapCls} ${dopo.inputCls}`), `classi: "${dopo.wrapCls}"`);
  eq('dopo la scelta il colore del testo e\' quello normale (come prima di aprire)', dopo.color, prima.color);
  await t.ctx.close();
});

prova('6304.2 Data: riapro dopo una scelta: il mouse sui giorni non tocca il valore scelto', async (b) => {
  const n = 'data';
  const t = await apriApp(b);
  check('il clic nel testo apre il calendario', await t.apri(n));
  await t.cellaGiorno(GIORNO).click({ timeout: 3000 });
  await t.chiusoEntro();
  await t.page.waitForTimeout(300);
  // Riapre col clic nel testo, col fuoco gia' nel campo: deve bastare il clic.
  await t.input(n).click();
  await t.page.waitForTimeout(300);
  if (!check('un clic nel testo riapre il calendario', await t.calendarioAperto())) { await t.ctx.close(); return; }
  await t.cellaGiorno(GIORNO_HOVER).hover();
  await t.page.waitForTimeout(500);
  senzaAnteprima(`mouse fermo sul ${GIORNO_HOVER}`, await t.aspetto(n), `${GIORNO}/${meseIniziale}`);
  await t.page.keyboard.press('Escape');
  await t.chiusoEntro();
  eq('Esc lascia il valore scelto', await t.valore(n), `${GIORNO}/${meseIniziale}`);
  await t.ctx.close();
});

prova(`6304.2 Data/ora: mouse su un giorno e su un'ora non cambia il testo; dopo OK colore normale`, async (b) => {
  const n = 'ts';
  const t = await apriApp(b);
  const prima = await t.aspetto(n);
  check('il clic nel testo apre il calendario', await t.apri(n));
  await t.cellaGiorno(GIORNO_HOVER).hover();
  await t.page.waitForTimeout(500);
  senzaAnteprima(`mouse fermo sul giorno ${GIORNO_HOVER}`, await t.aspetto(n), '05/08/2026 10:30');
  await t.cellaOra(0, '15').hover();
  await t.page.waitForTimeout(500);
  senzaAnteprima('mouse fermo sulle ore 15', await t.aspetto(n), '05/08/2026 10:30');
  // Scelto il giorno (clic), il mouse che poi passa su un altro giorno non
  // deve cambiare il testo rispetto a quello che c'e' dopo il clic.
  await t.cellaGiorno(GIORNO).click({ timeout: 3000 });
  await t.page.waitForTimeout(300);
  const dopoClic = (await t.aspetto(n)).value;
  info(`dopo il clic sul ${GIORNO} (prima di OK) l'input mostra ${JSON.stringify(dopoClic)}`);
  await t.cellaGiorno(GIORNO_HOVER).hover();
  await t.page.waitForTimeout(500);
  senzaAnteprima(`dopo il clic, mouse fermo sul ${GIORNO_HOVER}`, await t.aspetto(n), dopoClic);
  await t.bottoneOk().click({ timeout: 3000 });
  await t.chiusoEntro();
  await t.page.waitForTimeout(300);
  const dopo = await t.aspetto(n);
  eq('dopo OK il campo mostra il valore scelto', dopo.value, `${GIORNO}/${meseIniziale} 10:30`);
  check('dopo OK niente classe placeholder', !/ant-picker-input-placeholder/.test(`${dopo.wrapCls} ${dopo.inputCls}`), `classi: "${dopo.wrapCls}"`);
  eq('dopo OK il colore del testo e\' quello normale', dopo.color, prima.color);
  await t.ctx.close();
});

prova('6304.2 Ora: mouse su un\'ora e su un minuto non cambia il testo; dopo OK colore normale', async (b) => {
  const n = 'ora';
  const t = await apriApp(b);
  const prima = await t.aspetto(n);
  check('il clic nel testo apre il pannello', await t.apri(n));
  await t.cellaOra(0, '14').hover();
  await t.page.waitForTimeout(500);
  senzaAnteprima('mouse fermo sulle ore 14', await t.aspetto(n), '09:00');
  await t.cellaOra(1, '30').hover();
  await t.page.waitForTimeout(500);
  senzaAnteprima('mouse fermo sui minuti 30', await t.aspetto(n), '09:00');
  await t.cellaOra(0, '14').click({ timeout: 3000 });
  await t.page.waitForTimeout(200);
  await t.bottoneOk().click({ timeout: 3000 });
  await t.chiusoEntro();
  await t.page.waitForTimeout(300);
  const dopo = await t.aspetto(n);
  eq('dopo OK il campo mostra 14:00', dopo.value, '14:00');
  check('dopo OK niente classe placeholder', !/ant-picker-input-placeholder/.test(`${dopo.wrapCls} ${dopo.inputCls}`), `classi: "${dopo.wrapCls}"`);
  eq('dopo OK il colore del testo e\' quello normale', dopo.color, prima.color);
  await t.ctx.close();
});

// ---------- 6304.3 pannello aperto, clic di nuovo nel testo o scrittura a mano, poi OK/giorno
/** Clic VERO nel testo dell'input (lo stesso gesto di clicUmano, sull'input). */
async function clicNelTesto(t, n) { await t.clicUmano(t.input(n), 150); await t.page.waitForTimeout(300); }

/** Scrive a mano nell'input col pannello aperto. Se scrivere chiude il pannello
 *  (5740 C2), lo riapre con un clic nel testo, senza uscire dal campo. */
async function scriviNelCampo(t, n, testoDaScrivere) {
  await t.page.keyboard.press('Control+A');
  await t.page.keyboard.type(testoDaScrivere, { delay: 30 });
  await t.page.waitForTimeout(300);
  eq('mentre scrivo il fuoco resta nell\'input', await t.fuocoSu(), idOf(n));
  if (!(await t.calendarioAperto())) {
    info('scrivere ha chiuso il pannello (come 5740 C2): lo riapro con un clic nel testo');
    await clicNelTesto(t, n);
  }
  eq('dopo la riapertura l\'input contiene ancora quanto scritto', await t.valore(n), testoDaScrivere);
  return check('il pannello e\' aperto', await t.calendarioAperto());
}

prova(`6304.3a Data/ora (ts): clic, giorno ${GIORNO}, clic di nuovo nel testo, OK: fuoco sull'input, Tab dopo, Salva manda ${GIORNO}/08/2026 10:30`, async (b) => {
  const n = 'ts';
  const t = await apriApp(b);
  check('il clic nel testo apre il calendario', await t.apri(n));
  await t.clicUmano(t.cellaGiorno(GIORNO));
  await t.page.waitForTimeout(300);
  await clicNelTesto(t, n);
  check('dopo il clic nel testo il pannello e\' ancora aperto', await t.calendarioAperto());
  info(`dopo il clic nel testo l'input mostra ${JSON.stringify(await t.valore(n))}`);
  const ok = t.bottoneOk();
  check('c\'e\' il bottone OK', (await ok.count()) > 0 && (await ok.isVisible()));
  await t.clicUmano(ok);
  await t.page.waitForTimeout(400);
  eq('il campo mostra il giorno scelto con l\'ora di prima', await t.valore(n), `${GIORNO}/${meseIniziale} 10:30`);
  await fuocoETab(t, n);
  const s = await t.salva();
  eq('Salva manda il valore scelto', s && s[wire(n)], `${GIORNO}/${meseIniziale} 10:30`);
  await t.ctx.close();
});

prova('6304.3b Ora (ora): clic, ore 14, clic di nuovo nel testo, OK: fuoco sull\'input, Tab dopo, 14:00', async (b) => {
  const n = 'ora';
  const t = await apriApp(b);
  check('il clic nel testo apre il pannello', await t.apri(n));
  await t.clicUmano(t.cellaOra(0, '14'));
  await t.page.waitForTimeout(300);
  await clicNelTesto(t, n);
  check('dopo il clic nel testo il pannello e\' ancora aperto', await t.calendarioAperto());
  info(`dopo il clic nel testo l'input mostra ${JSON.stringify(await t.valore(n))}`);
  const ok = t.bottoneOk();
  check('c\'e\' il bottone OK', (await ok.count()) > 0 && (await ok.isVisible()));
  await t.clicUmano(ok);
  await t.page.waitForTimeout(400);
  eq('il campo mostra 14:00', await t.valore(n), '14:00');
  await fuocoETab(t, n);
  const s = await t.salva();
  eq('Salva manda 14:00', s && s[wire(n)], '14:00');
  await t.ctx.close();
});

prova('6304.3c Data/ora (ts): col pannello aperto scrivo 21/08/2026 11:15 e clicco OK: vale lo scritto, fuoco sull\'input, Salva lo manda', async (b) => {
  const n = 'ts';
  const scritto = '21/08/2026 11:15';
  const t = await apriApp(b);
  check('il clic nel testo apre il calendario', await t.apri(n));
  if (!(await scriviNelCampo(t, n, scritto))) { await t.ctx.close(); return; }
  const ok = t.bottoneOk();
  check('c\'e\' il bottone OK', (await ok.count()) > 0 && (await ok.isVisible()));
  await t.clicUmano(ok);
  await t.page.waitForTimeout(400);
  eq('il campo mostra il valore scritto', await t.valore(n), scritto);
  await fuocoETab(t, n);
  eq('dopo il Tab il campo mostra ancora il valore scritto', await t.valore(n), scritto);
  const s = await t.salva();
  eq('Salva manda il valore scritto', s && s[wire(n)], scritto);
  await t.ctx.close();
});

prova('6304.3d Data (data): scrivo 21/08/2026 e, senza uscire, clicco il giorno 25: vale 25/08/2026', async (b) => {
  const n = 'data';
  const t = await apriApp(b);
  check('il clic nel testo apre il calendario', await t.apri(n));
  if (!(await scriviNelCampo(t, n, '21/08/2026'))) { await t.ctx.close(); return; }
  await t.clicUmano(t.cellaGiorno(25));
  await t.page.waitForTimeout(400);
  eq('il campo mostra 25/08/2026', await t.valore(n), '25/08/2026');
  await fuocoETab(t, n);
  eq('dopo il Tab il campo mostra ancora 25/08/2026', await t.valore(n), '25/08/2026');
  const s = await t.salva();
  eq('Salva manda 25/08/2026', s && s[wire(n)], '25/08/2026');
  await t.ctx.close();
});

prova('6304.3e Ora (ora): col pannello aperto scrivo 1115 e clicco OK: 11:15', async (b) => {
  const n = 'ora';
  const t = await apriApp(b);
  check('il clic nel testo apre il pannello', await t.apri(n));
  if (!(await scriviNelCampo(t, n, '1115'))) { await t.ctx.close(); return; }
  const ok = t.bottoneOk();
  check('c\'e\' il bottone OK', (await ok.count()) > 0 && (await ok.isVisible()));
  await t.clicUmano(ok);
  await t.page.waitForTimeout(400);
  eq('il campo mostra 11:15', await t.valore(n), '11:15');
  await fuocoETab(t, n);
  eq('dopo il Tab il campo mostra ancora 11:15', await t.valore(n), '11:15');
  const s = await t.salva();
  eq('Salva manda 11:15', s && s[wire(n)], '11:15');
  await t.ctx.close();
});

// ---------- 6304.4 riscegliere il valore che il campo ha gia', OK senza cambiare, frecce del mese, niente furti
/** Pannello chiuso, fuoco nell'input, Tab al campo dopo, valore e Salva invariati. */
async function invariatoConFuoco(t, n, iniziale) {
  await fuocoETab(t, n);
  eq('il valore e\' invariato', await t.valore(n), iniziale);
  const s = await t.salva();
  eq('Salva manda il valore di partenza', s && s[wire(n)], iniziale);
}

prova('6304.4a Data: clic sul giorno che il campo ha gia\' (05): pannello chiuso, fuoco sull\'input, Tab dopo, valore invariato', async (b) => {
  const n = 'data';
  const t = await apriApp(b);
  check('il clic nel testo apre il calendario', await t.apri(n));
  await t.clicUmano(t.cellaGiorno(5));
  await t.page.waitForTimeout(400);
  await invariatoConFuoco(t, n, '05/08/2026');
  await t.ctx.close();
});

prova('6304.4b Data/ora: apro e premo OK senza cambiare niente: pannello chiuso, fuoco sull\'input, Tab dopo, valore invariato', async (b) => {
  const n = 'ts';
  const t = await apriApp(b);
  check('il clic nel testo apre il calendario', await t.apri(n));
  const ok = t.bottoneOk();
  check('c\'e\' il bottone OK', (await ok.count()) > 0 && (await ok.isVisible()));
  await t.clicUmano(ok);
  await t.page.waitForTimeout(400);
  await invariatoConFuoco(t, n, '05/08/2026 10:30');
  await t.ctx.close();
});

prova('6304.4c Data/ora: clic sul giorno 5 (gia\' il valore) e OK: pannello chiuso, fuoco sull\'input, Tab dopo, valore invariato', async (b) => {
  const n = 'ts';
  const t = await apriApp(b);
  check('il clic nel testo apre il calendario', await t.apri(n));
  await t.clicUmano(t.cellaGiorno(5));
  await t.page.waitForTimeout(300);
  const ok = t.bottoneOk();
  check('c\'e\' il bottone OK', (await ok.count()) > 0 && (await ok.isVisible()));
  await t.clicUmano(ok);
  await t.page.waitForTimeout(400);
  await invariatoConFuoco(t, n, '05/08/2026 10:30');
  await t.ctx.close();
});

prova('6304.4d Ora: apro e premo OK senza cambiare niente: pannello chiuso, fuoco sull\'input, Tab dopo, valore invariato', async (b) => {
  const n = 'ora';
  const t = await apriApp(b);
  check('il clic nel testo apre il pannello', await t.apri(n));
  const ok = t.bottoneOk();
  check('c\'e\' il bottone OK', (await ok.count()) > 0 && (await ok.isVisible()));
  await t.clicUmano(ok);
  await t.page.waitForTimeout(400);
  await invariatoConFuoco(t, n, '09:00');
  await t.ctx.close();
});

prova('6304.4e Data: apro, clic sulla freccia del mese, Escape: fuoco sull\'input, valore invariato', async (b) => {
  const n = 'data';
  const t = await apriApp(b);
  check('il clic nel testo apre il calendario', await t.apri(n));
  const freccia = t.dropdown().locator('.ant-picker-header-next-btn').first();
  check('c\'e\' la freccia del mese successivo', (await freccia.count()) > 0 && (await freccia.isVisible()));
  await t.clicUmano(freccia);
  await t.page.waitForTimeout(300);
  check('dopo la freccia il calendario e\' ancora aperto', await t.calendarioAperto());
  info(`dopo la freccia il fuoco e' su ${await t.fuocoSu()}`);
  await t.page.keyboard.press('Escape');
  check('Esc chiude il calendario', await t.chiusoEntro());
  await t.page.waitForTimeout(200);
  eq('dopo Esc il fuoco e\' nell\'input del campo', await t.fuocoSu(), idOf(n));
  eq('il valore e\' invariato', await t.valore(n), '05/08/2026');
  await t.page.keyboard.press('Tab');
  await t.page.waitForTimeout(400);
  eq('UN Tab porta al campo successivo della maschera', await t.fuocoSu(), idOf(dopoDi(n)));
  await t.ctx.close();
});

// Solo campi che il calendario aperto NON copre: un campo sotto il pannello
// non si puo' cliccare (il clic va al pannello, per l'utente come per la prova).
// Il calendario si apre sotto il campo e copre i campi sotto: si clicca sopra.
for (const [n, altro] of [['data', INIZIO], ['dataR', dopoDi('data')], ['dataR', dopoDi('ts')], ['dataR', dopoDi('ora')]]) {
  prova(`6304.4f Data (${n}) col pannello aperto, clic sul campo di testo ${altro}: il fuoco resta li' (niente furto)`, async (b) => {
    const t = await apriApp(b);
    check('il clic nel testo apre il calendario', await t.apri(n));
    const box = await t.input(altro).boundingBox();
    const sotto = await t.page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? (e.id || (e.tagName + '.' + String(e.className).trim().split(/\s+/).join('.'))) : null; },
      [box.x + box.width / 2, box.y + box.height / 2]);
    if (!check('(il campo da cliccare non e\' coperto dal calendario)', sotto === idOf(altro), `sotto il puntatore: ${sotto}`)) { await t.ctx.close(); return; }
    await t.clicUmano(t.input(altro));
    await t.page.waitForTimeout(300);
    eq('subito dopo il clic il fuoco e\' sul campo cliccato', await t.fuocoSu(), idOf(altro));
    await t.page.waitForTimeout(1000);
    eq('un secondo dopo il fuoco e\' ancora sul campo cliccato', await t.fuocoSu(), idOf(altro));
    check('il calendario e\' chiuso', await t.chiusoEntro());
    eq('il valore della data e\' invariato', await t.valore(n), '05/08/2026');
    await t.page.keyboard.type('xy', { delay: 30 });
    eq('quel che scrivo va nel campo cliccato', await t.valore(altro), 'xy');
    await t.ctx.close();
  });
}

// ---------- invariato (SXADV-5740): scrivere e uscire conferma
const SCRITTI = { data: '13/08/2026', ts: '14/08/2026 11:15', ora: '11:45', dataR: '13/08/2026' };
for (const n of ['data', 'ts', 'ora', 'dataR']) {
  for (const uscita of ['Tab', 'clic su un altro campo']) {
    prova(`5740 invariato (${n}): scrivo '${SCRITTI[n]}', esco con ${uscita}: il valore resta e arriva al server`, async (b) => {
      const t = await apriApp(b);
      // Entra da tastiera: dal campo prima (inizio o il "dopo" precedente) col Tab.
      const idx = CAMPI.findIndex((c) => c[0] === n);
      const precedente = idx === 0 ? INIZIO : dopoDi(CAMPI[idx - 1][0]);
      await t.page.locator(`#${idOf(precedente)}`).click();
      await t.page.keyboard.press('Tab');
      await t.page.waitForTimeout(150);
      eq('il fuoco e\' sul campo', await t.fuocoSu(), idOf(n));
      await t.page.keyboard.press('Control+A');
      await t.page.keyboard.type(SCRITTI[n], { delay: 30 });
      await t.page.waitForTimeout(200);
      if (uscita === 'Tab') {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(600);
        eq('UN Tab porta al campo successivo', await t.fuocoSu(), idOf(dopoDi(n)));
      } else {
        await t.page.locator(`#${idOf(INIZIO)}`).click();
        await t.page.waitForTimeout(600);
        eq('il fuoco resta sul campo cliccato', await t.fuocoSu(), idOf(INIZIO));
      }
      check('il pannello e\' chiuso', !(await t.calendarioAperto()));
      eq('il campo mostra il valore scritto', await t.valore(n), SCRITTI[n]);
      if (n === 'dataR') {
        await attendi(() => t.posts().length > 0, 3000);
        eq('UN Post di reload con il valore scritto', t.posts().map((c) => c[wire(n)]), [SCRITTI[n]]);
      } else {
        const s = await t.salva();
        eq('Salva manda il valore scritto', s && s[wire(n)], SCRITTI[n]);
      }
      await t.ctx.close();
    });
  }
}

// ─────────────────────────────────────────────────────────────────── esecuzione
if (LIST_ONLY) {
  for (const [nome] of PROVE) console.log(nome);
  process.exit(0);
}

const browser = await chromium.launch({ headless: !HEADED });
try {
  for (const [nome, fn] of PROVE) {
    if (ONLY && !nome.includes(ONLY)) continue;
    current = nome;
    console.log(`\n${nome}`);
    try {
      await fn(browser);
    } catch (e) {
      check('la prova arriva in fondo', false, String(e && e.message || e).split('\n')[0]);
    }
  }
} finally {
  await browser.close();
}

current = 'fughe';
console.log('\nfughe verso /entrasp/ fuori dal server simulato');
for (const f of FUGHE) info(f);
eq('nessuna richiesta sfuggita al server simulato', FUGHE.length, 0);

console.log(`\n${nPass} controlli passati, ${FAILED.length} falliti`);
for (const f of FAILED) console.log(`  FAIL ${f}`);
process.exit(FAILED.length ? 1 : 0);
