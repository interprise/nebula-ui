/**
 * SXADV-6300.2 — barra di scorrimento esterna sul dettaglio a sezioni impilate.
 *
 * Il difetto (Elena): sul Sottoconto 205.04.01 (testata + 5 liste incorporate,
 * nessun tab: Versioni, Riclass. per esercizio, Sottolivello sottoconti, Sedi con
 * visibilita' globale, Riclassificazioni) la pagina dovrebbe avere UNA sola area
 * che scorre testata e liste, con la toolbar della pagina («Salva») e la catenella
 * (.ant-breadcrumb) ferme in alto. C'e' invece una seconda barra verticale,
 * esterna: scorrendola (rotella oltre la fine dell'area interna, o trascinandola)
 * toolbar e catenella escono dalla vista.
 *
 * Il contratto, per ogni viewport (default 1366x768, 1536x710, 1920x950, 1280x600):
 *   1. l'area esterna (il .tab-content della scheda, quello che contiene la
 *      catenella) non ha escursione verticale: scrollHeight - clientHeight <= 1;
 *      e il documento (document.scrollingElement) non scorre in verticale.
 *   2. area interna (il piu' vicino antenato a scorrimento del titolo
 *      «Riclassificazioni») portata in fondo, poi rotella in giu' sopra l'ultima
 *      sezione e infine areaEsterna.scrollTop = 10000 forzato: catenella e
 *      «Salva» restano alla loro coordinata top (±1px) e visibili
 *      (elementFromPoint al centro li colpisce); areaEsterna.scrollTop resta 0.
 *   3. l'ultima sezione «Riclassificazioni» si raggiunge: con l'area interna in
 *      fondo il suo titolo sta dentro la finestra.
 * Controlli trasversali (punto 1 e toolbar/catenella ferme dopo lo scrollTop
 * forzato dell'area esterna):
 *   C Fattura Ft. ven. 29 del 23/10/2026 (dettaglio con tab);
 *   D Modelli fiscali > «Contabilita' Ordinaria» (una sola lista incorporata).
 *
 * Azienda 02409720 C.N.A. SERVIZI MODENA, sede 000 - PROVINCIALE, utente 44AMM.
 *
 * SOLA LETTURA sul DB: mai Salva, Conferma, Cancella, Nuovo, Annulla. Solo
 * navigazione, scorrimento ed Esc.
 *
 * Uso (da entrasp-ui/):
 *   node e2e/sxadv6300-2-barra-esterna.live.mjs [<link-monouso | host>] [--headed]
 *        [--only A|C|D] [--viewport 1366x768,1920x950]
 *   - host (default localhost): lo script genera da se' il link monouso;
 *   SHOTS=<cartella screenshot>  PLAYWRIGHT_DIR=<node_modules con playwright>
 * Esce con 1 se almeno una verifica fallisce, 2 se non riesce a entrare.
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, existsSync, readFileSync, openSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

function playwrightDir() {
  if (process.env.PLAYWRIGHT_DIR) return process.env.PLAYWRIGHT_DIR;
  const local = path.join(here, '../node_modules');
  if (existsSync(path.join(local, 'playwright'))) return local;
  const base = path.join(os.homedir(), '.npm/_npx');
  for (const d of existsSync(base) ? readdirSync(base) : []) {
    const nm = path.join(base, d, 'node_modules');
    if (existsSync(path.join(nm, 'playwright'))) return nm;
  }
  throw new Error('playwright non trovato: impostare PLAYWRIGHT_DIR');
}
const require = createRequire(playwrightDir().replace(/\/?$/, '/'));
const { chromium } = require('playwright');

const argv = process.argv.slice(2);
const HEADED = argv.includes('--headed');
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
const ONLY = opt('--only')?.toUpperCase() ?? null;
const VIEWPORTS = (opt('--viewport') || '1366x768,1536x710,1920x950,1280x600').split(',').map((s) => {
  const [w, h] = s.toLowerCase().split('x').map(Number);
  if (!w || !h) throw new Error(`viewport non valido: ${s}`);
  return { width: w, height: h };
});
const POS = argv.filter((a, i) => !a.startsWith('--') && !['--only', '--viewport'].includes(argv[i - 1]));
const TARGET = POS[0] || 'localhost';
const USER = process.env.USER_LOGIN || '44AMM';
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'sxadv6300-2');
const SEDE = '000 - PROVINCIALE';
mkdirSync(SHOTS, { recursive: true });

const ULTIMA = 'Riclassificazioni';

// ─────────────────────────────────────────────────────────────────── esiti
const FAILED = [];
let nPass = 0;
let current = '';
let page;
let shotN = 0;
async function check(what, ok, why = '') {
  if (ok) { nPass += 1; console.log(`  PASS ${what}`); return true; }
  let shot = '';
  try {
    shot = path.join(SHOTS, `fail-${++shotN}-${current.split(' ')[0]}.png`);
    await page.screenshot({ path: shot });
  } catch { shot = ''; }
  FAILED.push(`${current} · ${what}${why ? ' — ' + why : ''}${shot ? ' [' + shot + ']' : ''}`);
  console.log(`  FAIL ${what}${why ? ': ' + why : ''}${shot ? '  (screenshot ' + shot + ')' : ''}`);
  return false;
}
const info = (t) => console.log(`  ..   ${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const px = (n) => (n == null ? 'n/d' : Math.round(n * 10) / 10);

// ─────────────────────────────────────────────────────────────────── accesso

async function loginLink() {
  if (/^https?:\/\//.test(TARGET)) return TARGET;
  const host = TARGET;
  const out = path.join(SHOTS, 'login-session.out');
  // Niente pipe ne' timeout attorno a --login-session: output su file, processo staccato.
  const fd = openSync(out, 'w');
  spawn('setsid', ['entrasp-sql', '--ws', 'ui-new', '--login-session', USER, '--to', `http://${host}:9080/entrasp/app/`],
    { detached: true, stdio: ['ignore', fd, fd] }).unref();
  let m = null;
  for (let i = 0; i < 60 && !m; i++) {
    await sleep(500);
    m = (existsSync(out) ? readFileSync(out, 'utf8') : '').match(/http:\/\/localhost:(\d+)\/([0-9a-f]{32})/);
  }
  if (!m) throw new Error('login-session non riuscito (vedi ' + out + ')');
  if (host !== 'localhost') {
    const fwd = ['/home/luca/ui-new/entrasp-ui/.claude/skills/verify/inoltra.py', path.join(here, '../.claude/skills/verify/inoltra.py')]
      .find((p) => existsSync(p));
    if (!fwd) throw new Error('inoltra.py non trovato');
    spawn('setsid', ['python3', fwd, host, m[1]], { detached: true, stdio: 'ignore' }).unref();
    await sleep(700);
  }
  return `http://${host}:${m[1]}/${m[2]}`;
}

// ─────────────────────────────────────────────── richieste e risposte JSON

const LOG = [];
function track(p) {
  p.on('request', (q) => {
    const u = new URL(q.url());
    if (q.method() !== 'POST' || !/\/controller2?$/.test(u.pathname)) return;
    const body = new URLSearchParams(q.postData() || '');
    const e = { t: Date.now(), action: body.get('action') || '?', done: false };
    LOG.push(e);
    q.response().then(() => { e.done = true; }).catch(() => { e.done = true; });
  });
}

async function quiet(ms = 1500, cap = 15000) {
  const t0 = Date.now();
  let lastLen = LOG.length;
  let lastChange = Date.now();
  while (Date.now() - t0 < cap) {
    await sleep(150);
    if (LOG.length !== lastLen) { lastLen = LOG.length; lastChange = Date.now(); }
    if (Date.now() - lastChange >= ms && LOG.every((e) => e.done || Date.now() - e.t > 60000 || e.action === 'JSONProgress')) break;
  }
}

async function withRequest(actionName, act, timeout = 60000) {
  const respP = page.waitForResponse((r) => {
    if (!/\/controller2?$/.test(new URL(r.url()).pathname)) return false;
    return new URLSearchParams(r.request().postData() || '').get('action') === actionName;
  }, { timeout });
  respP.catch(() => {});
  await act();
  await respP;
  await quiet();
}

// ─────────────────────────────────────────── misure nella pagina (in-page)

const PROBE = () => {
  const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; };
  const desc = (el) => (el ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className?.baseVal ?? el.className).trim().split(/\s+/).slice(0, 3).join('.')}` : 'nessuno');
  const isScrollBox = (el) => { const oy = getComputedStyle(el).overflowY; return oy === 'auto' || oy === 'scroll' || oy === 'overlay'; };
  const hitInside = (el, x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === el || el.contains(h)); };
  const centerHit = (el) => { const r = el.getBoundingClientRect(); return hitInside(el, r.left + Math.min(r.width / 2, 40), r.top + r.height / 2); };

  /** Titolo di sezione t: elemento visibile col testo t fuori da griglie, menu, catenella, tab, select. */
  function title(t) {
    for (const e of document.querySelectorAll('body *')) {
      if (e.closest('.ag-root-wrapper, .ant-menu, .ant-breadcrumb, .ant-tabs-nav, .ant-select')) continue;
      if (!vis(e)) continue;
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.replace(/\s+/g, ' ').trim() === t)) continue;
      let sec = e.parentElement;
      while (sec && !sec.querySelector('.ag-root-wrapper')) sec = sec.parentElement;
      if (!sec) continue;
      return { title: e, sec };
    }
    return null;
  }
  const crumb = () => [...document.querySelectorAll('.ant-breadcrumb')].find(vis) || null;
  /** La toolbar della pagina: il pulsante «Salva» fuori da griglie e pannelli di riga. */
  function pageSalva() {
    return [...document.querySelectorAll('button')].find((b) => vis(b) && /^\s*Salva\s*$/.test(b.innerText)
      && !b.closest('.ag-root-wrapper') && !b.closest('[class*="edit-panel"]')) || null;
  }
  /** L'area esterna: il .tab-content visibile che contiene la catenella. */
  function outer() {
    return [...document.querySelectorAll('.tab-content')].find((e) => vis(e) && [...e.querySelectorAll('.ant-breadcrumb')].some(vis)) || null;
  }
  /** Antenato a scorrimento (overflow-y auto/scroll con escursione) piu' vicino a el. */
  function nearestScroller(el) {
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      if (isScrollBox(a) && a.scrollHeight > a.clientHeight + 1) return a;
    }
    return null;
  }

  window.__t6300b = {
    outer() {
      const o = outer();
      const se = document.scrollingElement;
      return {
        found: !!o, desc: desc(o),
        sh: o?.scrollHeight ?? null, ch: o?.clientHeight ?? null, st: o?.scrollTop ?? null,
        overflowY: o ? getComputedStyle(o).overflowY : null,
        docSh: se.scrollHeight, docCh: se.clientHeight, docSt: se.scrollTop,
      };
    },
    fixed() {
      const s = pageSalva();
      const c = crumb();
      return { salva: box(s), salvaHit: s ? centerHit(s) : false, crumb: box(c), crumbHit: c ? centerHit(c) : false };
    },
    /** Porta in fondo l'area interna (antenato a scorrimento del titolo t); dice dove sta il titolo. */
    innerToBottom(t) {
      const s = title(t);
      if (!s) return { err: `titolo «${t}» non trovato` };
      const inner = nearestScroller(s.title);
      const o = outer();
      if (inner) inner.scrollTop = inner.scrollHeight - inner.clientHeight;
      const tb = s.title.getBoundingClientRect();
      const sb = s.sec.getBoundingClientRect();
      return {
        inner: desc(inner), innerIsOuter: !!inner && inner === o,
        innerSt: inner?.scrollTop ?? null, innerMax: inner ? inner.scrollHeight - inner.clientHeight : null,
        title: box(s.title), inView: tb.top >= -1 && tb.bottom <= innerHeight + 1 && centerHit(s.title),
        // punto per la rotella: dentro la sezione e dentro la finestra
        wx: Math.min(Math.max(sb.left + Math.min(sb.width / 2, 200), 5), innerWidth - 5),
        wy: Math.min(Math.max((Math.max(sb.top, 0) + Math.min(sb.bottom, innerHeight)) / 2, 5), innerHeight - 5),
      };
    },
    forceOuter(v) {
      const o = outer();
      if (!o) return null;
      o.scrollTop = v;
      return o.scrollTop;
    },
    resetScroll() {
      for (const e of document.querySelectorAll('body *')) if (e.scrollTop) e.scrollTop = 0;
      document.scrollingElement.scrollTop = 0;
    },
  };
};

