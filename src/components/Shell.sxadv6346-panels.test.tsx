import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactElement } from 'react';
import type { ErrorItem, LoginInfo, MenuItem, SessionPanel } from '../types/ui';

// SXADV-6346 (parte 4) — l'etichetta della scheda dopo un F5.
//
// Dopo il ricaricamento della pagina la Shell ricostruisce le schede da JSONMenu
// `panels` ([{ id: 'S1', title, menuId? }]). Prima l'etichetta era panel.title, che
// era il titolo della PAGINA ("Fatt. massiva - Nuovo Record"): la scheda si portava il
// suffisso per sempre, e non era l'etichetta che aveva prima del F5 (la voce di menu).
//
// Contratto lato client provato qui:
//   - una scheda ripristinata il cui panel ha un menuId presente nel menu prende
//     l'etichetta della voce di menu: la STESSA che la scheda aveva prima del F5,
//     quando ci si era entrati da quella voce (handleMenuClick); anche per una voce
//     annidata, e anche per le schede ripristinate non ancora caricate;
//   - senza menuId, o con un menuId che il menu non ha: panel.title;
//   - senza titolo (e senza voce di menu): "Sessione <n>" come oggi;
//   - la risposta del Refresh di ripristino non cambia l'etichetta rispetto a prima del F5.
//
// Motore: quello di Shell.jobConfirm.sxadv6349.test.tsx (copiato: i vi.mock vanno nel
// file di prova); `initialPanels` e' la prop con cui App passa i panels alla Shell.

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

type Handlers = { onCancel?: () => void; onAnswer?: (prompt: ErrorItem, answer: 'yes' | 'no') => void };
const dialogs = vi.hoisted(() => ({
  shown: [] as { errors: ErrorItem[]; handlers: Handlers }[],
  failures: [] as unknown[],
}));
vi.mock('../hooks/feedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/feedback')>()),
  useFeedback: () => ({
    showServerMessages: (errors: ErrorItem[], handlers: Handlers = {}) => { dialogs.shown.push({ errors, handlers }); },
    error: () => {},
    warning: () => {},
    info: () => {},
    failure: (e: unknown) => { dialogs.failures.push(e); },
    confirm: () => {},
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

type Richiesta = { action: string; params: Record<string, string>; fv?: Record<string, string | string[]>; sid?: string };

const server = vi.hoisted(() => ({
  /** Risposta di ExecuteMenuItem per voce di menu. */
  menu: new Map<string, unknown>(),
  /** Risposte di postAction, in fila (fila vuota = una pagina qualunque). */
  next: [] as unknown[],
  /** Ogni postAction ricevuta, in ordine. */
  posts: [] as Richiesta[],
  /** Risposte di JSONProgress, in fila. Fila vuota = il giro resta in volo. */
  progress: [] as unknown[],
  inVolo: null as null | ((r: unknown) => void),
  progressCalls: 0,
  serviti: 0,
  progressSids: [] as string[],
}));

vi.mock('../services/api', async (importOriginal) => {
  const pagina = (viewName: string, title: string) => ({
    ui: { rows: [], path: `${viewName}-path`, pageType: 1, viewName, title },
    toolbar: [],
    uiData: {},
  });
  return {
    ...(await importOriginal<typeof import('../services/api')>()),
    postAction: async (action: string, params: Record<string, string> = {}, fv?: Record<string, string | string[]>, sid?: string) => {
      server.posts.push({ action, params: { ...params }, fv: fv && { ...fv }, sid });
      const r = server.next.shift();
      if (r instanceof Error) throw r;
      return r ?? pagina(action, action);
    },
    executeMenuItem: async (menuId: string) => server.menu.get(menuId) ?? pagina(menuId, menuId),
    postAction2: async () => ({}),
    checkProgress: (sid = 'S1') => {
      server.progressCalls++;
      server.progressSids.push(sid);
      if (server.progress.length === 0) {
        return new Promise((r) => { server.inVolo = (x) => { server.serviti++; r(x); }; });
      }
      server.serviti++;
      return Promise.resolve(server.progress.shift());
    },
    subscribeInFlight: () => () => {},
  };
});

vi.mock('../services/notifications', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>().catch(() => ({}));
  return { ...actual, notify: () => {} };
});

const { default: Shell } = await import('./Shell');
const { default: LoadingOverlay } = await import('./LoadingOverlay');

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
  const body = (g.document as { body: Record<string, unknown> }).body;
  body.appendChild ??= noop;
  body.removeChild ??= noop;
  g.getComputedStyle ??= () => ({ content: '' });
}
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
  { id: 'menu.vendite', description: 'Vendite', children: [
    { id: 'menu.fatt', description: 'Fatturazione massiva', leaf: true },
    { id: 'menu.ordini', description: 'Ordini clienti', leaf: true },
  ] },
  { id: 'menu.clienti', description: 'Anagrafica clienti', leaf: true },
];
const LOGIN: LoginInfo = { login: '44AMM' } as LoginInfo;

