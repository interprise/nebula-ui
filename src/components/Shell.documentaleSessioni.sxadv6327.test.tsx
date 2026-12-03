import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement } from 'react';
import type { LoginInfo, MenuItem } from '../types/ui';

// SXADV-6327 A — piu' schede nel Documentale, per confrontare due cartelle (es. ANNO
// 2021 e 2020) una accanto all'altra.
//  1. nel Documentale la barra delle schede ha il «+» e la barra laterale «Nuova sessione»;
//  2. «+» / «Nuova sessione» aprono una scheda NUOVA del Documentale (sid "D..."), vuota,
//     attiva; si resta nel Documentale;
//  3. clic su una cartella: se la scheda attiva e' una scheda di cartella o una vuota
//     appena aperta col «+», la lista si apre LI'; altrimenti (Ricerca, Documenti recenti,
//     Cestino...) si riusa la scheda di cartella esistente o se ne crea una;
//  4. sessionLimit (>0) vale anche nel Documentale, contando le schede oltre Ricerca e
//     Documenti recenti; le due aree non si contano a vicenda;
//  5. nel gestionale «+» e «Nuova sessione» aprono ancora schede "S".
//
// Harness copiato da Shell.cartella.sxadv5815.test.tsx (motore di hook finto, albero
// visitato come dati). Il server finto rimanda nel path della risposta il filtro della
// richiesta, cosi' si vede QUALE cartella sta in quale scheda.

const rt = vi.hoisted(() => ({
  active: false,
  i: 0,
  dirty: false,
  slots: [] as { v: unknown; set?: unknown }[],
  effects: [] as { st: { first: boolean; deps?: unknown[]; cleanup?: unknown }; fn: () => unknown; deps?: unknown[] }[],
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  type AnyFn = (...a: never[]) => unknown;
  const slot = (init: () => unknown) => {
    const i = rt.i++;
    if (!rt.slots[i]) rt.slots[i] = { v: init() };
    return rt.slots[i];
  };
  const same = (a?: unknown[], b?: unknown[]) =>
    !!a && !!b && a.length === b.length && a.every((x, k) => Object.is(x, b[k]));
  const on = <F extends AnyFn>(real: F, fake: AnyFn): F =>
    ((...a: never[]) => (rt.active ? fake(...a) : real(...a))) as unknown as F;
  const effect = ((fn: () => unknown, deps?: unknown[]) => {
    const s = slot(() => ({ first: true, deps: undefined, cleanup: undefined }));
    const st = s.v as { first: boolean; deps?: unknown[]; cleanup?: unknown };
    if (st.first || !deps || !same(st.deps, deps)) rt.effects.push({ st, fn, deps });
  }) as AnyFn;
  const memo = (f: () => unknown, deps?: unknown[]) => {
    const s = slot(() => ({ deps: undefined, val: undefined, ok: false }));
    const st = s.v as { deps?: unknown[]; val: unknown; ok: boolean };
    if (!st.ok || !deps || !same(st.deps, deps)) {
      st.val = f();
      st.deps = deps;
      st.ok = true;
    }
    return st.val;
  };
  const over = {
    useState: on(actual.useState as AnyFn, ((init: unknown) => {
      const s = slot(() => (typeof init === 'function' ? (init as () => unknown)() : init));
      s.set ??= (nv: unknown) => {
        const n = typeof nv === 'function' ? (nv as (p: unknown) => unknown)(s.v) : nv;
        if (!Object.is(n, s.v)) { s.v = n; rt.dirty = true; }
      };
      return [s.v, s.set];
    }) as AnyFn),
    useReducer: on(actual.useReducer as AnyFn, ((reducer: (s: unknown, a: unknown) => unknown, init: unknown) => {
      const s = slot(() => init);
      s.set ??= (a: unknown) => {
        const n = reducer(s.v, a);
        if (!Object.is(n, s.v)) { s.v = n; rt.dirty = true; }
      };
      return [s.v, s.set];
    }) as AnyFn),
    useRef: on(actual.useRef as AnyFn, ((init: unknown) => slot(() => ({ current: init })).v) as AnyFn),
    useCallback: on(actual.useCallback as AnyFn, ((fn: AnyFn, deps?: unknown[]) => memo(() => fn, deps)) as AnyFn),
    useMemo: on(actual.useMemo as AnyFn, memo as AnyFn),
    useEffect: on(actual.useEffect as AnyFn, effect),
    useLayoutEffect: on(actual.useLayoutEffect as AnyFn, effect),
    useInsertionEffect: on(actual.useInsertionEffect as AnyFn, (() => {}) as AnyFn),
    useImperativeHandle: on(actual.useImperativeHandle as AnyFn, (() => {}) as AnyFn),
    useDebugValue: on(actual.useDebugValue as AnyFn, (() => {}) as AnyFn),
    useContext: on(actual.useContext as AnyFn, ((c: { _currentValue: unknown }) => c._currentValue) as AnyFn),
    useId: on(actual.useId as AnyFn, (() => ':t:') as AnyFn),
    useSyncExternalStore: on(actual.useSyncExternalStore as AnyFn, ((_s: unknown, get: () => unknown) => get()) as AnyFn),
    useTransition: on(actual.useTransition as AnyFn, (() => [false, (f: () => void) => f()]) as AnyFn),
    useDeferredValue: on(actual.useDeferredValue as AnyFn, ((v: unknown) => v) as AnyFn),
  };
  return { ...actual, ...over, default: { ...actual, ...over } };
});

const fb = vi.hoisted(() => ({ avvisi: [] as string[], errori: [] as unknown[] }));
const notifiche = vi.hoisted(() => ({ arrivate: [] as { onClick?: () => void }[] }));

vi.mock('../hooks/feedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/feedback')>()),
  useFeedback: () => ({
    showServerMessages: (e: unknown) => { fb.errori.push(e); },
    error: (e: unknown) => { fb.errori.push(e); },
    warning: (m: string) => { fb.avvisi.push(m); },
    info: () => {},
    failure: (e: unknown) => { fb.errori.push(e); },
  }),
}));
vi.mock('../hooks/uiMode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/uiMode')>()),
  useUiMode: () => ({ immersive: false, setImmersive: () => {} }),
}));
vi.mock('../hooks/density', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/density')>()),
  useDensity: () => ({ density: 'normal', setDensity: () => {} }),
}));
vi.mock('../hooks/hotkeys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/hotkeys')>()),
  useHotkey: () => {},
}));
vi.mock('./BannerCard', () => ({ default: () => null }));
vi.mock('./CdmsTree', () => ({ default: () => null }));

