import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement } from 'react';
import type { LoginInfo, MenuItem } from '../types/ui';
import { stileVincente, valore, type Nodo } from '../styles/cascataCss.sxadv6326';

// SXADV-6326 — nel Documentale la colonna di sinistra (div.sidebar: fixed, 100vh,
// overflow auto) mostrava sempre una barra di scorrimento: sopra l'albero ci sono
// banda colorata, logo e casetta, e il contenitore dell'albero era alto
// calc(100vh - 100px) a prescindere. Voluto:
//  1. Documentale, colonna espansa: l'albero prende lo spazio che resta e scorre
//     DENTRO .cdms-tree-content; la colonna non scorre;
//  2. Gestionale (menu): la colonna scorre come prima, i figli non si comprimono;
//  3. colonna compressa: l'albero sta nel riquadro a comparsa, che non cambia.
//
// Niente DOM ne' layout nel progetto: la Shell si esegue col motore di hook finto di
// Shell.documentale.sxadv5789.test.tsx, l'albero di elementi si visita come dati, e
// CdmsTree (quello vero) si esegue sui props che la Shell gli passa. Per ogni
// elemento della catena colonna -> contenitore dell'albero si calcola il valore
// DICHIARATO che vince (style in linea + global.css, vedi cascataCss.sxadv6326.ts):
// la prova dice cosa la catena dichiara, non quanti pixel misura.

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

// antd e' fuori dal grafo mockato: il suo App.useApp (usato da CdmsTree) userebbe il
// React vero.
vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const App = Object.assign(() => null, actual.App, {
    useApp: () => ({ modal: { confirm: () => ({}) }, message: {}, notification: {} }),
  });
  return { ...actual, App };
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

// Il registro di tutto cio' che parte verso il server.
const server = vi.hoisted(() => ({
  richieste: [] as { action: string; params: Record<string, string>; sid: string }[],
  // Se c'e', le postAction restano in volo finche' non si risolve.
  attesa: null as Promise<void> | null,
}));

