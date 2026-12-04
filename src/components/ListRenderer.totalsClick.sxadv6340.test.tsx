// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import type { ReactElement, ReactNode, ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import type { UITree } from '../types/ui';
import { ELTYPE_CONTENT, ELTYPE_SELECTOR } from '../types/ui';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// SXADV-6340 — Somma e Media copiabili, a livello di ListRenderer.
// Un clic su un valore dei totali (.list-totals-value) — nella riga «Totale» fissata
// in fondo o in una banda dei totali (§7 del 5490) — NON attiva la riga (niente
// onAction di navigazione/dettaglio, niente onSelectRecord/pannello di riga) e
// lascia selezionato il valore cliccato.
//
// Montaggio: l'harness di ListRenderer.totals.sxadv5490.test.tsx (motore di hook
// finto, ListRenderer eseguito come funzione, si leggono le props di AgGridReact),
// copiato qui. In jsdom non si arriva ai listener nativi di AG Grid (AgGridReact non
// e' montato): il suo rowClicked si simula con un listener nativo sulla riga finta
// che chiama onRowClicked come farebbe AG Grid (prima di React, in bubbling), e il
// contenitore riceve handleGridClick (onClick del div che racchiude la griglia).
// La cella dei totali invece e' DOM vero: il cellRenderer della colonna (riga
// «Totale») o il fullWidthCellRenderer (banda) montati con react-dom/client dentro
// una struttura .ag-floating-bottom > .ag-row.ag-row-pinned finta.
//
// Assunzione dichiarata: la cella dei totali della riga «Totale» e' resa da un
// componente, scelto come fa AG Grid (cellRendererSelector della colonna o del
// defaultColDef, altrimenti cellRenderer; nome risolto in `components`).

type AnyFn = (...a: never[]) => unknown;

const rt = vi.hoisted(() => ({
  active: false,
  i: 0,
  slots: [] as { v: unknown; deps?: unknown[]; set?: unknown }[],
  effects: [] as { fn: () => unknown; deps?: unknown[] }[],
  // Valori di contesto imposti a mano (i provider che racchiudono la griglia).
  ctx: new Map<unknown, unknown>(),
  // Modalità una-riga accesa per la griglia (casi §7).
  oneLine: false,
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const slot = (init: () => unknown) => {
    const i = rt.i++;
    if (!rt.slots[i]) rt.slots[i] = { v: init() };
    return rt.slots[i];
  };
  const same = (a?: unknown[], b?: unknown[]) =>
    !!a && !!b && a.length === b.length && a.every((x, k) => Object.is(x, b[k]));
  const memo = (f: () => unknown, deps?: unknown[]) => {
    const i = rt.i++;
    const s = rt.slots[i];
    if (s && deps && same(s.deps, deps)) return s.v;
    rt.slots[i] = { v: f(), deps };
    return rt.slots[i].v;
  };
  const on = <F extends AnyFn>(real: F, fake: AnyFn): F =>
    ((...a: never[]) => (rt.active ? fake(...a) : real(...a))) as unknown as F;
  const effect = ((fn: () => unknown, deps?: unknown[]) => { rt.i++; rt.effects.push({ fn, deps }); }) as AnyFn;
  const over = {
    useState: on(actual.useState as AnyFn, ((init: unknown) => {
      const s = slot(() => (typeof init === 'function' ? (init as () => unknown)() : init));
      s.set ??= (nv: unknown) => {
        s.v = typeof nv === 'function' ? (nv as (p: unknown) => unknown)(s.v) : nv;
      };
      return [s.v, s.set];
    }) as AnyFn),
    useReducer: on(actual.useReducer as AnyFn, ((reducer: (s: unknown, a: unknown) => unknown, init: unknown, initFn?: (x: unknown) => unknown) => {
      const s = slot(() => (initFn ? initFn(init) : init));
      s.set ??= (a: unknown) => { s.v = reducer(s.v, a); };
      return [s.v, s.set];
    }) as AnyFn),
    useRef: on(actual.useRef as AnyFn, ((init: unknown) => slot(() => ({ current: init })).v) as AnyFn),
    useCallback: on(actual.useCallback as AnyFn, ((fn: unknown, deps?: unknown[]) => memo(() => fn, deps)) as AnyFn),
    useMemo: on(actual.useMemo as AnyFn, memo as AnyFn),
    useEffect: on(actual.useEffect as AnyFn, effect),
    useLayoutEffect: on(actual.useLayoutEffect as AnyFn, effect),
    useInsertionEffect: on(actual.useInsertionEffect as AnyFn, (() => { rt.i++; }) as AnyFn),
    useImperativeHandle: on(actual.useImperativeHandle as AnyFn, (() => { rt.i++; }) as AnyFn),
    useContext: on(actual.useContext as AnyFn, ((c: { _currentValue: unknown }) =>
      (rt.ctx.has(c) ? rt.ctx.get(c) : c._currentValue)) as AnyFn),
    useId: on(actual.useId as AnyFn, (() => ':t:') as AnyFn),
    useSyncExternalStore: on(actual.useSyncExternalStore as AnyFn, ((_s: unknown, get: () => unknown) => get()) as AnyFn),
    useTransition: on(actual.useTransition as AnyFn, (() => [false, (f: () => void) => f()]) as AnyFn),
    useDeferredValue: on(actual.useDeferredValue as AnyFn, ((v: unknown) => v) as AnyFn),
  };
  return { ...actual, ...over, default: { ...actual, ...over } };
});

vi.mock('../hooks/uiMode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/uiMode')>()),
  useUiMode: () => ({
    immersive: false, setImmersive: () => {}, zoomedGridId: null, setZoomedGridId: () => {},
    isOneLine: () => rt.oneLine, setOneLine: () => {},
  }),
}));
vi.mock('../hooks/hotkeys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/hotkeys')>()),
  useHotkey: () => {},
}));

