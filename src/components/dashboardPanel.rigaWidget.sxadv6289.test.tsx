import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactElement } from 'react';

// SXADV-6289 .3 e .4b (ritorno), lato DashboardPanel e HomePanel.
//   .3  la X di ogni widget (aria-label «Togli <titolo> dalla dashboard») ha il
//       suggerimento antd «Cancella» (un <Tooltip title="Cancella"> che la contiene);
//       il clic apre ancora la conferma «Eliminare dalla dashboard questo widget?».
//   .4b ritorno: con «Torna al widget» dal dettaglio di una riga la Home riceve, oltre
//       a mostraWidget, la chiave della riga. Nomi concordati: HomePanel e DashboardPanel
//       `rigaWidget?: string | null`; TabellaWidget `rigaScelta?: string | null`.
//       DashboardPanel la passa alla tabella di QUEL widget soltanto; senza rigaWidget
//       nessuna tabella ha una riga scelta; l'evidenza non e' a tempo (dopo 10 s c'e'
//       ancora). HomePanel la passa al pannello.
//
// Il motore (hook finti con gli effetti, DOM finto con gli article[data-widget]) e'
// copiato da ritornoWidget.home.sxadv5999.test.tsx; qui in piu' feedback.confirm.

const rt = vi.hoisted(() => ({
  active: false,
  i: 0,
  dirty: false,
  slots: [] as { v: unknown; set?: unknown }[],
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

const fb = vi.hoisted(() => ({ errori: [] as unknown[], conferme: [] as { titolo: unknown; testo: unknown; ok: unknown }[] }));
vi.mock('../hooks/feedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/feedback')>()),
  useFeedback: () => ({
    showServerMessages: (e: unknown) => { fb.errori.push(e); },
    error: (e: unknown) => { fb.errori.push(e); },
    warning: () => {},
    info: () => {},
    failure: (e: unknown) => { fb.errori.push(e); },
    confirm: (titolo: unknown, testo: unknown, ok: unknown) => { fb.conferme.push({ titolo, testo, ok }); },
  }),
}));
vi.mock('./BannerCard', () => ({ default: () => null }));

// Il server della dashboard: dashboard.Get risponde i widget del caso.
const server = vi.hoisted(() => ({
  widget: [] as unknown[],
  chiamate: [] as { action: string; params: Record<string, string> }[],
}));
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  postAction2: async (action: string, params: Record<string, string>) => {
    server.chiamate.push({ action, params: { ...(params || {}) } });
    switch (action) {
      case 'dashboard.Get': return { widget: server.widget };
      case 'dashboard.ApriRecord': return { esito: 'ok', viewName: 'documentiDetail' };
      case 'dashboard.PreparaNaviga': return { esito: 'ok' };
      case 'dashboard.SegnaViste': return { segnate: [] };
      default: return {};
    }
  },
  subscribeInFlight: () => () => {},
}));

const { default: HomePanel } = await import('./HomePanel');
const { default: DashboardPanel } = await import('./DashboardPanel');

// ───────────────────────────────────────────── il «DOM» finto (dopo gli import)
const noop = () => {};
const g = globalThis as Record<string, unknown>;
class FakeElement {}
g.Element ??= FakeElement;
g.HTMLElement ??= g.Element;
const ElementCtor = g.Element as { prototype: Record<string, unknown> };
/** Chi e' stato portato in vista, in ordine. */
const inVista: number[] = [];
ElementCtor.prototype.scrollIntoView = function (this: { idWidget?: number }) {
  if (this.idWidget !== undefined) inVista.push(this.idWidget);
};

