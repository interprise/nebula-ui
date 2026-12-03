import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactElement } from 'react';


// SXADV-6042 · «Modifica widget», riga «A parità» sotto «Ordina» (secondo criterio di ordinamento).
// Contratto: la riga c'e' solo con un raggruppamento e la colonna di ordinamento = il calcolo;
// Select «Verso a parità» (Decrescente/Crescente) + nome della colonna di raggruppamento, non
// modificabile («Colonna a parità»). Iniziale: Decrescente se ordina.poi[0] = {per: gruppo, verso:
// desc}, altrimenti Crescente. Preview e Save: ordina.poi = [{per: gruppo, verso: desc}] solo con
// ordinamento sul valore e «A parità» Decrescente; altrimenti niente poi e ordina come prima.
// Impianto: quello di modificaWidget.sxadv6114.test.tsx. Chi prova non e' chi implementa.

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

const fb = vi.hoisted(() => ({ errori: [] as unknown[], avvisi: [] as unknown[] }));
vi.mock('../../hooks/feedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/feedback')>()),
  useFeedback: () => ({
    showServerMessages: (e: unknown) => { fb.errori.push(e); },
    error: (e: unknown) => { fb.errori.push(e); },
    warning: (m: unknown) => { fb.avvisi.push(m); },
    info: () => {},
    failure: (e: unknown) => { fb.errori.push(e); },
    confirm: () => {},
  }),
}));

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const finto = { resetFields() {}, setFieldsValue() {}, submit() {}, getFieldsValue: () => ({}) };
  const Form = Object.assign((p: unknown) => (actual.Form as unknown as (x: unknown) => unknown)(p), actual.Form, {
    useForm: () => [finto],
  });
  return { ...actual, Form };
});


const server = vi.hoisted(() => ({
  save: { esito: 'ok' } as Record<string, unknown>,
  chiamate: [] as { action: string; params: Record<string, string> }[],
}));
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/api')>()),
  postAction2: async (action: string, params: Record<string, string>) => {
    server.chiamate.push({ action, params: { ...(params || {}) } });
    switch (action) {
      case 'dashboard.ColonneDettaglio': return { esito: 'ok', vista: null, candidati: [] };
      case 'dashboard.Save': return server.save;
      case 'dashboard.Preview': return { esito: 'ok', risultato: { tipo: 'list' } };
      default: return {};
    }
  },
  subscribeInFlight: () => () => {},
}));

const { default: ModificaWidget } = await import('./ModificaWidget');


const { Button, Form, Radio, Select, Checkbox } = await import('antd');

