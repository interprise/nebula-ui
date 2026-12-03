// SXADV-5786: «Nuova sessione» anche nella barra verticale di sinistra (.app-bar), come nel
// legacy, subito dopo «Esci». Fa esattamente quello che fa il «+» della barra delle schede:
// apre una scheda «Sessione N» e la rende attiva, con lo stesso limite di sessioni (le schede
// del Documentale non contano) e lo stesso avviso. Nel Documentale e in schermo intero non c'e'.
//
// Harness copiato da Shell.sessionLimitDocumentale.sxadv6125.test.tsx: la Shell gira davvero
// col motore di hook finto, l'albero che restituisce si cammina come dato (i figli non girano).
// Il pulsante si trova dal suo nome accessibile dentro la .app-bar e si preme il suo onClick.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactElement } from 'react';

const rt = vi.hoisted(() => ({
  active: false,
  i: 0,
  dirty: false,
  slots: [] as { v: unknown; set?: unknown }[],
  callbacks: [] as ((...a: never[]) => unknown)[],
  effects: [] as { s: { v: unknown }; fn: () => unknown; deps?: unknown[] }[],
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
    const s = slot(() => ({ first: true, deps: undefined as unknown[] | undefined, cleanup: undefined as unknown }));
    const st = s.v as { first: boolean; deps?: unknown[] };
    if (st.first || !deps || !same(st.deps, deps)) rt.effects.push({ s, fn, deps });
  }) as AnyFn;
  const memo = (f: () => unknown, deps?: unknown[]) => {
    const s = slot(() => ({ deps: undefined as unknown[] | undefined, val: undefined as unknown, ok: false }));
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
    useCallback: on(actual.useCallback as AnyFn, ((fn: AnyFn, deps?: unknown[]) => {
      const f = memo(() => fn, deps) as AnyFn;
      rt.callbacks.push(f);
      return f;
    }) as AnyFn),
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

const dialogs = vi.hoisted(() => ({
  avvisi: [] as string[],
  altro: [] as unknown[],
}));
vi.mock('../hooks/feedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/feedback')>()),
  useFeedback: () => ({
    showServerMessages: (e: unknown) => { dialogs.altro.push(e); },
    error: (m: unknown) => { dialogs.altro.push(m); },
    warning: (m: unknown) => { dialogs.avvisi.push(String(m)); },
    info: (m: unknown) => { dialogs.altro.push(m); },
    failure: (e: unknown) => { dialogs.altro.push(e); },
    confirm: (...a: unknown[]) => { dialogs.altro.push(a); },
  }),
}));
// La modalita' immersiva si comanda dal caso.
const modo = vi.hoisted(() => ({ immersive: false }));
vi.mock('../hooks/uiMode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/uiMode')>()),
  useUiMode: () => ({ immersive: modo.immersive, setImmersive: () => {} }),
}));
vi.mock('../hooks/density', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/density')>()),
  useDensity: () => ({ density: 'normal', setDensity: () => {} }),
}));
vi.mock('../hooks/hotkeys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/hotkeys')>()),
  useHotkey: () => {},
}));
vi.mock('../services/notifications', () => ({ ensureNotificationPermission: () => {}, notify: () => {} }));
vi.mock('./BannerCard', () => ({ default: () => null }));
vi.mock('./CdmsTree', () => ({ default: () => null }));

// Il server: si registra ogni richiesta, si risponde quello che il caso prepara.
const server = vi.hoisted(() => ({
  postAction: [] as { action: string; params: Record<string, string>; sid?: string }[],
  postAction2: [] as { action: string; params: Record<string, string> }[],
  menu: [] as { menuId: string; sid?: string }[],
  next: [] as unknown[],
}));
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  postAction: async (action: string, params: Record<string, string>, _fv?: unknown, sid?: string) => {
    server.postAction.push({ action, params: { ...params }, sid });
    const r = server.next.shift();
    if (r instanceof Error) throw r;
    return r ?? {};
  },
  postAction2: async (action: string, params: Record<string, string>) => {
    server.postAction2.push({ action, params: { ...(params || {}) } });
    return {};
  },
  executeMenuItem: async (menuId: string, sid?: string) => {
    server.menu.push({ menuId, sid });
    const r = server.next.shift();
    if (r instanceof Error) throw r;
    return r ?? {};
  },
  subscribeInFlight: () => () => {},
}));