// Il registro di tutto cio' che parte verso il server.
type Richiesta = { action: string; params: Record<string, string>; sid: string };
const server = vi.hoisted(() => ({
  richieste: [] as { action: string; params: Record<string, string>; sid: string }[],
  // Se c'e', le postAction restano in volo finche' non si risolve (scheda «che sta caricando»).
  attesa: null as Promise<void> | null,
}));

vi.mock('../services/api', async (importOriginal) => {
  const risposta = (viewName: string, title: string, filtro?: string) => ({
    ui: { rows: [], path: `${viewName}-path${filtro ? `|${filtro}` : ''}`, pageType: 0, viewName, title },
    toolbar: [],
    uiData: {},
  });
  return {
    ...(await importOriginal<typeof import('../services/api')>()),
    postAction: async (action: string, params: Record<string, string> = {}, _fv: unknown, sid = 'S1') => {
      server.richieste.push({ action, params: { ...params }, sid });
      if (server.attesa) await server.attesa;
      return risposta(params.viewName ?? action, params.title ?? action, params.filter);
    },
    executeMenuItem: async (menuId: string, sid = 'S1') => {
      server.richieste.push({ action: 'ExecuteMenuItem', params: { menuId }, sid });
      return risposta(menuId, menuId);
    },
    postAction2: async () => ({}),
    subscribeInFlight: () => () => {},
  };
});

vi.mock('../services/notifications', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>().catch(() => ({}));
  return {
    ...actual,
    notify: (n: { onClick?: () => void }) => { notifiche.arrivate.push(n); },
  };
});

const { default: Shell } = await import('./Shell');

const noop = () => {};
const g = globalThis as Record<string, unknown>;
class FakeHTMLElement {}
g.HTMLElement ??= FakeHTMLElement;
g.Element ??= FakeHTMLElement;
g.window ??= globalThis;
g.addEventListener ??= noop;
g.removeEventListener ??= noop;
g.requestAnimationFrame = () => 0;
g.cancelAnimationFrame = noop;
g.document ??= {
  body: { style: {}, classList: { add: noop, remove: noop, contains: () => false } },
  documentElement: { style: {}, classList: { add: noop, remove: noop, contains: () => false } },
  visibilityState: 'visible',
  hidden: false,
  activeElement: null,
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: noop,
  removeEventListener: noop,
  createElement: () => ({ style: {} }),
};
{
  const mem = new Map<string, string>();
  g.localStorage ??= {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, String(v)); },
    removeItem: (k: string) => { mem.delete(k); },
    clear: () => mem.clear(),
  };
}

// ─────────────────────────────────────────────────────────────── il motore

const MENU: MenuItem[] = [
  { id: 'menu.fat', description: 'Fatturazione', leaf: true },
  { id: 'menu.mag', description: 'Magazzino', leaf: true },
  { id: 'menu.cli', description: 'Clienti', leaf: true },
];

const LOGIN: LoginInfo = { login: '44AMM', cdms: true, cdmsAdmin: true } as LoginInfo;

type El = ReactElement<Record<string, unknown>>;
type Props = {
  menuItems: MenuItem[];
  loginInfo: LoginInfo;
  sessionLimit?: number;
  onLogout: () => void;
  onReloadMenu: () => void;
};

let props: Props;
let tree: unknown = null;