const { default: ListRenderer } = await import('./ListRenderer');

// ── la lista ────────────────────────────────────────────────────────────────
const LIST = 'S1-0';
const rowPath = (pos: number) => `${LIST}.${pos}`;

interface ColTotals {
  available: boolean;
  active: string[];
  sum?: string;
  avg?: string;
  allowed?: string[];
  mixed?: string;
  reason?: string;
  error?: string;
}
interface Totals { command: string; path: string; scope?: string; rows?: number; columns: Record<string, ColTotals> }

/**
 * Tre colonne: descrizione (testo, niente totali), quantita (Number),
 * importo (Money). Con `selector` una colonna selettore in testa (indice 0) e
 * le altre slittano di uno.
 */
function listUi(n: number, totals?: Totals, opts: { selector?: boolean } = {}): UITree {
  const ctl = (name: string, type: string, i: number, value: string) =>
    ({ name: `${name}.${LIST}.${i}`, id: name, type, editable: false, value });
  const sel = opts.selector;
  const headers = [
    ...(sel ? [{ text: '', colspan: 1 }] : []),
    { text: 'Descrizione', colspan: 1 },
    { text: 'Quantità', colspan: 1 },
    { text: 'Importo', colspan: 1 },
  ];
  const columns = [
    ...(sel ? [{ elementType: ELTYPE_SELECTOR, selector: { command: 'NavigateDetail', basePath: LIST } }] : []),
    { elementType: ELTYPE_CONTENT, control: { name: 'descrizione', id: 'descrizione', type: 'text' } },
    { elementType: ELTYPE_CONTENT, control: { name: 'quantita', id: 'quantita', type: 'number' } },
    { elementType: ELTYPE_CONTENT, control: { name: 'importo', id: 'importo', type: 'money' } },
  ];
  return {
    pageType: 1,
    viewName: 'documentiList',
    path: LIST,
    headers,
    columns,
    ...(totals ? { totals } : {}),
    rows: Array.from({ length: n }, (_, i) => ({
      id: `r${i}`,
      props: { path: rowPath(i) },
      cells: [
        ...(sel ? [{ elementType: ELTYPE_SELECTOR, colspan: 1, pos: i }] : []),
        { elementType: ELTYPE_CONTENT, colspan: 1, text: `Riga ${i}`, control: ctl('descrizione', 'text', i, `Riga ${i}`) },
        { elementType: ELTYPE_CONTENT, colspan: 1, text: String(i), control: ctl('quantita', 'number', i, String(i)) },
        { elementType: ELTYPE_CONTENT, colspan: 1, text: `${i},00 €`, control: ctl('importo', 'money', i, `${i},00 €`) },
      ],
    })),
  } as unknown as UITree;
}