// Il «DOM» finto: quanto basta perche' antd non cerchi altro.
const noop = () => {};
const g = globalThis as Record<string, unknown>;
class FakeElement {}
g.Element ??= FakeElement;
g.HTMLElement ??= g.Element;
g.document = {
  body: { style: {}, classList: { add: noop, remove: noop, contains: () => false } },
  documentElement: { style: {}, classList: { add: noop, remove: noop, contains: () => false } },
  visibilityState: 'visible',
  hidden: false,
  activeElement: null,
  querySelector: () => null,
  querySelectorAll: () => [],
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
      if (k === 'widget' || k === 'style') continue;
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

function disegna(p: Record<string, unknown> = proprieta): void {
  for (let giro = 0; giro < 40; giro++) {
    rt.dirty = false;
    rt.active = true;
    rt.i = 0;
    rt.effects = [];
    try {
      tree = (ModificaWidget as unknown as (x: unknown) => unknown)(p);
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
  throw new Error('il componente non smette di ridisegnarsi');
}

let proprieta: Record<string, unknown> = {};

async function passa(ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 16) {
    await vi.advanceTimersByTimeAsync(Math.min(16, ms - t));
    disegna();
  }
}

function testoDi(n: unknown): string {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(testoDi).join('');
  const e = n as El;
  if (e.props) return testoDi(e.props.children);
  return '';
}


const COLONNE = [
  { item: 'dataDoc', etichetta: 'Data doc.', tipo: 'Date' },
  { item: 'sede', etichetta: 'Sede', tipo: 'Text' },
  { item: 'totale', etichetta: 'Totale doc.', tipo: 'Number' },
];
const SOMMA = { agg: 'sum', col: 'totale', group: ['dataDoc'], topN: 10, resto: 'altri' };

const widget = (trasformazione: unknown, p: Record<string, unknown> = {}) => ({
  idWidget: 7,
  titolo: 'Documenti per data',
  forma: 'bar',
  intervalloMin: 60,
  trasformazione,
  opzioni: { sale: 'bene', scende: 'neutro' },
  colonne: COLONNE,
  ...p,
});

async function apri(w: Record<string, unknown>) {
  proprieta = { widget: w, sid: 'S1', onClose: noop, onSalvato: noop, aziende: [] };
  disegna();
  await passa(600);
}

const voci = () => elements(tree).filter((e) => e.type === Form.Item).map((e) => e.props.label);
const voce = (label: string) => elements(tree).find((e) => e.type === Form.Item && e.props.label === label);
const selezione = (nome: string) =>
  elements(tree).find((e) => e.type === Select && e.props['aria-label'] === nome);
const tipo = () => selezione('Tipo di ordinamento');
const colonna = () => selezione('Colonna di ordinamento');
const scegli = async (nome: string, v: unknown) => {
  const s = selezione(nome);
  expect(s, `la select «${nome}»`).toBeDefined();
  (s!.props.onChange as (v: unknown) => void)(v);
  await passa(600);
};
const opzioni = (s: El | undefined) =>
  ((s?.props.options as { value: unknown; label: unknown }[] | undefined) || []).map((o) => ({
    value: o.value,
    label: typeof o.label === 'string' ? o.label : testoDi(o.label),
  }));

const tastoSalva = () => elements(tree).find((e) => e.type === Button && testoDi(e.props.children) === 'Salva');
async function salva(): Promise<Record<string, unknown>> {
  expect(tastoSalva(), 'il tasto Salva').toBeDefined();
  (tastoSalva()!.props.onClick as () => void)();
  await passa(200);
  const s = server.chiamate.filter((c) => c.action === 'dashboard.Save');
  expect(s.length, 'una dashboard.Save').toBe(1);
  return JSON.parse(s[0].params.trasformazione);
}
/** La trasformazione dell'ultima anteprima chiesta. */
const ultimaAnteprima = (): Record<string, unknown> => {
  const p = server.chiamate.filter((c) => c.action === 'dashboard.Preview');
  expect(p.length, 'almeno una dashboard.Preview').toBeGreaterThan(0);
  return JSON.parse(p[p.length - 1].params.trasformazione);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  rt.slots = [];
  rt.effects = [];
  fb.errori = []; fb.avvisi = [];
  server.chiamate = [];
  server.save = { esito: 'ok' };
});

afterEach(() => {
  vi.useRealTimers();
});

const parita = () => selezione('Verso a parità');
const colonnaParita = () => elements(tree).find((e) => e.props['aria-label'] === 'Colonna a parità');
const testoColonnaParita = () => {
  const c = colonnaParita();
  if (!c) return undefined;
  const t = testoDi(c.props.children);
  if (t) return t;
  // Select (disabilitata): il testo mostrato e' l'etichetta dell'opzione scelta
  const o = opzioni(c).find((x) => x.value === c.props.value);
  return o ? o.label : (c.props.value as string | undefined);
};
const POI_DESC = [{ per: 'gruppo', verso: 'desc' }];

describe('SXADV-6042 poi · quando la riga «A parità» c\'e\'', () => {
  it('con raggruppamento e ordinamento sul calcolo: riga sotto «Ordina», select e colonna', async () => {
    await apri(widget(SOMMA));
    const v = voci();
    const i = v.indexOf('Ordina');
    expect(i, 'la voce «Ordina»').toBeGreaterThan(-1);
    expect(v[i + 1], 'la voce subito sotto «Ordina»').toBe('A parità');
    expect(parita(), 'la select «Verso a parità»').toBeDefined();
    expect(colonnaParita(), 'la colonna «Colonna a parità»').toBeDefined();
  });

  it('anche con verso principale Crescente', async () => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'asc', per: 'valore' } }));
    expect(voce('A parità')).toBeDefined();
    expect(parita()).toBeDefined();
  });

  it('con «Colonna di ordinamento» = colonna di raggruppamento non c\'e\'', async () => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'asc', per: 'gruppo' } }));
    expect(voce('A parità')).toBeUndefined();
    expect(parita()).toBeUndefined();
    expect(colonnaParita()).toBeUndefined();
  });

  it('scelta la colonna di raggruppamento sparisce, tornati al calcolo ricompare', async () => {
    await apri(widget(SOMMA));
    await scegli('Colonna di ordinamento', 'gruppo');
    expect(voce('A parità')).toBeUndefined();
    expect(parita()).toBeUndefined();
    await scegli('Colonna di ordinamento', 'valore');
    expect(voce('A parità')).toBeDefined();
    expect(parita()).toBeDefined();
  });

  it('senza raggruppamento non c\'e\'', async () => {
    await apri(widget({ agg: 'sum', col: 'totale' }, { forma: 'kpi' }));
    expect(voce('A parità')).toBeUndefined();
    expect(parita()).toBeUndefined();
    expect(colonnaParita()).toBeUndefined();
  });

  it('tolto il raggruppamento sparisce, rimesso torna', async () => {
    await apri(widget(SOMMA));
    await scegli('Raggruppa per', '');
    expect(voce('A parità')).toBeUndefined();
    await scegli('Raggruppa per', 'sede');
    expect(voce('A parità')).toBeDefined();
  });

  it('con la forma Lista non c\'e\'', async () => {
    await apri(widget(SOMMA, { forma: 'list' }));
    expect(voce('A parità')).toBeUndefined();
    expect(parita()).toBeUndefined();
  });
});

