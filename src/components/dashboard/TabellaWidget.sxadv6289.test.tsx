import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// SXADV-6289.4b, ritorno — TabellaWidget riceve la chiave della riga da evidenziare.
// Nomi concordati con la sessione che implementa: prop `rigaScelta?: string | null`
// (la chiave r.k della riga), classe `riga-scelta` sulla <tr> di quella riga.
//
//   - la <tr> con la chiave scelta porta `riga-scelta`, le altre no; senza prop (o
//     null, o chiave che non c'e') nessuna; le altre classi della riga restano;
//   - l'evidenza non e' a tempo: dopo 10 s c'e' ancora (dura finche' la prop c'e');
//   - se la tabella scorre, la riga scelta viene portata in vista (scrollIntoView sulla
//     <tr>, oppure lo scorrimento — scrollTop/scrollTo/scrollBy — del riquadro
//     .dash-widget-tabella che la contiene, raggiunto con closest()).
//
// Niente DOM nel progetto: la resa statica (renderToStaticMarkup) per le classi; per lo
// scorrimento il componente si esegue come funzione con un motore di hook finto che fa
// girare gli effetti (come ritornoWidget.home.sxadv5999.test.tsx). Dopo ogni disegno le
// <tr> diventano nodi finti: ricevono i ref, document.querySelector('.riga-scelta') e il
// querySelector di un nodo-tabella (ref sulla <table>) le trovano per classe o chiave,
// il <tbody> (ref) le elenca in `rows` con dataset.k; closest() da' il riquadro, alto 60 px
// (tre righe da 20 compresa l'intestazione), con 4 righe: la quarta e' fuori vista.
// Assunzione della prova: lo scorrimento lo fa TabellaWidget (o qualcosa raggiungibile
// dai suoi ref), non il pannello sopra.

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

const g = globalThis as Record<string, unknown>;
if (typeof g.DOMParser === 'undefined') {
  g.DOMParser = class {
    parseFromString(s: string) {
      const textContent = s.replace(/<[^>]*>/g, '');
      return { body: { textContent, innerText: textContent, innerHTML: s }, documentElement: { textContent } };
    }
  };
}

const { default: TabellaWidget } = await import('./TabellaWidget');
type P = Parameters<typeof TabellaWidget>[0];

const COLONNE = [{ item: 'numero', etichetta: 'Numero' }, { item: 'cliente', etichetta: 'Cliente' }];
const RIGHE = [
  { k: 'K1', c: [{ t: 'F001' }, { t: 'Rossi' }] },
  { k: 'K2', c: [{ t: 'F002' }, { t: 'Bianchi' }], n: true },
  { k: 'K3', c: [{ t: 'F003' }, { t: 'Verdi' }] },
  { k: 'K4', c: [{ t: 'F004' }, { t: 'Neri' }] },
];

function props(p: Record<string, unknown>): P {
  return {
    colonne: COLONNE,
    righe: RIGHE,
    vista: null,
    rigaApribile: () => true,
    onApri: () => {},
    onVista: () => {},
    ...p,
  } as unknown as P;
}

/** Le classi di ogni <tr> del corpo, nell'ordine delle righe. */
function classiRighe(p: Record<string, unknown>): string[][] {
  const html = renderToStaticMarkup(<TabellaWidget {...props(p)} />);
  const corpo = /<tbody>([\s\S]*)<\/tbody>/.exec(html)?.[1] || '';
  return [...corpo.matchAll(/<tr\b([^>]*)>/g)].map((m) => (/\bclass="([^"]*)"/.exec(m[1])?.[1] ?? '').split(/\s+/).filter(Boolean));
}
const scelte = (p: Record<string, unknown>) =>
  classiRighe(p).map((c, i) => (c.includes('riga-scelta') ? RIGHE[i].k : null)).filter(Boolean);