function disegna(): void {
  for (let giro = 0; giro < 40; giro++) {
    rt.dirty = false;
    rt.effects = [];
    rt.active = true;
    rt.i = 0;
    try {
      tree = (Shell as unknown as (p: Props) => unknown)(props);
    } finally {
      rt.active = false;
    }
    const daFare = rt.effects;
    rt.effects = [];
    for (const e of daFare) {
      if (typeof e.st.cleanup === 'function') (e.st.cleanup as () => void)();
      e.st.cleanup = e.fn();
      e.st.deps = e.deps;
      e.st.first = false;
    }
    if (!rt.dirty) return;
  }
  throw new Error('la Shell non si stabilizza');
}

/** Disegna finche' richieste e risposte non si sono esaurite. */
async function assesta(): Promise<void> {
  for (let i = 0; i < 12; i++) {
    disegna();
    await new Promise((r) => setTimeout(r, 0));
  }
  disegna();
}

function elements(node: unknown, out: El[] = []): El[] {
  if (node == null || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const n of node) elements(n, out);
    return out;
  }
  const el = node as El;
  if (!el.props) return out;
  out.push(el);
  elements(el.props.children, out);
  return out;
}

const find = (pred: (p: Record<string, unknown>) => boolean): El | undefined =>
  elements(tree).find((e) => pred(e.props));

function testo(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(testo).join('');
  const p = (node as El).props;
  return p ? testo(p.children) : '';
}

type Voce = { key: string; label: unknown; closable?: boolean };
type TabsProps = {
  className: string;
  items: Voce[];
  activeKey: string;
  hideAdd?: boolean;
  onChange: (k: string) => void;
  onEdit: (k: unknown, a: 'add' | 'remove') => void;
};

const barra = (): TabsProps => {
  const t = find((p) => typeof p.className === 'string' && p.className.includes('session-tabs') && Array.isArray(p.items));
  expect(t, 'la barra delle schede').toBeDefined();
  return t!.props as unknown as TabsProps;
};
const etichette = () => barra().items.map((v) => testo(v.label).trim());

/** Il pulsante della barra verticale con questo tooltip. */
function pulsanteBarra(tooltip: string): El | undefined {
  const t = elements(tree).find((e) => e.props.title === tooltip);
  if (!t) return undefined;
  return elements(t).find((e) => typeof e.props.onClick === 'function');
}

async function clicBarra(tooltip: string): Promise<void> {
  const b = pulsanteBarra(tooltip);
  expect(b, `il pulsante "${tooltip}" della barra verticale`).toBeDefined();
  (b!.props.onClick as () => void)();
  await assesta();
}
const entra = () => clicBarra('Documentale');
const esci = () => clicBarra('Gestionale');




const azzeraRichieste = () => { server.richieste.length = 0; };
const richieste = (): Richiesta[] => server.richieste;

type Scheda = { key: string; sid: string; label: string; ui?: { path?: string; viewName?: string } };
/** Lo stato delle schede della Shell (tutte, delle due aree). */
function schede(): Scheda[] {
  const s = rt.slots.find((x) => Array.isArray(x.v) && (x.v as { key?: string }[])[0]?.key === 'tab_1');
  expect(s, 'lo stato delle schede').toBeDefined();
  return s!.v as Scheda[];
}
const delGestionale = () => schede().filter((t) => t.sid.startsWith('S'));
const delDocumentale = () => schede().filter((t) => t.sid.startsWith('D'));
const schedaDi = (key: string) => schede().find((t) => t.key === key);
const schedaAttiva = (): Scheda => {
  const t = schedaDi(barra().activeKey);
  expect(t, `la scheda attiva (${barra().activeKey})`).toBeDefined();
  return t!;
};
/** La scheda visibile con questa etichetta nella barra. */
const schedaEtichetta = (etichetta: string): Scheda => {
  const v = barra().items.find((x) => testo(x.label).trim() === etichetta);
  expect(v, `la scheda «${etichetta}» nella barra`).toBeDefined();
  const t = schedaDi(v!.key);
  expect(t).toBeDefined();
  return t!;
};
/** La cartella che una scheda mostra, dal filtro rimandato dal server finto. */
const cartellaIn = (t: Scheda) => /idNodoClass = '([^']*)'/.exec(t.ui?.path ?? '')?.[1];

async function premiPiu(): Promise<void> {
  barra().onEdit(undefined, 'add');
  await assesta();
}
const NUOVA = 'Nuova sessione';
const nuovaSessioneBarra = (): El | undefined =>
  elements(tree).find((e) => e.props['aria-label'] === NUOVA && typeof e.props.onClick === 'function');
async function premiNuovaSessione(): Promise<void> {
  const b = nuovaSessioneBarra();
  expect(b, 'il pulsante «Nuova sessione» della barra laterale').toBeDefined();
  (b!.props.onClick as (e: unknown) => void)({ preventDefault: noop, stopPropagation: noop });
  await assesta();
}
async function vaiA(etichetta: string): Promise<void> {
  const t = schedaEtichetta(etichetta);
  barra().onChange(t.key);
  await assesta();
}
/** Si e' nel Documentale: la barra mostra solo schede "D" e c'e' il ritorno al gestionale. */
function nelDocumentale(): void {
  const sids = barra().items.map((v) => schedaDi(v.key)?.sid ?? `(${v.key})`);
  expect(sids.every((s) => s.startsWith('D')), `schede a video: ${sids.join(',')}`).toBe(true);
  expect(etichette()).toContain('Ricerca');
  expect(pulsanteBarra('Gestionale'), 'il pulsante per tornare al gestionale').toBeDefined();
}

