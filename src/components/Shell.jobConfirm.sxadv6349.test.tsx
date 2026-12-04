import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactElement } from 'react';
import type { ErrorItem, LoginInfo, MenuItem } from '../types/ui';

// SXADV-6349 — Fatturazione massiva, "Contabilizza documenti": un'azione di
// workflow (action=workflow.Action) con barra di avanzamento che gira come job
// e alla fine fa una domanda ("Ci sono numeri da recuperare ...").
//
// Contratto (CORE: Session.runTask, JSONProgressCommand, SingleJobRunner,
// workflow/ActionCommand; legacy ui.js updatePage/processOkCancel):
//   - la richiesta che non finisce in 25 s risponde
//     { uiData: { showProgress, progress?, trackAsynchJob }, errors: [], sid };
//   - JSONProgress, finche' il job e' VIVO, risponde { trackAsynchJob: true,
//     progress: n } con n qualunque: anche -1 (azione fallita o ferma su una
//     domanda, ma il thread sta ancora rendendo la pagina) e 100/99. Il
//     risultato arriva SOLO con la prima risposta SENZA trackAsynchJob: la
//     pagina rifatta e gli `errors`, CONFIRMATION comprese;
//   - una CONFIRMATION si accetta rigiocando la richiesta ORIGINALE (quella che
//     ha avviato il job: stessa action, parametri, valori di form) con
//     messages=<mnemonic>, (YESNOCANCEL: <mnemonic>:S, / :N,); le risposte di
//     domande successive nello stesso rigioco si accumulano; Annulla = niente.
//
// Motore: quello di Shell.progressBar.sxadv6309.test.tsx (la Shell si esegue
// come funzione, effetti e timer finti veri, il velo LoadingOverlay eseguito
// con lo stesso motore). Il feedback e' finto e registra le finestre con i loro
// gestori, come Shell.menuConfirm.sxadv5952.test.tsx: "premere OK" = onAnswer,
// "premere Annulla" = onCancel. Il server registra ogni richiesta.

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
const { renderToStaticMarkup } = await import('react-dom/server');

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

const MENU: MenuItem[] = [{ id: 'menu.fatt', description: 'Fatturazione massiva', leaf: true }];
const LOGIN: LoginInfo = { login: '44AMM' } as LoginInfo;

type El = ReactElement<Record<string, unknown>>;
type Props = { menuItems: MenuItem[]; loginInfo: LoginInfo; onLogout: () => void; onReloadMenu: () => void };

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