describe('SXADV-6289.4b ritorno: la riga scelta porta la classe riga-scelta', () => {
  it('rigaScelta="K3": solo la terza riga', () => {
    expect(scelte({ rigaScelta: 'K3' })).toEqual(['K3']);
  });

  it('le altre classi della riga restano (riga-apribile, riga-nuova)', () => {
    const c = classiRighe({ rigaScelta: 'K2' });
    expect(c[1]).toEqual(expect.arrayContaining(['riga-scelta', 'riga-apribile', 'riga-nuova']));
    expect(c[0]).toEqual(expect.arrayContaining(['riga-apribile']));
  });

  it('senza rigaScelta, o null, nessuna riga scelta (la Home aperta in altro modo)', () => {
    expect(scelte({})).toEqual([]);
    expect(scelte({ rigaScelta: null })).toEqual([]);
  });

  it('una chiave che non c\'e\' (record sparito dalla fotografia): nessuna riga scelta, nessun errore', () => {
    expect(scelte({ rigaScelta: 'K99' })).toEqual([]);
  });

  it('anche una riga che non si apre (oggi) viene riconosciuta per chiave', () => {
    // La riga e' stata aperta: se ora non e' apribile (es. chiave ripetuta dopo un
    // aggiornamento) l'evidenza non e' un comando, e si mostra lo stesso.
    expect(scelte({ rigaScelta: 'K4', rigaApribile: () => false })).toEqual(['K4']);
  });
});

// ─────────────────────────────────────────── esecuzione viva per lo scorrimento
type El = ReactElement<Record<string, unknown>>;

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
    elements(el.props.children, out, seen);
  }
  return out;
}

/** Chi e' stato portato in vista: la chiave della riga, o 'riquadro' se ha scorso il contenitore. */
const inVista: string[] = [];

class Nodo {
  classi = new Set<string>();
  disegnate: string[] = [];
  chiave: string | null;
  figli: Nodo[] = [];
  nodeType = 1;
  style = {} as Record<string, string>;
  dataset = {} as Record<string, string>;
  offsetTop = 0;
  offsetHeight = 20;
  clientHeight = 60;
  scrollHeight = 400;
  private _scrollTop = 0;
  parentElement: Nodo | null = null;
  tagName: string;
  constructor(tagName: string, chiave: string | null = null) {
    this.tagName = tagName;
    this.chiave = chiave;
    if (chiave) this.dataset.k = chiave;
  }
  /** Le righe del corpo, se sono il <tbody>. */
  get rows() { return this.tagName === 'TBODY' ? [...righeNodi.values()] : []; }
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
  get className() { return [...this.disegnate, ...this.classi].join(' '); }
  get scrollTop() { return this._scrollTop; }
  set scrollTop(v: number) { this._scrollTop = v; if (this.tagName === 'DIV') inVista.push('riquadro'); }
  scrollTo() { if (this.tagName === 'DIV') inVista.push('riquadro'); }
  scrollBy() { if (this.tagName === 'DIV') inVista.push('riquadro'); }
  scrollIntoView() { inVista.push(this.chiave ?? this.tagName); }
  getAttribute(n: string) { return n === 'data-k' ? this.chiave : null; }
  querySelector(sel: string) { return cerca(sel); }
  querySelectorAll(sel: string) { const n = cerca(sel); return n ? [n] : []; }
  closest() { return riquadro; }
  matches() { return false; }
  contains() { return true; }
  focus() {}
  getBoundingClientRect() { return { top: 300, left: 0, bottom: 320, right: 100, width: 100, height: 20 }; }
  addEventListener() {}
  removeEventListener() {}
}
const riquadro = new Nodo('DIV');
const tabella = new Nodo('TABLE');
const corpo = new Nodo('TBODY');
tabella.parentElement = riquadro;
corpo.parentElement = tabella;
const righeNodi = new Map<string, Nodo>();

/** Il nodo della riga scelta per un selettore che la nomina per classe o per chiave. */
function cerca(sel: string): Nodo | null {
  for (const n of righeNodi.values()) {
    if (/riga-scelta/.test(sel) && (n.classi.has('riga-scelta') || n.disegnate.includes('riga-scelta'))) return n;
    if (n.chiave && sel.includes(n.chiave)) return n;
  }
  return null;
}

const noop = () => {};
g.Element ??= Nodo;
g.HTMLElement ??= g.Element;
g.document = {
  body: { style: {}, classList: { add: noop, remove: noop, contains: () => false } },
  documentElement: { style: {}, classList: { add: noop, remove: noop, contains: () => false } },
  activeElement: null,
  querySelector: (sel: string) => cerca(sel),
  querySelectorAll: (sel: string) => { const n = cerca(sel); return n ? [n] : []; },
  getElementById: () => null,
  addEventListener: noop,
  removeEventListener: noop,
};
g.window ??= globalThis;