// ───────────────────────────────────────────────────────────── navigazione

const anyModal = () => page.locator('.ant-modal:visible').last();
const T = (fn, ...args) => page.evaluate(([f, a]) => window.__t6300b[f](...a), [fn, args]);

async function ensureSede() {
  const sel = page.locator('.header-select').nth(1);
  const now = squash(await sel.innerText());
  if (now.includes(SEDE)) { info(`sede gia' ${SEDE}`); return; }
  info(`sede ${now} -> ${SEDE}`);
  await sel.click();
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')
    .filter({ hasText: SEDE }).first().click();
  await quiet(2500);
  await page.getByPlaceholder('Cerca nel menu...').waitFor({ timeout: 30000 });
  if (!squash(await page.locator('.header-select').nth(1).innerText()).includes(SEDE)) throw new Error('cambio sede non riuscito');
}

async function menuClick(query, menuIdSuffix) {
  const search = page.getByPlaceholder('Cerca nel menu...');
  await search.click();
  await search.fill(query);
  const item = page.locator(`li[data-menu-id$="${menuIdSuffix}"]`).first();
  await item.waitFor({ timeout: 10000 });
  await withRequest('ExecuteMenuItem', () => item.click());
  await sleep(300);
  if (await anyModal().isVisible().catch(() => false)) {
    info(`menu: finestra «${squash(await anyModal().innerText()).slice(0, 80)}», OK`);
    await withRequest('ExecuteMenuItem', () => anyModal().locator('button').filter({ hasText: /^OK$/ }).last().click());
  }
}

