import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { App } from 'antd';
import type { UITree } from '../types/ui';
import { ELTYPE_CONTENT } from '../types/ui';

// SXADV-6321 — la colonna col GUID non va a capo.
//
// Contratto: CORE marca nei metadati del controllo di colonna
// (ui.columns[i].control) `oneLine: true` per le colonne il cui attributo e' un
// UUID. Dal SXADV-5770.2 i testi di lista che non entrano vanno a capo e la riga
// cresce (wrapText + autoHeight). Una colonna `oneLine`:
//   1. non va a capo e non fa crescere la riga, anche in modalita' normale;
//   2. mostra il valore intero nel suggerimento (tooltipValueGetter -> stringa,
//      null -> '');
//   3. le altre colonne di testo continuano ad andare a capo;
//   4. senza oneLine (o oneLine:false): niente suggerimento, va a capo;
//   5. oneLine insieme ad autoHeight (TextArea/Html): vince autoHeight.
//
// Impianto come stackedSections.sxadv5935.test.tsx: resa lato server con React
// vero, AgGridReact sostituito da uno stub che cattura le props; si leggono le
// columnDefs come dato.

const griglie = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));

vi.mock('ag-grid-react', async () => {
  const { createElement } = await import('react');
  return {
    AgGridReact: (p: Record<string, unknown>) => {
      griglie.props.push(p);
      return createElement('div', { className: 'griglia-stub' });
    },
  };
});

const { default: ListRenderer } = await import('./ListRenderer');

const g = globalThis as Record<string, unknown>;
if (typeof g.document === 'undefined') {
  g.document = { createElement: () => ({ getContext: () => null, style: {} }) };
}
if (typeof g.window === 'undefined') g.window = { innerHeight: 800, innerWidth: 1280 };

/* ── Fixture ─────────────────────────────────────────────────────────────── */

const GUID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';
const DESCR = 'Una descrizione abbastanza lunga da non entrare nella colonna e andare a capo';

type Ctrl = Record<string, unknown>;

const row = (pos: number) => ({
  id: `r${pos}`,
  props: { path: `S1-3.${pos}` },
  cells: [
    { elementType: ELTYPE_CONTENT, colspan: 1, text: GUID,
      control: { name: `guid.S1-3.${pos}`, id: 'guid', type: 'text', editable: false, value: GUID } },
    { elementType: ELTYPE_CONTENT, colspan: 1, text: DESCR,
      control: { name: `descrizione.S1-3.${pos}`, id: 'descrizione', type: 'text', editable: false, value: DESCR } },
  ],
});

/** Lista a due colonne di testo: la prima porta il controllo `guidCtrl`. */
function lista(guidCtrl: Ctrl): UITree {
  return {
    pageType: 1,
    viewName: 'guidList',
    path: 'S1-3',
    headers: [
      { text: 'Guid', colspan: 1, name: 'guid' },
      { text: 'Descrizione', colspan: 1, name: 'descrizione' },
    ],
    columns: [
      { control: { type: 'text', ...guidCtrl } },
      { control: { type: 'text' } },
    ],
    rows: [row(0), row(1), row(2)],
  } as unknown as UITree;
}

interface Col {
  field?: string;
  headerName?: string;
  wrapText?: boolean;
  autoHeight?: boolean;
  tooltipValueGetter?: (p: { value?: unknown }) => unknown;
  children?: Col[];
}

function flatten(cols: Col[]): Col[] {
  return cols.flatMap((c) => (c.children ? flatten(c.children) : [c]));
}

/** Le columnDefs dell'ultima griglia disegnata (la lista e' una sola). */
function colonne(ui: UITree): Col[] {
  griglie.props.length = 0;
  renderToStaticMarkup(
    <App>
      <ListRenderer ui={ui} onAction={() => undefined} embedded />
    </App>,
  );
  expect(griglie.props.length).toBeGreaterThan(0);
  const defs = griglie.props[griglie.props.length - 1].columnDefs as Col[];
  return flatten(defs ?? []);
}

function colonna(cols: Col[], label: string): Col {
  const c = cols.find((x) => x.headerName === label);
  if (!c) throw new Error(`colonna «${label}» assente: ${cols.map((x) => x.headerName).join(', ')}`);
  return c;
}

/* ── Prove ──────────────────────────────────────────────────────────────── */

describe('SXADV-6321: colonna oneLine (GUID) nelle liste', () => {
  it('controprova: senza oneLine una colonna di testo va a capo e la riga cresce (5770.2)', () => {
    const guid = colonna(colonne(lista({})), 'Guid');
    expect(guid.wrapText).toBe(true);
    expect(guid.autoHeight).toBe(true);
  });

  it('1. oneLine: la colonna non va a capo e non fa crescere la riga, in modalita\' normale', () => {
    const guid = colonna(colonne(lista({ oneLine: true })), 'Guid');
    expect(guid.wrapText).toBeFalsy();
    expect(guid.autoHeight).toBeFalsy();
  });

  it('2. oneLine: il suggerimento mostra il valore intero come stringa', () => {
    const guid = colonna(colonne(lista({ oneLine: true })), 'Guid');
    expect(typeof guid.tooltipValueGetter).toBe('function');
    expect(guid.tooltipValueGetter!({ value: GUID })).toBe(GUID);
  });

  it('2. oneLine: il suggerimento converte in stringa un valore non stringa', () => {
    const guid = colonna(colonne(lista({ oneLine: true })), 'Guid');
    expect(guid.tooltipValueGetter!({ value: 12345 })).toBe('12345');
  });

  it('2. oneLine: valore null o assente -> suggerimento vuoto', () => {
    const guid = colonna(colonne(lista({ oneLine: true })), 'Guid');
    expect(guid.tooltipValueGetter!({ value: null })).toBe('');
    expect(guid.tooltipValueGetter!({ value: undefined })).toBe('');
    expect(guid.tooltipValueGetter!({})).toBe('');
  });

  it('3. le altre colonne di testo della stessa lista continuano ad andare a capo', () => {
    const descr = colonna(colonne(lista({ oneLine: true })), 'Descrizione');
    expect(descr.wrapText).toBe(true);
    expect(descr.autoHeight).toBe(true);
    expect(descr.tooltipValueGetter).toBeUndefined();
  });

  it('4. senza oneLine: niente suggerimento, va a capo come prima', () => {
    const guid = colonna(colonne(lista({})), 'Guid');
    expect(guid.tooltipValueGetter).toBeUndefined();
    expect(guid.wrapText).toBe(true);
    expect(guid.autoHeight).toBe(true);
  });

  it('4. oneLine:false: niente suggerimento, va a capo come prima', () => {
    const guid = colonna(colonne(lista({ oneLine: false })), 'Guid');
    expect(guid.tooltipValueGetter).toBeUndefined();
    expect(guid.wrapText).toBe(true);
    expect(guid.autoHeight).toBe(true);
  });

  it('5. oneLine insieme ad autoHeight del controllo: vince autoHeight, la colonna resta multi-riga', () => {
    const guid = colonna(colonne(lista({ oneLine: true, autoHeight: true })), 'Guid');
    expect(guid.autoHeight).toBe(true);
    expect(guid.wrapText).toBe(true);
  });

  it('5. oneLine su un controllo TextArea con autoHeight: resta multi-riga', () => {
    const guid = colonna(colonne(lista({ type: 'TextArea', oneLine: true, autoHeight: true })), 'Guid');
    expect(guid.autoHeight).toBe(true);
    expect(guid.wrapText).toBe(true);
  });
});