let tree: unknown = null;
let proprieta: P = props({});

function aggancia(el: El, n: Nodo) {
  const ref = (el as unknown as { ref?: unknown }).ref ?? el.props.ref;
  if (typeof ref === 'function') (ref as (x: unknown) => void)(n);
  else if (ref && typeof ref === 'object') (ref as { current: unknown }).current = n;
}

function monta(): void {
  const tutti = elements(tree);
  for (const e of tutti) {
    if (e.type === 'table') aggancia(e, tabella);
    if (e.type === 'tbody') aggancia(e, corpo);
    if (e.type === 'tr') {
      const chiave = (e as unknown as { key?: string }).key ?? null;
      if (!chiave || !RIGHE.some((r) => r.k === chiave)) continue;
      let n = righeNodi.get(chiave);
      if (!n) {
        n = new Nodo('TR', chiave);
        // righe da 20 px sotto un'intestazione da 20: il riquadro ne mostra due
        n.offsetTop = 20 + 20 * RIGHE.findIndex((r) => r.k === chiave);
        n.parentElement = corpo;
        righeNodi.set(chiave, n);
      }
      // le classi del disegno; quelle messe a mano dal codice stanno in n.classi
      n.disegnate = String(e.props.className ?? '').split(/\s+/).filter(Boolean);
      aggancia(e, n);
    }
  }
}

function disegna(): void {
  for (let giro = 0; giro < 40; giro++) {
    rt.dirty = false;
    rt.active = true;
    rt.i = 0;
    rt.effects = [];
    try {
      tree = (TabellaWidget as unknown as (p: P) => unknown)(proprieta);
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

async function passa(ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 16) {
    await vi.advanceTimersByTimeAsync(Math.min(16, ms - t));
    disegna();
  }
}

async function vivo(p: Record<string, unknown>): Promise<void> {
  proprieta = props(p);
  disegna();
  await passa(200);
}

/** La riga ha la classe riga-scelta, dal disegno o messa sul nodo. */
function evidenziata(k: string): boolean {
  const tr = elements(tree).find((e) => e.type === 'tr' && (e as unknown as { key?: string }).key === k);
  return /\briga-scelta\b/.test(String(tr?.props.className ?? '')) || !!righeNodi.get(k)?.classi.has('riga-scelta');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  if (typeof g.requestAnimationFrame !== 'function') {
    g.requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 16) as unknown as number;
    g.cancelAnimationFrame = (h: number) => clearTimeout(h as unknown as ReturnType<typeof setTimeout>);
  }
  rt.slots = [];
  rt.effects = [];
  righeNodi.clear();
  inVista.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('SXADV-6289.4b ritorno: la riga scelta si porta in vista e resta evidenziata', () => {
  it('la riga scelta viene portata in vista (la tabella puo\' scorrere)', async () => {
    await vivo({ rigaScelta: 'K4' });
    expect(inVista.length, 'nessuno scorrimento verso la riga K4').toBeGreaterThan(0);
    expect(inVista.filter((x) => x !== 'K4' && x !== 'riquadro'), 'solo la riga scelta').toEqual([]);
  });

  it('senza riga scelta niente scorrimento', async () => {
    await vivo({});
    expect(inVista).toEqual([]);
    await vivo({ rigaScelta: null });
    expect(inVista).toEqual([]);
  });

  it('chiave che non c\'e\': niente scorrimento e nessun errore', async () => {
    await vivo({ rigaScelta: 'K99' });
    expect(inVista).toEqual([]);
  });

  it('l\'evidenza non e\' a tempo: dopo 10 s la riga e\' ancora evidenziata', async () => {
    await vivo({ rigaScelta: 'K3' });
    expect(evidenziata('K3'), 'subito').toBe(true);
    await passa(10000);
    expect(evidenziata('K3'), 'dopo 10 s').toBe(true);
    expect(['K1', 'K2', 'K4'].some(evidenziata)).toBe(false);
  });
});
