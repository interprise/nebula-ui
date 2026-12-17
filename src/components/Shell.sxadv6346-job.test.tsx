import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactElement } from 'react';
import type { ErrorItem, LoginInfo, MenuItem } from '../types/ui';

// SXADV-6346 (parte 3) — un comando non si perde mai in silenzio mentre gira un job.
//
// CORE (Session.runTask): se arriva una richiesta su una Session che ha ancora vivo
// il job di una richiesta PRECEDENTE, il nuovo comando non si esegue e la risposta e'
//   { sid, errors: [{ type: 'ERROR', mnemonic: 'JOB_IN_CORSO', message }] }
// senza trackAsynchJob e senza ui. Prima rispondeva trackAsynchJob e il client si
// agganciava al job VECCHIO: il nuovo comando (es. un Salva) spariva senza una parola.
//
// Contratto lato client provato qui: mentre una scheda segue un job (ha ricevuto
// trackAsynchJob e interroga api.checkProgress), una risposta di soli errori per
// quella scheda (il rifiuto JOB_IN_CORSO di un secondo clic)
//   - mostra l'errore all'utente;
//   - NON toglie alla scheda lo stato di attesa: resta loading (velo compreso) finche'
//     non arriva il risultato del job;
//   - il polling continua, e quando arriva il risultato del job questo si rende
//     normalmente (pagina, titolo) e l'attesa finisce.
//
// Motore: lo stesso di Shell.jobConfirm.sxadv6349.test.tsx (copiato: i vi.mock vanno
// nel file di prova). La risposta di rifiuto si consegna al processResponse della
// Shell (vedi secondoClic): dalla videata un secondo clic durante l'attesa non parte.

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

const PAGINA_FATT = {
  ui: { rows: [], path: 'S1-3', pageType: 2, viewName: 'batchFattDetail', title: 'Fatturazione massiva' },
  toolbar: [{ id: 'tb1', text: 'Salva', handler: 'Save' }],
  uiData: {},
};

const finale = (title: string, errors: ErrorItem[] = []) => ({
  ui: { rows: [], path: 'S1-3', pageType: 2, viewName: 'batchFattDetail', title },
  toolbar: [{ id: 'tb1', text: 'Salva', handler: 'Save' }],
  uiData: {},
  errors,
  sid: 'S1',
});

const AVVIO_JOB = { uiData: { showProgress: true, progress: true, trackAsynchJob: true }, errors: [], sid: 'S1' };
const inCorso = (progress: number) => ({ trackAsynchJob: true, progress });

const MSG_JOB_IN_CORSO = "C'e' un'elaborazione in corso: l'operazione non e' stata eseguita. Riprova quando e' terminata.";
/** Il rifiuto del server: soli errori, niente ui, niente trackAsynchJob. */
const RIFIUTO = { sid: 'S1', errors: [{ type: 'ERROR', mnemonic: 'JOB_IN_CORSO', message: MSG_JOB_IN_CORSO } as ErrorItem] };

/** Apre la funzione e lancia un comando lungo: il server risponde trackAsynchJob. */
async function avviaJob(): Promise<void> {
  server.menu.set('menu.fatt', PAGINA_FATT);
  await voceDiMenu('menu.fatt');
  expect(fatturazione(), 'la scheda di Fatturazione massiva').toBeDefined();
  server.next.push(AVVIO_JOB);
  void videata().onAction('workflow.Action', { option1: 'CONTABILIZZA', navpath: 'S1-3' });
  await passa(0);
  expect(fatturazione()?.loading, 'la scheda segue il job').toBe(true);
}

/** Il gestore di risposta della Shell (processResponse: tabKey, resp, sid), preso dai
 *  callback memorizzati e riconosciuto dal sorgente: smista trackAsynchJob al polling
 *  e il resto a processResponseInner. */
function processResponse(): (tabKey: string, resp: unknown, sid?: string) => void {
  const fns = rt.slots
    .map((s) => (s.v as { val?: unknown } | null)?.val)
    .filter((f): f is (...a: unknown[]) => unknown => typeof f === 'function')
    .filter((f) => { const t = f.toString(); return t.includes('pollProgress(') && t.includes('processResponseInner(') && t.includes('trackAsynchJob'); });
  const unici = [...new Set(fns)];
  expect(unici.length, 'il gestore processResponse della Shell').toBe(1);
  return unici[0] as never;
}

/**
 * Il secondo clic (Salva) mentre il job gira: il server lo rifiuta con JOB_IN_CORSO.
 *
 * La Shell, mentre la scheda e' in attesa, NON manda le azioni della videata
 * (onAction torna subito: provato a parte qui sotto), quindi il rifiuto arriva da
 * richieste che non passano di li' (un'altra finestra sulla stessa sessione, un
 * comando partito prima che l'attesa cominciasse...). La risposta si consegna percio'
 * al gestore di risposta della Shell per quella scheda e quel sid, come all'arrivo.
 */