function totalsOf(columns: Record<string, ColTotals>, command = 'ListTotals'): Totals {
  return { command, path: LIST, scope: 'page', rows: 3, columns };
}

// ── visita degli elementi ───────────────────────────────────────────────────
type El = ReactElement<Record<string, unknown>> & { type: unknown };
const isEl = (n: unknown): n is El =>
  !!n && typeof n === 'object' && '$$typeof' in (n as object) && 'props' in (n as object);

function findEl(n: unknown, pred: (e: El) => boolean, depth = 0): El | undefined {
  if (!n || typeof n !== 'object' || depth > 400) return undefined;
  if (Array.isArray(n)) { for (const x of n) { const f = findEl(x, pred, depth + 1); if (f) return f; } return undefined; }
  const e = n as El;
  if (!e.props) return undefined;
  if (pred(e)) return e;
  for (const v of Object.values(e.props)) {
    if (v && typeof v === 'object') { const f = findEl(v, pred, depth + 1); if (f) return f; }
  }
  return undefined;
}

/**
 * I provider di contesto che racchiudono l'elemento cercato, dall'esterno
 * all'interno. AG Grid disegna le intestazioni in portali dentro AgGridReact:
 * vedono gli stessi contesti della griglia, e cosi' devono vederli qui.
 */
function providersAround(root: unknown, target: El): { type: unknown; ctx: unknown; value: unknown }[] {
  const REACT_CONTEXT = Symbol.for('react.context');
  const REACT_PROVIDER = Symbol.for('react.provider');
  const path: El[] = [];
  const dfs = (n: unknown, depth: number): boolean => {
    if (!n || typeof n !== 'object' || depth > 400) return false;
    if (Array.isArray(n)) return n.some((x) => dfs(x, depth + 1));
    const e = n as El;
    if (!e.props) return false;
    if (e === target) return true;
    path.push(e);
    for (const v of Object.values(e.props)) {
      if (v && typeof v === 'object' && dfs(v, depth + 1)) return true;
    }
    path.pop();
    return false;
  };
  dfs(root, 0);
  const out: { type: unknown; ctx: unknown; value: unknown }[] = [];
  for (const e of path) {
    const t = e.type as { $$typeof?: symbol; _context?: unknown } | null;
    if (!t || typeof t !== 'object') continue;
    if (t.$$typeof === REACT_CONTEXT) out.push({ type: t, ctx: t, value: e.props.value });
    else if (t.$$typeof === REACT_PROVIDER) out.push({ type: t, ctx: t._context, value: e.props.value });
  }
  return out;
}

/** Chiama un componente funzione fuori da React, con hook finti e slot propri. */
function callComponent(type: (p: unknown) => unknown, props: unknown): unknown {
  const saved = { active: rt.active, i: rt.i, slots: rt.slots, effects: rt.effects };
  rt.active = true;
  rt.i = 0;
  rt.slots = [];
  rt.effects = [];
  try {
    return type(props);
  } finally {
    rt.active = saved.active;
    rt.i = saved.i;
    rt.slots = saved.slots;
    rt.effects = saved.effects;
  }
}

/**
 * Visita profonda: elementi, oggetti e array nelle props (menu.items, label),
 * e il risultato dei componenti funzione (espansi a mano). Un componente che
 * fuori da React lancia si ferma li' (le sue props sono gia' state visitate).
 */
