// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from 'antd';
import type { ServerResponse, UITree } from '../types/ui';
import { registerBuiltinControls } from '../controls/builtins/index';

// SXADV-6346 (parte 5) — headerShown="false" su una <View>.
//
// Il legacy mostra il titolo della pagina solo nella testata della vista, che con
// headerShown="false" non si stampa. CORE ora manda, per la vista radice con
// headerShown="false", `pageTitle: ""` (presente e vuoto) e nessun `ui.title` nel
// template: il "" serve proprio a far sparire il titolo di un template gia' in cache
// che un titolo lo aveva.
//
// Contratto lato client provato qui: `pageTitle: ""` su una risposta M, MC o D porta
// la scheda a NESSUN titolo (ui.title vuoto/assente) anche se il template in cache ne
// ha uno, e la videata (ViewRenderer) non disegna nessun elemento .view-title. Senza
// pageTitle resta il titolo del template (nessuna regressione); il template in cache
// non viene toccato.
//
// Motore della Shell: quello di Shell.pageTitle.sxadv6346.test.tsx (copiato); la
// videata si monta davvero (jsdom, antd) con la `ui` che la Shell ha messo nella scheda.

registerBuiltinControls();

const rt = vi.hoisted(() => ({
  active: false,
  i: 0,
  slots: [] as { v: unknown }[],
  callbacks: [] as ((...a: never[]) => unknown)[],
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  type AnyFn = (...a: never[]) => unknown;
  const slot = (init: () => unknown) => {
    const i = rt.i++;
    if (!rt.slots[i]) rt.slots[i] = { v: init() };
    return rt.slots[i];
  };
  const on = <F extends AnyFn>(real: F, fake: AnyFn): F =>
    ((...a: never[]) => (rt.active ? fake(...a) : real(...a))) as unknown as F;
  const over = {
    useState: on(actual.useState as AnyFn, ((init: unknown) => {
      const s = slot(() => (typeof init === 'function' ? (init as () => unknown)() : init));
      const set = (nv: unknown) => {
        s.v = typeof nv === 'function' ? (nv as (p: unknown) => unknown)(s.v) : nv;
      };
      return [s.v, set];
    }) as AnyFn),
    useReducer: on(actual.useReducer as AnyFn, ((reducer: (s: unknown, a: unknown) => unknown, init: unknown) => {
      const s = slot(() => init);
      return [s.v, (a: unknown) => { s.v = reducer(s.v, a); }];
    }) as AnyFn),
    useRef: on(actual.useRef as AnyFn, ((init: unknown) => slot(() => ({ current: init })).v) as AnyFn),
    useCallback: on(actual.useCallback as AnyFn, ((fn: AnyFn) => { rt.callbacks.push(fn); return fn; }) as AnyFn),
    useMemo: on(actual.useMemo as AnyFn, ((f: () => unknown) => f()) as AnyFn),
    useEffect: on(actual.useEffect as AnyFn, (() => {}) as AnyFn),
    useLayoutEffect: on(actual.useLayoutEffect as AnyFn, (() => {}) as AnyFn),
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

// Hook della Shell che passano da antd o dal browser: estranei alla prova.
vi.mock('../hooks/feedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/feedback')>()),
  useFeedback: () => ({
    showServerMessages: () => {}, error: () => {}, warning: () => {}, info: () => {}, failure: () => {},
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

// Il server: si registra cosa la scheda manda, si risponde quello che il caso
// prepara (di default una risposta vuota, che non tocca la scheda).
const server = vi.hoisted(() => ({
  postAction: [] as { action: string; params: Record<string, string> }[],
  next: [] as unknown[],
}));
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  postAction: async (action: string, params: Record<string, string>) => {
    server.postAction.push({ action, params: { ...params } });
    return server.next.shift() ?? {};
  },
  executeMenuItem: async () => server.next.shift() ?? {},
  subscribeInFlight: () => () => {},
}));

const { default: Shell } = await import('./Shell');
const { clearTemplates, getTemplate } = await import('../services/templateCache');

// Il minimo di browser che i gestori toccano (cursore, fuoco). Messo DOPO gli
// import: alcuni moduli, al caricamento, scrivono sul documento se c'e'.
class FakeHTMLElement {}
Object.assign(globalThis, {
  requestAnimationFrame: () => 0,
  // Le briciole si analizzano col DOMParser: qui basta che non ce ne siano.
  DOMParser: (globalThis as { DOMParser?: unknown }).DOMParser ?? class {
    parseFromString() { return { querySelectorAll: () => [] }; }
  },
  cancelAnimationFrame: () => {},
  HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement ?? FakeHTMLElement,
  document: (globalThis as { document?: unknown }).document ?? {
    body: { style: {} },
    activeElement: null,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  },
});


const props = { menuItems: [], loginInfo: { login: '44AMM' }, onLogout: () => {}, onReloadMenu: () => {} };

/** Un disegno della Shell: aggiorna le chiusure dei gestori. */
function render(): void {
  rt.active = true;
  rt.i = 0;
  rt.callbacks = [];
  try {
    (Shell as unknown as (p: typeof props) => unknown)(props);
  } finally {
    rt.active = false;
  }
}

/** Il gestore della Shell riconosciuto da un pezzo del suo sorgente (senza
 *  apici: il sorgente trasformato li riscrive doppi). */
function handler<F>(marker: string): F {
  const found = rt.callbacks.filter((f) => f.toString().includes(marker));
  if (found.length !== 1) throw new Error(`gestore "${marker}": trovati ${found.length}`);
  return found[0] as unknown as F;
}

const processResponseInner = () =>
  handler<(tabKey: string, resp: ServerResponse) => void>('Sessione scaduta. Effettuare nuovamente il login.');

/** La scheda di lavoro (sempre tab_1 / S1 in questi casi). */
function tab(): { key: string; sid: string; templateKey?: string; bindings?: unknown; scopePaths?: unknown; ui?: UITree } {
  const tabs = rt.slots.find((s) => Array.isArray(s.v) && (s.v as { key?: string }[])[0]?.key === 'tab_1');
  return (tabs!.v as ReturnType<typeof tab>[])[0];
}

/** Applica una risposta del server alla scheda, come all'arrivo. */
function arriva(resp: unknown): void {
  render();
  processResponseInner()('tab_1', resp as ServerResponse);
  render();
}


const KEY = 'cruscottoDetail:2';
const TPL_TITLE = 'Cruscotto - Dettaglio';

function template(title?: string): UITree {
  return {
    rows: [{ id: 'r0', cells: [{ elementType: 1, colspan: 1, control: { name: 'descrizione', id: 'descrizione', type: 'text', editable: true } }] }],
    pageType: 2,
    path: 'S1-4',
    viewName: 'cruscottoDetail',
    viewType: 'detail',
    ...(title !== undefined ? { title } : {}),
  } as unknown as UITree;
}

function m(tplTitle: string | undefined, pageTitle?: string) {
  return {
    templateKey: KEY,
    template: template(tplTitle),
    values: { descrizione: 'A' },
    dynProps: {},
    bindings: { '': 'S1-4' },
    scopePaths: { '': 'S1-4' },
    toolbar: [],
    ...(pageTitle !== undefined ? { pageTitle } : {}),
  };
}

function mc(pageTitle?: string) {
  const { template: _t, ...rest } = m('ignored', pageTitle);
  void _t;
  return { ...rest, values: { descrizione: 'B' } };
}

function d(pageTitle?: string) {
  return {
    ui: { dataOnly: true, templateKey: KEY, values: { descrizione: 'C' }, dynProps: {}, path: 'S1-4' },
    toolbar: [],
    ...(pageTitle !== undefined ? { pageTitle } : {}),
  };
}

// ───────────────────────────────────────────── la videata montata davvero
const { default: ViewRenderer } = await import('./ViewRenderer');
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  class FakeRO { observe() {} unobserve() {} disconnect() {} }
  (globalThis as Record<string, unknown>).ResizeObserver = FakeRO;
  if (!window.matchMedia) {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {},
      addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});

/** Monta la videata con la ui della scheda; restituisce i .view-title disegnati. */
function viewTitles(ui: UITree | undefined): string[] {
  expect(ui, 'la scheda ha una ui').toBeDefined();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      <App>
        <ViewRenderer ui={ui!} onAction={vi.fn()} onChange={vi.fn()} />
      </App>,
    );
  });
  return Array.from(host.querySelectorAll('.view-title')).map((e) => e.textContent ?? '');
}