type El = ReactElement<Record<string, unknown>>;
type Props = { menuItems: MenuItem[]; initialPanels?: SessionPanel[]; loginInfo: LoginInfo; onLogout: () => void; onReloadMenu: () => void };

const props: Props = { menuItems: MENU, loginInfo: LOGIN, onLogout: noop, onReloadMenu: noop };
let tree: unknown = null;

type Effetto = (typeof rt.effects)[number];

function eseguiEffetti(lista: Effetto[]): void {
  for (const e of lista) {
    if (typeof e.st.cleanup === 'function') (e.st.cleanup as () => void)();
    e.st.cleanup = e.fn();
    e.st.deps = e.deps;
    e.st.first = false;
  }
}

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
    eseguiEffetti(daFare);
    if (!rt.dirty) {
      osservaVelo();
      return;
    }
  }
  throw new Error('la Shell non si stabilizza');
}

function elements(node: unknown, out: El[] = [], visti = new Set<unknown>()): El[] {
  if (node == null || typeof node !== 'object' || visti.has(node)) return out;
  visti.add(node);
  if (Array.isArray(node)) {
    for (const n of node) elements(n, out, visti);
    return out;
  }
  const el = node as El & { $$typeof?: unknown };
  if (el.$$typeof && el.props) {
    out.push(el);
    for (const v of Object.values(el.props)) elements(v, out, visti);
    return out;
  }
  if (Object.getPrototypeOf(node) === Object.prototype) {
    for (const v of Object.values(node)) elements(v, out, visti);
  }
  return out;
}

const find = (pred: (e: El) => boolean): El | undefined => elements(tree).find(pred);

const velo = {
  slots: [] as { v: unknown; set?: unknown }[],
  effetti: [] as Effetto['st'][],
  uscita: null as unknown,
};

function smontaVelo(): void {
  for (const st of velo.effetti) if (typeof st.cleanup === 'function') (st.cleanup as () => void)();
  velo.slots = [];
  velo.effetti = [];
  velo.uscita = null;
}

function osservaVelo(): void {
  const el = find((e) => e.type === LoadingOverlay);
  if (!el) {
    smontaVelo();
    return;
  }
  const salva = { slots: rt.slots, i: rt.i, effects: rt.effects, dirty: rt.dirty };
  try {
    for (let giro = 0; giro < 10; giro++) {
      rt.slots = velo.slots;
      rt.effects = [];
      rt.dirty = false;
      rt.i = 0;
      rt.active = true;
      try {
        velo.uscita = (LoadingOverlay as unknown as (p: unknown) => unknown)(el.props);
      } finally {
        rt.active = false;
      }
      const daFare = rt.effects;
      rt.effects = [];
      for (const e of daFare) if (!velo.effetti.includes(e.st)) velo.effetti.push(e.st);
      eseguiEffetti(daFare);
      if (!rt.dirty) break;
    }
  } finally {
    rt.slots = salva.slots;
    rt.i = salva.i;
    rt.effects = salva.effects;
    rt.dirty = salva.dirty;
  }
}

async function passa(ms = 0): Promise<void> {
  const passo = 100;
  let fatto = 0;
  do {
    const d = Math.min(passo, ms - fatto);
    await vi.advanceTimersByTimeAsync(Math.max(d, 0));
    disegna();
    fatto += Math.max(d, 0);
  } while (fatto < ms);
  for (let i = 0; i < 5; i++) {
    await vi.advanceTimersByTimeAsync(0);
    disegna();
  }
}

async function voceDiMenu(id: string): Promise<void> {
  const m = find((e) => 'inlineCollapsed' in e.props && Array.isArray(e.props.items));
  expect(m, 'il menu del gestionale').toBeDefined();
  (m!.props.onClick as (a: { key: string }) => void)({ key: id });
  await passa(0);
}

type Scheda = {
  key: string; sid: string; label: string; loading?: boolean;
  ui?: { viewName?: string; title?: string; path?: string }; formValues: Record<string, unknown>;
};
const schede = (): Scheda[] =>
  rt.slots.find((s) => Array.isArray(s.v) && (s.v as Scheda[])[0]?.sid !== undefined && (s.v as Scheda[])[0]?.formValues !== undefined)!.v as Scheda[];

// ─────────────────────────────────────────────────────────────── i dati

const pagina = (viewName: string, title: string, path = 'S1-3') => ({
  ui: { rows: [], path, pageType: 2, viewName, title },
  toolbar: [],
  uiData: {},
});

/** Smonta e rimonta la Shell (un F5): stato azzerato, `initialPanels` nuovi. */
async function monta(panels?: SessionPanel[]): Promise<void> {
  smontaVelo();
  rt.slots = [];
  rt.effects = [];
  props.initialPanels = panels;
  await passa(0);
}

const etichetta = (sid: string) => schede().find((t) => t.sid === sid)?.label;