class Riquadro extends (g.Element as new () => object) {
  classi = new Set<string>();
  idWidget: number;
  constructor(idWidget: number) { super(); this.idWidget = idWidget; }
  tagName = 'ARTICLE';
  nodeType = 1;
  dataset = { widget: '' };
  style = {} as Record<string, string>;
  classList = {
    add: (...c: string[]) => c.forEach((x) => this.classi.add(x)),
    remove: (...c: string[]) => c.forEach((x) => this.classi.delete(x)),
    contains: (c: string) => this.classi.has(c),
    toggle: (c: string, force?: boolean) => {
      const on = force ?? !this.classi.has(c);
      if (on) this.classi.add(c); else this.classi.delete(c);
      return on;
    },
  };
  getAttribute(n: string) { return n === 'data-widget' ? String(this.idWidget) : null; }
  hasAttribute(n: string) { return n === 'data-widget'; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  closest() { return null; }
  matches() { return false; }
  focus() {}
  getBoundingClientRect() { return { top: 0, left: 0, bottom: 100, right: 100, width: 100, height: 100 }; }
  addEventListener() {}
  removeEventListener() {}
}

const nodi = new Map<number, Riquadro>();
const montati = new Set<number>();
const idDa = (sel: string) => {
  const m = /data-widget\s*=\s*["']?(\d+)/.exec(sel);
  return m ? Number(m[1]) : null;
};
g.document = {
  body: { style: {}, classList: { add: noop, remove: noop, contains: () => false } },
  documentElement: { style: {}, classList: { add: noop, remove: noop, contains: () => false } },
  visibilityState: 'visible',
  hidden: false,
  activeElement: null,
  querySelector: (sel: string) => {
    const id = idDa(sel);
    return id !== null && montati.has(id) ? nodi.get(id) ?? null : null;
  },
  querySelectorAll: (sel: string) => {
    const id = idDa(sel);
    return id !== null && montati.has(id) ? [nodi.get(id)] : [];
  },
  getElementById: () => null,
  addEventListener: noop,
  removeEventListener: noop,
};
g.window ??= globalThis;
g.addEventListener ??= noop;
g.removeEventListener ??= noop;
{
  const mem = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, String(v)); },
    removeItem: (k: string) => { mem.delete(k); },
    clear: () => mem.clear(),
  };
}

type El = ReactElement<Record<string, unknown>>;

