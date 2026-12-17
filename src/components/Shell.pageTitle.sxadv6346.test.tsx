import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ServerResponse, UITree } from '../types/ui';

// SXADV-6346 (parte 2): il titolo della pagina di un dettaglio dipende dal
// record. CORE (ToolViewState.getTitle) lo compone "<titolo vista> - Nuovo
// Record" finche' il record e' in inserimento (ADD_TEXT) e "<titolo vista> -
// Dettaglio" una volta salvato (DETAIL_TEXT). Oggi viaggia solo dentro il
// template in cache: dopo il Salva di un record nuovo la pagina resta
// "... - Nuovo Record", e un template messo in cache su un record nuovo da'
// "Nuovo Record" anche al record esistente aperto dopo (MC).
//
// Il contratto provato qui: ogni risposta a due fasi (M, MC, D) porta in
// RADICE `pageTitle`; la Shell lo mette in `ui.title` della scheda in tutti e
// tre i percorsi, senza toccare il template in cache. Senza `pageTitle`,
// `ui.title` e' esattamente quello del template (nessuna regressione); le rese
// non a due fasi tengono il proprio `ui.title`.
//
// Il motore di prova (Shell eseguita come funzione dentro un finto motore di
// hook, gestori veri riconosciuti dal sorgente) e' lo stesso di
// Shell.staleTemplateKey.test.tsx: vedi la spiegazione li'.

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


/** Il template come lo tiene la cache (lettura, per verificare che non cambi). */
function cached(key: string): UITree | undefined {
  return getTemplate(key);
}

// ───────────────────────────────────────────────────────────── risposte tipo
const KEY = 'batchFattDetail:2';
const TPL_TITLE_NEW = 'Fatt. massiva - Nuovo Record';
const TITLE_NEW = 'Fatt. massiva - Nuovo Record';
const TITLE_DETAIL = 'Fatt. massiva - Dettaglio';

function template(title: string): UITree {
  return {
    rows: [{ id: 'r0', cells: [{ elementType: 1, control: { name: 'descrizione', id: 'descrizione', type: 'text', editable: true } }] }],
    pageType: 2,
    path: 'S1-4',
    viewName: 'batchFattDetail',
    viewType: 'detail',
    title,
  } as unknown as UITree;
}

/** M: METADATA+DATA, template incluso. `pageTitle` solo se dato. */
function m(tplTitle: string, pageTitle?: string, extra: Record<string, unknown> = {}) {
  return {
    templateKey: KEY,
    template: template(tplTitle),
    values: { descrizione: 'A' },
    dynProps: {},
    bindings: { '': 'S1-4' },
    scopePaths: { '': 'S1-4' },
    toolbar: [],
    ...(pageTitle !== undefined ? { pageTitle } : {}),
    ...extra,
  };
}

/** MC: come M ma senza il blob del template (il client ce l'ha). */
function mc(pageTitle?: string) {
  const { template: _t, ...rest } = m('ignored', pageTitle);
  void _t;
  return { ...rest, values: { descrizione: 'B' }, bindings: { '': 'S1-9' }, scopePaths: { '': 'S1-9' } };
}