const { default: Shell } = await import('./Shell');
const { default: HomePanel } = await import('./HomePanel');
const { clearTemplates } = await import('../services/templateCache');

// Il minimo di browser che Shell e i suoi effetti toccano. DOPO gli import.
const noop = () => {};
const fakeDocument = {
  body: { style: {} as Record<string, string>, classList: { add: noop, remove: noop, contains: () => false, toggle: noop } },
  documentElement: { style: { setProperty: noop, removeProperty: noop }, classList: { add: noop, remove: noop, contains: () => false, toggle: noop }, setAttribute: noop, removeAttribute: noop },
  activeElement: null,
  visibilityState: 'visible',
  hidden: false,
  title: '',
  head: { appendChild: noop },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => ({ style: {}, setAttribute: noop, appendChild: noop }),
  addEventListener: noop,
  removeEventListener: noop,
};
const g = globalThis as Record<string, unknown>;
g.document ??= fakeDocument;
g.window ??= globalThis;
g.addEventListener ??= noop;
g.removeEventListener ??= noop;
g.requestAnimationFrame = () => 0;
g.cancelAnimationFrame = noop;
g.matchMedia ??= () => ({ matches: false, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop });
g.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
g.MutationObserver ??= class { observe() {} disconnect() {} takeRecords() { return []; } };
class FakeHTMLElement {}
g.HTMLElement ??= FakeHTMLElement;
g.Element ??= FakeHTMLElement;
g.Node ??= FakeHTMLElement;
g.getComputedStyle = () => ({ getPropertyValue: () => '', paddingTop: '0', paddingBottom: '0', marginTop: '0', marginBottom: '0', overflow: 'auto', overflowY: 'auto', overflowX: 'auto' });
if (typeof g.localStorage === 'undefined' || g.localStorage === null) {
  const mem = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, String(v)); },
    removeItem: (k: string) => { mem.delete(k); },
    clear: () => mem.clear(),
  };
}

type LoginInfo = { login: string; customerKey: string; cdms?: boolean; emailSent?: boolean; changePassword?: boolean };
const props: Record<string, unknown> & { loginInfo: LoginInfo } = {
  menuItems: [],
  loginInfo: { login: '44AMM', customerKey: '44', cdms: true, emailSent: true },
  onLogout: () => {},
  onReloadMenu: async () => {},
};

let tree: unknown = null;

/** Un disegno della Shell, poi gli effetti con le dipendenze cambiate, finche' lo stato non si ferma. */
function render(): void {
  for (let giro = 0; giro < 40; giro++) {
    rt.dirty = false;
    rt.active = true;
    rt.i = 0;
    rt.callbacks = [];
    rt.effects = [];
    try {
      tree = (Shell as unknown as (p: typeof props) => unknown)(props);
    } finally {
      rt.active = false;
    }
    const daFare = rt.effects;
    rt.effects = [];
    for (const e of daFare) {
      const st = e.s.v as { first: boolean; deps?: unknown[]; cleanup?: unknown };
      if (typeof st.cleanup === 'function') (st.cleanup as () => void)();
      const c = e.fn();
      e.s.v = { first: false, deps: e.deps, cleanup: c };
    }
    if (!rt.dirty) return;
  }
  throw new Error('la Shell non smette di ridisegnarsi');
}

/** Lascia finire le promesse in volo, poi ridisegna. */
async function settle(): Promise<void> {
  for (let k = 0; k < 4; k++) {
    await new Promise((r) => setTimeout(r, 0));
    render();
  }
}

type El = ReactElement<Record<string, unknown>>;