vi.mock('../services/api', async (importOriginal) => {
  const risposta = (viewName: string, title: string) => ({
    ui: { rows: [], path: `${viewName}-path`, pageType: 0, viewName, title },
    toolbar: [],
    uiData: {},
  });
  return {
    ...(await importOriginal<typeof import('../services/api')>()),
    postAction: async (action: string, params: Record<string, string> = {}, _fv: unknown, sid = 'S1') => {
      server.richieste.push({ action, params: { ...params }, sid });
      if (server.attesa) await server.attesa;
      return risposta(params.viewName ?? action, params.title ?? action);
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
const antd = await import('antd');
const { default: CdmsTree } = await import('./CdmsTree');
const DA_ANTD = new Set<unknown>(Object.values(antd));

// ─────────────────────────────────────────────────────────────── il motore

const MENU: MenuItem[] = [
  { id: 'menu.fat', description: 'Fatturazione', leaf: true },
  { id: 'menu.mag', description: 'Magazzino', leaf: true },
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

async function assesta(): Promise<void> {
  for (let i = 0; i < 12; i++) {
    disegna();
    await new Promise((r) => setTimeout(r, 0));
  }
  disegna();
}

// I componenti eseguiti a parte (CdmsTree, eventuali sottocomponenti locali) hanno
// ciascuno i propri slot di hook; i loro effetti non si eseguono: conta il disegno.
const banchi = new Map<unknown, { v: unknown }[]>();
function esegui(comp: (p: unknown) => unknown, p: unknown): unknown {
  const { slots, i, effects, active } = rt;
  if (!banchi.has(comp)) banchi.set(comp, []);
  rt.slots = banchi.get(comp)!;
  rt.i = 0;
  rt.active = true;
  try {
    return comp(p);
  } finally {
    rt.slots = slots;
    rt.i = i;
    rt.effects = effects;
    rt.active = active;
  }
}

const isEl = (n: unknown): n is El => n != null && typeof n === 'object' && !Array.isArray(n) && 'props' in (n as object);

/** Componente locale (non antd, non lazy, non DOM): si esegue per vederne il DOM. */
const locale = (t: unknown) => typeof t === 'function' && !DA_ANTD.has(t) && t !== CdmsTree;

/** Gli elementi dalla radice al primo che soddisfa `pred`, attraversando i componenti locali. */
function percorso(node: unknown, pred: (e: El) => boolean, espandi = false): El[] | null {
  if (node == null || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const n of node) {
      const p = percorso(n, pred, espandi);
      if (p) return p;
    }
    return null;
  }
  if (!isEl(node)) return null;
  if (pred(node)) return [node];
  if (espandi && locale(node.type)) {
    const p = percorso(esegui(node.type as (p: unknown) => unknown, node.props), pred, espandi);
    return p ? [node, ...p] : null;
  }
  const p = percorso(node.props.children, pred, espandi);
  return p ? [node, ...p] : null;
}

const classi = (e: El): string[] => (typeof e.props.className === 'string' ? e.props.className.split(/\s+/).filter(Boolean) : []);
const nodo = (e: El): Nodo => ({
  tag: typeof e.type === 'string' ? e.type : undefined,
  classi: classi(e),
  style: (e.props.style as Record<string, unknown> | undefined) ?? undefined,
});
const dom = (els: El[]): El[] => els.filter((e) => typeof e.type === 'string');
const descr = (e: El) => `<${String(typeof e.type === 'string' ? e.type : 'comp')} class="${classi(e).join(' ')}">`;

const eSidebar = (e: El) => typeof e.type === 'string' && classi(e).includes('sidebar');
const eAlbero = (e: El) => typeof e.props.onFolderClick === 'function' && 'collapsed' in e.props;

/** Catena DOM dalla radice della Shell fino all'elemento dell'albero (escluso). */
function catenaFinoAllAlbero(): { antenati: El[]; albero: El } {
  const p = percorso(tree, eAlbero, true);
  expect(p, "l'albero del documentale nella colonna").not.toBeNull();
  const albero = p![p!.length - 1];
  return { antenati: dom(p!.slice(0, -1)), albero };
}

/** Quello che CdmsTree (vero) disegna con i props che la Shell gli passa. */
const disegnoAlbero = (albero: El): unknown => esegui(CdmsTree as unknown as (p: unknown) => unknown, albero.props);

const stile = (catena: El[]) => stileVincente(catena.map(nodo));

const flexColonna = (s: Map<string, string>) =>
  /^(flex|inline-flex)$/.test(valore(s, 'display') ?? '') && valore(s, 'flex-direction') === 'column';
const griglia = (s: Map<string, string>) => /^(grid|inline-grid)$/.test(valore(s, 'display') ?? '');

/** Il figlio di una colonna flessibile puo' restringersi sotto il proprio contenuto? */
function restringibile(s: Map<string, string>): boolean {
  const ov = valore(s, 'overflow-y') ?? 'visible';
  const minH = valore(s, 'min-height') ?? 'auto';
  return ov !== 'visible' || (minH !== 'auto' && !vh.test(minH));
}

const vh = /\d[dsl]?vh\b/; // 100vh, 100dvh...

async function monta(): Promise<void> {
  props = { menuItems: MENU, loginInfo: LOGIN, onLogout: noop, onReloadMenu: noop };
  await assesta();
}

function pulsante(pred: (p: Record<string, unknown>) => boolean): El {
  const els: El[] = [];
  const visita = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(visita);
    if (!isEl(n)) return;
    els.push(n);
    visita(n.props.children);
  };
  visita(tree);
  const t = els.find((e) => pred(e.props));
  expect(t).toBeDefined();
  const b = [t!, ...(() => { const o: El[] = []; const v = (n: unknown) => { if (Array.isArray(n)) return n.forEach(v); if (!isEl(n)) return; o.push(n); v(n.props.children); }; v(t!.props.children); return o; })()]
    .find((e) => typeof e.props.onClick === 'function');
  expect(b, 'un elemento cliccabile').toBeDefined();
  return b!;
}
async function clic(pred: (p: Record<string, unknown>) => boolean): Promise<void> {
  (pulsante(pred).props.onClick as () => void)();
  await assesta();
}
const entraNelDocumentale = () => clic((p) => p.title === 'Documentale');
const comprimi = () => clic((p) => p['aria-label'] === 'Comprimi menu');

beforeEach(async () => {
  rt.slots = [];
  rt.effects = [];
  banchi.clear();
  server.richieste.length = 0;
  await monta();
});

// ─────────────────────────────────────────────────────────────── le prove

describe('SXADV-6326: Documentale, colonna espansa', () => {
  it("il contenitore dell'albero non ha un'altezza presa dal viewport ne' fissa", async () => {
    await entraNelDocumentale();
    const { antenati, albero } = catenaFinoAllAlbero();
    const radice = disegnoAlbero(albero);
    expect(isEl(radice) && classi(radice).includes('cdms-tree-container'), 'CdmsTree espanso = .cdms-tree-container').toBe(true);
    const s = stile([...antenati, radice as El]);
    const h = valore(s, 'height') ?? 'auto';
    expect(h, `height del contenitore: ${h}`).not.toMatch(vh);
    expect(h).not.toMatch(/^\d+(\.\d+)?px$/);
    expect(valore(s, 'min-height') ?? 'auto').not.toMatch(vh);
  });

  it("dalla colonna al contenitore dell'albero e' una colonna flessibile che lascia stringere l'albero", async () => {
    await entraNelDocumentale();
    const { antenati, albero } = catenaFinoAllAlbero();
    const radice = disegnoAlbero(albero) as El;
    const iSidebar = antenati.findIndex(eSidebar);
    expect(iSidebar, 'la colonna div.sidebar').toBeGreaterThanOrEqual(0);
    // Ogni anello: il genitore dispone in colonna, il figlio cresce e puo' restringersi.
    const catena = [...antenati, radice];
    for (let k = iSidebar; k < catena.length - 1; k++) {
      const sp = stile(catena.slice(0, k + 1));
      const sf = stile(catena.slice(0, k + 2));
      const genitore = descr(catena[k]);
      const figlio = descr(catena[k + 1]);
      expect(flexColonna(sp) || griglia(sp), `${genitore} deve disporre i figli in colonna flessibile (display ${valore(sp, 'display')}, direction ${valore(sp, 'flex-direction')})`).toBe(true);
      if (flexColonna(sp)) {
        expect(Number(valore(sf, 'flex-grow') ?? '0'), `${figlio} deve prendere lo spazio che resta`).toBeGreaterThanOrEqual(1);
      }
      expect(restringibile(sf), `${figlio} non deve avere come minimo l'altezza del proprio contenuto (min-height ${valore(sf, 'min-height')}, overflow ${valore(sf, 'overflow-y')})`).toBe(true);
    }
  });

  it("l'albero lungo scorre dentro .cdms-tree-content", async () => {
    await entraNelDocumentale();
    const { antenati, albero } = catenaFinoAllAlbero();
    const radice = disegnoAlbero(albero) as El;
    const p = percorso(radice, (e) => classi(e).includes('cdms-tree-content'), true);
    expect(p, '.cdms-tree-content dentro il contenitore').not.toBeNull();
    const catena = [...antenati, ...dom(p!)];
    const iRadice = catena.indexOf(radice);
    for (let k = iRadice; k < catena.length - 1; k++) {
      const sp = stile(catena.slice(0, k + 1));
      const sf = stile(catena.slice(0, k + 2));
      expect(flexColonna(sp), `${descr(catena[k])} in colonna flessibile`).toBe(true);
      expect(Number(valore(sf, 'flex-grow') ?? '0'), `${descr(catena[k + 1])} cresce`).toBeGreaterThanOrEqual(1);
      expect(restringibile(sf), `${descr(catena[k + 1])} puo' restringersi`).toBe(true);
    }
    const sc = stile(catena);
    expect(valore(sc, 'overflow-y')).toMatch(/^(auto|scroll)$/);
  });
});

describe('SXADV-6326: Gestionale, il menu non cambia', () => {
  it('la colonna resta alta quanto la finestra e scorre lei', async () => {
    const p = percorso(tree, eSidebar);
    expect(p, 'la colonna div.sidebar').not.toBeNull();
    const s = stile(dom(p!));
    expect(valore(s, 'height')).toBe('100vh');
    expect(valore(s, 'overflow-y')).toMatch(/^(auto|scroll)$/);
  });

  it('il menu e cio\' che lo contiene non vengono compressi nella colonna', async () => {
    const p = percorso(tree, (e) => 'inlineCollapsed' in e.props && Array.isArray(e.props.items), true);
    expect(p, 'il menu del gestionale').not.toBeNull();
    const menu = p![p!.length - 1];
    const antenati = dom(p!.slice(0, -1));
    const iSidebar = antenati.findIndex(eSidebar);
    expect(iSidebar).toBeGreaterThanOrEqual(0);
    // Il Menu antd disegna un <ul class="ant-menu">: conta come ultimo anello.
    const ul: El = { type: 'ul', props: { className: `ant-menu ${typeof menu.props.className === 'string' ? menu.props.className : ''}`, style: menu.props.style }, key: null } as unknown as El;
    const catena = [...antenati, ul];
    for (let k = iSidebar; k < catena.length - 1; k++) {
      const sp = stile(catena.slice(0, k + 1));
      if (!flexColonna(sp) && !griglia(sp)) continue;
      const sf = stile(catena.slice(0, k + 2));
      const nonStringe = valore(sf, 'flex-shrink') === '0' || !restringibile(sf);
      expect(nonStringe, `${descr(catena[k + 1])} non deve stringersi sotto il proprio contenuto`).toBe(true);
    }
  });
});

describe('SXADV-6326: colonna compressa, il riquadro non cambia', () => {
  it("l'albero sta nel riquadro a comparsa: 280px, al piu' calc(100vh - 120px), alto quanto il contenuto", async () => {
    await entraNelDocumentale();
    await comprimi();
    const { albero } = catenaFinoAllAlbero();
    expect(albero.props.collapsed).toBe(true);
    const disegno = disegnoAlbero(albero);
    const pop = percorso(disegno, (e) => e.type === antd.Popover);
    expect(pop, 'il Popover del riquadro').not.toBeNull();
    const contenuto = pop![pop!.length - 1].props.content;
    const c = typeof contenuto === 'function' ? (contenuto as () => unknown)() : contenuto;
    const radice = percorso(c, (e) => classi(e).includes('cdms-tree-container'), true);
    expect(radice, 'il contenitore dentro il riquadro').not.toBeNull();
    const r = radice![radice!.length - 1];
    expect(classi(r)).toEqual(expect.arrayContaining(['cdms-tree-container', 'cdms-tree-riquadro']));
    // Il Popover sta in un portale: nessun antenato della colonna.
    const s = stile(dom(radice!));
    expect(valore(s, 'width')).toBe('280px');
    expect((valore(s, 'max-height') ?? '').replace(/\s+/g, ' ')).toBe('calc(100vh - 120px)');
    expect(valore(s, 'height') ?? 'auto').toBe('auto');
  });
});

// ─────────────────────── revisione: la colonna resta un blocco dove non serve altro

/** La colonna div.sidebar nel disegno corrente. */
function colonna(): El[] {
  const p = percorso(tree, eSidebar);
  expect(p, 'la colonna div.sidebar').not.toBeNull();
  return dom(p!);
}

/** I figli della colonna che partecipano al suo layout (portali e componenti attraversati). */
function figliDellaColonna(sidebar: El): El[] {
  const out: El[] = [];
  const visita = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(visita);
    if (!isEl(n)) return;
    if (typeof n.type === 'string') { out.push(n); return; }
    if (eAlbero(n)) return visita(disegnoAlbero(n));
    if (locale(n.type)) return visita(esegui(n.type as (p: unknown) => unknown, n.props));
    visita(n.props.children);
  };
  visita(sidebar.props.children);
  return out;
}

async function siaUnBloccoCheScorre(dove: string): Promise<void> {
  const s = stile(colonna());
  expect(flexColonna(s) || griglia(s), `${dove}: la colonna non deve diventare flessibile (display ${valore(s, 'display')})`).toBe(false);
  expect(valore(s, 'display') ?? 'block', dove).toBe('block');
  expect(valore(s, 'height'), dove).toBe('100vh');
  expect(valore(s, 'overflow-y'), dove).toMatch(/^(auto|scroll)$/);
}

describe('SXADV-6326: fuori dal Documentale espanso la colonna resta un blocco che scorre', () => {
  it('Gestionale, menu espanso', async () => {
    await siaUnBloccoCheScorre('menu espanso');
  });

  it('Gestionale, menu compresso', async () => {
    await comprimi();
    await siaUnBloccoCheScorre('menu compresso');
  });

  it('Documentale, colonna compressa', async () => {
    await entraNelDocumentale();
    await comprimi();
    await siaUnBloccoCheScorre('documentale compresso');
  });

  it('Documentale compresso e riaperto: tornando al Gestionale la colonna torna un blocco', async () => {
    await entraNelDocumentale();
    await clic((p) => p.title === 'Gestionale');
    await siaUnBloccoCheScorre('ritorno al gestionale');
  });
});

describe('SXADV-6326: Documentale espanso, cio\' che sta sopra l\'albero non si stringe', () => {
  it('banda, logo e casetta mantengono la loro altezza: solo il contenitore dell\'albero cede spazio', async () => {
    await entraNelDocumentale();
    const antenati = colonna();
    const sidebar = antenati[antenati.length - 1];
    const figli = figliDellaColonna(sidebar);
    const albero = figli.find((f) => classi(f).includes('cdms-tree-container') || percorso(f, (e) => classi(e).includes('cdms-tree-content'), true));
    expect(albero, "il ramo dell'albero fra i figli della colonna").toBeDefined();
    const altri = figli.filter((f) => f !== albero);
    expect(altri.length, 'banda, logo, casetta').toBeGreaterThanOrEqual(3);
    for (const f of altri) {
      const s = stile([...antenati, f]);
      if (/^(fixed|absolute)$/.test(valore(s, 'position') ?? '')) continue; // fuori dal flusso
      expect(valore(s, 'flex-shrink') ?? '1', `${descr(f)} ${JSON.stringify(f.props.style ?? {})} non deve stringersi`).toBe('0');
    }
  });
});