function visitAll(root: unknown, visit: (e: El) => void, onString?: (s: string) => void) {
  const seen = new WeakSet<object>();
  const walk = (n: unknown, depth: number, expandDepth: number) => {
    if (n == null || depth > 80) return;
    if (typeof n === 'string') { onString?.(n); return; }
    if (typeof n === 'number') { onString?.(String(n)); return; }
    if (typeof n !== 'object') return;
    if (seen.has(n as object)) return;
    seen.add(n as object);
    if (Array.isArray(n)) { for (const x of n) walk(x, depth + 1, expandDepth); return; }
    if (isEl(n)) {
      visit(n);
      for (const [k, v] of Object.entries(n.props ?? {})) {
        if (k === 'context' || k === 'api' || k === 'column') continue;
        walk(v, depth + 1, expandDepth);
      }
      const t = n.type as unknown;
      const isClass = typeof t === 'function'
        && !!(t as { prototype?: { isReactComponent?: unknown } }).prototype?.isReactComponent;
      if (typeof t === 'function' && !isClass && expandDepth < 25) {
        let out: unknown;
        try { out = callComponent(t as unknown as (p: unknown) => unknown, n.props); } catch { return; }
        walk(out, depth + 1, expandDepth + 1);
      }
      return;
    }
    // Oggetto semplice (es. { items: [...] } di un menu).
    const proto = Object.getPrototypeOf(n);
    if (proto !== Object.prototype && proto !== null) return;
    for (const v of Object.values(n as Record<string, unknown>)) walk(v, depth + 1, expandDepth);
  };
  walk(root, 0, 0);
}


// ── montaggio ───────────────────────────────────────────────────────────────
interface ColDefLike {
  field?: string;
  headerName?: string;
  headerComponent?: unknown;
  headerComponentParams?: Record<string, unknown>;
}

function mount(ui: UITree, extra: Record<string, unknown> = {}) {
  rt.slots = [];
  const props: Record<string, unknown> & { onAction: ReturnType<typeof vi.fn>; onSelectRecord: ReturnType<typeof vi.fn> } = {
    ui,
    onAction: vi.fn(() => undefined),
    onSelectRecord: vi.fn(),
    embedded: true,
    ...extra,
  } as never;
  let tree: ReactNode = null;
  const render = () => {
    rt.i = 0;
    rt.effects = [];
    rt.active = true;
    try {
      tree = (ListRenderer as unknown as (p: unknown) => ReactNode)(props);
    } finally {
      rt.active = false;
    }
  };
  render();
  const grid = () => {
    const el = findEl(tree, (e) => typeof e.props.onGridReady === 'function');
    if (!el) throw new Error('AgGridReact non trovato');
    return el;
  };
  const colDefs = (): ColDefLike[] => {
    const flat: ColDefLike[] = [];
    const add = (defs: unknown) => {
      for (const d of (defs as Record<string, unknown>[] | undefined) ?? []) {
        if (Array.isArray(d.children)) add(d.children);
        else flat.push(d as ColDefLike);
      }
    };
    add(grid().props.columnDefs);
    return flat;
  };
  const colDef = (field: string) => {
    const d = colDefs().find((c) => c.field === field);
    if (!d) throw new Error(`colonna ${field} non trovata fra ${colDefs().map((c) => c.field).join(',')}`);
    return d;
  };
  /** Il componente d'intestazione della colonna e le sue props come le darebbe AG Grid. */
  const header = (field: string): { comp?: ComponentType<Record<string, unknown>>; params: Record<string, unknown> } => {
    const d = colDef(field);
    const components = (grid().props.components ?? {}) as Record<string, unknown>;
    const resolve = (c: unknown) => (typeof c === 'string' ? components[c] : c) as ComponentType<Record<string, unknown>> | undefined;
    const agParams = {
      displayName: d.headerName ?? '',
      column: {
        getColId: () => field, getId: () => field, getColDef: () => d, getSort: () => undefined,
        isSortAscending: () => false, isSortDescending: () => false, isFilterActive: () => false,
        addEventListener: () => {}, removeEventListener: () => {}, getActualWidth: () => 120,
      },
      api: { getGridOption: () => undefined, addEventListener: () => {}, removeEventListener: () => {} },
      context: grid().props.context,
      enableSorting: false,
      enableMenu: false,
      enableFilterButton: false,
      showColumnMenu: () => {},
      showColumnMenuAfterMouseClick: () => {},
      showFilter: () => {},
      progressSort: () => {},
      setSort: () => {},
      eGridHeader: { addEventListener: () => {}, removeEventListener: () => {} },
      setTooltip: () => {},
    };
    const hc = resolve(d.headerComponent);
    if (hc) return { comp: hc, params: { ...agParams, ...(d.headerComponentParams ?? {}) } };
    const inner = resolve(d.headerComponentParams?.innerHeaderComponent);
    return {
      comp: inner,
      params: { ...agParams, ...(d.headerComponentParams ?? {}), ...((d.headerComponentParams?.innerHeaderComponentParams as Record<string, unknown>) ?? {}) },
    };
  };
  const providers = () => providersAround(tree, grid());
  const headerMarkup = (field: string): string => {
    const { comp, params } = header(field);
    if (!comp) return '';
    let el: ReactNode = createElement(comp, params);
    for (const p of [...providers()].reverse()) el = createElement(p.type as never, { value: p.value }, el);
    return renderToStaticMarkup(el as ReactElement);
  };
  /** L'albero dell'intestazione espanso: elementi e stringhe. */
  const headerScan = (field: string) => {
    const { comp, params } = header(field);
    const els: El[] = [];
    const strings: string[] = [];
    if (comp) {
      rt.ctx = new Map(providers().map((p) => [p.ctx, p.value] as [unknown, unknown]));
      try {
        visitAll(createElement(comp, params), (e) => els.push(e), (s) => strings.push(s));
      } finally {
        rt.ctx = new Map();
      }
    }
    return { els, strings };
  };
  return { props, render, grid, colDefs, colDef, header, headerMarkup, headerScan, providers, tree: () => tree };
}