/** Tutti gli elementi raggiungibili dall'albero, figli e prop, in ordine di documento. */
function elements(node: unknown, out: El[] = [], seen = new Set<unknown>()): El[] {
  if (node == null || typeof node !== 'object' || seen.has(node)) return out;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const n of node) elements(n, out, seen);
    return out;
  }
  const el = node as El;
  if ((el as unknown as { $$typeof?: unknown }).$$typeof !== undefined && el.props) {
    out.push(el);
    const { children, ...rest } = el.props;
    for (const [k, v] of Object.entries(rest)) {
      if (k === 'ui' || k === 'loginInfo' || k === 'info' || k === 'style') continue;
      if (v && typeof v === 'object') elements(v, out, seen);
    }
    elements(children, out, seen);
    return out;
  }
  if (Object.getPrototypeOf(node) === Object.prototype) {
    for (const v of Object.values(node)) elements(v, out, seen);
  }
  return out;
}

const evento = { preventDefault: () => {}, stopPropagation: () => {} };

const NUOVA = 'Nuova sessione';
const SCHERMO_INTERO = 'Schermo intero (Ctrl+Shift+F o Shift+F11)';
const avvisoLimite = (n: number) => `Non si possono tenere aperte piu' di ${n} sessioni: chiuderne una per aprirne un'altra.`;

const home = () => elements(tree).find((e) => e.type === HomePanel);
const tabsBar = () => elements(tree).find((e) => typeof e.props.onEdit === 'function' && Array.isArray(e.props.items));
const schedaAttiva = () => tabsBar()!.props.activeKey as string;
const appBar = () => elements(tree).find((e) => e.props.className === 'app-bar');

/** I tooltip della barra, in ordine: uno per pulsante. */
function tooltipBarra(): El[] {
  const bar = appBar();
  expect(bar, 'la barra verticale (.app-bar) a video').toBeDefined();
  return elements(bar!.props.children).filter((e) => e.props.placement === 'right' && e.props.title !== undefined);
}

/** Il Button della barra dentro un tooltip: quello che l'utente preme. */
function bottoneDi(tip: El): El | undefined {
  return elements(tip.props.children).find((e) => typeof e.props.onClick === 'function');
}

/** Il pulsante «Nuova sessione» della barra (per nome accessibile), col suo tooltip. */
function nuovaSessioneBarra(): { tip: El; btn: El } | undefined {
  for (const tip of tooltipBarra()) {
    const btn = bottoneDi(tip);
    if (btn && btn.props['aria-label'] === NUOVA) return { tip, btn };
  }
  return undefined;
}

/** I nomi accessibili dei pulsanti della barra, in ordine. */
function nomiBarra(): string[] {
  return tooltipBarra().map((t) => String(bottoneDi(t)?.props['aria-label'] ?? t.props.title));
}

async function premiNuovaSessioneBarra(): Promise<void> {
  const p = nuovaSessioneBarra();
  expect(p, 'il pulsante «Nuova sessione» nella barra verticale').toBeDefined();
  (p!.btn.props.onClick as (e: unknown) => void)(evento);
  await settle();
}

async function premiPiu(): Promise<void> {
  const t = tabsBar();
  expect(t, 'la barra delle schede').toBeDefined();
  (t!.props.onEdit as (k: unknown, a: 'add' | 'remove') => void)(evento, 'add');
  await settle();
}

type Tab = { key: string; sid: string; label: string };
function schede(): Tab[] {
  const s = rt.slots.find((x) => Array.isArray(x.v) && (x.v as { key?: string }[])[0]?.key === 'tab_1');
  return s!.v as Tab[];
}
const delGestionale = () => schede().filter((t) => t.sid.startsWith('S'));
const delDocumentale = () => schede().filter((t) => t.sid.startsWith('D'));
const richieste = () => server.postAction.length + server.postAction2.length + server.menu.length;

/** Il pulsante della barra che passa da un'area all'altra (tooltip `titolo`). */
async function cliccaInterruttore(titolo: 'Documentale' | 'Gestionale'): Promise<void> {
  const tip = elements(tree).find((e) => e.props.title === titolo && e.props.placement === 'right');
  expect(tip, `il pulsante «${titolo}»`).toBeDefined();
  const btn = elements(tip).find((e) => typeof e.props.onClick === 'function' && String(e.props.className ?? '').includes('app-bar-btn'));
  expect(btn, `il bottone dentro «${titolo}»`).toBeDefined();
  (btn!.props.onClick as (e: unknown) => void)(evento);
  await settle();
}