/** Elementi raggiungibili: figli e prop (anche le Map, come `articoli` di GrigliaWidget). */
function elements(node: unknown, out: El[] = [], seen = new Set<unknown>()): El[] {
  if (node == null || typeof node !== 'object' || seen.has(node)) return out;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const n of node) elements(n, out, seen);
    return out;
  }
  if (node instanceof Map) {
    for (const n of node.values()) elements(n, out, seen);
    return out;
  }
  const el = node as El;
  if ((el as unknown as { $$typeof?: unknown }).$$typeof !== undefined && el.props) {
    out.push(el);
    const { children, ...rest } = el.props;
    for (const [k, v] of Object.entries(rest)) {
      if (k === 'widget' || k === 'loginInfo' || k === 'style' || k === 'righe' || k === 'colonne') continue;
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

let tree: unknown = null;
let componente: (p: never) => unknown = () => null;
let proprieta: Record<string, unknown> = {};

const articoli = () =>
  elements(tree).filter((e) => e.type === 'article' && e.props['data-widget'] !== undefined);

/** Gli article del disegno diventano i nodi «a schermo»; i ref li ricevono. */
function monta(): void {
  montati.clear();
  for (const a of articoli()) {
    const id = Number(a.props['data-widget']);
    let n = nodi.get(id);
    if (!n) { n = new Riquadro(id); nodi.set(id, n); }
    montati.add(id);
    const ref = (a as unknown as { ref?: unknown }).ref ?? a.props.ref;
    if (typeof ref === 'function') (ref as (x: unknown) => void)(n);
    else if (ref && typeof ref === 'object') (ref as { current: unknown }).current = n;
  }
}

function disegna(): void {
  for (let giro = 0; giro < 40; giro++) {
    rt.dirty = false;
    rt.active = true;
    rt.i = 0;
    rt.effects = [];
    try {
      tree = componente(proprieta as never);
    } finally {
      rt.active = false;
    }
    monta();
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
  throw new Error('il componente non smette di ridisegnarsi');
}

/** Lascia passare `ms` (timer e promesse), ridisegnando a ogni fotogramma. */
async function passa(ms: number): Promise<void> {
  const passo = 16;
  for (let t = 0; t < ms; t += passo) {
    await vi.advanceTimersByTimeAsync(Math.min(passo, ms - t));
    disegna();
  }
}

async function monta_(comp: (p: never) => unknown, p: Record<string, unknown>): Promise<void> {
  componente = comp;
  proprieta = p;
  disegna();
  await passa(100);
}

/** Cambia le prop dello stesso componente montato (un ridisegno dal genitore). */
async function nuoveProp(p: Record<string, unknown>, ms = 100): Promise<void> {
  proprieta = { ...proprieta, ...p };
  disegna();
  await passa(ms);
}


function widget(id: number, titolo: string) {
  return {
    idWidget: id,
    titolo,
    dettaglio: 'documentiDetail',
    colonne: [{ item: 'numero', etichetta: 'Numero' }],
    fotografia: {
      stato: 'OK',
      ts: '2026-10-23T08:00:00',
      totaleRighe: 1,
      righeInFotografia: 1,
      righe: [{ k: `K${id}`, c: [{ t: `N${id}` }] }],
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  if (typeof g.requestAnimationFrame !== 'function') {
    g.requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 16) as unknown as number;
    g.cancelAnimationFrame = (h: number) => clearTimeout(h as unknown as ReturnType<typeof setTimeout>);
  }
  rt.slots = [];
  rt.effects = [];
  nodi.clear();
  montati.clear();
  inVista.length = 0;
  fb.errori = [];
  fb.conferme = [];
  server.chiamate = [];
  server.widget = [widget(3, 'Scadenze'), widget(7, 'Fatture da incassare'), widget(9, 'Ordini aperti')];
  (g.localStorage as { clear: () => void }).clear();
});

afterEach(() => {
  vi.useRealTimers();
});

const { Tooltip } = await import('antd');

/** Il widget `id` a schermo e le sue tabelle (elementi TabellaWidget). */
const articolo = (id: number) => articoli().find((e) => Number(e.props['data-widget']) === id);
const tabellaDi = (id: number) => {
  const a = articolo(id);
  expect(a, `il widget ${id} a schermo`).toBeDefined();
  const t = elements(a).find((e) => typeof e.props.onApri === 'function' && typeof e.props.rigaApribile === 'function');
  expect(t, `la tabella del widget ${id}`).toBeDefined();
  return t!;
};
const rigaScelta = (id: number) => tabellaDi(id).props.rigaScelta ?? null;

// ─────────────────────────────────────────────────────────────── .3 la X
describe('SXADV-6289.3: la X del widget ha il suggerimento «Cancella»', () => {
  const x = (id: number, titolo: string) => {
    const a = articolo(id)!;
    return elements(a).find((e) => e.props['aria-label'] === `Togli ${titolo} dalla dashboard`);
  };

  it('ogni X sta dentro un Tooltip con title «Cancella»', async () => {
    await monta_(DashboardPanel as never, {});
    for (const [id, titolo] of [[3, 'Scadenze'], [7, 'Fatture da incassare'], [9, 'Ordini aperti']] as const) {
      const bottone = x(id, titolo);
      expect(bottone, `la X del widget ${id}`).toBeDefined();
      const suggerimenti = elements(articolo(id)!).filter((e) => e.type === Tooltip && elements(e).includes(bottone!));
      expect(suggerimenti.map((t) => t.props.title), `suggerimento sulla X del widget ${id}`).toContain('Cancella');
    }
  });

  it('il clic sulla X apre ancora la conferma «Eliminare dalla dashboard questo widget?»', async () => {
    await monta_(DashboardPanel as never, {});
    const bottone = x(7, 'Fatture da incassare');
    expect(bottone).toBeDefined();
    (bottone!.props.onClick as (e?: unknown) => void)({ stopPropagation: () => {}, preventDefault: () => {} });
    await passa(50);
    expect(fb.conferme.map((c) => c.titolo)).toEqual(['Eliminare dalla dashboard questo widget?']);
    expect(server.chiamate.some((c) => /Rimuovi|Togli|Elimina|Delete/i.test(c.action)), 'niente cancellazione prima della conferma').toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────── .4b ritorno
describe('SXADV-6289.4b ritorno: DashboardPanel con rigaWidget', () => {
  it('la tabella del widget mostrato riceve la riga scelta, le altre no', async () => {
    await monta_(DashboardPanel as never, { mostraWidget: 7, rigaWidget: 'K7' });
    expect(rigaScelta(7)).toBe('K7');
    expect(rigaScelta(3)).toBeNull();
    expect(rigaScelta(9)).toBeNull();
  });

  it('l\'evidenza non e\' a tempo: dopo 10 s la tabella ha ancora la riga scelta', async () => {
    await monta_(DashboardPanel as never, { mostraWidget: 7, rigaWidget: 'K7' });
    await passa(10000);
    expect(rigaScelta(7)).toBe('K7');
  });

  it('senza rigaWidget (ritorno da «Apri la lista completa») nessuna riga scelta', async () => {
    await monta_(DashboardPanel as never, { mostraWidget: 7 });
    expect([3, 7, 9].map(rigaScelta)).toEqual([null, null, null]);
  });

  it('Home aperta in altro modo (niente mostraWidget ne\' rigaWidget): nessuna riga scelta', async () => {
    await monta_(DashboardPanel as never, {});
    expect([3, 7, 9].map(rigaScelta)).toEqual([null, null, null]);
  });

  it('rigaWidget arriva anche se il widget compare dopo (lettura lenta)', async () => {
    const tutti = server.widget;
    server.widget = [];
    await monta_(DashboardPanel as never, { mostraWidget: 7, rigaWidget: 'K7' });
    server.widget = tutti;
    await nuoveProp({ ricarica: 1 });
    expect(rigaScelta(7)).toBe('K7');
  });

  it('il clic su una riga passa ancora la sua chiave a onApriDettaglio (serve al ritorno)', async () => {
    const onApriDettaglio = vi.fn(() => true);
    await monta_(DashboardPanel as never, { onApriDettaglio });
    (tabellaDi(7).props.onApri as (r: unknown) => void)({ k: 'K7', c: [{ t: 'N7' }] });
    await passa(50);
    expect(onApriDettaglio).toHaveBeenCalledTimes(1);
    expect(onApriDettaglio.mock.calls[0] as unknown[]).toContain('K7');
  });
});

describe('SXADV-6289.4b ritorno: HomePanel passa rigaWidget al pannello', () => {
  const pannello = () => elements(tree).find((e) => e.type === DashboardPanel);

  it('con mostraWidget e rigaWidget il pannello li riceve entrambi', async () => {
    await monta_(HomePanel as never, { loginInfo: { login: '44AMM' }, mostraWidget: 7, rigaWidget: 'K7' });
    expect(pannello()?.props.mostraWidget).toBe(7);
    expect(pannello()?.props.rigaWidget).toBe('K7');
  });

  it('... e dopo 10 s sulla Home il pannello ce l\'ha ancora', async () => {
    await monta_(HomePanel as never, { loginInfo: { login: '44AMM' }, mostraWidget: 7, rigaWidget: 'K7' });
    await passa(10000);
    expect(pannello()?.props.rigaWidget).toBe('K7');
  });

  it('senza rigaWidget il pannello non riceve nessuna riga', async () => {
    await monta_(HomePanel as never, { loginInfo: { login: '44AMM' }, mostraWidget: 7 });
    expect(pannello()?.props.rigaWidget ?? null).toBeNull();
  });
});