describe('SXADV-6042 poi · contenuto della riga', () => {
  it('Verso a parità: le stesse opzioni di «Tipo di ordinamento»', async () => {
    await apri(widget(SOMMA));
    expect(opzioni(parita())).toEqual([
      { value: 'desc', label: 'Decrescente' },
      { value: 'asc', label: 'Crescente' },
    ]);
    expect(opzioni(parita())).toEqual(opzioni(tipo()));
  });

  it('Colonna a parità: il nome della colonna di raggruppamento, come l\'opzione «gruppo»', async () => {
    await apri(widget(SOMMA));
    const g = opzioni(colonna()).find((o) => o.value === 'gruppo');
    expect(g?.label).toBe('Data doc.');
    expect(testoColonnaParita()).toBe('Data doc.');
  });

  it('Colonna a parità segue il raggruppamento scelto nel pannello', async () => {
    await apri(widget(SOMMA));
    await scegli('Raggruppa per', 'sede');
    expect(testoColonnaParita()).toBe('Sede');
  });

  it('Colonna a parità non si modifica', async () => {
    await apri(widget(SOMMA));
    const c = colonnaParita()!;
    expect(c, 'la colonna a parità').toBeDefined();
    const modificabile =
      typeof c.props.onChange === 'function' && c.props.disabled !== true && c.props.readOnly !== true;
    expect(modificabile, 'niente onChange attivo').toBe(false);
  });
});

describe('SXADV-6042 poi · valore iniziale', () => {
  it('widget senza ordina: Crescente', async () => {
    await apri(widget(SOMMA));
    expect(parita()!.props.value).toBe('asc');
  });

  it('widget con ordina senza poi: Crescente', async () => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'asc', per: 'valore' } }));
    expect(parita()!.props.value).toBe('asc');
  });

  it('widget con poi [{gruppo, desc}]: Decrescente', async () => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'desc', per: 'valore', poi: POI_DESC } }));
    expect(parita()!.props.value).toBe('desc');
  });

  it('widget con poi [{gruppo, asc}]: Crescente', async () => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'desc', per: 'valore', poi: [{ per: 'gruppo', verso: 'asc' }] } }));
    expect(parita()!.props.value).toBe('asc');
  });

  it.each([
    ['verso null', [{ per: 'gruppo', verso: null }]],
    ['verso assente', [{ per: 'gruppo' }]],
    ['poi vuoto', []],
    ['poi null', null],
    ['per non gruppo', [{ per: 'valore', verso: 'desc' }]],
  ])('widget con %s: Crescente', async (_n, poi) => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'asc', per: 'valore', poi } }));
    expect(parita()!.props.value).toBe('asc');
  });
});