/** Il testo del velo della scheda; null se il velo non c'e'. */
function testoVelo(): string | null {
  osservaVelo();
  if (!find((e) => e.type === LoadingOverlay)) return null;
  const html = renderToStaticMarkup(velo.uscita as ReactElement);
  return html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

const PERCENTUALE = /\d+\s*%/;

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

/** Il prossimo giro di JSONProgress risponde `resp`: si aspetta che venga chiesto e applicato. */
async function giro(resp: unknown, cosa = 'la Shell interroga ancora JSONProgress'): Promise<void> {
  const prima = server.serviti;
  if (server.inVolo) {
    const r = server.inVolo;
    server.inVolo = null;
    r(resp);
  } else {
    server.progress.push(resp);
  }
  for (let t = 0; t < 120 && server.serviti <= prima; t++) await passa(100);
  expect(server.serviti, cosa).toBeGreaterThan(prima);
  await passa(0);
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
const fatturazione = (): Scheda | undefined => schede().find((x) => x.ui?.viewName === 'batchFattDetail');

/** I gestori che la Shell da' alla videata (ViewRenderer). */
function videata(): { onAction: (a: string, p?: Record<string, string>) => Promise<unknown>; onChange: (n: string, v: unknown) => void } {
  const v = find((e) => typeof e.props.onAction === 'function' && typeof e.props.onChange === 'function'
    && typeof e.props.onGridChange === 'function');
  expect(v, 'la videata della scheda').toBeDefined();
  return v!.props as never;
}

// ─────────────────────────────────────────────────────────────── i dati

const MNEMO = 'BATCH_FATT_RECUPERI_FT';
const DOMANDA: ErrorItem = {
  mnemonic: MNEMO,
  type: 'CONFIRMATION',
  message: 'ATTENZIONE: Ci sono numeri da recuperare (FT 12, 13). Si vuole proseguire?',
} as ErrorItem;
const DOMANDA2: ErrorItem = {
  mnemonic: 'BATCH_FATT_DATA_PASSATA',
  type: 'CONFIRMATION',
  message: 'La data di registrazione e\' nel passato. Si vuole proseguire?',
} as ErrorItem;

const PAGINA_FATT = {
  ui: { rows: [], path: 'S1-3', pageType: 0, viewName: 'batchFattDetail', title: 'Fatturazione massiva' },
  toolbar: [],
  uiData: {},
};

/** La pagina rifatta alla fine del job (con gli errori che si vuole). */
const finale = (title: string, errors: ErrorItem[] = []) => ({
  ui: { rows: [], path: 'S1-3', pageType: 0, viewName: 'batchFattDetail', title },
  toolbar: [{ id: 'tb1', text: 'Contabilizza documenti', handler: 'workflow.Action' }],
  uiData: {},
  errors,
  sid: 'S1',
});

/** Solo la domanda, come la manda il risultato di un job che si e' fermato su una conferma. */
const finaleConDomanda = (d: ErrorItem = DOMANDA) => ({ ...finale('Fatturazione massiva', [d]) });

const AVVIO_JOB = { uiData: { showProgress: true, progress: true, trackAsynchJob: true }, errors: [], sid: 'S1' };
const AVVIO_JOB_SENZA_PCT = { uiData: { showProgress: true, trackAsynchJob: true }, errors: [], sid: 'S1' };
const inCorso = (progress: number) => ({ trackAsynchJob: true, progress });

/** I parametri del pulsante "Contabilizza documenti" (azione di workflow su un rigo). */
const PARAMS_AZIONE = { option1: 'CONTABILIZZA', navpath: 'S1-3' };

/** Apre Fatturazione massiva, scrive la data e lancia "Contabilizza documenti"; il server risponde `avvio`. */
async function contabilizza(avvio: unknown = AVVIO_JOB): Promise<void> {
  server.menu.set('menu.fatt', PAGINA_FATT);
  await voceDiMenu('menu.fatt');
  expect(fatturazione(), 'la scheda di Fatturazione massiva').toBeDefined();
  videata().onChange('dataRegistrazione', '04/12/2026');
  await passa(0);
  server.next.push(avvio);
  void videata().onAction('workflow.Action', { ...PARAMS_AZIONE });
  await passa(0);
}

const azioni = () => server.posts.filter((p) => p.action === 'workflow.Action');
const ultimaDomanda = () => dialogs.shown.filter((d) => d.errors.some((e) => e.type === 'CONFIRMATION' || e.type === 'YESNOCANCEL')).at(-1);

/** Preme OK (o Si'/No) sull'ultima finestra di conferma. */
async function rispondi(answer: 'yes' | 'no' = 'yes'): Promise<void> {
  const d = ultimaDomanda();
  expect(d, 'una finestra di conferma').toBeDefined();
  const prompt = d!.errors.find((e) => e.type === 'CONFIRMATION' || e.type === 'YESNOCANCEL')!;
  expect(d!.handlers.onAnswer, 'la finestra ha il gestore di OK').toBeTypeOf('function');
  d!.handlers.onAnswer!(prompt, answer);
  await passa(0);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  rt.slots = [];
  rt.effects = [];
  smontaVelo();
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
  await passa(0);
});

afterEach(() => {
  smontaVelo();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ─────────────────────────────────────────────────────────────── le prove

describe('SXADV-6349 1. l\'attesa del job finisce solo con la risposta senza trackAsynchJob', () => {
  it('progress -1 con trackAsynchJob: il job e\' ancora vivo, si continua a interrogare JSONProgress', async () => {
    await contabilizza();
    await giro(inCorso(40));
    await giro(inCorso(-1));
    expect(testoVelo(), 'il velo resta: il risultato non e\' ancora arrivato').not.toBeNull();
    expect(dialogs.shown, 'nessun messaggio prima del risultato').toHaveLength(0);
    await giro(finale('Fatturazione massiva - contabilizzata'), 'dopo progress -1 la Shell interroga ancora JSONProgress');
    expect(fatturazione()?.ui?.title).toBe('Fatturazione massiva - contabilizzata');
    expect(testoVelo()).toBeNull();
  });

  it.each([100, 99])('progress %i con trackAsynchJob: il job e\' ancora vivo, si continua a interrogare', async (n) => {
    await contabilizza();
    await giro(inCorso(n));
    expect(testoVelo(), 'il velo resta').not.toBeNull();
    await giro(finale('Fatturazione massiva - contabilizzata'), `dopo progress ${n} la Shell interroga ancora JSONProgress`);
    expect(fatturazione()?.ui?.title).toBe('Fatturazione massiva - contabilizzata');
    expect(testoVelo()).toBeNull();
  });

  it('progress -1 ripetuto per piu\' giri, poi il risultato con un errore: errore mostrato e pagina aggiornata', async () => {
    await contabilizza();
    await giro(inCorso(-1));
    await giro(inCorso(-1), 'secondo giro con progress -1');
    await giro(inCorso(-1), 'terzo giro con progress -1');
    const err = { type: 'ERROR', message: 'Documento 15 senza causale contabile' } as ErrorItem;
    await giro(finale('Fatturazione massiva - esito', [err]), 'il risultato dopo i giri a -1');
    expect(dialogs.shown.some((d) => d.errors.some((e) => e.message === err.message)), 'l\'errore del risultato').toBe(true);
    expect(fatturazione()?.ui?.title).toBe('Fatturazione massiva - esito');
  });

  it('alla prima risposta senza trackAsynchJob smette di interrogare', async () => {
    await contabilizza();
    await giro(inCorso(10));
    await giro(finale('Fatturazione massiva - contabilizzata'));
    const chiamate = server.progressCalls;
    await passa(15000);
    expect(server.progressCalls, 'nessun JSONProgress dopo il risultato').toBe(chiamate);
    expect(testoVelo()).toBeNull();
    expect(fatturazione()?.loading).toBeFalsy();
  });

  it('una risposta a -1 non viene elaborata come risultato: nessuna pagina vuota, nessun messaggio', async () => {
    await contabilizza();
    await giro(inCorso(-1));
    expect(fatturazione()?.ui?.title, 'la pagina resta quella di prima').toBe('Fatturazione massiva');
    expect(fatturazione()?.loading, 'la scheda e\' ancora in attesa').toBe(true);
  });
});

describe('SXADV-6349 1b. riavvio programmato: millisToRestart non chiude l\'attesa', () => {
  // JSONProgressCommand aggiunge millisToRestart a QUALUNQUE risposta quando e'
  // programmato un riavvio del servizio, anche a quella del job ancora vivo.
  it.each([0, -1])('progress %i con millisToRestart e trackAsynchJob: si continua a interrogare, poi il risultato si elabora', async (n) => {
    await contabilizza();
    await giro({ trackAsynchJob: true, progress: n, millisToRestart: 600000 });
    expect(testoVelo(), 'il velo resta: il risultato non e\' ancora arrivato').not.toBeNull();
    expect(fatturazione()?.loading, 'la scheda e\' ancora in attesa').toBe(true);
    expect(dialogs.shown, 'nessun messaggio prima del risultato').toHaveLength(0);
    await giro({ trackAsynchJob: true, progress: n, millisToRestart: 595000 },
      `dopo progress ${n} con millisToRestart la Shell interroga ancora JSONProgress`);
    await giro({ ...finaleConDomanda(), millisToRestart: 590000 }, 'il risultato del job');
    expect(ultimaDomanda()?.errors.some((e) => e.mnemonic === MNEMO), 'la domanda del risultato').toBe(true);
    expect(testoVelo()).toBeNull();
  });
});

describe('SXADV-6349 2. CONFIRMATION nel risultato finale del job: finestra di conferma', () => {
  it('mostra la domanda col suo messaggio, con OK e Annulla', async () => {
    await contabilizza();
    await giro(inCorso(50));
    await giro(finaleConDomanda());
    const d = ultimaDomanda();
    expect(d, 'la finestra di conferma').toBeDefined();
    const e = d!.errors.find((x) => x.mnemonic === MNEMO);
    expect(e?.type).toBe('CONFIRMATION');
    expect(e?.message).toMatch(/numeri da recuperare/);
    expect(d!.handlers.onAnswer, 'OK').toBeTypeOf('function');
    expect(d!.handlers.onCancel, 'Annulla').toBeTypeOf('function');
  });

  it('la domanda arriva anche dopo giri a -1 (azione ferma sulla domanda, thread che rende la pagina)', async () => {
    await contabilizza();
    await giro(inCorso(-1));
    await giro(finaleConDomanda(), 'dopo progress -1 la Shell interroga ancora JSONProgress');
    expect(ultimaDomanda()?.errors.some((e) => e.mnemonic === MNEMO)).toBe(true);
  });
});

describe('SXADV-6349 3. OK rigioca la richiesta che ha avviato il job', () => {
  it('OK manda workflow.Action con gli stessi parametri e valori di form, piu\' messages=<mnemonic>,', async () => {
    await contabilizza();
    await giro(finaleConDomanda());
    const prima = server.posts.length;
    server.next.push(finale('Fatturazione massiva - contabilizzata'));
    await rispondi('yes');
    const dopo = server.posts.slice(prima);
    expect(dopo.map((p) => p.action), 'la richiesta mandata da OK').toEqual(['workflow.Action']);
    const orig = azioni()[0];
    const replay = dopo[0];
    expect(replay.params.option1).toBe('CONTABILIZZA');
    expect(replay.params.navpath).toBe('S1-3');
    expect(replay.params.messages).toBe(`${MNEMO},`);
    const resto = Object.fromEntries(Object.entries(replay.params).filter(([k]) => k !== 'messages'));
    expect(resto, 'gli stessi parametri della richiesta originale').toEqual(orig.params);
    expect(replay.fv?.dataRegistrazione, 'lo stesso valore di form').toBe('04/12/2026');
    expect(replay.sid).toBe(orig.sid);
  });

  it('OK non manda un Post generico', async () => {
    await contabilizza();
    await giro(finaleConDomanda());
    const prima = server.posts.length;
    await rispondi('yes');
    expect(server.posts.slice(prima).some((p) => p.action === 'Post')).toBe(false);
  });

  it('il rigioco che finisce subito: la pagina rifatta si elabora', async () => {
    await contabilizza();
    await giro(finaleConDomanda());
    server.next.push(finale('Fatturazione massiva - contabilizzata'));
    await rispondi('yes');
    expect(fatturazione()?.ui?.title).toBe('Fatturazione massiva - contabilizzata');
    expect(testoVelo()).toBeNull();
  });

  it('il rigioco che va di nuovo in job: l\'attesa riparte e l\'esito finale si elabora', async () => {
    await contabilizza();
    await giro(inCorso(30));
    await giro(finaleConDomanda());
    server.next.push(AVVIO_JOB);
    await rispondi('yes');
    expect(azioni(), 'il rigioco e\' una workflow.Action').toHaveLength(2);
    expect(testoVelo(), 'il velo del secondo job').not.toBeNull();
    await giro(inCorso(60), 'il secondo job viene interrogato');
    await giro(inCorso(-1), 'il secondo job a -1 e\' ancora vivo');
    await giro(finale('Fatturazione massiva - contabilizzata'), 'il risultato del secondo job');
    expect(fatturazione()?.ui?.title).toBe('Fatturazione massiva - contabilizzata');
    expect(testoVelo()).toBeNull();
    expect(fatturazione()?.loading).toBeFalsy();
  });

  it('una seconda domanda nel rigioco accumula le risposte in messages', async () => {
    await contabilizza();
    await giro(finaleConDomanda());
    server.next.push(AVVIO_JOB);
    await rispondi('yes');
    await giro(finaleConDomanda(DOMANDA2), 'il job del rigioco viene interrogato');
    expect(ultimaDomanda()?.errors.some((e) => e.mnemonic === DOMANDA2.mnemonic), 'la seconda domanda').toBe(true);
    server.next.push(finale('Fatturazione massiva - contabilizzata'));
    await rispondi('yes');
    const ultime = azioni();
    expect(ultime, 'originale + due rigiochi').toHaveLength(3);
    expect(ultime[2].params.messages).toBe(`${MNEMO},${DOMANDA2.mnemonic},`);
    expect(ultime[2].params.option1).toBe('CONTABILIZZA');
    expect(ultime[2].fv?.dataRegistrazione).toBe('04/12/2026');
    expect(fatturazione()?.ui?.title).toBe('Fatturazione massiva - contabilizzata');
  });

  it('YESNOCANCEL nel risultato del job: No rigioca con messages=<mnemonic>:N,', async () => {
    await contabilizza();
    const yn = { ...DOMANDA, type: 'YESNOCANCEL' } as ErrorItem;
    await giro(finaleConDomanda(yn));
    const prima = server.posts.length;
    await rispondi('no');
    const dopo = server.posts.slice(prima);
    expect(dopo.map((p) => p.action)).toEqual(['workflow.Action']);
    expect(dopo[0].params.messages).toBe(`${MNEMO}:N,`);
  });
});

describe('SXADV-6349 4. Annulla: nessuna richiesta, la scheda resta utilizzabile', () => {
  it('Annulla non manda niente, il velo sparisce, la scheda accetta l\'azione dopo', async () => {
    await contabilizza();
    await giro(inCorso(50));
    await giro(finaleConDomanda());
    const posts = server.posts.length;
    const progress = server.progressCalls;
    ultimaDomanda()!.handlers.onCancel!();
    await passa(10000);
    expect(server.posts.length, 'nessuna postAction dopo Annulla').toBe(posts);
    expect(server.progressCalls, 'nessun JSONProgress dopo Annulla').toBe(progress);
    expect(testoVelo()).toBeNull();
    expect(fatturazione()?.loading).toBeFalsy();
    // La scheda risponde ancora: un'altra azione parte davvero.
    void videata().onAction('Refresh');
    await passa(0);
    expect(server.posts.length, 'l\'azione dopo Annulla parte').toBe(posts + 1);
  });
});

describe('SXADV-6349 5. regressioni', () => {
  it('job che finisce normalmente: progress 0..n, poi il risultato senza domande', async () => {
    await contabilizza();
    for (const n of [0, 20, 70]) await giro(inCorso(n));
    expect(testoVelo()).not.toBeNull();
    await giro(finale('Fatturazione massiva - contabilizzata'));
    expect(testoVelo()).toBeNull();
    expect(fatturazione()?.ui?.title).toBe('Fatturazione massiva - contabilizzata');
    expect(ultimaDomanda()).toBeUndefined();
    expect(server.progressSids.every((s) => s === 'S1')).toBe(true);
  });

  it('percentuale mostrata quando il job la dichiara (showProgress e progress true)', async () => {
    await contabilizza(AVVIO_JOB);
    await giro(inCorso(37));
    expect(testoVelo()).toMatch(/37\s*%/);
  });

  it('nessuna percentuale quando il job non la dichiara (uiData.progress assente)', async () => {
    await contabilizza(AVVIO_JOB_SENZA_PCT);
    await giro(inCorso(37));
    expect(testoVelo()).not.toBeNull();
    expect(testoVelo()).not.toMatch(PERCENTUALE);
  });

  it('CONFIRMATION diretta (senza job): OK rigioca la sua richiesta con messages', async () => {
    await contabilizza({ ...finaleConDomanda(), sid: 'S1' });
    expect(server.progressCalls, 'nessun job').toBe(0);
    const prima = server.posts.length;
    await rispondi('yes');
    const dopo = server.posts.slice(prima);
    expect(dopo.map((p) => p.action)).toEqual(['workflow.Action']);
    expect(dopo[0].params.messages).toBe(`${MNEMO},`);
    expect(dopo[0].params.option1).toBe('CONTABILIZZA');
    expect(dopo[0].fv?.dataRegistrazione).toBe('04/12/2026');
  });
});