/** D: solo dati, `pageTitle` in RADICE (non dentro `ui`). */
function d(pageTitle?: string) {
  return {
    ui: { dataOnly: true, templateKey: KEY, values: { descrizione: 'C' }, dynProps: {}, path: 'S1-4' },
    toolbar: [],
    ...(pageTitle !== undefined ? { pageTitle } : {}),
  };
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

// ─────────────────────────────────────────────────────── pageTitle in radice
describe('SXADV-6346: pageTitle della risposta diventa il titolo della scheda', () => {
  it('M: ui.title e\' il pageTitle della risposta, non il titolo del template', () => {
    arriva(m('Fatt. massiva - Dettaglio', TITLE_NEW, { newRecord: true }));
    expect(tab().ui?.title).toBe(TITLE_NEW);
  });

  it('MC: ui.title e\' il pageTitle della risposta anche col template preso dalla cache', () => {
    // Template messo in cache mentre si era su un record NUOVO...
    arriva(m(TPL_TITLE_NEW, TITLE_NEW, { newRecord: true }));
    // ...poi si apre un record esistente della stessa vista: MC.
    arriva(mc(TITLE_DETAIL));
    expect(tab().ui?.title).toBe(TITLE_DETAIL);
  });

  it('D: ui.title e\' il pageTitle in radice della risposta a soli dati', () => {
    arriva(m(TPL_TITLE_NEW));
    arriva(d(TITLE_DETAIL));
    expect(tab().ui?.title).toBe(TITLE_DETAIL);
  });

  it('Salva su un record nuovo: da "Nuovo Record" a "Dettaglio" con la risposta D', () => {
    arriva(m(TPL_TITLE_NEW, TITLE_NEW, { newRecord: true }));
    expect(tab().ui?.title).toBe(TITLE_NEW);
    // Il Salva risponde a soli dati: il record non e' piu' in inserimento.
    arriva(d(TITLE_DETAIL));
    expect(tab().ui?.title).toBe(TITLE_DETAIL);
  });

  it('D che resta sul record nuovo (Post, cambio campo) tiene "Nuovo Record"', () => {
    arriva(m('Fatt. massiva - Dettaglio', TITLE_NEW, { newRecord: true }));
    arriva(d(TITLE_NEW));
    expect(tab().ui?.title).toBe(TITLE_NEW);
  });

  it('pageTitle vince anche quando il D ha un breadcrumb portato avanti', () => {
    arriva(m(TPL_TITLE_NEW, TITLE_NEW, { breadcrumbs: '<a>Home</a>' }));
    arriva(d(TITLE_DETAIL));
    expect(tab().ui?.title).toBe(TITLE_DETAIL);
    expect(tab().ui?.breadcrumbs).toBe('<a>Home</a>');
  });
});

// ─────────────────────────────────────────────── il template in cache non cambia
describe('SXADV-6346: il titolo per pagina non scrive nel template in cache', () => {
  it('dopo M con pageTitle il template in cache tiene il suo titolo', () => {
    arriva(m(TPL_TITLE_NEW, TITLE_DETAIL));
    expect(cached(KEY)?.title).toBe(TPL_TITLE_NEW);
  });

  it('dopo D con pageTitle il template in cache tiene il suo titolo', () => {
    arriva(m(TPL_TITLE_NEW));
    arriva(d(TITLE_DETAIL));
    expect(cached(KEY)?.title).toBe(TPL_TITLE_NEW);
  });

  it('dopo MC con pageTitle il template in cache tiene il suo titolo', () => {
    arriva(m(TPL_TITLE_NEW));
    arriva(mc(TITLE_DETAIL));
    expect(cached(KEY)?.title).toBe(TPL_TITLE_NEW);
  });

  it('M senza valori (hydrate rende il template stesso): il pageTitle non lo sporca', () => {
    // values/dynProps/bindings/scopePaths vuoti: hydrate restituisce l'oggetto
    // del template cosi' com'e'. Scriverci sopra il titolo sporca la cache.
    arriva({ templateKey: KEY, template: template(TPL_TITLE_NEW), values: {}, dynProps: {}, toolbar: [], pageTitle: TITLE_DETAIL });
    expect(tab().ui?.title).toBe(TITLE_DETAIL);
    expect(cached(KEY)?.title).toBe(TPL_TITLE_NEW);
  });

  it('una risposta successiva senza pageTitle sulla stessa chiave rivede il titolo del template', () => {
    arriva(m(TPL_TITLE_NEW, TITLE_DETAIL));
    arriva(mc());
    expect(tab().ui?.title).toBe(TPL_TITLE_NEW);
  });
});

// ──────────────────────────────────────────── senza pageTitle: come prima
describe('senza pageTitle: titolo del template, come prima (nessuna regressione)', () => {
  it('M senza pageTitle: ui.title e\' quello del template', () => {
    arriva(m(TPL_TITLE_NEW));
    expect(tab().ui?.title).toBe(TPL_TITLE_NEW);
  });

  it('MC senza pageTitle: ui.title e\' quello del template in cache', () => {
    arriva(m(TPL_TITLE_NEW));
    arriva(mc());
    expect(tab().ui?.title).toBe(TPL_TITLE_NEW);
  });

  it('D senza pageTitle: ui.title e\' quello del template in cache', () => {
    arriva(m(TPL_TITLE_NEW));
    arriva(d());
    expect(tab().ui?.title).toBe(TPL_TITLE_NEW);
  });

  it('D senza pageTitle dopo un M con pageTitle: ui.title torna quello del template', () => {
    // Contratto: assente pageTitle, ui.title e' ESATTAMENTE il titolo del template.
    arriva(m(TPL_TITLE_NEW, TITLE_DETAIL));
    arriva(d());
    expect(tab().ui?.title).toBe(TPL_TITLE_NEW);
  });

  it('resa completa (non a due fasi): tiene il proprio ui.title', () => {
    arriva({ ui: { ...template('Festivita'), path: 'S1-6' }, toolbar: [] });
    expect(tab().ui?.title).toBe('Festivita');
  });

  it('pezza di riga (rowUpdate) su una vista a due fasi: il titolo resta quello a schermo', () => {
    arriva(m(TPL_TITLE_NEW, TITLE_DETAIL));
    arriva({ ui: { rowUpdate: true, position: 0, rows: [{ id: 'r0', cells: [] }] } });
    expect(tab().ui?.title).toBe(TITLE_DETAIL);
  });
});