/** La lista a due righe per record: colonne descrizione/quantita/importo, banda codice + peso (colspan 2). */
const BAND_HEADERS = [[
  { text: 'Codice', name: 'codice', control: 'codice', colspan: 1 },
  { text: 'Peso', name: 'peso', control: 'peso', colspan: 2 },
]];
function bandUi(n: number, totals?: Totals): UITree {
  const base = listUi(n, totals) as unknown as { rows: Record<string, unknown>[] } & Record<string, unknown>;
  const rows: Record<string, unknown>[] = [];
  base.rows.forEach((r, i) => {
    rows.push(r);
    rows.push({
      id: `r${i}c`,
      cells: [
        { elementType: 9, colspan: 1 },
        { elementType: ELTYPE_CONTENT, colspan: 1, text: `C${i}`, control: { name: `codice.${LIST}.${i}`, id: 'codice', type: 'text', editable: false, value: `C${i}` } },
        { elementType: ELTYPE_CONTENT, colspan: 2, text: `${i},5 kg`, control: { name: `peso.${LIST}.${i}`, id: 'peso', type: 'number', editable: false, value: `${i},5 kg` } },
      ],
    });
  });
  return { ...base, rows, continuationHeaders: BAND_HEADERS } as unknown as UITree;
}
type BandColTotals = ColTotals & { band?: number };
const bandTotals = (columns: Record<string, BandColTotals>) => totalsOf(columns as Record<string, ColTotals>);


// ── DOM vero per la cella dei totali ────────────────────────────────────────
const roots: Root[] = [];
const hosts: HTMLElement[] = [];

/** Struttura AG Grid finta: .ag-floating-bottom > .ag-row.ag-row-pinned[row-id] > cella. */
function agPinnedRow(rowId: string, fullWidth: boolean) {
  const bottom = document.createElement('div');
  bottom.className = 'ag-floating-bottom';
  const row = document.createElement('div');
  row.className = 'ag-row ag-row-pinned' + (fullWidth ? ' ag-full-width-row' : '');
  row.setAttribute('row-id', rowId);
  const cell = document.createElement('div');
  cell.className = fullWidth ? 'ag-full-width-container' : 'ag-cell';
  row.appendChild(cell);
  bottom.appendChild(row);
  document.body.appendChild(bottom);
  hosts.push(bottom);
  return { row, cell };
}

function renderInto(container: HTMLElement, el: ReactNode, providers: { type: unknown; value: unknown }[]) {
  let out: ReactNode = el;
  for (const p of [...providers].reverse()) out = createElement(p.type as never, { value: p.value }, out);
  const r = createRoot(container);
  roots.push(r);
  act(() => r.render(out as ReactElement));
}