/** Contabilita' > Configurazioni > Sottoconti, Codice = code, Esegui; se arriva la lista, il rigo con `desc`. */
async function openSottoconto(code, desc) {
  await menuClick('Sottoconti', 'menu.ctb.cfgCtb.sottocontiQuery');
  const cod = page.locator('td[id^="codice."] input').first();
  await cod.waitFor({ timeout: 20000 });
  await cod.fill(code);
  await cod.press('Tab');
  await quiet(800);
  await withRequest('ExecuteQuery', () => page.locator('button:visible').filter({ hasText: /^Esegui$/ }).first().click());
  await sleep(500);
  if (!(await page.getByText('Versioni', { exact: true }).count())) {
    const cell = page.locator('.ag-center-cols-container .ag-row .ag-cell').filter({ hasText: new RegExp(`^\\s*${desc.replace(/[./]/g, '\\$&')}\\s*$`) }).first();
    await cell.waitFor({ timeout: 20000 });
    await withRequest('NavigateDetail', () => cell.click());
  }
  await page.getByText('Versioni', { exact: true }).first().waitFor({ timeout: 20000 });
  await sleep(800);
  const ok = await page.locator('input').evaluateAll((els, c) => els.some((e) => e.value.trim() === c), code).catch(() => false);
  if (!ok) throw new Error(`il dettaglio aperto non e' il sottoconto ${code}`);
  info(`aperto il sottoconto ${code} (${desc})`);
}