/** L'etichetta che la scheda prende entrando dalla voce di menu, PRIMA del F5. */
async function etichettaDaMenu(menuId: string, risposta: unknown): Promise<string | undefined> {
  await monta(undefined);
  server.menu.set(menuId, risposta);
  await voceDiMenu(menuId);
  const s = schede().find((t) => t.ui?.viewName === (risposta as { ui: { viewName: string } }).ui.viewName);
  expect(s, 'la scheda aperta dal menu').toBeDefined();
  return s!.label;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  rt.slots = [];
  rt.effects = [];
  smontaVelo();
  props.initialPanels = undefined;
  server.menu.clear();
  server.next.length = 0;
  server.posts.length = 0;
  server.progress.length = 0;
  server.progressCalls = 0;
  server.serviti = 0;
  server.inVolo = null;
  server.progressSids.length = 0;
  dialogs.shown.length = 0;
  dialogs.failures.length = 0;
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true, writable: true,
    value: { getItem: () => null, setItem: noop, removeItem: noop },
  });
});

afterEach(() => {
  smontaVelo();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const PAGE_FATT = pagina('batchFattDetail', 'Fatt. massiva - Dettaglio');

describe('SXADV-6346 etichetta della scheda ripristinata dopo un F5', () => {
  it('con menuId presente nel menu: l\'etichetta della voce di menu (annidata)', async () => {
    server.next.push(PAGE_FATT);
    await monta([{ id: 'S1', title: 'Fatt. massiva', menuId: 'menu.fatt' }]);
    expect(etichetta('S1')).toBe('Fatturazione massiva');
  });

  it('e\' la stessa etichetta che la scheda aveva prima del F5 (entrata dal menu)', async () => {
    const prima = await etichettaDaMenu('menu.fatt', PAGE_FATT);
    server.next.push(PAGE_FATT);
    await monta([{ id: 'S1', title: 'Fatt. massiva', menuId: 'menu.fatt' }]);
    expect(etichetta('S1'), 'dopo il ripristino e il Refresh').toBe(prima);
  });

  it('il panel col titolo di pagina vecchio stile non sporca l\'etichetta se c\'e\' la voce di menu', async () => {
    server.next.push(PAGE_FATT);
    await monta([{ id: 'S1', title: 'Fatt. massiva - Nuovo Record', menuId: 'menu.fatt' }]);
    expect(etichetta('S1')).toBe('Fatturazione massiva');
  });

  it('con menuId ma senza titolo: l\'etichetta della voce di menu, non "Sessione 1"', async () => {
    server.next.push(PAGE_FATT);
    await monta([{ id: 'S1', title: '', menuId: 'menu.fatt' }]);
    expect(etichetta('S1')).toBe('Fatturazione massiva');
  });

  it('piu\' schede: anche quelle non ancora caricate prendono la voce di menu', async () => {
    server.next.push(PAGE_FATT);
    await monta([
      { id: 'S1', title: 'Fatt. massiva', menuId: 'menu.fatt' },
      { id: 'S2', title: 'Ordini', menuId: 'menu.ordini' },
      { id: 'S4', title: 'Clienti', menuId: 'menu.clienti' },
    ]);
    expect(etichetta('S1')).toBe('Fatturazione massiva');
    expect(etichetta('S2')).toBe('Ordini clienti');
    expect(etichetta('S4')).toBe('Anagrafica clienti');
  });

  it('senza menuId: il titolo del panel', async () => {
    server.next.push(PAGE_FATT);
    await monta([{ id: 'S1', title: 'Fatt. massiva' }]);
    expect(etichetta('S1')).toBe('Fatt. massiva');
  });

  it('con un menuId che il menu non ha: il titolo del panel', async () => {
    server.next.push(PAGE_FATT);
    await monta([{ id: 'S1', title: 'Fatt. massiva', menuId: 'menu.sparita' }]);
    expect(etichetta('S1')).toBe('Fatt. massiva');
  });

  it('senza titolo e senza menuId: "Sessione <n>" come oggi', async () => {
    server.next.push(PAGE_FATT);
    await monta([{ id: 'S3', title: '' }]);
    expect(etichetta('S3')).toBe('Sessione 3');
  });

  it('senza titolo e con un menuId che il menu non ha: "Sessione <n>"', async () => {
    server.next.push(PAGE_FATT);
    await monta([{ id: 'S2', title: '', menuId: 'menu.sparita' }]);
    expect(etichetta('S2')).toBe('Sessione 2');
  });

  it('il ripristino tiene il menuId della scheda (evidenza nel menu, SXADV-5658)', async () => {
    server.next.push(PAGE_FATT);
    await monta([{ id: 'S1', title: 'Fatt. massiva', menuId: 'menu.fatt' }]);
    expect((schede().find((t) => t.sid === 'S1') as unknown as { menuId?: string }).menuId).toBe('menu.fatt');
  });
});