async function monta(extra: Partial<Props> = {}): Promise<void> {
  props = { menuItems: MENU, loginInfo: LOGIN, onLogout: noop, onReloadMenu: noop, ...extra };
  await assesta();
}

beforeEach(async () => {
  rt.slots = [];
  rt.effects = [];
  server.richieste.length = 0;
  server.attesa = null;
  fb.avvisi.length = 0;
  fb.errori.length = 0;
  notifiche.arrivate.length = 0;
  await monta();
});

const GD = 'Gestione Documentale';

async function cartella(id: string, nome: string): Promise<void> {
  const albero = find((p) => typeof p.onFolderClick === 'function');
  expect(albero, 'CdmsTree').toBeDefined();
  (albero!.props.onFolderClick as (i: string, n: string) => void)(id, nome);
  await assesta();
}

// ─────────────────────────────────────────────────────────────── 1. ci sono

describe('SXADV-6327 A.1: nel Documentale ci sono «+» e «Nuova sessione»', () => {
  beforeEach(entra);

  it('la barra delle schede del Documentale mostra il «+»', () => {
    nelDocumentale();
    expect(barra().hideAdd).toBeFalsy();
  });

  it('la barra laterale del Documentale ha il pulsante «Nuova sessione»', () => {
    expect(nuovaSessioneBarra()).toBeDefined();
  });

  it('un solo pulsante «Nuova sessione» nella barra laterale', () => {
    expect(elements(tree).filter((e) => e.props['aria-label'] === NUOVA && typeof e.props.onClick === 'function')).toHaveLength(1);
  });

  it('il «+» resta anche dopo aver aperto una cartella', async () => {
    await cartella('ROOT|y2021', '2021');
    expect(barra().hideAdd).toBeFalsy();
    expect(nuovaSessioneBarra()).toBeDefined();
  });
});

// ─────────────────────────────────────────────────────────────── 2. scheda nuova