function resolveRenderer(v: ReturnType<typeof mount>, r: unknown): ComponentType<Record<string, unknown>> | undefined {
  const components = (v.grid().props.components ?? {}) as Record<string, unknown>;
  return (typeof r === 'string' ? components[r] : r) as ComponentType<Record<string, unknown>> | undefined;
}

const pinnedOf = (v: ReturnType<typeof mount>) => v.grid().props.pinnedBottomRowData as Record<string, unknown>[] | undefined;

const displayedColsApi = (v: ReturnType<typeof mount>) => {
  const fields = v.colDefs().map((c) => c.field).filter(Boolean) as string[];
  return new Proxy({} as Record<string, unknown>, {
    get: (_t, k) => {
      if (k === 'getAllDisplayedColumns') return () => fields.map((f) => ({ getColDef: () => ({ field: f }), getActualWidth: () => 100, getColId: () => f }));
      if (k === 'isDestroyed') return () => false;
      if (k === 'then') return undefined;
      return () => undefined;
    },
  });
};

/** Monta in DOM vero la cella della riga «Totale» per la colonna `field`. */
function mountTotaleCell(v: ReturnType<typeof mount>, field: string) {
  const p = pinnedOf(v);
  expect(p && p.length).toBeGreaterThan(0);
  const data = p![0];
  // Come AG Grid: colonna con defaultColDef sotto; cellRendererSelector prima di cellRenderer.
  const def = { ...((v.grid().props.defaultColDef as Record<string, unknown>) ?? {}), ...(v.colDef(field) as Record<string, unknown>) };
  const node = { data, rowPinned: 'bottom', id: 'b-0', setRowHeight: () => {} };
  const { row, cell } = agPinnedRow('b-0', false);
  const baseParams: Record<string, unknown> = {
    value: data[field], valueFormatted: null, data, node, colDef: def,
    column: { getColId: () => field, getColDef: () => def, getActualWidth: () => 120 },
    api: displayedColsApi(v), context: v.grid().props.context, eGridCell: cell,
    setValue: () => {}, formatValue: (x: unknown) => x, refreshCell: () => {}, registerRowDragger: () => {},
  };
  let compRef: unknown = def.cellRenderer;
  let params = baseParams;
  const sel = def.cellRendererSelector as ((p: unknown) => { component?: unknown; params?: Record<string, unknown> } | undefined) | undefined;
  const chosen = sel?.(baseParams);
  if (chosen?.component) { compRef = chosen.component; params = { ...baseParams, ...(chosen.params ?? {}) }; }
  const comp = resolveRenderer(v, compRef);
  if (!comp) throw new Error(`la colonna ${field} non ha un renderer per la riga «Totale»`);
  renderInto(cell, createElement(comp, params), v.providers());
  return { row, cell, data, node };
}

/** Monta in DOM vero la banda dei totali (riga fissata a tutta larghezza) di indice i. */
function mountBandaTotali(v: ReturnType<typeof mount>, i: number) {
  const p = pinnedOf(v);
  expect(p && p.length).toBeGreaterThan(i);
  const data = p![i];
  const node = { data, rowPinned: 'bottom', id: `b-${i}`, setRowHeight: () => {} };
  const fw = v.grid().props.fullWidthCellRenderer as unknown;
  const { row, cell } = agPinnedRow(`b-${i}`, true);
  const params = { data, node, api: displayedColsApi(v), context: v.grid().props.context };
  const comp = resolveRenderer(v, fw);
  // fullWidthCellRenderer puo' essere un componente o una funzione che rende un elemento.
  renderInto(cell, comp ? createElement(comp, params) : null, v.providers());
  return { row, cell, data, node };
}

/**
 * Il clic dell'utente su `target`, come arriva nel browser:
 *  1. AG Grid: listener NATIVO sulla riga -> onRowClicked({ data, node, rowPinned, event });
 *  2. React: i gestori del componente (TotalsText seleziona il valore);
 *  3. il contenitore della griglia: handleGridClick (onClick React del div), chiamato
 *     qui comunque — anche se TotalsText ferma la propagazione sintetica — per provare
 *     che da solo non attiva niente.
 */