/** Fatture > Numero 29 > Esegui > Ft. ven. 29 del 23/10/2026 > dettaglio (dettaglio con tab). */
async function openFattura() {
  const FT_NUM = '29';
  const FT_DATA = '23/10/2026';
  await menuClick('Fatture', 'menu.documenti.FA');
  const num = page.locator('td[id^="numDocDa."] input').first();
  await num.waitFor({ timeout: 20000 });
  await num.fill(FT_NUM);
  await num.press('Tab');
  await quiet(800);
  await withRequest('ExecuteQuery', () => page.locator('button:visible').filter({ hasText: /^Esegui$/ }).first().click());
  const dated = page.locator('.ag-center-cols-container .ag-row').filter({ hasText: FT_DATA });
  await dated.first().waitFor({ timeout: 20000 });
  let rowIdx = null;
  for (const idx of await dated.evaluateAll((els) => els.map((e) => e.getAttribute('row-index')))) {
    const left = squash(await page.locator(`.ag-pinned-left-cols-container .ag-row[row-index="${idx}"]`).first().innerText().catch(() => ''));
    const mid = squash(await page.locator(`.ag-center-cols-container .ag-row[row-index="${idx}"]`).first().innerText().catch(() => ''));
    if (/Ft\. ven\./.test(left + ' ' + mid) && new RegExp(`(^|\\s)${FT_NUM}(\\s|$)`).test(`${left} ${mid}`)) { rowIdx = idx; break; }
  }
  if (rowIdx === null) throw new Error(`nella lista nessuna Ft. ven. ${FT_NUM} del ${FT_DATA}`);
  await withRequest('NavigateDetail', () => page.locator(`.ag-center-cols-container .ag-row[row-index="${rowIdx}"]`).first().click());
  await page.locator('.ant-tabs-tab').filter({ hasText: 'Reg. contabili' }).first().waitFor({ timeout: 20000 });
  await sleep(800);
}