/** Si entra nel Documentale (apre le sue 2 schede) e si torna al gestionale. */
async function apriDocumentaleETorna(): Promise<void> {
  await cliccaInterruttore('Documentale');
  expect(delDocumentale(), 'il Documentale apre le sue 2 schede').toHaveLength(2);
  await cliccaInterruttore('Gestionale');
  expect(delDocumentale(), 'le schede del Documentale restano vive').toHaveLength(2);
}

beforeEach(async () => {
  rt.slots = [];
  rt.callbacks = [];
  rt.effects = [];
  server.postAction = [];
  server.postAction2 = [];
  server.menu = [];
  server.next = [];
  dialogs.avvisi = [];
  dialogs.altro = [];
  modo.immersive = false;
  clearTemplates();
  render();
  await settle();
});
afterEach(() => {
  delete props.sessionLimit;
  props.loginInfo = { login: '44AMM', customerKey: '44', cdms: true, emailSent: true };
  modo.immersive = false;
});

describe('SXADV-5786 «Nuova sessione» nella barra verticale: posizione e aspetto', () => {
  it('nel gestionale la barra ha il pulsante «Nuova sessione»', () => {
    expect(nuovaSessioneBarra()).toBeDefined();
  });

  it('il pulsante «Nuova sessione» viene subito dopo «Esci» e prima di «Cambio Password»', () => {
    const nomi = nomiBarra();
    const esci = nomi.indexOf('Esci');
    expect(esci, 'Esci nella barra').toBeGreaterThanOrEqual(0);
    expect(nomi.slice(esci, esci + 3)).toEqual(['Esci', NUOVA, 'Cambio Password']);
  });

  it('senza «Cambio Password» (SSO) il pulsante «Nuova sessione» e\' seguito da «Schermo intero»', async () => {
    props.loginInfo = { ...props.loginInfo, changePassword: false };
    render();
    await settle();
    const nomi = nomiBarra();
    expect(nomi).not.toContain('Cambio Password');
    const esci = nomi.indexOf('Esci');
    expect(nomi.slice(esci, esci + 3)).toEqual(['Esci', NUOVA, SCHERMO_INTERO]);
  });

  it('l\'ordine degli altri pulsanti resta quello di prima', () => {
    const nomi = nomiBarra().filter((n) => n !== NUOVA);
    const attesi = ['Esci', 'Cambio Password', SCHERMO_INTERO, 'Posta Elettronica', 'Documentale'];
    expect(nomi.filter((n) => attesi.includes(n))).toEqual(attesi);
  });

  it('nella barra c\'e\' un solo pulsante «Nuova sessione»', () => {
    expect(nomiBarra().filter((n) => n === NUOVA)).toHaveLength(1);
  });

  it('il tooltip del pulsante dice «Nuova sessione» e sta a destra', () => {
    const p = nuovaSessioneBarra();
    expect(p).toBeDefined();
    expect(p!.tip.props.title).toBe(NUOVA);
    expect(p!.tip.props.placement).toBe('right');
  });

  it('il pulsante non e\' acceso come una funzione aperta (niente app-bar-btn-active ne\' aria-current)', () => {
    const p = nuovaSessioneBarra();
    expect(p).toBeDefined();
    expect(String(p!.btn.props.className ?? '')).not.toContain('app-bar-btn-active');
    expect(p!.btn.props['aria-current']).toBeUndefined();
  });

  it('neanche dopo averlo premuto (la scheda nuova e\' attiva) il pulsante resta acceso', async () => {
    await premiNuovaSessioneBarra();
    const p = nuovaSessioneBarra();
    expect(p).toBeDefined();
    expect(String(p!.btn.props.className ?? '')).not.toContain('app-bar-btn-active');
    expect(p!.btn.props['aria-current']).toBeUndefined();
  });
});