async function secondoClic(): Promise<void> {
  const tab = fatturazione()!;
  processResponse()(tab.key, RIFIUTO, tab.sid);
  await passa(0);
}

const mostrato = (mnemonic: string) => dialogs.shown.some((d) => d.errors.some((e) => e.mnemonic === mnemonic));
const mostratoTesto = (text: string) => dialogs.shown.some((d) => d.errors.some((e) => e.message === text));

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

describe('SXADV-6346 JOB_IN_CORSO: il rifiuto di un secondo clic durante un job', () => {
  it('mostra l\'errore JOB_IN_CORSO all\'utente', async () => {
    await avviaJob();
    await giro(inCorso(40));
    await secondoClic();
    expect(mostrato('JOB_IN_CORSO') || mostratoTesto(MSG_JOB_IN_CORSO), 'l\'errore JOB_IN_CORSO e\' mostrato').toBe(true);
  });

  it('la scheda resta in attesa (loading e velo) dopo il rifiuto', async () => {
    await avviaJob();
    await giro(inCorso(40));
    await secondoClic();
    expect(fatturazione()?.loading, 'la scheda e\' ancora in attesa del job').toBe(true);
    expect(testoVelo(), 'il velo resta').not.toBeNull();
    expect(fatturazione()?.ui?.title, 'la pagina non cambia').toBe('Fatturazione massiva');
  });

  it('il polling del job continua dopo il rifiuto', async () => {
    await avviaJob();
    await giro(inCorso(40));
    await secondoClic();
    await giro(inCorso(60), 'dopo il rifiuto la Shell interroga ancora JSONProgress');
    expect(fatturazione()?.loading, 'ancora in attesa').toBe(true);
    expect(server.progressSids.every((s) => s === 'S1'), 'interroga il job della sua Session').toBe(true);
  });

  it('il risultato del job, arrivato dopo il rifiuto, si rende normalmente e chiude l\'attesa', async () => {
    await avviaJob();
    await giro(inCorso(40));
    await secondoClic();
    await giro(finale('Fatturazione massiva - contabilizzata'), 'il risultato del job dopo il rifiuto');
    expect(fatturazione()?.ui?.title).toBe('Fatturazione massiva - contabilizzata');
    expect(fatturazione()?.loading, 'l\'attesa e\' finita').toBeFalsy();
    expect(testoVelo(), 'il velo se ne va').toBeNull();
    const chiamate = server.progressCalls;
    await passa(15000);
    expect(server.progressCalls, 'nessun JSONProgress dopo il risultato').toBe(chiamate);
  });

  it('gli errori del risultato del job si mostrano anche dopo un rifiuto', async () => {
    await avviaJob();
    await giro(inCorso(40));
    await secondoClic();
    const err = { type: 'ERROR', message: 'Documento 15 senza causale contabile' } as ErrorItem;
    await giro(finale('Fatturazione massiva - esito', [err]), 'il risultato del job');
    expect(mostratoTesto(err.message), 'l\'errore del job').toBe(true);
    expect(fatturazione()?.ui?.title).toBe('Fatturazione massiva - esito');
  });

  it('due rifiuti di fila: due messaggi, attesa sempre viva, poi il risultato', async () => {
    await avviaJob();
    await giro(inCorso(10));
    await secondoClic();
    await secondoClic();
    expect(dialogs.shown.filter((d) => d.errors.some((e) => e.mnemonic === 'JOB_IN_CORSO')).length, 'un messaggio per rifiuto').toBe(2);
    expect(fatturazione()?.loading).toBe(true);
    await giro(finale('Fatturazione massiva - contabilizzata'), 'il risultato del job');
    expect(fatturazione()?.ui?.title).toBe('Fatturazione massiva - contabilizzata');
    expect(fatturazione()?.loading).toBeFalsy();
  });

  it('il rifiuto arrivato mentre un giro di JSONProgress e\' in volo non lo perde', async () => {
    await avviaJob();
    // Il primo giro resta in volo (fila vuota): il rifiuto arriva in mezzo.
    await passa(3000);
    await secondoClic();
    expect(fatturazione()?.loading).toBe(true);
    await giro(finale('Fatturazione massiva - contabilizzata'), 'il risultato del job');
    expect(fatturazione()?.ui?.title).toBe('Fatturazione massiva - contabilizzata');
    expect(fatturazione()?.loading).toBeFalsy();
  });

  it('(fatto osservato) durante l\'attesa la videata non manda un secondo comando', async () => {
    await avviaJob();
    await giro(inCorso(40));
    const prima = server.posts.length;
    void videata().onAction('Save', {});
    await passa(0);
    expect(server.posts.length).toBe(prima);
  });
});