describe('SXADV-6042 poi · cosa arriva a Preview e Save', () => {
  it('widget non toccato: trasformazione identica, niente ordina', async () => {
    await apri(widget(SOMMA));
    expect('ordina' in ultimaAnteprima()).toBe(false);
    expect(await salva()).toEqual(SOMMA);
  });

  it('widget con ordina asc senza poi, non toccato: ordina {verso, per} come prima', async () => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'asc', per: 'valore' } }));
    expect(ultimaAnteprima().ordina).toEqual({ verso: 'asc', per: 'valore' });
    expect((await salva()).ordina).toEqual({ verso: 'asc', per: 'valore' });
  });

  it('Decrescente + calcolo + A parità Decrescente: ordina {desc, valore, poi}', async () => {
    await apri(widget(SOMMA));
    await scegli('Verso a parità', 'desc');
    expect(ultimaAnteprima().ordina).toEqual({ verso: 'desc', per: 'valore', poi: POI_DESC });
    expect((await salva()).ordina).toEqual({ verso: 'desc', per: 'valore', poi: POI_DESC });
  });

  it('Crescente + calcolo + A parità Decrescente: ordina {asc, valore, poi}', async () => {
    await apri(widget(SOMMA));
    await scegli('Tipo di ordinamento', 'asc');
    await scegli('Verso a parità', 'desc');
    expect(ultimaAnteprima().ordina).toEqual({ verso: 'asc', per: 'valore', poi: POI_DESC });
    expect((await salva()).ordina).toEqual({ verso: 'asc', per: 'valore', poi: POI_DESC });
  });

  it('il cambio di «Verso a parità» fa partire un\'anteprima nuova', async () => {
    await apri(widget(SOMMA));
    const prima = server.chiamate.filter((c) => c.action === 'dashboard.Preview').length;
    await scegli('Verso a parità', 'desc');
    expect(server.chiamate.filter((c) => c.action === 'dashboard.Preview').length).toBeGreaterThan(prima);
  });

  it('A parità tornata Crescente: niente poi, e col predefinito niente ordina', async () => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'desc', per: 'valore', poi: POI_DESC } }));
    await scegli('Verso a parità', 'asc');
    expect('ordina' in ultimaAnteprima()).toBe(false);
    const t = await salva();
    expect('ordina' in t).toBe(false);
    expect(t).toEqual(SOMMA);
  });

  it('A parità tornata Crescente con verso principale Crescente: ordina {asc, valore} senza poi', async () => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'asc', per: 'valore', poi: POI_DESC } }));
    await scegli('Verso a parità', 'asc');
    expect(ultimaAnteprima().ordina).toEqual({ verso: 'asc', per: 'valore' });
    expect((await salva()).ordina).toEqual({ verso: 'asc', per: 'valore' });
  });

  it('widget salvato con poi desc, non toccato: il Save lo rimanda uguale', async () => {
    const o = { verso: 'desc', per: 'valore', poi: POI_DESC };
    await apri(widget({ ...SOMMA, ordina: o }));
    expect(ultimaAnteprima().ordina).toEqual(o);
    expect((await salva()).ordina).toEqual(o);
  });

  it('widget salvato con poi [{gruppo, asc}]: il Save non manda poi (e col predefinito niente ordina)', async () => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'desc', per: 'valore', poi: [{ per: 'gruppo', verso: 'asc' }] } }));
    expect('ordina' in (await salva())).toBe(false);
  });

  it('A parità Decrescente, poi colonna di ordinamento = gruppo: poi non si manda', async () => {
    await apri(widget(SOMMA));
    await scegli('Verso a parità', 'desc');
    await scegli('Colonna di ordinamento', 'gruppo');
    expect(voce('A parità')).toBeUndefined();
    expect(ultimaAnteprima().ordina).toEqual({ verso: 'desc', per: 'gruppo' });
    expect((await salva()).ordina).toEqual({ verso: 'desc', per: 'gruppo' });
  });

  it('widget salvato per gruppo con poi desc: il Save manda {verso, per} senza poi', async () => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'asc', per: 'gruppo', poi: POI_DESC } }));
    expect(voce('A parità')).toBeUndefined();
    expect((await salva()).ordina).toEqual({ verso: 'asc', per: 'gruppo' });
  });

  it('tolto il raggruppamento con A parità Decrescente: niente ordina', async () => {
    await apri(widget({ ...SOMMA, ordina: { verso: 'desc', per: 'valore', poi: POI_DESC } }, { forma: 'kpi' }));
    await scegli('Raggruppa per', '');
    expect('ordina' in ultimaAnteprima()).toBe(false);
    expect('ordina' in (await salva())).toBe(false);
  });

  it('il poi ha solo {per, verso}: nessuna chiave in piu\'', async () => {
    await apri(widget(SOMMA));
    await scegli('Verso a parità', 'desc');
    const t = await salva();
    const ordina = t.ordina as { poi: Record<string, unknown>[] };
    expect(ordina.poi).toHaveLength(1);
    expect(Object.keys(ordina.poi[0]).sort()).toEqual(['per', 'verso']);
  });
});

// Dall'impianto comune, qui non usati.
void [Radio, Checkbox];