describe('SXADV-5786 «Nuova sessione» nella barra verticale: fa quello che fa il «+»', () => {
  it('dalla Home: aggiunge una scheda «Sessione N» del gestionale e la rende attiva', async () => {
    expect(home(), 'si parte dalla Home').toBeDefined();
    const prima = schede().map((t) => t.key);
    await premiNuovaSessioneBarra();
    const dopo = schede();
    expect(dopo).toHaveLength(prima.length + 1);
    const nuova = dopo.find((t) => !prima.includes(t.key))!;
    expect(nuova.label).toMatch(/^Sessione \d+$/);
    expect(nuova.sid).toMatch(/^S\d+$/);
    expect(schedaAttiva()).toBe(nuova.key);
    expect(home(), 'non si resta sulla Home').toBeUndefined();
  });

  it('da una scheda di sessione: ne aggiunge un\'altra e la rende attiva', async () => {
    await premiNuovaSessioneBarra();
    const primaNuova = schedaAttiva();
    await premiNuovaSessioneBarra();
    expect(schedaAttiva()).not.toBe(primaNuova);
    expect(schede().find((t) => t.key === schedaAttiva())!.label).toMatch(/^Sessione \d+$/);
  });

  it('ogni pressione apre una scheda con un sid nuovo, mai riusato', async () => {
    await premiNuovaSessioneBarra();
    await premiNuovaSessioneBarra();
    const sids = delGestionale().map((t) => t.sid);
    expect(new Set(sids).size).toBe(sids.length);
  });

  it('nessuna richiesta al server oltre a quelle che fa il «+»', async () => {
    const r0 = richieste();
    await premiPiu();
    const delPiu = richieste() - r0;
    const r1 = richieste();
    await premiNuovaSessioneBarra();
    expect(richieste() - r1).toBe(delPiu);
  });

  it('stesso effetto del «+»: una scheda in piu\', attiva, stessa forma di etichetta e sid, nessun avviso', async () => {
    const n0 = schede().length;
    await premiPiu();
    const dalPiu = schede().find((t) => t.key === schedaAttiva())!;
    await premiNuovaSessioneBarra();
    const dallaBarra = schede().find((t) => t.key === schedaAttiva())!;
    expect(schede()).toHaveLength(n0 + 2);
    expect(dallaBarra.key).not.toBe(dalPiu.key);
    expect(dallaBarra.label.replace(/\d+$/, '')).toBe(dalPiu.label.replace(/\d+$/, ''));
    expect(dallaBarra.sid.replace(/\d+$/, '')).toBe(dalPiu.sid.replace(/\d+$/, ''));
    expect(dialogs.avvisi).toEqual([]);
  });
});