function userClick(v: ReturnType<typeof mount>, row: HTMLElement, target: HTMLElement, rowEvt: { data: unknown; node: unknown; rowPinned?: string }) {
  const onRowClicked = v.grid().props.onRowClicked as ((e: unknown) => void) | undefined;
  const agListener = (ev: Event) => onRowClicked?.({ ...rowEvt, event: ev });
  row.addEventListener('click', agListener);
  let native!: MouseEvent;
  act(() => {
    native = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1 });
    target.dispatchEvent(native);
  });
  row.removeEventListener('click', agListener);
  const gridClick = gridClickHandler(v);
  expect(gridClick, 'onClick del contenitore della griglia (handleGridClick)').toBeTypeOf('function');
  act(() => {
    gridClick!({ target, currentTarget: row, nativeEvent: native, detail: 1, timeStamp: native.timeStamp, button: 0,
      stopPropagation: () => {}, preventDefault: () => {}, isPropagationStopped: () => false } as unknown);
  });
}

/** handleGridClick: l'onClick dell'elemento host che racchiude AgGridReact. */
function gridClickHandler(v: ReturnType<typeof mount>): ((e: unknown) => void) | undefined {
  let found: ((e: unknown) => void) | undefined;
  const walk = (n: unknown, depth: number): boolean => {
    if (!n || typeof n !== 'object' || depth > 400) return false;
    if (Array.isArray(n)) return n.some((x) => walk(x, depth + 1));
    const e = n as El;
    if (!e.props) return false;
    if (typeof e.props.onGridReady === 'function') return true;
    for (const val of Object.values(e.props)) {
      if (val && typeof val === 'object' && walk(val, depth + 1)) {
        if (!found && typeof e.type === 'string' && typeof e.props.onClick === 'function') found = e.props.onClick as (e: unknown) => void;
        return true;
      }
    }
    return false;
  };
  walk(v.tree(), 0);
  return found;
}

const valueEl = (root: HTMLElement, text: string) =>
  Array.from(root.querySelectorAll<HTMLElement>('.list-totals-value')).find((e) => e.textContent === text);

beforeEach(() => { window.getSelection()?.removeAllRanges(); });
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  for (const h of hosts.splice(0)) h.remove();
  window.getSelection()?.removeAllRanges();
  rt.oneLine = false;
});

const sumImporto = () => totalsOf({ importo: { available: true, active: ['sum'], sum: '29.636,78 €' } });