beforeEach(() => {
  rt.slots = [];
  rt.callbacks = [];
  server.postAction = [];
  server.next = [];
  clearTemplates();
  render();
  const active = rt.slots.find((s) => s.v === 'home');
  active!.v = 'tab_1';
  render();
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe('SXADV-6346 headerShown=false: pageTitle "" toglie il titolo', () => {
  it('M con pageTitle "" e template con titolo: nessun titolo, nessun .view-title', () => {
    arriva(m(TPL_TITLE, ''));
    expect(tab().ui?.title ?? '').toBe('');
    expect(viewTitles(tab().ui)).toEqual([]);
  });

  it('M con pageTitle "" e template senza titolo (come lo manda CORE): nessun .view-title', () => {
    arriva(m(undefined, ''));
    expect(tab().ui?.title ?? '').toBe('');
    expect(viewTitles(tab().ui)).toEqual([]);
  });

  it('MC con pageTitle "" su un template in cache che il titolo lo aveva: niente titolo', () => {
    arriva(m(TPL_TITLE));
    arriva(mc(''));
    expect(tab().ui?.title ?? '').toBe('');
    expect(viewTitles(tab().ui)).toEqual([]);
  });

  it('D con pageTitle "" dopo un M col titolo: niente titolo', () => {
    arriva(m(TPL_TITLE, TPL_TITLE));
    arriva(d(''));
    expect(tab().ui?.title ?? '').toBe('');
    expect(viewTitles(tab().ui)).toEqual([]);
  });

  it('pageTitle "" non scrive nel template in cache', () => {
    arriva(m(TPL_TITLE, ''));
    expect(getTemplate(KEY)?.title).toBe(TPL_TITLE);
  });
});

describe('headerShown=true (default): nessun cambiamento', () => {
  it('M con pageTitle non vuoto: il titolo e\' disegnato una volta', () => {
    arriva(m(TPL_TITLE, TPL_TITLE));
    expect(tab().ui?.title).toBe(TPL_TITLE);
    expect(viewTitles(tab().ui)).toEqual([TPL_TITLE]);
  });

  it('D senza pageTitle: resta il titolo del template', () => {
    arriva(m(TPL_TITLE));
    arriva(d());
    expect(tab().ui?.title).toBe(TPL_TITLE);
    expect(viewTitles(tab().ui)).toEqual([TPL_TITLE]);
  });
});