describe('SXADV-5786 «Nuova sessione» nella barra verticale: limite di sessioni', () => {
  it('limite 2 con una sola scheda: si apre la seconda senza avviso', async () => {
    props.sessionLimit = 2;
    render();
    await settle();
    expect(delGestionale()).toHaveLength(1);
    await premiNuovaSessioneBarra();
    expect(delGestionale()).toHaveLength(2);
    expect(dialogs.avvisi).toEqual([]);
  });

  it('limite pieno: il clic non apre niente, non chiede niente al server e mostra l\'avviso del «+»', async () => {
    props.sessionLimit = 2;
    render();
    await settle();
    await premiNuovaSessioneBarra();
    expect(delGestionale()).toHaveLength(2);
    const prima = schede().map((t) => t.key);
    const attiva = schedaAttiva();
    const r = richieste();
    dialogs.avvisi = [];
    await premiNuovaSessioneBarra();
    expect(schede().map((t) => t.key)).toEqual(prima);
    expect(schedaAttiva()).toBe(attiva);
    expect(richieste(), 'nessuna richiesta al server').toBe(r);
    expect(dialogs.avvisi).toEqual([avvisoLimite(2)]);
  });

  it('a limite pieno l\'avviso e\' identico a quello del «+»', async () => {
    props.sessionLimit = 2;
    render();
    await settle();
    await premiNuovaSessioneBarra();
    dialogs.avvisi = [];
    await premiPiu();
    const delPiu = [...dialogs.avvisi];
    dialogs.avvisi = [];
    await premiNuovaSessioneBarra();
    expect(delPiu).toHaveLength(1);
    expect(dialogs.avvisi).toEqual(delPiu);
  });

  it('a limite pieno il tooltip dice «Limite di N sessioni raggiunto», il nome accessibile resta «Nuova sessione»', async () => {
    props.sessionLimit = 2;
    render();
    await settle();
    await premiNuovaSessioneBarra();
    const p = nuovaSessioneBarra();
    expect(p, 'il pulsante resta, trovato per nome accessibile').toBeDefined();
    expect(p!.tip.props.title).toBe('Limite di 2 sessioni raggiunto');
    // Spento a vista come il «+», e detto anche a chi usa un lettore di schermo.
    expect(String(p!.btn.props.className)).toContain('app-bar-btn-off');
    expect(p!.btn.props['aria-disabled']).toBe(true);
  });

  it('sotto il limite il tooltip dice «Nuova sessione»', async () => {
    props.sessionLimit = 3;
    render();
    await settle();
    await premiNuovaSessioneBarra();
    expect(nuovaSessioneBarra()!.tip.props.title).toBe(NUOVA);
    expect(String(nuovaSessioneBarra()!.btn.props.className)).not.toContain('app-bar-btn-off');
    expect(nuovaSessioneBarra()!.btn.props['aria-disabled']).toBeUndefined();
  });

  it('le schede del Documentale non contano: limite 3, 2 del gestionale + 2 del Documentale, si apre la terza', async () => {
    props.sessionLimit = 3;
    render();
    await settle();
    await premiNuovaSessioneBarra();
    expect(delGestionale()).toHaveLength(2);
    await apriDocumentaleETorna();
    expect(nuovaSessioneBarra()!.tip.props.title).toBe(NUOVA);
    dialogs.avvisi = [];
    await premiNuovaSessioneBarra();
    expect(delGestionale()).toHaveLength(3);
    expect(delDocumentale()).toHaveLength(2);
    expect(dialogs.avvisi).toEqual([]);
    const attiva = schede().find((t) => t.key === schedaAttiva())!;
    expect(attiva.sid).toMatch(/^S\d+$/);
  });

  it('limite 3 con 3 del gestionale + 2 del Documentale: avviso e niente di nuovo', async () => {
    props.sessionLimit = 3;
    render();
    await settle();
    await premiNuovaSessioneBarra();
    await premiNuovaSessioneBarra();
    await apriDocumentaleETorna();
    expect(delGestionale()).toHaveLength(3);
    expect(nuovaSessioneBarra()!.tip.props.title).toBe('Limite di 3 sessioni raggiunto');
    const n = schede().length;
    dialogs.avvisi = [];
    await premiNuovaSessioneBarra();
    expect(schede()).toHaveLength(n);
    expect(dialogs.avvisi).toEqual([avvisoLimite(3)]);
  });

  it.each([
    ['0', 0 as number | undefined],
    ['assente', undefined],
  ])('limite %s: nessun limite, si aprono 5 schede di fila senza avviso', async (_n, lim) => {
    if (lim === undefined) delete props.sessionLimit; else props.sessionLimit = lim;
    render();
    await settle();
    for (let k = 0; k < 5; k++) await premiNuovaSessioneBarra();
    expect(delGestionale()).toHaveLength(6);
    expect(dialogs.avvisi).toEqual([]);
    expect(nuovaSessioneBarra()!.tip.props.title).toBe(NUOVA);
  });
});

describe('SXADV-5786 «Nuova sessione» nella barra verticale: dove non c\'e\'', () => {
  // Dal SXADV-6327 il Documentale ha il suo «Nuova sessione», sempre dopo «Esci».
  it('nel Documentale la barra ha il pulsante «Nuova sessione» subito dopo «Esci» (SXADV-6327)', async () => {
    await cliccaInterruttore('Documentale');
    expect(appBar(), 'la barra c\'e\' anche nel Documentale').toBeDefined();
    const nomi = nomiBarra();
    expect(nomi[nomi.indexOf('Esci') + 1]).toBe(NUOVA);
  });

  it('tornati al gestionale dal Documentale il pulsante ricompare dopo «Esci»', async () => {
    await apriDocumentaleETorna();
    const nomi = nomiBarra();
    const esci = nomi.indexOf('Esci');
    expect(nomi[esci + 1]).toBe(NUOVA);
  });

  it('in schermo intero la barra non c\'e\' e neanche il pulsante «Nuova sessione»', async () => {
    modo.immersive = true;
    render();
    await settle();
    expect(appBar()).toBeUndefined();
    expect(elements(tree).find((e) => e.props['aria-label'] === NUOVA)).toBeUndefined();
  });
});