describe('ListRenderer: clic su un valore della riga «Totale» (SXADV-6340)', () => {
  it('impianto: la cella dei totali e\' resa con TotalsText (span .list-totals-value col valore)', () => {
    const v = mount(listUi(3, sumImporto(), { selector: true }));
    const { cell } = mountTotaleCell(v, 'col_3');
    expect(valueEl(cell, '29.636,78 €')).toBeDefined();
  });

  it('impianto: il clic su una riga normale naviga (il canale onRowClicked e\' vivo)', () => {
    const v = mount(listUi(3, sumImporto(), { selector: true }));
    const data = (v.grid().props.rowData as Record<string, unknown>[])[1];
    (v.grid().props.onRowClicked as (e: unknown) => void)({
      data, node: { data }, event: { target: document.body, detail: 1, timeStamp: 12345, stopPropagation: () => {}, preventDefault: () => {} },
    });
    expect(v.props.onAction).toHaveBeenCalledWith('NavigateDetail', expect.objectContaining({ navpath: rowPath(1) }));
  });

  it('clic sul valore: nessuna attivazione della riga e il valore resta selezionato', () => {
    const v = mount(listUi(3, sumImporto(), { selector: true }));
    const { row, cell, data, node } = mountTotaleCell(v, 'col_3');
    const target = valueEl(cell, '29.636,78 €')!;
    expect(target).toBeDefined();
    userClick(v, row, target, { data, node, rowPinned: 'bottom' });
    expect(v.props.onAction).not.toHaveBeenCalled();
    expect(v.props.onSelectRecord).not.toHaveBeenCalled();
    expect(window.getSelection()!.toString()).toBe('29.636,78 €');
  });

  it('listEdit col pannello di riga: clic sul valore, il pannello non si apre e il valore resta selezionato', () => {
    const ui = { ...listUi(3, sumImporto(), { selector: true }), listEdit: true, panelTemplateKey: 'documentiList:panel' } as UITree;
    const v = mount(ui);
    const { row, cell, data, node } = mountTotaleCell(v, 'col_3');
    const target = valueEl(cell, '29.636,78 €')!;
    userClick(v, row, target, { data, node, rowPinned: 'bottom' });
    expect(v.props.onAction).not.toHaveBeenCalled();
    expect(v.props.onSelectRecord).not.toHaveBeenCalled();
    expect(window.getSelection()!.toString()).toBe('29.636,78 €');
  });

  it('somma e media: il clic sulla media seleziona solo la media, nessuna attivazione', () => {
    const v = mount(listUi(3, totalsOf({ importo: { available: true, active: ['sum', 'avg'], sum: '1.234,00 €', avg: '617,00 €' } }), { selector: true }));
    const { row, cell, data, node } = mountTotaleCell(v, 'col_3');
    const target = valueEl(cell, '617,00 €')!;
    expect(target).toBeDefined();
    userClick(v, row, target, { data, node, rowPinned: 'bottom' });
    expect(v.props.onAction).not.toHaveBeenCalled();
    expect(v.props.onSelectRecord).not.toHaveBeenCalled();
    expect(window.getSelection()!.toString()).toBe('617,00 €');
  });

  // Seconda linea di difesa: anche se l'evento di riga arrivasse senza i marcatori
  // della riga totali (niente rowPinned, niente _isTotalsRow — es. una resa futura dei
  // totali non fissata), un clic dentro .list-totals-cell non attiva la riga.
  it('clic dentro la cella dei totali con un evento di riga «normale»: nessuna attivazione', () => {
    const v = mount(listUi(3, sumImporto(), { selector: true }));
    const { row, cell } = mountTotaleCell(v, 'col_3');
    const target = valueEl(cell, '29.636,78 €')!;
    const data = (v.grid().props.rowData as Record<string, unknown>[])[1];
    userClick(v, row, target, { data, node: { data } });
    expect(v.props.onAction).not.toHaveBeenCalled();
    expect(v.props.onSelectRecord).not.toHaveBeenCalled();
  });
});

describe('ListRenderer: clic su un valore di una banda dei totali (SXADV-6340, §7)', () => {
  it('impianto: la banda dei totali e\' resa con TotalsText', () => {
    const v = mount(bandUi(2, bandTotals({ peso: { available: true, active: ['sum'], sum: '2,0 kg', band: 1 } })));
    expect(pinnedOf(v)).toHaveLength(2);
    const { cell } = mountBandaTotali(v, 1);
    expect(valueEl(cell, '2,0 kg')).toBeDefined();
  });

  it('clic sul valore della banda: nessuna attivazione e il valore resta selezionato', () => {
    const v = mount(bandUi(2, bandTotals({ peso: { available: true, active: ['sum'], sum: '2,0 kg', band: 1 } })));
    const { row, cell, data, node } = mountBandaTotali(v, 1);
    const target = valueEl(cell, '2,0 kg')!;
    expect(target).toBeDefined();
    userClick(v, row, target, { data, node, rowPinned: 'bottom' });
    expect(v.props.onAction).not.toHaveBeenCalled();
    expect(v.props.onSelectRecord).not.toHaveBeenCalled();
    expect(window.getSelection()!.toString()).toBe('2,0 kg');
  });

  it('banda con somma e media: clic sulla media, nessuna attivazione, selezionata la sola media', () => {
    const v = mount(bandUi(2, bandTotals({ peso: { available: true, active: ['sum', 'avg'], sum: '6,0 kg', avg: '2,0 kg', band: 1 } })));
    const { row, cell, data, node } = mountBandaTotali(v, 1);
    const target = valueEl(cell, '2,0 kg')!;
    expect(target).toBeDefined();
    userClick(v, row, target, { data, node, rowPinned: 'bottom' });
    expect(v.props.onAction).not.toHaveBeenCalled();
    expect(v.props.onSelectRecord).not.toHaveBeenCalled();
    expect(window.getSelection()!.toString()).toBe('2,0 kg');
  });
});