/** Modelli fiscali > Contabilita' Ordinaria. */
async function openModelloFiscale() {
  await menuClick('Modelli fiscali', 'menu.ctb.cfgCtb.templateFiscali');
  const cell = page.locator('.ag-center-cols-container .ag-row .ag-cell').filter({ hasText: /^\s*Contabilità Ordinaria\s*$/ }).first();
  await cell.waitFor({ timeout: 20000 });
  await withRequest('NavigateDetail', () => cell.click());
  await sleep(800);
}

async function cleanup() {
  try {
    await page.keyboard.press('Escape').catch(() => {});
    await T('resetScroll').catch(() => {});
  } catch (e) { info(`pulizia non riuscita: ${e.message.split('\n')[0]}`); }
}

// ────────────────────────────────────────────────────── verifiche riusabili

/** Punto 1: nessuna escursione verticale sull'area esterna ne' sul documento. */
async function checkNoOuterOverflow(L) {
  await T('resetScroll');
  await sleep(300);
  const o = await T('outer');
  info(`${L}: area esterna ${o.desc} sh=${o.sh} ch=${o.ch} overflow-y=${o.overflowY}; documento sh=${o.docSh} ch=${o.docCh}`);
  if (!(await check(`${L}: c'e' l'area esterna (.tab-content con la catenella)`, o.found))) return false;
  await check(`${L}: l'area esterna non ha escursione verticale (scrollHeight - clientHeight <= 1)`, o.sh - o.ch <= 1,
    `escursione ${o.sh - o.ch}px (scrollHeight ${o.sh}, clientHeight ${o.ch})`);
  await check(`${L}: il documento non scorre in verticale`, o.docSh - o.docCh <= 1,
    `escursione ${o.docSh - o.docCh}px (scrollHeight ${o.docSh}, clientHeight ${o.docCh})`);
  return true;
}

/** Toolbar e catenella ferme e visibili rispetto alla fotografia f0; area esterna a 0. */
async function checkFixed(L, f0, dopo) {
  const f1 = await T('fixed');
  const o = await T('outer');
  await check(`${L}: ${dopo} la toolbar della pagina («Salva») e' ferma e visibile`,
    !!f0.salva && !!f1.salva && Math.abs(f0.salva.top - f1.salva.top) <= 1 && f1.salvaHit,
    `Salva top ${px(f0.salva?.top)} -> ${px(f1.salva?.top)}, visibile=${f1.salvaHit}`);
  await check(`${L}: ${dopo} la catenella e' ferma e visibile`,
    !!f0.crumb && !!f1.crumb && Math.abs(f0.crumb.top - f1.crumb.top) <= 1 && f1.crumbHit,
    `catenella top ${px(f0.crumb?.top)} -> ${px(f1.crumb?.top)}, visibile=${f1.crumbHit}`);
  await check(`${L}: ${dopo} l'area esterna ha scrollTop 0`, o.st === 0, `scrollTop ${o.st}`);
}

// ─────────────────────────────────────────────────────────────────── casi

let VP = VIEWPORTS[0];
const vpName = () => `${VP.width}x${VP.height}`;