describe.each([
  ['«+»', premiPiu],
  ['«Nuova sessione»', premiNuovaSessione],
])('SXADV-6327 A.2: %s nel Documentale apre una scheda nuova del Documentale', (_nome, premi) => {
  beforeEach(async () => {
    await entra();
    azzeraRichieste();
  });

  it('una scheda in piu\', con sid "D", attiva; si resta nel Documentale', async () => {
    const prima = schede().map((t) => t.key);
    const docPrima = delDocumentale().length;
    const gestPrima = delGestionale().length;
    await premi();
    const nuove = schede().filter((t) => !prima.includes(t.key));
    expect(nuove).toHaveLength(1);
    expect(nuove[0].sid).toMatch(/^D/);
    expect(nuove[0].sid.startsWith('S')).toBe(false);
    expect(delDocumentale()).toHaveLength(docPrima + 1);
    expect(delGestionale(), 'il gestionale non cambia').toHaveLength(gestPrima);
    expect(barra().activeKey).toBe(nuove[0].key);
    nelDocumentale();
  });

  it('la scheda nuova e\' vuota: nessuna lista, nessuna richiesta sul suo sid', async () => {
    const prima = schede().map((t) => t.key);
    await premi();
    const nuova = schede().find((t) => !prima.includes(t.key))!;
    expect(nuova.ui).toBeUndefined();
    expect(richieste().filter((r) => r.sid === nuova.sid)).toEqual([]);
  });

  it('nessuna richiesta parte sulle sessioni del gestionale', async () => {
    await premi();
    expect(richieste().filter((r) => r.sid.startsWith('S'))).toEqual([]);
  });

  it('Ricerca e Documenti recenti restano come erano', async () => {
    await premi();
    expect(etichette().slice(0, 2)).toEqual(['Ricerca', 'Documenti recenti']);
  });

  it('due pressioni: due schede nuove con sid "D" diversi fra loro e da quelli gia\' aperti', async () => {
    await premi();
    await premi();
    const sids = delDocumentale().map((t) => t.sid);
    expect(sids).toHaveLength(4);
    expect(new Set(sids).size).toBe(4);
    nelDocumentale();
  });

  it('nessun avviso', async () => {
    await premi();
    expect(fb.avvisi).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────── 3. dove va la cartella

describe('SXADV-6327 A.3: la cartella va nella scheda giusta', () => {
  beforeEach(async () => {
    await entra();
    azzeraRichieste();
  });

  it('scenario: 2021, «+», 2020 -> due schede, «2021» con la lista di 2021 e «2020» con quella di 2020', async () => {
    await cartella('ROOT|y2021', '2021');
    const s2021 = schedaAttiva();
    expect(testo(barra().items.find((v) => v.key === s2021.key)!.label).trim()).toBe('2021');
    await premiPiu();
    const vuota = schedaAttiva();
    expect(vuota.key).not.toBe(s2021.key);
    azzeraRichieste();
    await cartella('ROOT|y2020', '2020');

    // la scheda nuova e' diventata «2020», attiva
    expect(barra().activeKey).toBe(vuota.key);
    expect(schedaEtichetta('2020').key).toBe(vuota.key);
    // la richiesta e' andata sul sid della scheda nuova
    expect(richieste()).toHaveLength(1);
    expect(richieste()[0].sid).toBe(vuota.sid);
    expect(richieste()[0].params.filter).toContain('y2020');
    // «2021» e' rimasta «2021», con la sua lista
    expect(schedaEtichetta('2021').key).toBe(s2021.key);
    expect(cartellaIn(schedaDi(s2021.key)!)).toBe('y2021');
    expect(cartellaIn(schedaDi(vuota.key)!)).toBe('y2020');
    expect(etichette()).toEqual(['Ricerca', 'Documenti recenti', '2021', '2020']);
  });

  it('la richiesta nella scheda nuova e\' quella solita della cartella (cdmsRisorseList, titolo Gestione Documentale)', async () => {
    await cartella('ROOT|y2021', '2021');
    await premiPiu();
    azzeraRichieste();
    await cartella('ROOT|y2020', '2020');
    expect(richieste()).toHaveLength(1);
    expect(richieste()[0]).toMatchObject({
      action: 'ListPage',
      params: { viewName: 'cdmsRisorseList', title: GD, filter: "exists(nodi[idNodoClass = 'y2020'])" },
    });
  });

  it('idem aprendo la scheda vuota con «Nuova sessione»', async () => {
    await cartella('ROOT|y2021', '2021');
    const s2021 = schedaAttiva();
    await premiNuovaSessione();
    const vuota = schedaAttiva();
    await cartella('ROOT|y2020', '2020');
    expect(schedaEtichetta('2020').key).toBe(vuota.key);
    expect(schedaEtichetta('2021').key).toBe(s2021.key);
    expect(cartellaIn(schedaDi(s2021.key)!)).toBe('y2021');
  });

  it('tornando su «2021» e cliccando 2019 cambia la scheda «2021», non la «2020»', async () => {
    await cartella('ROOT|y2021', '2021');
    const s2021 = schedaAttiva();
    await premiPiu();
    await cartella('ROOT|y2020', '2020');
    const s2020 = schedaAttiva();
    await vaiA('2021');
    expect(barra().activeKey).toBe(s2021.key);
    azzeraRichieste();
    await cartella('ROOT|y2019', '2019');
    expect(richieste()).toHaveLength(1);
    expect(richieste()[0].sid).toBe(s2021.sid);
    expect(schedaEtichetta('2019').key).toBe(s2021.key);
    expect(barra().activeKey).toBe(s2021.key);
    expect(schedaEtichetta('2020').key).toBe(s2020.key);
    expect(cartellaIn(schedaDi(s2020.key)!)).toBe('y2020');
    expect(cartellaIn(schedaDi(s2021.key)!)).toBe('y2019');
    expect(etichette()).toEqual(['Ricerca', 'Documenti recenti', '2019', '2020']);
  });

  it('dalla scheda «2020» un\'altra cartella cambia la «2020», non la «2021»', async () => {
    await cartella('ROOT|y2021', '2021');
    const s2021 = schedaAttiva();
    await premiPiu();
    await cartella('ROOT|y2020', '2020');
    const s2020 = schedaAttiva();
    azzeraRichieste();
    await cartella('ROOT|y2018', '2018');
    expect(richieste()[0].sid).toBe(s2020.sid);
    expect(schedaEtichetta('2018').key).toBe(s2020.key);
    expect(schedaEtichetta('2021').key).toBe(s2021.key);
  });

  it('da Ricerca, con una sola scheda di cartella: si riusa quella (nessuna scheda in piu\')', async () => {
    await cartella('ROOT|y2021', '2021');
    const s2021 = schedaAttiva();
    await vaiA('Ricerca');
    const n = schede().length;
    azzeraRichieste();
    await cartella('ROOT|y2020', '2020');
    expect(schede()).toHaveLength(n);
    expect(richieste()[0].sid).toBe(s2021.sid);
    expect(schedaEtichetta('2020').key).toBe(s2021.key);
    expect(barra().activeKey).toBe(s2021.key);
    expect(etichette()).toEqual(['Ricerca', 'Documenti recenti', '2020']);
  });

  it('da Documenti recenti, senza schede di cartella: se ne crea una, Documenti recenti resta', async () => {
    await vaiA('Documenti recenti');
    const recenti = schedaAttiva();
    const n = schede().length;
    azzeraRichieste();
    await cartella('ROOT|y2021', '2021');
    expect(schede()).toHaveLength(n + 1);
    expect(richieste()[0].sid).not.toBe(recenti.sid);
    expect(schedaAttiva().label).toBe('2021');
    expect(etichette()).toEqual(['Ricerca', 'Documenti recenti', '2021']);
  });

  it('da Ricerca, con due schede di cartella: non se ne crea una terza e Ricerca/Documenti recenti non si toccano', async () => {
    await cartella('ROOT|y2021', '2021');
    await premiPiu();
    await cartella('ROOT|y2020', '2020');
    await vaiA('Ricerca');
    const ricerca = schedaAttiva();
    const n = schede().length;
    azzeraRichieste();
    await cartella('ROOT|y2019', '2019');
    expect(schede()).toHaveLength(n);
    expect(richieste()).toHaveLength(1);
    expect(richieste()[0].sid).not.toBe(ricerca.sid);
    expect(etichette().slice(0, 2)).toEqual(['Ricerca', 'Documenti recenti']);
    expect(etichette()).toContain('2019');
  });

  it('dal Cestino: il Cestino non si sovrascrive, si riusa la scheda di cartella', async () => {
    await cartella('ROOT|y2021', '2021');
    const s2021 = schedaAttiva();
    await clicBarra('Cestino');
    const cestino = schedaAttiva();
    expect(cestino.key).not.toBe(s2021.key);
    azzeraRichieste();
    await cartella('ROOT|y2020', '2020');
    expect(richieste()[0].sid).toBe(s2021.sid);
    expect(etichette()).toContain('Cestino');
    expect(schedaEtichetta('Cestino').key).toBe(cestino.key);
    expect(schedaEtichetta('2020').key).toBe(s2021.key);
  });

  it('le richieste delle cartelle vanno solo su sid "D"', async () => {
    await cartella('ROOT|y2021', '2021');
    await premiPiu();
    await cartella('ROOT|y2020', '2020');
    expect(richieste().filter((r) => !r.sid.startsWith('D'))).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────── 4. limite

describe('SXADV-6327 A.4: il limite di sessioni nel Documentale', () => {
  it('limite 2: le 2 schede fisse non contano, si aprono 2 schede col «+»', async () => {
    await monta({ sessionLimit: 2 });
    await entra();
    await premiPiu();
    await premiPiu();
    expect(delDocumentale()).toHaveLength(4);
    expect(fb.avvisi).toEqual([]);
  });

  it('limite 2 pieno (cartella + una scheda col «+»): il «+» non apre niente e avvisa', async () => {
    await monta({ sessionLimit: 2 });
    await entra();
    await cartella('ROOT|y2021', '2021');
    await premiPiu();
    expect(delDocumentale()).toHaveLength(4);
    const prima = schede().map((t) => t.key);
    const attivaPrima = barra().activeKey;
    azzeraRichieste();
    fb.avvisi.length = 0;
    await premiPiu();
    expect(schede().map((t) => t.key)).toEqual(prima);
    expect(barra().activeKey).toBe(attivaPrima);
    expect(richieste()).toEqual([]);
    expect(fb.avvisi).toHaveLength(1);
    expect(fb.avvisi[0]).toContain('2');
  });

  it('limite 2 pieno: neanche «Nuova sessione» apre niente, e avvisa', async () => {
    await monta({ sessionLimit: 2 });
    await entra();
    await premiNuovaSessione();
    await premiNuovaSessione();
    const prima = schede().map((t) => t.key);
    fb.avvisi.length = 0;
    await premiNuovaSessione();
    expect(schede().map((t) => t.key)).toEqual(prima);
    expect(fb.avvisi).toHaveLength(1);
  });

  it('le schede del Documentale non contano per il gestionale: limite 2, 2 extra nel Documentale, nel gestionale si apre la seconda', async () => {
    await monta({ sessionLimit: 2 });
    await entra();
    await premiPiu();
    await premiPiu();
    expect(delDocumentale()).toHaveLength(4);
    await esci();
    const gest = delGestionale().length;
    expect(gest).toBe(1);
    fb.avvisi.length = 0;
    await premiPiu();
    expect(delGestionale()).toHaveLength(2);
    expect(schedaAttiva().sid).toMatch(/^S/);
    expect(fb.avvisi).toEqual([]);
  });

  it('le schede del gestionale non contano per il Documentale: gestionale pieno, nel Documentale il «+» apre', async () => {
    await monta({ sessionLimit: 2 });
    await premiPiu();
    expect(delGestionale()).toHaveLength(2);
    await entra();
    fb.avvisi.length = 0;
    await premiPiu();
    expect(delDocumentale()).toHaveLength(3);
    expect(schedaAttiva().sid).toMatch(/^D/);
    expect(fb.avvisi).toEqual([]);
  });

  it.each([
    ['0', 0 as number | undefined],
    ['assente', undefined],
  ])('limite %s: nessun limite, 5 schede nuove nel Documentale senza avviso', async (_n, lim) => {
    await monta(lim === undefined ? {} : { sessionLimit: lim });
    await entra();
    for (let k = 0; k < 5; k++) await premiPiu();
    expect(delDocumentale()).toHaveLength(7);
    expect(fb.avvisi).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────── 5. il gestionale

describe('SXADV-6327 A.5: nel gestionale «+» e «Nuova sessione» aprono schede "S"', () => {
  it.each([
    ['«+»', premiPiu],
    ['«Nuova sessione»', premiNuovaSessione],
  ])('%s dal gestionale, anche dopo essere passati dal Documentale: scheda "S" attiva, nel gestionale', async (_n, premi) => {
    await entra();
    await premiPiu();
    await esci();
    const doc = delDocumentale().length;
    const prima = schede().map((t) => t.key);
    await premi();
    const nuove = schede().filter((t) => !prima.includes(t.key));
    expect(nuove).toHaveLength(1);
    expect(nuove[0].sid).toMatch(/^S/);
    expect(barra().activeKey).toBe(nuove[0].key);
    expect(delDocumentale()).toHaveLength(doc);
    expect(etichette()).not.toContain('Ricerca');
  });

  it('senza mai entrare nel Documentale il «+» apre una scheda "S"', async () => {
    await premiPiu();
    expect(schedaAttiva().sid).toMatch(/^S/);
    expect(delDocumentale()).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────── precisazioni dopo la revisione

/** Tiene in volo le richieste finche' non si chiama la funzione restituita. */
function trattieni(): () => Promise<void> {
  let via!: () => void;
  server.attesa = new Promise<void>((r) => { via = r; });
  return async () => {
    server.attesa = null;
    via();
    await assesta();
  };
}
async function vaiAKey(key: string): Promise<void> {
  barra().onChange(key);
  await assesta();
}
const spento = () => String(barra().className).includes('session-tabs-full');
const FUNZIONI = ['Cestino', 'Gestione Profili', 'Gestione Utenti', 'Aggiungi Albero'] as const;

describe('SXADV-6327 A.4bis: nel limite del Documentale contano solo schede di cartella e vuote', () => {
  it('limite 2: aperte tutte le funzioni (Cestino, Profili, Utenti, Aggiungi Albero) il «+» non e\' spento', async () => {
    await monta({ sessionLimit: 2 });
    await entra();
    for (const f of FUNZIONI) await clicBarra(f);
    for (const f of FUNZIONI) expect(etichette()).toContain(f);
    expect(spento()).toBe(false);
    expect(nuovaSessioneBarra()).toBeDefined();
    expect(fb.avvisi).toEqual([]);
  });

  it('limite 2 con Cestino, Profili, Utenti e Aggiungi Albero aperti: si aprono comunque due schede di cartella', async () => {
    await monta({ sessionLimit: 2 });
    await entra();
    for (const f of FUNZIONI) await clicBarra(f);
    await cartella('ROOT|y2021', '2021');
    fb.avvisi.length = 0;
    await premiPiu();
    expect(fb.avvisi).toEqual([]);
    await cartella('ROOT|y2020', '2020');
    expect(etichette()).toContain('2021');
    expect(etichette()).toContain('2020');
    expect(fb.avvisi).toEqual([]);
  });

  it('limite 2 con le funzioni aperte: due «+» di fila aprono due schede vuote senza avviso', async () => {
    await monta({ sessionLimit: 2 });
    await entra();
    for (const f of FUNZIONI) await clicBarra(f);
    const n = schede().length;
    await premiPiu();
    await premiNuovaSessione();
    expect(schede()).toHaveLength(n + 2);
    expect(fb.avvisi).toEqual([]);
  });

  it('limite 2 raggiunto con due schede di cartella: il «+» e\' spento e avvisa', async () => {
    await monta({ sessionLimit: 2 });
    await entra();
    await clicBarra('Cestino');
    await cartella('ROOT|y2021', '2021');
    await premiPiu();
    await cartella('ROOT|y2020', '2020');
    expect(spento()).toBe(true);
    const n = schede().length;
    fb.avvisi.length = 0;
    await premiPiu();
    expect(schede()).toHaveLength(n);
    expect(fb.avvisi).toHaveLength(1);
  });

  it.each(FUNZIONI)('a limite pieno (due schede di cartella) «%s» si apre lo stesso, senza avviso', async (f) => {
    await monta({ sessionLimit: 2 });
    await entra();
    await cartella('ROOT|y2021', '2021');
    await premiPiu();
    await cartella('ROOT|y2020', '2020');
    fb.avvisi.length = 0;
    await clicBarra(f);
    expect(etichette()).toContain(f);
    expect(schedaAttiva().label).toBe(f);
    expect(fb.avvisi).toEqual([]);
  });
});

describe('SXADV-6327 A.2bis: le funzioni non occupano la scheda vuota del «+»', () => {
  it.each(FUNZIONI)('con attiva la scheda vuota, «%s» apre una scheda sua e la vuota resta vuota', async (f) => {
    await entra();
    await premiPiu();
    const vuota = schedaAttiva();
    const etichettaVuota = testo(barra().items.find((v) => v.key === vuota.key)!.label).trim();
    const n = schede().length;
    azzeraRichieste();
    await clicBarra(f);
    expect(schede()).toHaveLength(n + 1);
    expect(schedaAttiva().key).not.toBe(vuota.key);
    expect(schedaAttiva().label).toBe(f);
    expect(richieste().filter((r) => r.sid === vuota.sid)).toEqual([]);
    expect(schedaDi(vuota.key)!.ui).toBeUndefined();
    expect(testo(barra().items.find((v) => v.key === vuota.key)!.label).trim()).toBe(etichettaVuota);
  });

  it('dopo «Cestino» dalla vuota, tornando sulla vuota una cartella ci si apre dentro', async () => {
    await entra();
    await premiPiu();
    const vuota = schedaAttiva();
    await clicBarra('Cestino');
    await vaiAKey(vuota.key);
    azzeraRichieste();
    await cartella('ROOT|y2020', '2020');
    expect(richieste()[0].sid).toBe(vuota.sid);
    expect(schedaEtichetta('2020').key).toBe(vuota.key);
    expect(etichette()).toContain('Cestino');
  });
});

describe('SXADV-6327 A.3bis: cartella con attiva una scheda che non e\' di cartella ne\' vuota', () => {
  beforeEach(async () => {
    await entra();
    azzeraRichieste();
  });

  it('scenario: «+» -> vuota; Ricerca; clic 2020 -> va nella vuota, nessuna scheda nuova', async () => {
    await premiPiu();
    const vuota = schedaAttiva();
    await vaiA('Ricerca');
    const n = schede().length;
    azzeraRichieste();
    await cartella('ROOT|y2020', '2020');
    expect(schede()).toHaveLength(n);
    expect(richieste()).toHaveLength(1);
    expect(richieste()[0].sid).toBe(vuota.sid);
    expect(barra().activeKey).toBe(vuota.key);
    expect(schedaEtichetta('2020').key).toBe(vuota.key);
  });

  it('idem da Documenti recenti e dal Cestino: la vuota esistente si usa prima di crearne una', async () => {
    await premiPiu();
    const vuota = schedaAttiva();
    await clicBarra('Cestino');
    const n = schede().length;
    azzeraRichieste();
    await cartella('ROOT|y2020', '2020');
    expect(schede()).toHaveLength(n);
    expect(richieste()[0].sid).toBe(vuota.sid);
    expect(etichette()).toContain('Cestino');
  });

  it('con una scheda di cartella e una vuota, da Ricerca: si usa la scheda di cartella, la vuota resta vuota', async () => {
    await cartella('ROOT|y2021', '2021');
    const s2021 = schedaAttiva();
    await premiPiu();
    const vuota = schedaAttiva();
    await vaiA('Ricerca');
    azzeraRichieste();
    await cartella('ROOT|y2020', '2020');
    expect(richieste()).toHaveLength(1);
    expect(richieste()[0].sid).toBe(s2021.sid);
    expect(schedaDi(vuota.key)!.ui).toBeUndefined();
  });

  it('da Ricerca si usa la scheda di cartella che NON sta caricando', async () => {
    await cartella('ROOT|y2021', '2021');
    const a = schedaAttiva();
    await premiPiu();
    await cartella('ROOT|y2020', '2020');
    const b = schedaAttiva();
    // A torna attiva e parte una cartella che resta in volo: A sta caricando.
    await vaiAKey(a.key);
    const libera = trattieni();
    await cartella('ROOT|y2019', '2019');
    expect(richieste().at(-1)!.sid).toBe(a.sid);
    expect(cartellaIn(schedaDi(a.key)!), 'A sta ancora caricando').toBe('y2021');
    await vaiA('Ricerca');
    azzeraRichieste();
    await cartella('ROOT|y2018', '2018');
    expect(richieste(), 'la richiesta va sulla scheda ferma').toHaveLength(1);
    expect(richieste()[0].sid).toBe(b.sid);
    await libera();
    expect(cartellaIn(schedaDi(a.key)!)).toBe('y2019');
    expect(cartellaIn(schedaDi(b.key)!)).toBe('y2018');
  });

  it('da Ricerca, se tutte le schede di cartella stanno caricando, il clic e\' ignorato', async () => {
    await cartella('ROOT|y2021', '2021');
    const a = schedaAttiva();
    const libera = trattieni();
    await cartella('ROOT|y2019', '2019');
    expect(richieste().at(-1)!.sid, '2019 parte sulla scheda A').toBe(a.sid);
    expect(cartellaIn(schedaDi(a.key)!), 'A sta ancora caricando').toBe('y2021');
    await vaiA('Ricerca');
    const n = schede().length;
    const ricerca = barra().activeKey;
    azzeraRichieste();
    await cartella('ROOT|y2018', '2018');
    expect(richieste()).toEqual([]);
    expect(schede()).toHaveLength(n);
    expect(barra().activeKey).toBe(ricerca);
    await libera();
    expect(cartellaIn(schedaDi(a.key)!)).toBe('y2019');
    expect(etichette()).not.toContain('2018');
  });
});