async function caseA() {
  await openSottoconto('205.04.01', 'RICAVI LIBRI PAGA');
  const L = `205.04.01 @${vpName()}`;
  if (!(await checkNoOuterOverflow(L))) return;
  const f0 = await T('fixed');
  if (!(await check(`${L}: toolbar («Salva») e catenella presenti`, !!f0.salva && !!f0.crumb,
    `Salva ${!!f0.salva}, catenella ${!!f0.crumb}`))) return;

  // punto 3: area interna in fondo, l'ultima sezione si vede
  const b = await T('innerToBottom', ULTIMA);
  info(`${L}: area interna ${b.inner} (e' l'esterna: ${b.innerIsOuter}) scrollTop ${b.innerSt}/${b.innerMax}`);
  await check(`${L}: area interna in fondo -> il titolo «${ULTIMA}» e' dentro la finestra`, !b.err && b.inView,
    b.err || `titolo ${px(b.title?.top)}-${px(b.title?.bottom)} su ${VP.height}`);
  await sleep(300);

  // punto 2: rotella oltre la fine, poi scrollTop forzato sull'area esterna
  if (!b.err) {
    await page.mouse.move(b.wx, b.wy);
    for (let k = 0; k < 6; k++) { await page.mouse.wheel(0, 400); await sleep(120); }
    await sleep(400);
    const ow = await T('outer');
    info(`${L}: dopo la rotella area esterna scrollTop ${ow.st}, documento ${ow.docSt}`);
    await checkFixed(L, f0, 'dopo la rotella oltre la fine dell\'area interna');
  }
  const forced = await T('forceOuter', 10000);
  await sleep(300);
  info(`${L}: areaEsterna.scrollTop = 10000 -> ${forced}`);
  await checkFixed(L, f0, 'dopo areaEsterna.scrollTop = 10000');
  await T('resetScroll');
}

/** C e D: punto 1 e toolbar/catenella ferme dopo lo scrollTop forzato dell'area esterna. */
async function controlCase(L) {
  if (!(await checkNoOuterOverflow(L))) return;
  const f0 = await T('fixed');
  if (!(await check(`${L}: toolbar («Salva») e catenella presenti`, !!f0.salva && !!f0.crumb,
    `Salva ${!!f0.salva}, catenella ${!!f0.crumb}`))) return;
  const forced = await T('forceOuter', 10000);
  await sleep(300);
  info(`${L}: areaEsterna.scrollTop = 10000 -> ${forced}`);
  await checkFixed(L, f0, 'dopo areaEsterna.scrollTop = 10000');
  await T('resetScroll');
}

async function caseC() { await openFattura(); await controlCase(`Fattura 29 @${vpName()}`); }
async function caseD() { await openModelloFiscale(); await controlCase(`Modelli fiscali @${vpName()}`); }

const CASES = [
  ['A Sottoconto 205.04.01 (5 sezioni impilate): nessuna barra esterna', caseA],
  ['C Fattura 29 (tab): nessuna barra esterna', caseC],
  ['D Modelli fiscali (una lista): nessuna barra esterna', caseD],
];

// ─────────────────────────────────────────────────────────────────── main

async function launch() {
  for (let k = 1; ; k++) {
    try {
      const b = await chromium.launch({ headless: !HEADED });
      const ctx = await b.newContext({ viewport: VIEWPORTS[0] });
      const p = await ctx.newPage();
      return { b, p };
    } catch (e) {
      if (k >= 3) throw e;
      info(`avvio del browser non riuscito (${e.message.split('\n')[0]}), riprovo`);
      await sleep(2000);
    }
  }
}

let browser;
try {
  const l = await launch();
  browser = l.b;
  page = l.p;
  page.setDefaultTimeout(20000);
  await page.addInitScript(PROBE);
  track(page);
  try {
    await page.goto(await loginLink(), { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder('Cerca nel menu...').waitFor({ timeout: 30000 });
  } catch (e) {
    console.error('FAIL  accesso: ' + e.message);
    await browser.close();
    process.exit(2);
  }
  info(`entrato: ${new URL(page.url()).host}`);
  await ensureSede();
  for (const vp of VIEWPORTS) {
    VP = vp;
    await page.setViewportSize(vp);
    await sleep(500);
    for (const [name, fn] of CASES) {
      if (ONLY && !ONLY.includes(name[0])) continue;
      current = `${name} @${vpName()}`;
      console.log(`\n${current}`);
      try { await fn(); } catch (e) { await check('eccezione', false, e.message.split('\n')[0]); }
      await cleanup();
    }
  }
} catch (e) {
  FAILED.push(`${current} · eccezione: ${e.message}`);
  console.log(`  FAIL eccezione: ${e.message}`);
} finally {
  if (browser) await browser.close();
}

console.log(`\n${nPass} PASS, ${FAILED.length} FAIL — ${LOG.length} richieste in tutto`);
for (const f of FAILED) console.log('  - ' + f);
process.exit(FAILED.length ? 1 : 0);
