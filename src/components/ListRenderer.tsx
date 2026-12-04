import { emptyCellTakesEdit } from './listEditSpread';
import React, { useMemo, useCallback, useRef, useEffect, useState, useLayoutEffect, useContext } from 'react';
import { createPortal } from 'react-dom';
import { serverHtml, serverText, HTML_POLICY, looksLikeServerHtml } from '../services/serverHtml';
import { AgGridReact } from 'ag-grid-react';
import { AllCommunityModule, type ColDef, type RowClickedEvent, type ICellRendererParams, type CellValueChangedEvent, type GridApi, type IRowNode, themeAlpine } from 'ag-grid-community';
import { applyRowEcho, pruneEcho, nameContinuationCells, CONT_NAME_PREFIX, type EchoEntry, type RowEcho } from './rowEcho';
import { Button, Dropdown, Pagination, Space, Tooltip, Typography } from 'antd';
import { CheckOutlined, PlusOutlined, RightOutlined, FileExcelOutlined, PrinterOutlined, ExpandOutlined, CompressOutlined, ColumnWidthOutlined, ColumnHeightOutlined, LinkOutlined, VerticalRightOutlined, VerticalLeftOutlined } from '@ant-design/icons';
import type { UITree, UIRow, UICell, UIControl, ListHeader, ListAction, ListColumn, ListRecord, RowEditData, ListTotals } from '../types/ui';
import { buildTotalsBandRows, buildTotalsRow, totalsCellText, TOTALS_LABEL } from './listTotals';
import { TotalsText } from './TotalsText';
import { ELTYPE_PROMPT, ELTYPE_CONTENT, ELTYPE_SELECTOR, ELTYPE_SECTION_HEADER, ELTYPE_DUMMY } from '../types/ui';
import { continuationTest } from './continuationRow';
import { controls, isCellRenderable } from '../controls/registry';
import { SidContext, SplitAreaContext, StackedSectionsContext, InTabPanelContext, useIsTabLabelEcho, type PendingAdd } from './ViewRenderer';
import { addedRowPath } from './addedRow';
import { listHeaderLabel } from './listHeaderLabel';
import { useUiMode } from '../hooks/uiMode';
import { gridFontSizePx } from '../hooks/density';
import { useHotkey, HotkeyPriority } from '../hooks/hotkeys';
import { buildColumnFieldName, resolveListBasePath, resolveReloadNavpath } from './listEditPosting';
import { oncePerEvent, rowClickOutcome, rowActivatableClass, ROW_ACTIVATABLE_CLASS, addOpensDetail, detailOpensPage } from './rowActivation';
import { decidePageSize, newAdaptiveMemory, type AdaptiveMemory } from './adaptivePageSize';
import { isRestoringScroll } from './tabScrollMemory';
import {
  rememberRow, recallRow, findRememberedRow, pageOfRememberedRow, listReturnKey,
  armReturn, armedReturn, disarmReturn, lastRecordPath, ROW_RETURN_ATTR,
  newListMount, registerListMount,
} from './rowSelectionMemory';
import { focusNewPage } from '../services/focusRestore';
import { listColumnWidth } from './listColumnWidth';
import { canOfferOneLine, columnsOverflow } from './oneLineOffer';
import { layoutButtonsPlacement } from './layoutButtonsPlacement';
import ListSearchBox from './ListSearchBox';
import { pathAtPosition, readFiltered, searchColumns, showsListSearch } from './listSearch';
import { fitWidthToContent, joinLineBreaks, oneLinePlainText, pageHasLineBreaks } from './oneLineContent';
import { layoutToggleTooltip, sectionZoomTooltip } from './zoomLabels';
import { recordRowSpan, scrollTopFor, type DisplayedRow } from './panelRowInView';
import { computeFillCap, FILL_CAP_SLACK, tailBelow, type FillCapInput } from './fillCap';
import {
  nomiInOrdine,
  ordinamentoVisualizzato,
  registraOrdinamentoLocale,
  registraOrdineColonne,
} from './dashboard/ordineColonne';
import {
  getCellEditorForType,
  isBooleanType,
  cellEditorComponents,
} from '../controls/cellEditors';

const { Text } = Typography;

/** Ref-based sort dispatch — shared between custom headers and ListRenderer */
type SortDispatch = (sortExpression: string) => void;
const sortDispatchRef = { current: null as SortDispatch | null };
const toggleItemDispatchRef = { current: null as ((itemId: string) => void) | null };

/** Il nome della colonna nell'intestazione: l'HTML filtrato del prompt quando
 *  ne porta (l'icona accanto a "Telefono:", SXADV-5771), altrimenti il testo.
 *  Fa anche da `innerHeaderComponent` dell'intestazione di serie di AG Grid,
 *  che cosi' tiene ordinamento e menu suoi. */
const HeaderLabel = ({ displayName, labelHtml }: { displayName: string; labelHtml?: string }) =>
  labelHtml != null
    ? <span className="list-header-label" dangerouslySetInnerHTML={{ __html: labelHtml }} />
    : <span>{displayName}</span>;

/** Somma e Media della lista (SXADV-5490): lo stato arriva dal server in `ui.totals`,
 *  l'azione la manda la ListRenderer. Contesto e non parametro dell'intestazione:
 *  i valori cambiano a ogni pagina, e rifare le colonne per questo non serve. */
const ListTotalsContext = React.createContext<{
  totals?: ListTotals;
  toggle: (name: string, agg: 'sum' | 'avg') => void;
} | null>(null);

/** Il «Σ» nell'intestazione di una colonna Importo/Numero: menu Somma / Media. */
const TotalsHeaderButton = ({ name }: { name: string }) => {
  const ctx = useContext(ListTotalsContext);
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLSpanElement | null>(null);
  // Listener NATIVI: AG Grid ordina sul click nativo della cella d'intestazione,
  // che arriva prima del click di React. Fermato qui non ordina; per questo il
  // menu si apre a mano invece che dal trigger del Dropdown.
  useEffect(() => {
    const el = btnRef.current;
    if (!el) return;
    const stop = (e: Event) => e.stopPropagation();
    const toggleOpen = (e: Event) => { e.stopPropagation(); e.preventDefault(); setOpen((o) => !o); };
    el.addEventListener('mousedown', stop);
    el.addEventListener('click', toggleOpen);
    return () => {
      el.removeEventListener('mousedown', stop);
      el.removeEventListener('click', toggleOpen);
    };
  }, []);
  const col = ctx?.totals?.columns?.[name];
  if (!ctx || !col) return null;
  const active = col.active ?? [];
  const disabled = !col.available;
  const mark = (on: boolean) => (on ? <CheckOutlined /> : <span style={{ display: 'inline-block', width: 14 }} />);
  // Solo gli aggregati che la colonna ammette: un prezzo si media, non si somma.
  const allowed = col.allowed ?? ['sum', 'avg'];
  const items = [
    ...(allowed.includes('sum') ? [{ key: 'sum', label: 'Somma', icon: mark(active.includes('sum')), disabled }] : []),
    ...(allowed.includes('avg') ? [{ key: 'avg', label: 'Media', icon: mark(active.includes('avg')), disabled }] : []),
    ...(disabled && col.reason ? [{
      key: 'reason',
      disabled: true,
      label: <div className="list-totals-reason" style={{ maxWidth: 280, whiteSpace: 'normal', fontSize: 12 }}>{col.reason}</div>,
    }] : []),
  ];
  return (
    <Dropdown
      open={open}
      // Nessun trigger del Dropdown (il default e' hover): apre solo il clic nativo.
      trigger={[]}
      onOpenChange={(o) => setOpen(o)}
      // Il menu sta in un portale, ma gli eventi sintetici di React risalgono
      // lo stesso fino all'intestazione: senza questo, scegliere Somma ordina.
      popupRender={(menu) => (
        <div onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>{menu}</div>
      )}
      menu={{
        items,
        onClick: ({ key }) => {
          setOpen(false);
          if (key === 'sum' || key === 'avg') ctx.toggle(name, key);
        },
      }}
    >
      <span
        ref={btnRef}
        role="button"
        aria-label="Somma e media"
        data-totals-column={name}
        className={`list-totals-btn${active.length > 0 ? ' list-totals-on' : ''}`}
        title={disabled ? col.reason : allowed.length === 1 ? (allowed[0] === 'sum' ? 'Somma' : 'Media') : 'Somma e media'}
        style={{ cursor: 'pointer', marginLeft: 4, padding: '0 2px', fontWeight: active.length > 0 ? 700 : 400, opacity: disabled ? 0.45 : 1 }}
      >
        Σ
      </span>
    </Dropdown>
  );
};

/** L'etichetta di serie piu' il «Σ», per le colonne ordinate da AG Grid. */
const HeaderLabelWithTotals = ({ displayName, labelHtml, totalsName }: { displayName: string; labelHtml?: string; totalsName?: string }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center' }}>
    <HeaderLabel displayName={displayName} labelHtml={labelHtml} />
    {totalsName && <TotalsHeaderButton name={totalsName} />}
  </span>
);

/** La cella della riga dei totali: testo del server, su piu' righe se Σ e ⌀. */
const TotalsCellRenderer = (params: ICellRendererParams) => {
  const field = params.colDef?.field ?? '';
  // `col_<n>` per le colonne della griglia, il field intero per le colonne promosse
  // dalle bande in una-riga (`cont_<b>_<unit>`, SXADV-5490 §7).
  const idx = field.startsWith('col_') ? field.slice(4) : field;
  const title = params.data?.[`_totalsTitle_${idx}`] as string | undefined;
  const text = params.value as string | undefined;
  if (!text) return null;
  // 'pre', not 'pre-line': a total wider than its column must not break after the
  // Σ prefix (the second line is hidden by the row height); it spills instead.
  // I valori a destra, come i numeri della colonna; l'etichetta «Totale» resta a sinistra.
  // Il valore si seleziona e si copia (SXADV-6340).
  return <TotalsText text={text} title={title} align={text !== TOTALS_LABEL ? 'right' : undefined} />;
};

/** Custom header for server-sorted columns — dispatches SortColumn without AG Grid's sort.
 *  Also renders a configureIcon (green/red dot) when in configuring mode. */
const ServerSortHeader = (props: {
  displayName: string;
  labelHtml?: string;
  sortExpression?: string;
  sortDir?: string;
  configureIcon?: { included: boolean; itemId: string };
  totalsName?: string;
}) => {
  const { displayName, labelHtml, sortExpression, sortDir, configureIcon, totalsName } = props;
  const label = <HeaderLabel displayName={displayName} labelHtml={labelHtml} />;
  const totalsBtn = totalsName ? <TotalsHeaderButton name={totalsName} /> : null;
  const icon = configureIcon && (
    <span
      className={`configure-icon ${configureIcon.included ? 'configure-on' : 'configure-off'}`}
      title={configureIcon.included ? 'Colonna inclusa - clicca per escludere' : 'Colonna esclusa - clicca per includere'}
      onClick={(e) => {
        e.stopPropagation();
        toggleItemDispatchRef.current?.(configureIcon.itemId);
      }}
      style={{ cursor: 'pointer', fontSize: 13, marginLeft: 4 }}
    >
      {configureIcon.included ? '●' : '✕'}
    </span>
  );
  if (!sortExpression) {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        {label}
        {totalsBtn}
        {icon}
      </span>
    );
  }
  return (
    <div
      style={{
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        width: '100%',
        userSelect: 'none',
      }}
      onClick={() => sortDispatchRef.current?.(sortExpression)}
    >
      {label}
      {sortDir === 'asc' && <span style={{ fontSize: 10 }}>&#9650;</span>}
      {sortDir === 'desc' && <span style={{ fontSize: 10 }}>&#9660;</span>}
      {totalsBtn}
      {icon}
    </div>
  );
};

/** Comparator that sorts on raw values stored in _raw_{idx}, handling numbers and dates */
const rawValueComparator = (colIdx: number) =>
  (_a: unknown, _b: unknown, nodeA: { data?: Record<string, unknown> }, nodeB: { data?: Record<string, unknown> }): number => {
    const rawA = nodeA.data?.[`_raw_${colIdx}`];
    const rawB = nodeB.data?.[`_raw_${colIdx}`];
    if (rawA == null && rawB == null) return 0;
    if (rawA == null) return 1;
    if (rawB == null) return -1;
    const numA = typeof rawA === 'number' ? rawA : Number(rawA);
    const numB = typeof rawB === 'number' ? rawB : Number(rawB);
    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
    return String(rawA).localeCompare(String(rawB));
  };

/** Parse a CSS inline-style string ("text-align:right;font-weight:bold") into a
 *  React/AG-Grid style object with camelCased keys. Used to apply per-cell
 *  ViewItem contentStyle (alignment, font, background) to grid cells. */
function parseInlineStyle(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of css.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim();
    const val = decl.slice(i + 1).trim();
    if (!prop || !val) continue;
    const camel = prop.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());
    out[camel] = val;
  }
  return out;
}

/** Minimum pixel width needed to show a header label in a padded grid cell.
 *  Measures the real rendered width (canvas, actual grid font) instead of the
 *  previous ~6.3px-per-char estimate: glyph metrics drift from any per-char
 *  constant — most visibly under browser zoom, where font rasterization
 *  changes a string's CSS-px width by a few pixels — so borderline header
 *  labels flipped between fitting and being ellipsized depending on the zoom
 *  level (item 5455.2, reopened). Measured width + padding + slack keeps them
 *  visible at any zoom. */
const HEADER_LABEL_PAD = 8;  // 4px horizontal cell padding per side
const HEADER_LABEL_SLACK = 6; // absorbs zoom-dependent rasterization drift
/* Quello che divide l'intestazione CON l'etichetta. La freccia di ordinamento e
   il pallino di configurazione non stanno accanto alla colonna: stanno nella
   stessa riga flex dell'etichetta (ServerSortHeader), quindi la larghezza che
   l'etichetta ha davvero e' quella della colonna meno la loro. Fissare la
   colonna a filo dell'etichetta misurata voleva dire lasciarla senza quei
   pixel, e un'etichetta che non entra si spezza a META' PAROLA — "Ultima
   Interazi/one" (SXADV-5759.5). Vale anche prima che l'utente ordini: la
   freccia compare dopo, e la colonna non si rimisura. */
const HEADER_SORT_ICON_WIDTH = 14;   // freccia (10px) + gap (4px)
const HEADER_CONFIG_ICON_WIDTH = 17; // pallino (13px) + margine (4px)
const HEADER_TOTALS_ICON_WIDTH = 14; // «Σ» (10px) + margine (4px), SXADV-5490
let headerMeasureCtx: CanvasRenderingContext2D | null | undefined;
let headerMeasureFont: { size: number; font: string } | null = null;
function headerLabelMinWidth(text: string): number {
  if (!text) return HEADER_LABEL_PAD;
  if (headerMeasureCtx === undefined) {
    headerMeasureCtx = document.createElement('canvas').getContext('2d');
  }
  if (!headerMeasureCtx) {
    // Canvas unavailable — fall back to the old estimate
    return Math.round(text.length * 6.3) + 10;
  }
  // Il corpo non e' piu' fisso: lo decide la densita' scelta dall'utente
  // (SXADV-5745), e misurare con un corpo diverso da quello disegnato rimette
  // in gioco proprio l'ellissi che questa misura serviva a togliere. La cache
  // e' quindi chiusa a chiave sul corpo — `getComputedStyle` si paga solo al
  // cambio. Il family (stack Inter) e' condiviso da tema griglia e body, quindi
  // il valore calcolato del body fa fede. Una lista GIA' aperta conserva le
  // larghezze misurate prima del cambio finche' non si ridisegna: si riallinea
  // alla prima navigazione o al primo caricamento dati.
  const size = gridFontSizePx();
  if (!headerMeasureFont || headerMeasureFont.size !== size) {
    headerMeasureFont = {
      size,
      font: `700 ${size}px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`,
    };
  }
  headerMeasureCtx.font = headerMeasureFont.font;
  return Math.ceil(headerMeasureCtx.measureText(text).width) + HEADER_LABEL_PAD + HEADER_LABEL_SLACK;
}

/** Larghezza a schermo del testo di una cella (peso normale, corpo della
 *  griglia). Serve alla modalità una-riga, che allarga le colonne al contenuto
 *  (SXADV-6012); stesso canvas e stessa cache di corpo dell'intestazione. */
let cellMeasureFont: { size: number; font: string } | null = null;
function cellTextWidth(text: string): number {
  if (!text) return 0;
  if (headerMeasureCtx === undefined) {
    headerMeasureCtx = document.createElement('canvas').getContext('2d');
  }
  if (!headerMeasureCtx) return Math.round(text.length * 6.3);
  const size = gridFontSizePx();
  if (!cellMeasureFont || cellMeasureFont.size !== size) {
    cellMeasureFont = {
      size,
      font: `400 ${size}px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`,
    };
  }
  headerMeasureCtx.font = cellMeasureFont.font;
  return headerMeasureCtx.measureText(text).width;
}

/** La catenella NavigateView in coda alla cella: icona più margine. */
const CELL_NAV_WIDTH = 18;

/* Grid vertical density (SXADV-5742) --------------------------------------
 * A record that wraps costs main row + one continuation row, so every pixel
 * here is paid TWICE per record — which is why lists of wrapped records felt
 * so much emptier than the legacy ones. Kept as named constants because the
 * three heights have to agree: the continuation renderer and getRowHeight set
 * their own heights outside AG Grid's theme.
 *
 * 19px at 12px/16px text is the floor before descenders start touching the row
 * border; the AG Grid theme param alone doesn't get there, because AG Grid's own
 * stylesheet sizes `.ag-cell` at 14px regardless of --ag-font-size (see the
 * `.ag-cell` rule in global.css). */
// Main rows: AG Grid floors normal (non-full-width) rows at 22px here. Measured
// — the theme param, the `rowHeight` grid option and a `getRowHeight` returning
// 19 all get clamped back up to 22, so 22 is what this is worth asking for.
// Full-width rows are NOT clamped, which is why the continuation row (the one a
// wrapped record pays a second time) is where the height was actually won.
const GRID_ROW_HEIGHT = 22;
const GRID_CONTINUATION_ROW_HEIGHT = 18;
/** Record oltre i quali una sezione impilata smette di crescere e scorre da sé
 *  (una ventina, la misura delle griglie annidate fissata su SXADV-5935). */
const SECTION_MAX_RECORDS = 20;
/** Continuation rows holding an interactive control need to fit it — at 18px an
 *  antd small Select (24px) bled over the row below, and on lists where EVERY
 *  record carries such a control (Fatture: the "Stampa" selector) that row is
 *  the whole record's height. The `.ag-full-width-row` rules in global.css take
 *  those controls down to 18px so 20 is enough. */
const GRID_CONTINUATION_CONTROL_ROW_HEIGHT = 20;
const GRID_HEADER_HEIGHT = 28;

/** Column header labels wrap instead of being cut with an ellipsis, and the
 *  header row grows to fit the tallest of them — what the legacy HTML `<th>`
 *  did, and what a two-word label like "Importo Spese R" needs in a column
 *  sized for its longest WORD (see headerLabelMinWidth, which is the minimum
 *  the widths are fitted to). AG Grid keeps the configured 28px as the floor,
 *  so single-line headers are unchanged (SXADV-5770.1A/1B). */
/** La riga dei totali (SXADV-5490) ha il suo renderer in ogni colonna. */
const totalsCellSelector: ColDef['cellRendererSelector'] = (params) =>
  params.node?.rowPinned ? { component: TotalsCellRenderer } : undefined;

const WRAPPING_HEADER_COLDEF: Pick<ColDef, 'wrapHeaderText' | 'autoHeaderHeight'> = {
  wrapHeaderText: true,
  autoHeaderHeight: true,
};

const DEFAULT_COLDEF: ColDef = { ...WRAPPING_HEADER_COLDEF, cellRendererSelector: totalsCellSelector };

/** Cell content that must NOT wrap: values that are a single token in a column
 *  already sized to fit them (numbers, dates, flags) and the interactive ones,
 *  where a taller row buys nothing. Everything else wraps and the row grows with
 *  it, the way a legacy list `<td>` did — a truncated description is worse than
 *  a two-line record (SXADV-5770.2). */
const NO_WRAP_CONTENT_TYPES = new Set([
  'money', 'number', 'date', 'time', 'timestamp', 'durata',
  'boolean', 'checkbox', 'button', 'action', 'windowButton',
  'navigateView', 'add', 'upload', 'download', 'barcode',
]);

const gridTheme = themeAlpine.withParams({
  rowHeight: GRID_ROW_HEIGHT,
  headerHeight: GRID_HEADER_HEIGHT,
  fontSize: 12,
  cellHorizontalPadding: 4,
});

/** Descrittore della catenella NavigateView che il server appende alla cella. */
type CellNavDescriptor = { command: string; navpath: string; controlName: string };

/** La catenella di una cella di lista. Sta dentro `.list-cell-control` perche'
 *  e' quello il gancio con cui i gestori di click della griglia riconoscono un
 *  bersaglio interattivo e non attivano la riga (stopPropagation da solo non
 *  basta: AG Grid ascolta il click nativo prima di React). */
const CellNavIcon: React.FC<{
  nav: CellNavDescriptor;
  rowPath?: string;
  onAction?: (action: string, params?: Record<string, string>) => void;
}> = ({ nav, rowPath, onAction }) => {
  const stop = (e: React.MouseEvent | React.PointerEvent) => e.stopPropagation();
  return (
    <span className="list-cell-control list-cell-nav" onMouseDown={stop} onPointerDown={stop}>
      <LinkOutlined
        className="nav-icon"
        title="Apri dettaglio"
        onClick={(e) => {
          e.stopPropagation();
          // option1 = nome NUDO del controllo (getItemByName fa match esatto);
          // navpath = quello della RIGA, non quello impacchettato nel controllo,
          // che e' della lista.
          onAction?.(nav.command, { navpath: rowPath ?? nav.navpath, option1: nav.controlName });
        }}
      />
    </span>
  );
};

/** Parametri che le colonne passano ai propri renderer di cella. `colIdx` e'
 *  l'indice con cui la riga indicizza i suoi extra (`_nav_`, `_display_`, ...);
 *  `asHtml` dice se il valore va scritto come markup. */
type ValueCellParams = ICellRendererParams & { colIdx?: number; asHtml?: boolean; joinBreaks?: boolean };

/** Accoda alla cella la catenella NavigateView, se il server l'ha emessa per
 *  questa riga. Tutti i renderer di valore ci passano attraverso: il legacy la
 *  disegnava dopo il valore qualunque cosa la cella contenesse. */
const withCellNav = (body: React.ReactNode, params: ValueCellParams): React.ReactNode => {
  const nav = params.colIdx !== undefined
    ? (params.data?.[`_nav_${params.colIdx}`] as CellNavDescriptor | undefined)
    : undefined;
  if (!nav) return body;
  const ctx = params.context as { onAction?: (action: string, p?: Record<string, string>) => void } | undefined;
  return (
    <span className="list-cell-linked">
      {body}
      <CellNavIcon
        nav={nav}
        rowPath={params.data?._selectorPath as string | undefined}
        onAction={ctx?.onAction}
      />
    </span>
  );
};

// Cell renderer for HTML content (addresses, contacts, etc.) — and for the
// values that merely carry composed markup (see looksLikeServerHtml). With
// `asHtml: false` it is just the plain-text cell that carries a chain.
/** Il testo di una cella resa da AG Grid senza renderer proprio. */
const plainCellText = (params: { value: unknown }) =>
  serverText(params.value == null ? '' : String(params.value));

const HtmlCellRenderer = (params: ValueCellParams) => {
  const val = params.value;
  const text = val == null ? '' : String(val);
  if (!text) return withCellNav(null, params);
  return withCellNav(
    params.asHtml === false
      ? <span>{serverText(text)}</span>
      : <span dangerouslySetInnerHTML={{
          // In modalità una-riga gli a capo diventano un separatore: la cella
          // non va a capo, e senza separatore CAP e città sparirebbero oltre
          // il bordo (SXADV-6012).
          __html: serverHtml(params.joinBreaks ? joinLineBreaks(text) : text, HTML_POLICY.cell),
        }} />,
    params,
  );
};

// Render a boolean column as server-decoded text (from BOOLEAN_CODE_TABLE)
// instead of AG Grid's default checkbox. The checkbox belongs to the
// cell editor (agCheckboxCellEditor) which only activates during editing;
// the rest of the time we just want the decoded text.
const BooleanTextRenderer = (params: ValueCellParams) => {
  const field = params.colDef?.field;
  if (!field) return null;
  const idx = field.replace('col_', '');
  const display = params.data?.[`_display_${idx}`] as string | undefined;
  const v = params.value;
  let text = '';
  if (display !== undefined && display !== '') text = display;
  else if (typeof v === 'string') text = v;
  else if (v === true) text = 'Sì';
  else if (v === false) text = 'No';
  return withCellNav(text, params);
};

// Record-SELECTION multiEdit boolean column: an always-interactive checkbox on
// every EDITABLE row (per-row editability = _editable_${idx} && _prop_${dynPropKey}),
// so many records can be checked at once and posted in a single multi-row Save.
// Toggling updates the row value and re-pushes the whole column to formValues via
// the grid context (onBoolToggle). Non-editable rows fall back to decoded text.
type BoolToggleContext = {
  onBoolToggle?: (colIdx: number, node: unknown, checked: boolean, colMeta?: Record<string, unknown>) => void;
};
const MultiEditCheckboxRenderer = (
  params: ICellRendererParams & { dynPropKey?: string | null; colIdx?: number; colMeta?: Record<string, unknown> }
) => {
  const field = params.colDef?.field;
  if (!field) return null;
  const idx = field.replace('col_', '');
  const editableFlag = !!params.data?.[`_editable_${idx}`];
  const dynOk = params.dynPropKey ? !!params.data?.[`_prop_${params.dynPropKey}`] : true;
  const checked = params.value === true;
  if (!editableFlag || !dynOk) {
    const display = params.data?.[`_display_${idx}`] as string | undefined;
    return <>{display ?? (checked ? 'Sì' : params.value === false ? 'No' : '')}</>;
  }
  const ctx = params.context as BoolToggleContext;
  return (
    <input
      type="checkbox"
      checked={checked}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => ctx.onBoolToggle?.(params.colIdx ?? Number(idx), params.node, e.target.checked, params.colMeta)}
      style={{ cursor: 'pointer', width: 16, height: 16 }}
    />
  );
};

// For editable columns whose value is a key (remote combos, lookups...) but
// the server also emits a decoded displayValue, show the displayValue when
// not editing. The cell editor still sees the raw value via params.value.
const DisplayValueRenderer = (params: ValueCellParams) => {
  const field = params.colDef?.field;
  if (!field) return null;
  const idx = field.replace('col_', '');
  const display = params.data?.[`_display_${idx}`] as string | undefined;
  const v = params.value;
  const text = (display !== undefined && display !== '') ? display : (v == null ? '' : String(v));
  return withCellNav(serverText(text), params);
};

// Cell renderer for custom controls (delegates to registered component).
// Merges column-level meta with the per-row control (stashed at _ctrl_${idx})
// so renderers like reportBar see their per-row reports list. onAction is
// wired through AG Grid context with the row's navpath so row-scoped
// commands (ExecuteBarReport, EmailBarReport, ...) target the correct row.
const CustomCellRenderer = (params: ICellRendererParams) => {
  const field = params.colDef?.field;
  if (!field) return null;
  const idx = field.replace('col_', '');
  const controlType = params.data?.[`_type_${idx}`] as string | undefined;
  if (!controlType) return null;
  const CustomComponent = isCellRenderable(controlType) ? controls[controlType] : undefined;
  if (!CustomComponent) return null;
  const colMeta = params.data?.[`_meta_${idx}`] as Record<string, unknown> | undefined;
  const rowCtrl = params.data?.[`_ctrl_${idx}`] as Record<string, unknown> | undefined;
  const control = {
    ...(colMeta ?? {}),
    ...(rowCtrl ?? {}),
    type: controlType,
    value: params.value,
    editable: false,
  } as UIControl;
  const rowPath = params.data?._selectorPath as string | undefined;
  const ctx = params.context as { onAction?: (action: string, params?: Record<string, string>) => void; onChange?: (name: string, value: unknown) => void } | undefined;
  const onAction = (action: string, extra?: Record<string, string>) => {
    if (!ctx?.onAction) return;
    const merged = rowPath ? { navpath: rowPath, ...(extra ?? {}) } : (extra ?? {});
    ctx.onAction(action, merged);
  };
  const onChange = (name: string, value: unknown) => {
    ctx?.onChange?.(name, value);
  };
  // Swallow clicks so interacting with an embedded control (attachment
  // download link, action icon, ...) doesn't bubble up to the AG Grid row
  // click handler and navigate into the detail view (SXADV-5457.2/.3). The
  // React stopPropagation alone can't stop AG Grid's row-click — AG Grid
  // listens on the cell natively, before the synthetic event reaches React's
  // root — so the row handlers also bail when the native target sits inside a
  // .list-cell-control wrapper (see handleRowClicked / handleGridClick).
  const stop = (e: React.MouseEvent | React.PointerEvent) => e.stopPropagation();
  return (
    <span className="list-cell-control" onClick={stop} onMouseDown={stop} onPointerDown={stop} style={{ display: 'inline-flex', alignItems: 'center', width: '100%' }}>
      <CustomComponent control={control} onAction={onAction} onChange={onChange} />
    </span>
  );
};

// Full-width renderer for break rows (group separators)
const BreakRowRenderer = (params: ICellRendererParams) => {
  return (
    <div className="break-row-band" style={{
      // Come il rigo principale e le bande di continuazione, la banda finisce
      // con l'ultima colonna: il suo colore non prosegue nel vuoto a destra
      // (SXADV-6299, come SXADV-5915.1). Senza misura resta piena.
      width: 'var(--grid-cols-width, 100%)',
      boxSizing: 'border-box',
      background: 'linear-gradient(to bottom, #dae6f4 0%, #c2d6eb 100%)',
      fontWeight: 'bold',
      fontSize: 11,
      padding: '0 6px',
      lineHeight: '22px',
      border: '1px solid #99bbe8',
      color: '#15428b',
    }}>
      {params.data?._breakText}
    </div>
  );
};

/** Build cumulative pixel offsets at each column-unit boundary from the
 *  current AG Grid column layout. Lets continuation rows align with main
 *  columns even when resizing pushes actual widths away from the size-
 *  based defaults. Unit counts come from the server headers' colspan
 *  (ColDef width is pixels, not units). Returns offsets[u] = px from the
 *  left at unit boundary u.
 */
/* Un clic su un elemento che AGISCE gia' per conto suo non deve valere anche
   come clic sulla riga. Il listener di riga di AG Grid e' nativo sul `.ag-row`,
   quindi sta SOTTO la radice di React: uno `stopPropagation()` dentro un
   gestore sintetico arriva DOPO che AG Grid ha gia' attivato la riga, e le due
   cose partono entrambe. L'unico filtro che regge e' questo, dalla parte di
   AG Grid: chi disegna un comando dentro una cella lo aggiunge qui.
   Il selettore ci e' entrato con SXADV-5861 — apriva il micro-detail per un
   istante prima di navigare al detail integrale. */
const ROW_ACTIVATION_IGNORE = '.list-cell-control, .list-totals-cell, .selector-nav-cell, a[href], button, select, input, textarea, .ant-select, .ant-select-dropdown, .ant-btn, [role="combobox"], [role="option"]';

/** Per quanto, tornando in lista, si riallinea la riga di partenza mentre le
 *  altezze delle righe si assestano (SXADV-5957.1). */
const ALIGN_WINDOW_MS = 1500;
/** Quanto il ritorno su una lista di un tab aspetta la pagina del rigo che ha
 *  chiesto al server (SXADV-5957.2B). */
const PAGE_WAIT_MS = 5000;
// Quanto il «Cerca» aspetta la pagina del rigo trovato (SXADV-4569).
const LOCATE_WAIT_MS = 5000;
/** Quando riportare a vista il rigo trovato dopo l'apertura del pannello di riga. */
const REVEAL_AFTER_PANEL_MS = 300;

/** Leftmost navigate-to-detail column for listEdit+detailView lists (the
 *  legacy "selector"). Field click edits in the panel; this icon opens the
 *  full detail page. Rendered only on main rows (continuation/break rows are
 *  full-width and ignore columns). Reads onAction from a stable ref passed via
 *  cellRendererParams so adding the column doesn't rebuild on every render. */
const SELECTOR_NAV_WIDTH = 30;
type SelectorNavParams = ICellRendererParams & {
  onActionRef?: { current: (action: string, params?: Record<string, string>) => void };
  openDetailRef?: { current: ((command: string, path: string) => void) | null };
};
const SelectorNavRenderer = (params: SelectorNavParams) => {
  const data = params.data as Record<string, unknown> | undefined;
  if (!data || data._isBreakRow || data._isContinuationRow) return null;
  const path = data._selectorPath as string | undefined;
  const command = data._selectorCommand as string | undefined;
  if (!path || !command) return null;
  return (
    <span
      className="selector-nav"
      title="Apri dettaglio"
      onClick={(e) => {
        e.stopPropagation();
        const open = params.openDetailRef?.current;
        if (open) open(command, path);
        else params.onActionRef?.current(command, { navpath: path });
      }}
    >
      <RightOutlined />
    </span>
  );
};

function computeUnitOffsets(api: GridApi, headersByField: Map<string, number>): number[] {
  const cols = api.getAllDisplayedColumns();
  const offsets: number[] = [0];
  let px = 0;
  for (const col of cols) {
    const field = col.getColDef().field;
    // The selector column sits outside the colspan/unit model — skip it so the
    // data columns keep their offsets starting at 0 (continuation rows align to
    // the data area, which is padded left by the pinned selector width).
    if (field && field.startsWith('_selnav')) continue;
    const units = (field && headersByField.get(field)) || 1;
    const width = col.getActualWidth();
    const pxPerUnit = width / units;
    for (let u = 0; u < units; u++) {
      px += pxPerUnit;
      offsets.push(px);
    }
  }
  return offsets;
}

/** Size each cell in a colspan-driven list by consuming `unit offsets` left
 *  to right. Returns the absolute pixel width for each cell. When a cell
 *  extends past the computed offsets (continuation row has more units than
 *  the main grid — e.g. because invisible main-row items collapsed), use
 *  the average pixel-per-unit from the main offsets to extrapolate so
 *  trailing cells get a sensible width rather than 0. */
function widthsFromOffsets(
  offsets: number[],
  cellSpans: number[],
): number[] {
  const maxUnit = offsets.length - 1;
  const avgPxPerUnit = maxUnit > 0 ? offsets[maxUnit] / maxUnit : 0;
  const offsetAt = (u: number): number => {
    if (u <= maxUnit) return offsets[u];
    return offsets[maxUnit] + (u - maxUnit) * avgPxPerUnit;
  };
  const result: number[] = [];
  let pos = 0;
  for (const span of cellSpans) {
    result.push(offsetAt(pos + span) - offsetAt(pos));
    pos += span;
  }
  return result;
}

/** Height a continuation row starts at — its FLOOR. What the text does at the
 *  current column widths isn't knowable here (only the <br> count is), so
 *  ContinuationRowRenderer measures the laid-out row and grows it from this
 *  (SXADV-5770.2). Module-level so the column-resize resync can restore the floor
 *  before the re-measure, which is how a row shrinks back after a widening. */
function continuationRowFloor(params: { data?: Record<string, unknown> }): number | undefined {
  // Banda dei totali (SXADV-5490 §7): Σ e ⌀ vanno su due righe.
  if (params.data?._isContinuationRow && params.data._isTotalsRow) {
    const cells = params.data._continuationCells as Array<{ text?: string }> | undefined;
    const lines = Math.max(1, ...(cells ?? []).map(c => (c.text ?? '').split('\n').length));
    return Math.max(GRID_ROW_HEIGHT, 4 + 17 * lines);
  }
  if (params.data?._isContinuationRow) {
    const cells = params.data._continuationCells as Array<{ html?: string; text?: string; control?: UIControl }> | undefined;
    if (cells?.some(c => c.html && /<br\s*\/?>/i.test(c.html))) {
      let maxBreaks = 0;
      for (const c of cells) {
        if (c.html) {
          const breaks = (c.html.match(/<br\s*\/?>/gi) || []).length;
          if (breaks > maxBreaks) maxBreaks = breaks;
        }
      }
      return (maxBreaks + 1) * GRID_CONTINUATION_ROW_HEIGHT;
    }
    // An interactive control is taller than a line of text and would otherwise
    // bleed over the row below (it already overlapped by 2px at the old 22px).
    if (cells?.some(c => c.control && c.control.type && isCellRenderable(c.control.type))) {
      return GRID_CONTINUATION_CONTROL_ROW_HEIGHT;
    }
    // Otherwise: one line of 12px text. This is the row a wrapped record pays
    // a second time for, so it is where the density is worth buying.
    return GRID_CONTINUATION_ROW_HEIGHT;
  }
  return undefined;
}

/** `onRowHeightChanged()` repositions every row, and a page's worth of
 *  continuation rows all measure themselves in the same paint — so coalesce
 *  their notifications into one call per frame per grid. */
const pendingRowHeightGrids = new Set<GridApi>();
let rowHeightFlushHandle = 0;
function scheduleRowHeightFlush(api: GridApi): void {
  pendingRowHeightGrids.add(api);
  if (rowHeightFlushHandle) return;
  rowHeightFlushHandle = requestAnimationFrame(() => {
    rowHeightFlushHandle = 0;
    const grids = Array.from(pendingRowHeightGrids);
    pendingRowHeightGrids.clear();
    for (const grid of grids) {
      if (!grid.isDestroyed()) grid.onRowHeightChanged();
    }
  });
}

/** Una cella di una banda di continuazione, come la costruisce
 *  `buildContinuationCells`. `cls`/`style` sono il contentClass e il
 *  contentStyle della cella, piu' le classi che il writer legacy metteva sulla
 *  <td> (`number`, che allinea a destra il valore): nella prima banda
 *  l'allineamento si ricava dal tipo di controllo di `ui.columns`, che per le
 *  bande successive non esiste. */
type ContCell = {
  html?: string;
  text?: string;
  colspan?: number;
  control?: UIControl;
  cls?: string;
  style?: string;
  /** Suggerimento della cella (banda dei totali: il perché del «—»). */
  title?: string;
  /** Cella di una banda dei totali: il testo si rende con TotalsText (SXADV-6340). */
  totals?: boolean;
  /** Nome del controllo, dalle etichette della banda (SXADV-6294). */
  name?: string;
  /** La catenella verso contentViewName, se il server l'ha emessa per la cella:
   *  come nella prima banda (withCellNav), il legacy la disegnava dopo il valore
   *  in qualunque banda (SXADV-6298). */
  nav?: CellNavDescriptor;
};

// Render a single continuation cell. Custom (cell-renderable) controls
// delegate to the registered React component — main cols are served by
// AG Grid's cellRenderer pipeline, but continuation cells sit outside
// that pipeline and need to dispatch themselves.
const ContinuationCell = ({
  cell,
  style,
  onAction,
  onChange,
  rowPath,
}: {
  cell: ContCell;
  style: React.CSSProperties;
  onAction: (action: string, params?: Record<string, string>) => void;
  onChange: (name: string, value: unknown) => void;
  rowPath?: string;
}) => {
  // Classi e stile della cella (contentClass/contentStyle piu' le classi
  // legacy del controllo) sopra il box calcolato dal renderer: nella prima
  // banda ci pensano cellClass/cellStyle di AG Grid, qui non si passa di la'.
  const merged: React.CSSProperties = cell.style
    ? { ...style, ...(parseInlineStyle(cell.style) as React.CSSProperties) }
    : style;
  if (cell.control && cell.control.type && isCellRenderable(cell.control.type)) {
    const Component = controls[cell.control.type];
    if (Component) {
      const dispatchAction = (action: string, extra?: Record<string, string>) => {
        const merged = rowPath ? { navpath: rowPath, ...(extra ?? {}) } : (extra ?? {});
        onAction(action, merged);
      };
      // Swallow clicks so they don't bubble up to the row-level navigation
      // handler — row activation should only fire when clicking the text
      // areas of the cell, not when interacting with embedded controls.
      const stop = (e: React.MouseEvent | React.PointerEvent) => e.stopPropagation();
      return (
        <span className="list-cell-control" style={merged} onClick={stop} onMouseDown={stop} onPointerDown={stop}>
          <Component control={cell.control} onAction={dispatchAction} onChange={onChange} />
        </span>
      );
    }
  }
  if (cell.totals) {
    // Banda dei totali: valore copiabile, simbolo no (SXADV-6340).
    return (
      <span style={merged}>
        <TotalsText text={cell.text ?? ''} title={cell.title} align="right" />
      </span>
    );
  }
  if (!cell.nav) {
    return cell.html
      ? <span className={cell.cls} style={merged} dangerouslySetInnerHTML={{ __html: serverHtml(cell.html, HTML_POLICY.cell) }} />
      : <span className={cell.cls} style={merged} title={cell.title}>{cell.text}</span>;
  }
  // Con la catenella il riquadro della cella (larghezza, overflow, classi) sta
  // sul contenitore: e' lui l'elemento della banda, e uno span interno con la
  // larghezza tornerebbe inline e la perderebbe, spostando le celle dopo. L'icona
  // flotta a destra PRIMA del testo, cosi' resta sulla sua riga anche quando il
  // testo e' un blocco (modalita' una-riga).
  return (
    <span className={cell.cls} style={merged} title={cell.title}>
      <CellNavIcon nav={cell.nav} rowPath={rowPath} onAction={onAction} />
      {cell.html
        ? <span dangerouslySetInnerHTML={{ __html: serverHtml(cell.html, HTML_POLICY.cell) }} />
        : cell.text}
    </span>
  );
};

/** Colonne bloccate in modalità una-riga quando il server non dice nulla. Lo
 *  dice con `<View pinnedCols="...">`; questo è solo la rete per un server che
 *  non emette l'attributo. */
const DEFAULT_PINNED_COLS = '2';

/** Specifica di `pinnedCols` risolta: o un conteggio da sinistra, o un insieme
 *  di nomi (content/tag) da bloccare ovunque si trovino. La seconda forma è
 *  quella che serve davvero — i campi significativi stanno spesso nelle righe di
 *  continuazione, mandati a capo proprio perché lunghi, e per posizione non si
 *  raggiungono. */
type PinnedSpec = { kind: 'count'; count: number } | { kind: 'names'; names: Set<string> };

function parsePinnedSpec(raw: number | string | undefined): PinnedSpec {
  const spec = String(raw ?? DEFAULT_PINNED_COLS).trim();
  if (/^\d+$/.test(spec)) return { kind: 'count', count: parseInt(spec, 10) };
  const names = new Set(
    spec.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
  );
  return names.size > 0 ? { kind: 'names', names } : { kind: 'count', count: 0 };
}

/** I nomi con cui una colonna può essere riferita in `pinnedCols`. */
function headerTokens(hdr: { name?: string; tag?: string } | undefined): string[] {
  if (!hdr) return [];
  const out: string[] = [];
  if (hdr.name) out.push(hdr.name.trim().toLowerCase());
  if (hdr.tag) out.push(hdr.tag.trim().toLowerCase());
  return out;
}

/** Larghezza minima di una colonna nata da una banda di continuazione: sotto
 *  questa un valore non si legge, e la banda di partenza non porta con sé una
 *  dimensione dichiarata da cui dedurla. */
const FLAT_COL_MIN_WIDTH = 60;

/** Testo da affiancare all'HTML di un'altra etichetta (colonne una-riga). */
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Testo piatto di una cella HTML — per ordinamento e copia, non per il render. */
function stripHtml(html?: string): string {
  return html ? html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

/** Cella di una banda di continuazione promossa a colonna vera (modalità
 *  una-riga). Il valore della colonna è il testo piatto — così ordinamento e
 *  copia funzionano — mentre il contenuto ricco (HTML o control registrato)
 *  viaggia a parte in `_contcell_<field>` e viene reso qui, riusando lo stesso
 *  `ContinuationCell` della modalità a più righe. */
const FlatContinuationRenderer = (params: ICellRendererParams) => {
  const field = params.colDef?.field;
  const cell = field ? (params.data?.[`_contcell_${field}`] as ContCell | undefined) : undefined;
  if (!cell) return null;
  const ctx = params.context as {
    onAction?: (action: string, params?: Record<string, string>) => void;
    onChange?: (name: string, value: unknown) => void;
  } | undefined;
  const isCustom = !!(cell.control && cell.control.type && isCellRenderable(cell.control.type));
  return (
    <ContinuationCell
      cell={cell}
      style={isCustom
        ? { overflow: 'visible', whiteSpace: 'nowrap' }
        : { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
      onAction={ctx?.onAction ?? (() => {})}
      onChange={ctx?.onChange ?? (() => {})}
      rowPath={params.data?._selectorPath as string | undefined}
    />
  );
};

// Full-width renderer for continuation rows (2nd, 3rd, ... rows of a multi-row record).
// The outer div is clipped to the viewport width; the inner div holds the
// full row width and translates horizontally via the --grid-scroll-x CSS
// variable (set by the parent on AG Grid bodyScroll events) so continuation
// content stays aligned with the scrolled main columns.
const ContinuationRowRenderer = (params: ICellRendererParams) => {
  const cells = params.data?._continuationCells as ContCell[] | undefined;
  // Grow the row to its tallest wrapped cell. A continuation row is a FULL-WIDTH
  // row, so the per-column autoHeight that sizes main rows never sees it: its
  // height comes from getRowHeight, which can only count <br>s — it can't know
  // how the text wrapped at the current column widths. So measure what was laid
  // out and push it back (SXADV-5770.2). Growth only: getRowHeight resets the
  // row to its floor whenever the data changes, so this converges (the measure
  // that follows a grow sees the height it just asked for) instead of ratcheting.
  const trackRef = useRef<HTMLDivElement | null>(null);
  const { node, api } = params;
  useEffect(() => {
    // Le bande dei totali fissate in fondo non crescono: il modello delle righe
    // fissate non ricalcola posizioni e altezza del fondo su setRowHeight. La loro
    // altezza viene dalle righe di testo (continuationRowFloor), il testo non va a
    // capo e sconfina come nella riga «Totale» (SXADV-5490 §7).
    if (!node || !api || node.rowPinned) return;
    const grow = () => {
      const el = trackRef.current;
      if (!el) return;
      const measured = Math.ceil(el.getBoundingClientRect().height);
      if (measured > (node.rowHeight ?? 0) + 1) {
        node.setRowHeight(measured);
        scheduleRowHeightFlush(api);
      }
    };
    grow();
    if (typeof ResizeObserver === 'undefined' || !trackRef.current) return;
    // Re-measure when a column resize rewraps the text.
    const ro = new ResizeObserver(grow);
    ro.observe(trackRef.current);
    return () => ro.disconnect();
  }, [node, api]);
  if (!cells || cells.length === 0) return null;
  const ctx = params.context as {
    onAction?: (action: string, params?: Record<string, string>) => void;
    onChange?: (name: string, value: unknown) => void;
    headersByField?: Map<string, number>;
    selectorPad?: number;
  } | undefined;
  const hbf = ctx?.headersByField ?? new Map<string, number>();
  const offsets = params.api ? computeUnitOffsets(params.api, hbf) : null;
  const widths = offsets ? widthsFromOffsets(offsets, cells.map(c => c.colspan || 1)) : null;
  const totalWidth = offsets?.[offsets.length - 1];
  const rowPath = params.data?._selectorPath as string | undefined;
  const onAction = ctx?.onAction ?? (() => {});
  const onChange = ctx?.onChange ?? (() => {});
  // Full-width rows span the whole grid (over the pinned selector column too),
  // so their content starts at x=0 while the main data cells start after the
  // pinned selector. Pad left by the selector width to realign.
  const selectorPad = ctx?.selectorPad ?? 0;

  if (widths && totalWidth != null) {
    return (
      <div style={{ width: '100%', overflow: 'hidden', position: 'relative', lineHeight: `${GRID_CONTINUATION_ROW_HEIGHT}px`, fontSize: 12, paddingLeft: selectorPad }}>
        <div ref={trackRef} style={{
          display: 'flex',
          width: totalWidth,
          padding: '0 4px',
          transform: 'translateX(calc(var(--grid-scroll-x, 0px) * -1))',
        }}>
          {cells.map((cell, i) => {
            const w = widths[i];
            // Custom (cell-renderable) controls — e.g. the report bar — render
            // embedded components that can exceed the column width; clipping
            // them with overflow:hidden + ellipsis cuts off their buttons
            // (SXADV-5457.1). Keep the box width for column alignment but let
            // the control overflow visibly instead of being clipped.
            const isCustom = !!(cell.control && cell.control.type && isCellRenderable(cell.control.type));
            // Text cells wrap instead of being cut (SXADV-5770.2); the effect
            // above then grows the row to the tallest of them.
            const style: React.CSSProperties = isCustom
              ? { width: w, minWidth: w, padding: '0 4px', overflow: 'visible', whiteSpace: 'nowrap' }
              : { width: w, minWidth: w, maxWidth: w, padding: '0 4px', overflow: 'hidden', whiteSpace: 'normal', wordBreak: 'break-word' };
            return <ContinuationCell key={i} cell={cell} style={style} onAction={onAction} onChange={onChange} rowPath={rowPath} />;
          })}
        </div>
      </div>
    );
  }

  // Fallback before grid layout settles — pure flex distribution
  return (
    <div style={{ display: 'flex', padding: '0 4px', lineHeight: '22px', fontSize: 12 }}>
      {cells.map((cell, i) => {
        const style: React.CSSProperties = { flex: cell.colspan || 1, padding: '0 4px' };
        return <ContinuationCell key={i} cell={cell} style={style} onAction={onAction} onChange={onChange} rowPath={rowPath} />;
      })}
    </div>
  );
};

/** I valori delle righe principali (niente separatori di gruppo né bande) che
 *  la cella scrive come markup: controllo `Html`, o valore che porta markup
 *  composto dal server. Restano fuori le colonne modificabili, come per
 *  `markupColumns`: su quelle la modalità una-riga non unisce gli a capo, e
 *  offrirla per loro sarebbe un pulsante che non cambia niente. */
function* mainRowMarkupValues(rows: readonly UIRow[]): Generator<unknown> {
  const isContinuationRow = continuationTest(rows);
  for (const r of rows) {
    if (r.cls === 'breakRow' || isContinuationRow(r)) continue;
    for (const cell of r.cells) {
      const ctrl = cell.control;
      if (!ctrl || ctrl.editable) continue;
      const v = ctrl.displayValue ?? ctrl.value;
      if (typeof v === 'string' && (ctrl.type === 'html' || looksLikeServerHtml(v))) yield v;
    }
  }
}

interface ListRendererProps {
  ui: UITree;
  /** Shell.handleAction: la risposta del server serve al «Cerca» (SXADV-4569). */
  onAction: (action: string, params?: Record<string, string>) => unknown;
  onChange?: (name: string, value: unknown) => void;
  onGridChange?: (name: string, values: string[]) => void;
  onEditRow?: (navpath: string | null) => void;
  /** listEdit: a record row was selected — the bottom edit panel renders it.
   *  `focusPanel`: il cursore va sul primo campo del pannello (il rigo trovato
   *  dal «Cerca», SXADV-4569). */
  onSelectRecord?: (navpath: string, opts?: { fromAdd?: boolean; focusPanel?: boolean }) => void;
  /** listEdit: report the ordered record paths (main rows) so the panel can
   *  navigate prev/next between records. */
  onRecordPaths?: (records: ListRecord[]) => void;
  /** Il filtro del «Cerca» ha rifatto l'elenco (messo o tolto): i percorsi dei
   *  righi sono posizioni, quindi il rigo del pannello non e' piu' quello di
   *  prima e va lasciato (SXADV-4569). */
  onRowsReplaced?: () => void;
  /** Read-and-clear "was Nuovo/Add just dispatched?" (Shell's pendingAddRef).
   *  Gates auto-opening the panel on the server's newly-added edit-path row —
   *  without it, a multiEdit list (where virtually every row is "in edit path")
   *  would auto-open the panel on row 1 of every ordinary load/refresh. */
  pendingAdd?: () => PendingAdd;
  /** Grid inside a form/tab rather than a page of its own. It gets a MEASURED
   *  pixel height (see fillCapHeight) — the layout-table ancestors block CSS
   *  flex-fill — and scrolls internally; a top-level list just takes flex:1. */
  embedded?: boolean;
  /** Whether the bottom edit panel is currently visible — re-measure the fill
   *  height when it appears/disappears (the grid grows to reclaim its space). */
  panelShown?: boolean;
  /** listEdit: i righi su cui il clic apre davvero il pannello (ci va il
   *  cursore a mano, SXADV-5921). Assente = decide la sola rowClickOutcome. */
  editablePanelPaths?: ReadonlySet<string>;
  /** listEdit: la riga su cui lavora il pannello aperto - sfondo giallo su
   *  tutte le sue bande (SXADV-6048.1). */
  editingPath?: string | null;
  /** listEdit: l'eco del pannello sulla riga in gestione (SXADV-6048.2). */
  rowEcho?: { path: string; echo: RowEcho } | null;
  /** Il campo (nome a filo) non e' ancora partito con una richiesta. All'arrivo
   *  di righe nuove dal server le voci dell'eco gia' partite smettono di valere. */
  isEchoLive?: (wire: string) => boolean;
  /** listEdit: cresce a ogni passo delle frecce del pannello. La riga in
   *  gestione si porta a vista anche senza righe nuove dal server (SXADV-6295). */
  revealEditingTick?: number;
}

const ListRenderer: React.FC<ListRendererProps> = ({ ui, onAction, onChange, onGridChange, onSelectRecord, onRecordPaths, onRowsReplaced, pendingAdd, embedded, panelShown, editablePanelPaths, editingPath, rowEcho, isEchoLive, revealEditingTick = 0 }) => {
  // A grid inside a tab does not repeat the tab's own label (the documents
  // "Righe fattura" case — see TabLabelContext).
  const titleEchoesTab = useIsTabLabelEcho(ui.header?.title);
  const sid = useContext(SidContext);
  /* Zoom della griglia (SXADV-5737). Offerto solo alle griglie del pannello
     inferiore di una vista a due aree: sono quelle che hanno una testata sopra
     da collassare, ed è lì che l'alta numerosità righi è ingestibile. Lo stato
     è l'`ui.path` della griglia, così una vista con più griglie sa quale. */
  const inSplitArea = useContext(SplitAreaContext);
  const inStackedSections = useContext(StackedSectionsContext);
  const inTabPanel = useContext(InTabPanelContext);
  const { zoomedGridId, setZoomedGridId, isOneLine, setOneLine } = useUiMode();
  /* Identità della griglia dentro la vista: il NOME della vista, non `ui.path`.
     `ToolViewState.getPath()` è `parent + id + '.' + posizione`, quindi il path
     cambia navigando i record del padre — lo zoom si sarebbe spento passando al
     record successivo, e peggio: la testata sarebbe rimasta collassata mentre il
     pulsante tornava "ingrandisci". Stesso motivo per cui la chiave di
     listReturnKey usa `viewName ?? path`. */
  const gridId = ui.viewName ?? ui.path ?? null;
  /* Dentro un tab il comando di ingrandimento ce l'ha la barra dei tab, che
     ingrandisce l'area tenendo la barra: due pulsanti quasi uguali a poca
     distanza confondevano e basta. Fuori dai tab resta qui, unico posto
     disponibile (SXADV-5651). */
  const canZoom = !!embedded && inSplitArea && !inTabPanel && !!gridId;
  const isZoomed = canZoom && zoomedGridId === gridId;
  /* In una pila di sezioni la griglia e' alta quanto il contenuto, con un tetto
     oltre SECTION_MAX_RECORDS record (vedi autoHeight); zoomata torna a riempire. */
  const contentHeight = !!embedded && inStackedSections && !isZoomed;
  /* Modalità una-riga: le bande di continuazione diventano colonne vere, il
     record sta su una linea sola e la griglia scorre in orizzontale con le
     prime colonne bloccate. Offerta solo dove c'è qualcosa da linearizzare —
     senza bande di continuazione il record è già su una riga. A differenza
     dello zoom vale anche per le liste a tutta pagina: la scansione di molti
     record ne guadagna lì esattamente come in un tab.
     Stessa offerta dove il record è già su una riga ma le colonne non entrano
     nella finestra (Domino > Tessere, SXADV-5965): lì il guadagno è tutto nelle
     prime colonne bloccate e nelle righe senza a-capo. La misura la aggiorna la
     griglia (`measureColsOverflow`). */
  const [colsOverflow, setColsOverflow] = useState(false);
  /* Terzo caso (SXADV-6012): poche colonne che entrano, ma record alti perché
     una cella va a capo con un `<br/>` del server — Indirizzo e Contatti di
     Clienti, Fornitori e Anagrafica Unica. Si legge dai DATI della pagina. */
  const hasBands = !!(ui.continuationHeaders && ui.continuationHeaders.length > 0);
  const pageWraps = useMemo(() => {
    if (hasBands) return false;
    return pageHasLineBreaks(mainRowMarkupValues(ui.rows ?? []));
  }, [ui.rows, hasBands]);
  const canFlatten = canOfferOneLine({
    gridId,
    hasContinuationBands: hasBands,
    columnsOverflow: colsOverflow,
    recordsWrap: pageWraps,
    oneLineOn: !!gridId && isOneLine(gridId),
  });
  // Come per `adaptivePageSize`: il valore arriva nell'header su un render FULL
  // e nel `paging` su un aggiornamento di pagina, quindi si leggono entrambi.
  const pinnedSpec = useMemo(
    () => parsePinnedSpec(ui.paging?.pinnedCols ?? ui.header?.pinnedCols),
    [ui.paging?.pinnedCols, ui.header?.pinnedCols],
  );
  const oneLine = canFlatten && isOneLine(gridId as string);
  // L'uscita da tastiera la registra la griglia zoomata, non lo store: lo zoom è
  // memorizzato per vista, e da fuori non si saprebbe quale ambito chiudere —
  // si finirebbe per rubare Esc e cancellare uno zoom che l'utente non sta
  // vedendo. Priorità gridZoom: con anche l'immersiva attiva, la prima Esc
  // toglie lo zoom e la seconda l'immersiva.
  useHotkey('Escape', () => setZoomedGridId(null), {
    priority: HotkeyPriority.gridZoom,
    enabled: isZoomed,
  });
  const isMultiEdit = !!ui.multiEdit;
  const isListEdit = !!ui.listEdit;
  // Riga ricordata e ritorno armato stanno sotto vista + padre (5455.1C,
  // 5957.2B): vedi listReturnKey.
  const { memKey, owner: returnOwner } = listReturnKey(sid, ui, !!embedded);
  // Ritorno armato dall'uscita verso un dettaglio: finche' c'e', il cursore lo
  // mette la lista sulla riga e non focusNewPage in testata (SXADV-5927).
  // Lo arma solo chi esce davvero verso una pagina di dettaglio, listEdit
  // comprese (addOpensDetail, detailOpensPage), e vale solo per un montaggio
  // nuovo della lista: se la risposta non ha cambiato pagina la lista e' la
  // stessa che l'ha armato, e non lo vede (rowReturn.registerListMount).
  // Identita' nuova anche quando la chiave cambia: React puo' riusare l'istanza
  // per una lista di un'altra pagina nella stessa posizione (seconda revisione).
  const [mountOf, setMountOf] = useState(() => ({ key: memKey, mount: newListMount() }));
  if (mountOf.key !== memKey) setMountOf({ key: memKey, mount: newListMount() });
  const mount = mountOf.mount;
  useEffect(() => registerListMount(memKey, mount), [memKey, mount]);
  const returnArmed = !!armedReturn(memKey, returnOwner, mount);

  // Somma e Media (SXADV-5490). Le colonne che le hanno cambiano solo con una resa
  // intera: una chiave stabile, cosi' cambio pagina e totali non rifanno le colonne.
  const totalsNamesKey = ui.totals?.columns ? Object.keys(ui.totals.columns).sort().join('|') : '';
  const totalsNames = useMemo(() => new Set(totalsNamesKey ? totalsNamesKey.split('|') : []), [totalsNamesKey]);
  const activeTotalsKey = ui.totals?.columns
    ? Object.entries(ui.totals.columns).filter(([, c]) => (c?.active?.length ?? 0) > 0).map(([n]) => n).sort().join('|')
    : '';
  const activeTotalsNames = useMemo(() => new Set(activeTotalsKey ? activeTotalsKey.split('|') : []), [activeTotalsKey]);
  const totalsRef = useRef(ui.totals);
  totalsRef.current = ui.totals;
  const toggleTotals = useCallback((name: string, agg: 'sum' | 'avg') => {
    const t = totalsRef.current;
    if (!t) return;
    onActionRefForTotals.current(t.command, { option1: name, option2: agg, ...(t.path ? { navpath: t.path } : {}) });
  }, []);
  const onActionRefForTotals = useRef(onAction);
  onActionRefForTotals.current = onAction;
  const totalsContext = useMemo(() => ({ totals: ui.totals, toggle: toggleTotals }), [ui.totals, toggleTotals]);
  // L'altezza della riga «Totale» dalle sue celle: anche quelle delle colonne
  // promosse dalle bande in una-riga, che totalsRowLines non vede.
  const rowHeightOf = useCallback((params: { data?: Record<string, unknown> }) => {
    const data = params.data;
    if (data?._isTotalsRow && !data._isContinuationRow) {
      let lines = 1;
      for (const [k, v] of Object.entries(data)) {
        if (typeof v === 'string' && (k.startsWith('col_') || k.startsWith('cont_'))) lines = Math.max(lines, v.split('\n').length);
      }
      return Math.max(GRID_ROW_HEIGHT, 4 + 17 * lines);
    }
    return continuationRowFloor(params);
  }, []);

  // All data local (no paging or single page) — can do client-side sort
  const meta = ui.header;
  const allDataLocal = (() => {
    if (ui.paging) return ui.paging.totalPages <= 1;
    if (meta?.recordCount && meta?.pageSize) return meta.recordCount <= meta.pageSize;
    return true; // No paging info — assume all data is local
  })();

  // Normalized pagination state for the footer. Prefer the explicit `paging`
  // object (present after a detailPageOnly slim update); otherwise derive it
  // from the header (initial embedded render carries recordCount/pageSize/
  // position but no paging object). Null when there's nothing to paginate.
  const pageInfo = (() => {
    if (ui.paging) return ui.paging;
    if (meta?.recordCount && meta?.pageSize) {
      return {
        currentPage: Math.floor((meta.position ?? 0) / meta.pageSize) + 1,
        totalPages: Math.ceil(meta.recordCount / meta.pageSize),
        totalRows: meta.recordCount,
        pageSize: meta.pageSize,
        position: meta.position ?? 0,
      };
    }
    return null;
  })();
  // Il rigo aggiunto col Nuovo sta sull'ultima pagina (SXADV-5927).
  const newRowOnThisPage = !pageInfo || pageInfo.currentPage >= pageInfo.totalPages;
  // An embedded detail grid with more than one server page gets an interactive
  // pager wired to DetailPage (slim, updates just this grid). Top-level lists
  // keep paging in their toolbar, so this is embedded-only.
  const showDetailPager = !!embedded && !!ui.path && !!pageInfo && pageInfo.totalPages > 1;
  const goToDetailPage = (page: number) => {
    if (!ui.path || !pageInfo) return;
    const target = Math.min(Math.max(page, 1), pageInfo.totalPages);
    if (target === pageInfo.currentPage) return;
    onAction('DetailPage', { navpath: ui.path, page: String(target) });
  };

  // Build editable column metadata map from ui.columns (stable across renders)
  // Stable handle to onAction for the selector cell renderer, so injecting the
  // selector column doesn't force the columnDefs memo to rebuild each render.
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;
  // Per il ritorno dal «Dettaglio» del pannello, letta dall'effetto del ritorno
  // senza farlo ripartire a ogni disegno (SXADV-6293).
  const onSelectRecordRef = useRef(onSelectRecord);
  onSelectRecordRef.current = onSelectRecord;
  const editablePanelPathsRef = useRef(editablePanelPaths);
  editablePanelPathsRef.current = editablePanelPaths;
  /** `chiave|rigo` del ritorno dal «Dettaglio» gia' riaperto nel pannello. */
  const panelReopenedRef = useRef<string | null>(null);
  // Il «>» della riga apre la pagina di dettaglio come il clic su una lista che
  // naviga, e al ritorno deve rimettere il fuoco su quella riga (SXADV-5927).
  // Assegnata dopo activateRow, da cui prende ricordo, evidenza e ritorno.
  const openDetailRef = useRef<((command: string, path: string) => void) | null>(null);

  const editableColumns = useMemo(() => {
    const map = new Map<number, ListColumn['control']>();
    if ((isMultiEdit || isListEdit) && ui.columns) {
      ui.columns.forEach((col, idx) => {
        if (col.control?.editable) {
          map.set(idx, col.control);
        }
      });
    }
    return map;
  }, [ui.columns, isMultiEdit, isListEdit]);
  // Una multiEdit con una casella spuntabile in griglia e' una lista di
  // selezione: il clic di riga non naviga (rowClickOutcome, SXADV-6014).
  const hasGridCheckbox = useMemo(
    () => isMultiEdit && [...editableColumns.values()].some((c) => isBooleanType(c?.type as string | undefined)),
    [isMultiEdit, editableColumns],
  );



  const { columnDefs, rowData, serverEditingPath, flatTotals } = useMemo(() => {
    // An empty list still has column metadata (ui.headers / ui.columns). Build
    // the columns from it so the header row and the "no records" overlay render
    // correctly. Bailing to zero columns here left an empty list (e.g.
    // registratoriCassaList) header-less and made the continuation-header
    // injection paint a garbled, clipped sliver. Only bail when there is truly
    // nothing to build columns from (no rows AND no header metadata).
    if ((!ui.rows || ui.rows.length === 0) && (!ui.headers || ui.headers.length === 0)) {
      return { columnDefs: [], rowData: [], serverEditingPath: null, serverEditingFirstCol: null, flatTotals: [] as Array<[string, string]> };
    }
    const uiRows: UIRow[] = ui.rows ?? [];
    // Riga di continuazione: DUMMY in testa, oppure senza il percorso che la
    // riga primaria porta sempre (continuationRow.ts, SXADV-6015).
    const isContinuationRow = continuationTest(uiRows);

    const serverHeaders = ui.headers;

    // Detect which columns need special rendering (HTML or custom controls)
    const htmlColumns = new Set<number>();
    const customColumns = new Map<number, string>(); // idx → control type
    const customColumnMeta = new Map<number, Record<string, unknown>>(); // idx → column control metadata
    const rightAlignColumns = new Set<number>(); // money/number → right-align
    if (ui.columns) {
      ui.columns.forEach((col, idx) => {
        const ctrlType = col.control?.type;
        if (ctrlType === 'html') {
          htmlColumns.add(idx);
        } else if (ctrlType && isCellRenderable(ctrlType)) {
          customColumns.set(idx, ctrlType);
          customColumnMeta.set(idx, col.control as Record<string, unknown>);
        }
        if (ctrlType === 'money' || ctrlType === 'number') {
          rightAlignColumns.add(idx);
        }
      });
    } else {
      // Fallback: check first data row
      const firstDataRow = uiRows.find((r: UIRow) => r.cls !== 'breakRow');
      if (firstDataRow) {
        firstDataRow.cells.forEach((cell: UICell, idx: number) => {
          if (cell.control?.type === 'html') htmlColumns.add(idx);
        });
      }
    }

    // Columns whose content style requests wrapping (e.g. numerator
    // definitions with "white-space:pre-wrap") need autoHeight so the row grows
    // and the whole value shows over multiple lines instead of being clipped to
    // the first line (item 5455.3). Detected from the first data row's cells.
    const wrapColumns = new Set<number>();
    {
      const firstDataRow = uiRows.find((r: UIRow) => r.cls !== 'breakRow' && !isContinuationRow(r));
      firstDataRow?.cells.forEach((cell: UICell, idx: number) => {
        const st = cell.control?.style;
        if (!st) return;
        if (/white-space\s*:\s*(pre-wrap|pre-line|normal)/i.test(st)) wrapColumns.add(idx);
      });
    }

    // Due cose che si vedono solo guardando i DATI, non le colonne.
    //  - `markupColumns`: il valore porta markup composto dal server (le
    //    descrizioni di lookup con `#br#`/`#b#`), che va scritto come tale e
    //    non letto come testo (SXADV-5759.2). Dipende dal record, quindi si
    //    scandiscono tutte le righe: la stessa colonna puo' avere markup solo
    //    su alcune.
    //  - `navColumns`: la cella porta la catenella NavigateView, che il server
    //    emette per cella perche' `contentViewName` puo' essere un'espressione
    //    e il bersaglio puo' non essere raggiungibile riga per riga
    //    (SXADV-5759.3).
    // Le colonne modificabili e quelle con un controllo proprio restano fuori
    // dal markup: la prima deve mostrare al suo editor il valore grezzo, la
    // seconda si disegna da se'.
    const markupColumns = new Set<number>();
    const navColumns = new Set<number>();
    for (const r of uiRows) {
      if (r.cls === 'breakRow' || isContinuationRow(r)) continue;
      r.cells.forEach((cell: UICell, idx: number) => {
        const ctrl = cell.control;
        if (!ctrl) return;
        if (ctrl.navigateView) navColumns.add(idx);
        if (markupColumns.has(idx) || htmlColumns.has(idx)) return;
        if (customColumns.has(idx) || editableColumns.has(idx)) return;
        const v = ctrl.displayValue ?? ctrl.value;
        if (typeof v === 'string' && looksLikeServerHtml(v)) markupColumns.add(idx);
      });
    }

    /* Una-riga su una lista senza bande (SXADV-6012): gli a capo diventano un
       separatore e le colonne di testo si allargano al contenuto della pagina,
       cosi' niente resta tagliato e la lista scorre in orizzontale con le prime
       colonne bloccate. Con le bande (Iscritti) la resa resta quella di prima:
       li' il record si distende gia' sulle colonne nate dalle bande. */
    const flatText = oneLine && !(ui.continuationHeaders && ui.continuationHeaders.length > 0);
    const contentWidthOf = (idx: number, asHtml: boolean): number => {
      let max = 0;
      for (const r of uiRows) {
        if (r.cls === 'breakRow' || isContinuationRow(r)) continue;
        const ctrl = r.cells[idx]?.control;
        const v = ctrl ? ctrl.displayValue ?? ctrl.value : undefined;
        if (v == null || v === '') continue;
        const w = cellTextWidth(oneLinePlainText(String(v), asHtml));
        if (w > max) max = w;
      }
      return max;
    };

    // Secondary (continuation) header labels sit under the primary header at
    // the same column positions (mapped by cumulative colspan units, the same
    // model used at render time). The base width calc only looks at the primary
    // header, so longer secondary labels (e.g. "Cliente" under "Tipo doc.")
    // get truncated (item 5455.2). Compute an additive per-column min width
    // from the secondary labels so columns grow enough to show them.
    const secondaryMinWidth = new Map<number, number>(); // key: serverHeaders idx
    if (serverHeaders && ui.continuationHeaders && ui.continuationHeaders.length > 0) {
      const mainCols: { idx: number; start: number; span: number }[] = [];
      let unit = 0;
      serverHeaders.forEach((h, idx) => {
        if (h.type === 'selector') return;
        const span = h.colspan || 1;
        mainCols.push({ idx, start: unit, span });
        unit += span;
      });
      for (const chRow of ui.continuationHeaders) {
        let pos = 0;
        for (const sh of chRow) {
          const span = sh.colspan || 1;
          const longest = listHeaderLabel(sh.text).text.split(/\s+/).reduce((a, b) => a.length > b.length ? a : b, '');
          const need = headerLabelMinWidth(longest) + (sh.control && totalsNames.has(sh.control) ? HEADER_TOTALS_ICON_WIDTH : 0);
          const covered = mainCols.filter(c => c.start < pos + span && (c.start + c.span) > pos);
          // Quanto deve valere la colonna PRINCIPALE perche' questa etichetta ci
          // stia. Una colonna spartisce la propria larghezza UNIFORMEMENTE fra le
          // proprie unita' (`computeUnitOffsets`: `width / units`), quindi
          // un'etichetta lunga `span` unita' dentro una colonna di `c.span` ne
          // riceve `width * span / c.span`: perche' quella fetta valga `need`, la
          // colonna deve valere `need * c.span / span`. Prima si divideva `need`
          // per il NUMERO di colonne coperte, che non c'entra con la
          // proporzione: una banda fitta sopra una colonna larga in unita' ma
          // stretta in pixel riceveva una fetta piu' piccola dell'etichetta, e
          // l'etichetta si spezzava a meta' parola ("Coll/i" sulle righe
          // fattura, SXADV-5759.5).
          for (const c of covered) {
            const required = Math.ceil(need * c.span / span);
            secondaryMinWidth.set(c.idx, Math.max(secondaryMinWidth.get(c.idx) || 0, required));
          }
          pos += span;
        }
      }
    }

    // Build column definitions from server headers
    const cols: ColDef[] = [];
    /** field della colonna → nomi con cui `pinnedCols` può riferirla. */
    const colTokens = new Map<string, string[]>();
    if (serverHeaders && serverHeaders.length > 0) {
      serverHeaders.forEach((hdr: ListHeader, idx: number) => {
        if (hdr.type === 'selector') {
          return;
        }
        // Sia il controllo dichiarato `Html`, sia il valore che porta markup
        // composto dal server: la cella si scrive come markup in entrambi i casi.
        const isHtml = htmlColumns.has(idx) || markupColumns.has(idx);
        const hasNav = navColumns.has(idx);
        const customType = customColumns.get(idx);
        const colCtrl = ui.columns?.[idx]?.control;
        const colCtrlType = colCtrl?.type as string | undefined;
        const isCustom = colCtrlType && isCellRenderable(colCtrlType);
        let cellRenderer: ColDef['cellRenderer'] = undefined;
        let autoHeight = false;
        let wrapText = false;
        // Server-driven auto-height: UIControl.isColumnAutoHeight() emits autoHeight in column metadata
        const colAutoHeight = !!colCtrl?.autoHeight;
        // Values that don't fit their column wrap onto further lines and the row
        // grows to the tallest cell — the legacy row height was driven by its
        // content, not fixed to one line (SXADV-5770.2). Columns edited in the
        // grid stay one line: a cell editor in a grown cell has nothing to gain.
        // Un identificativo (UUID) non si legge a pezzi: il server marca la
        // colonna `oneLine` e la cella resta su una riga, tagliata ai puntini,
        // col valore intero nel suggerimento (UIControl.isColumnOneLine).
        const clipped = !!colCtrl?.oneLine;
        const contentWraps = !NO_WRAP_CONTENT_TYPES.has(colCtrlType ?? '')
          && !isBooleanType(colCtrlType)
          && !editableColumns.has(idx)
          && !clipped
          && !!colCtrl;
        if (isHtml || colAutoHeight || wrapColumns.has(idx)) {
          if (isHtml) cellRenderer = HtmlCellRenderer;
          autoHeight = true;
          wrapText = true;
        } else if (customType) {
          cellRenderer = CustomCellRenderer;
          autoHeight = true;
        } else if (contentWraps) {
          autoHeight = true;
          wrapText = true;
        }
        const isRightAlign = rightAlignColumns.has(idx);
        // Minimum width based on longest word in header (measured, zoom-proof),
        // piu' cio' che condivide la riga dell'intestazione con l'etichetta.
        const headerLabel = listHeaderLabel(hdr.text);
        const longestWord = headerLabel.text.split(/\s+/).reduce((a, b) => a.length > b.length ? a : b, '');
        // Colonna con Somma e Media (SXADV-5490): il nome del suo controllo, se il
        // server la elenca fra le totalizzabili.
        const totalsName = colCtrl?.name && totalsNames.has(colCtrl.name as string) ? colCtrl.name as string : undefined;
        const headerDecorWidth = (!allDataLocal && hdr.sortExpression ? HEADER_SORT_ICON_WIDTH : 0)
          + (hdr.configureIcon ? HEADER_CONFIG_ICON_WIDTH : 0)
          + (totalsName ? HEADER_TOTALS_ICON_WIDTH : 0);
        const hdrMinWidth = headerLabelMinWidth(longestWord) + headerDecorWidth;
        // Larghezza di partenza: proporzione del server (colspan), con un
        // pavimento per intestazione, contenuto dichiarato e bande di
        // continuazione; le colonne Sì/No solo l'intestazione (SXADV-5847).
        const { width: effectiveWidth, minWidth: colMinWidth } = listColumnWidth({
          headerMinWidth: hdrMinWidth,
          ctrlType: colCtrlType,
          size: colCtrl?.size,
          isCustom: !!isCustom,
          isFiller: !colCtrl,
          colspan: hdr.colspan || 1,
          perUnit: ui.totalCols && ui.totalWidth ? ui.totalWidth / ui.totalCols : 0,
          secondaryMinWidth: secondaryMinWidth.get(idx),
        });
        // Al contenuto, in una-riga: solo il testo (non i controlli propri, le
        // caselle Si/No e le colonne modificate in griglia, che hanno la loro
        // misura), mai piu' stretta del dichiarato.
        const fitsContent = flatText && !!colCtrl && !isCustom && !customType
          && !isBooleanType(colCtrlType) && !editableColumns.has(idx);
        const columnWidth = fitsContent
          ? fitWidthToContent(effectiveWidth, contentWidthOf(idx, isHtml) + (hasNav ? CELL_NAV_WIDTH : 0))
          : effectiveWidth;

        // Editable column support
        const colMeta = editableColumns.get(idx);
        let editable: ColDef['editable'] = false;
        let cellEditor: ColDef['cellEditor'] = undefined;
        let cellEditorParams: ColDef['cellEditorParams'] = undefined;
        let editCellRenderer: ColDef['cellRenderer'] = undefined;
        let dynPropKey: string | null = null;

        if (colMeta) {
          const ctrlType = colMeta.type as string | undefined;
          // Build editable callback based on column metadata:
          // - true: static, editable when row is in edit mode (_editable_ flag)
          // - "iN": dynamic, also check the row's evaluated property
          // - false/absent: never editable
          const colEditable = colMeta.editable as boolean | string | undefined;
          dynPropKey = typeof colEditable === 'string' && colEditable.match(/^i\d+$/) ? colEditable : null;

          const makeEditableCallback = () => (params: { data?: Record<string, unknown> }) => {
            // Row must be in edit mode (flag set by activateRow or server per-cell data)
            if (!params.data?.[`_editable_${idx}`]) return false;
            // For dynamic props, check the per-row evaluated expression
            if (dynPropKey) return !!params.data?.[`_prop_${dynPropKey}`];
            return true;
          };

          if (isBooleanType(ctrlType)) {
            if (isMultiEdit) {
              // Record-SELECTION multiEdit: render an always-interactive checkbox
              // on every editable row (not AG Grid's click-to-edit single cell) so
              // the user can check N records and post them in one multi-row Save.
              // A checkbox is stateless, so it survives AG Grid's full-width row
              // remounts (unlike combos/dates). No AG editor — the renderer toggles
              // the value and re-pushes the column to formValues.
              editCellRenderer = MultiEditCheckboxRenderer as ColDef['cellRenderer'];
              editable = false;
            } else {
              // Use AG Grid's built-in checkbox cell renderer + editor
              editable = makeEditableCallback();
              cellEditor = 'agCheckboxCellEditor';
            }
          } else if (isMultiEdit) {
            // Non-boolean multiEdit columns are never in-grid-editable: field
            // editing happens exclusively in the bottom panel now (server no
            // longer sends colMeta.editable for these either — see
            // UIControl.getJSONColumnMeta). Only the selection checkbox above
            // stays interactive in-grid.
            editable = false;
          } else if (isListEdit) {
            editable = makeEditableCallback();
            const editorName = getCellEditorForType(ctrlType);
            if (colMeta.remote) {
              cellEditor = 'remoteComboCellEditor';
              cellEditorParams = { colMeta, sid, navpath: ui.path };
            } else if (editorName) {
              cellEditor = editorName;
              cellEditorParams = { colMeta };
            }
          }
        }

        // Boolean columns render as text (server-decoded via BOOLEAN_CODE_TABLE);
        // editing still uses agCheckboxCellEditor for the active row. Editable
        // columns with a distinct displayValue (remote combos, List controls
        // emitting both key + description) use DisplayValueRenderer so the
        // cell shows the description while the editor still sees the key.
        const isBool = isBooleanType(colCtrlType);
        const needsDisplayValue = !isBool && !!colMeta;
        const resolvedCellRenderer = editCellRenderer || cellRenderer
          || (isBool ? BooleanTextRenderer : undefined)
          || (needsDisplayValue ? DisplayValueRenderer : undefined)
          // Cella di solo testo che pero' porta la catenella: le serve comunque
          // un renderer, la stampa di serie non puo' appenderle niente.
          || (hasNav ? HtmlCellRenderer : undefined);

        colTokens.set(`col_${idx}`, headerTokens(hdr));
        cols.push({
          field: `col_${idx}`,
          headerName: headerLabel.text,
          sortable: allDataLocal && !isMultiEdit,
          comparator: allDataLocal ? rawValueComparator(idx) : undefined,
          // Static header class + money/number right-align fallback, combined
          // with the per-cell dynamic class the server emits from the ViewItem
          // contentClass (state colors like docProvvisorio). Stashed as
          // _cls_{idx} during rowData build.
          cellClass: (params: { data?: Record<string, unknown> }) => {
            const base = isRightAlign
              ? [hdr.cls, 'ag-right-aligned-cell'].filter(Boolean) as string[]
              : (hdr.cls ? [hdr.cls] : []);
            const dyn = params.data?.[`_cls_${idx}`] as string | undefined;
            return dyn ? [...base, ...dyn.split(/\s+/).filter(Boolean)] : base;
          },
          // Per-cell inline style from ViewItem contentStyle (alignment, font,
          // background); stashed as _style_{idx} during rowData build.
          cellStyle: (params: { data?: Record<string, unknown> }) => {
            const s = params.data?.[`_style_${idx}`] as string | undefined;
            return s ? parseInlineStyle(s) : null;
          },
          // Niente `headerClass` di allineamento: il nome colonna sta a SINISTRA
          // anche sopra importi e numeri allineati a destra, come nel legacy, e
          // cosi' anche nelle bande di continuazione (SXADV-5736.2).
          headerTooltip: hdr.hint,
          // Fixed width so columns start at their colspan-proportioned
          // dimension (see effectiveWidth) and remain resizable by the user.
          // The colspan-as-flex-unit-count is recovered from ui.headers in
          // computeUnitOffsets for continuation-row cell alignment.
          width: columnWidth,
          minWidth: colMinWidth,
          resizable: true,
          cellRenderer: resolvedCellRenderer,
          // `colIdx` serve a OGNI renderer di valore per ritrovare gli extra
          // che la riga porta sotto quell'indice (catenella, displayValue).
          cellRendererParams: { colMeta, colIdx: idx, dynPropKey, asHtml: isHtml, joinBreaks: flatText && isHtml },
          // Cella di solo testo senza renderer: le entita' del valore (l'indentazione
          // `&#160;` della Struttura di bilancio) diventano caratteri, come quando il
          // legacy scriveva la cella come markup (SXADV-5794).
          valueFormatter: resolvedCellRenderer ? undefined : plainCellText,
          // In one-line il record sta su UNA linea: niente a-capo né crescita in
          // altezza, che è ciò che fa entrare molti più record nella pagina. Le
          // colonne con un control registrato tengono l'autoHeight: il loro
          // contenuto non è testo e sborderebbe sulla riga sotto.
          autoHeight: oneLine ? !!customType : autoHeight,
          wrapText: oneLine ? false : wrapText,
          ...(clipped ? { tooltipValueGetter: (p: { value?: unknown }) => (p.value == null ? '' : String(p.value)) } : {}),
          editable,
          cellEditor,
          cellEditorParams,
          // Server-sorted lists: custom header handles sort dispatch; client-sorted: AG Grid native.
          // Also use the custom header when the column has a configureIcon so the dot renders.
          ...((!allDataLocal && hdr.sortExpression) || hdr.configureIcon ? {
            headerComponent: ServerSortHeader,
            headerComponentParams: {
              labelHtml: headerLabel.html,
              sortExpression: !allDataLocal ? hdr.sortExpression : undefined,
              sortDir: hdr.sortDir,
              configureIcon: hdr.configureIcon,
              totalsName,
            },
          } : {
            // Sempre, anche senza markup: AG Grid crea il componente interno solo
            // quando monta l'intestazione, e la griglia resta montata passando a
            // un'altra lista che riusa la stessa col_N (SXADV-5771).
            headerComponentParams: {
              innerHeaderComponent: totalsName ? HeaderLabelWithTotals : HeaderLabel,
              innerHeaderComponentParams: { labelHtml: headerLabel.html, totalsName },
            },
          }),
        });
      });
    } else {
      // Fallback: derive columns from first data row cells
      const firstRow = uiRows[0];
      if (firstRow) {
        firstRow.cells.forEach((cell: UICell, idx: number) => {
          if (cell.elementType === ELTYPE_CONTENT) {
            const isHtml = cell.control?.type === 'html';
            const promptLabel = listHeaderLabel(cell.prompt);
            cols.push({
              field: `col_${idx}`,
              headerName: promptLabel.text || cell.control?.name || `Col ${idx}`,
              headerComponentParams: {
                innerHeaderComponent: HeaderLabel,
                innerHeaderComponentParams: { labelHtml: promptLabel.html },
              },
              sortable: false,
              cellRenderer: isHtml ? HtmlCellRenderer : undefined,
              autoHeight: isHtml,
              wrapText: isHtml,
            });
          }
        });
      }
    }

    // Extract selector info from column definitions (same for all rows)
    const colDefs = ui.columns;
    let selectorCommand: string | undefined;
    let selectorBasePath: string | undefined;
    const selectorIndices = new Set<number>();
    if (colDefs) {
      colDefs.forEach((col, idx) => {
        if (col.elementType === ELTYPE_SELECTOR || col.selector) {
          selectorIndices.add(idx);
          if (col.selector) {
            selectorCommand = col.selector.command;
            selectorBasePath = col.selector.basePath;
          }
        }
      });
    }

    // The selector's basePath is only the list's own viewstate id (e.g. "S1-11").
    // For an EMBEDDED list that drops the parent scope prefix, so the composed row
    // path ("S1-11.0") resolves the viewstate but fails the server's full-path
    // isInEditPath prefix test — the clicked row never enters edit mode and its
    // cells stay read-only. ui.path carries the FULL list path (parent chain
    // included, ending in the list's own position), so strip its trailing ".<pos>"
    // to recover the full row-path base. Falls back to the bare id when ui.path is
    // absent or inconsistent (root lists, where the two already coincide).
    if (selectorBasePath && ui.path) {
      const dot = ui.path.lastIndexOf('.');
      if (dot > 0) {
        const stripped = ui.path.slice(0, dot);
        if (stripped.endsWith(selectorBasePath)) selectorBasePath = stripped;
      }
    }

    // Helper to build selector info for a row
    const buildSelectorInfo = (row: UIRow): { command?: string; path?: string } => {
      // L'identita' della riga e' il suo navpath, che il server manda su ogni
      // riga primaria a prescindere da come la lista e' disegnata: il selettore
      // e' presentazione, non identificazione (SXADV-5796.3b). La ricomposizione
      // `basePath + "." + pos` dal selettore resta sotto come ripiego per un
      // server che non lo manda ancora.
      const rowPath = (row.props as Record<string, unknown> | undefined)?.path;
      if (typeof rowPath === 'string' && rowPath) {
        return { command: selectorCommand, path: rowPath };
      }
      if (selectorCommand && selectorBasePath) {
        const selectorCell = row.cells.find((_c: UICell, idx: number) => selectorIndices.has(idx));
        const pos = (selectorCell as unknown as Record<string, unknown>)?.pos;
        return {
          command: selectorCommand,
          path: pos != null ? `${selectorBasePath}.${pos}` : selectorBasePath,
        };
      }
      // Fallback: non-compact mode with full selector per row
      const selectorCell = row.cells.find((c: UICell) => c.elementType === ELTYPE_SELECTOR);
      const selector = (selectorCell as unknown as Record<string, unknown>)?.selector as { command?: string; path?: string } | undefined;
      return { command: selector?.command, path: selector?.path };
    };

    // Helper to extract cell values from a continuation row. Cells without a
    // control (server-emitted placeholders for invisible items, trailing
    // fillers) are kept as empty entries so subsequent cells don't shift
    // left out of their slots. The leading DUMMY (idx 0) represents the
    // selector column width, which the main grid already omits, so we skip
    // it to align continuation content with main column 0.
    // Cells carrying a custom (cell-renderable) control — reportBar and the
    // like — preserve the full control so the continuation renderer can
    // delegate to the registered React component.
    const buildContinuationCells = (row: UIRow): ContCell[] => {
      const cells: ContCell[] = [];
      row.cells.forEach((cell: UICell, idx: number) => {
        if (cell.elementType === ELTYPE_SELECTOR) return;
        if (cell.elementType === ELTYPE_PROMPT) return;
        if (idx === 0 && cell.elementType === ELTYPE_DUMMY) return;
        const colspan = (cell as unknown as Record<string, unknown>).colspan as number | undefined;
        if (cell.control) {
          const ctrlType = cell.control.type;
          // cls/style della cella: nella prima banda AG Grid li applica da
          // cellClass/cellStyle, qui vanno portati a mano o l'allineamento a
          // destra dei numeri (classe `number`) e ogni contentStyle si perdono
          // per tutte le bande dopo la prima (SXADV-5734.1a).
          const cls = cell.control.cls as string | undefined;
          const style = cell.control.style as string | undefined;
          if (ctrlType && isCellRenderable(ctrlType)) {
            cells.push({ colspan, control: cell.control, cls, style });
            return;
          }
          const val = String(cell.control.displayValue ?? cell.control.value ?? '');
          // In list data mode controls lack type; detect HTML by content
          const hasHtml = ctrlType === 'html' || looksLikeServerHtml(val);
          const nav = cell.control.navigateView as CellNavDescriptor | undefined;
          const base = hasHtml ? { html: val, colspan, cls, style } : { text: serverText(val), colspan, cls, style };
          cells.push(nav ? { ...base, nav } : base);
        } else {
          cells.push({ text: '', colspan });
        }
      });
      return cells;
    };

    const continuationHeaders = ui.continuationHeaders;

    /* Modalità una-riga: le celle delle bande di continuazione vengono promosse
       a colonne vere e fuse nella riga principale del record. Le colonne si
       indicizzano per POSIZIONE IN UNITÀ (banda + unità di partenza), non per
       indice nell'array: le celle sono emesse per record e un record che ne ha
       una in meno sposterebbe tutte le successive di una colonna. L'unità è la
       stessa coordinata su cui il server allinea celle ed etichette
       (`colspan` cumulativo), quindi è anche ciò che permette di ritrovare
       l'etichetta giusta per ognuna. */
    type FlatCol = { band: number; unit: number; span: number; hasContent: boolean; ctrlType?: string };
    const flatCols = new Map<string, FlatCol>();
    /** Colonne promosse con Somma e Media: [field, controlName] (SXADV-5490 §7). */
    const flatTotals: Array<[string, string]> = [];

    // Build row data, detecting continuation rows (first cell is DUMMY elementType 9)
    const rows: Array<Record<string, unknown>> = [];
    let lastSelectorInfo: { command?: string; path?: string } = {};
    let contRowIdx = 0; // tracks which continuation row within a record (0-based)
    let recordGroup = 0; // groups main + continuation rows for hover
    // The row the SERVER placed in the edit path (ViewItem.isEditable only
    // emits editable cell metadata for that row). After an Add on a listEdit
    // grid it's the new insert record — we auto-open its editor below so the
    // record "opens in editing" without a manual click (SXADV-5470.2).
    let serverEditingPath: string | null = null;
    let serverEditingFirstCol: number | null = null;

    for (let i = 0; i < uiRows.length; i++) {
      const row = uiRows[i];
      const rowObj: Record<string, unknown> = { _rowId: row.id };

      // Break rows (group separators) — full-width section headers
      if (row.cls === 'breakRow') {
        const headerCell = row.cells.find((c: UICell) => c.elementType === ELTYPE_SECTION_HEADER);
        rowObj._isBreakRow = true;
        rowObj._breakText = headerCell?.text || '';
        rows.push(rowObj);
        continue;
      }

      // Continuation row: first cell is DUMMY (elementType 9)
      if (isContinuationRow(row)) {
        // Col nome del controllo, dalle etichette della banda: serve all'eco del
        // pannello di riga sulle righe dopo la prima (SXADV-6294).
        const contCells = nameContinuationCells(buildContinuationCells(row), continuationHeaders?.[contRowIdx]);
        if (oneLine) {
          // Fusione nella riga principale del record, che è l'ultima inserita.
          const target = rows.length > 0 ? rows[rows.length - 1] : null;
          if (target && !target._isBreakRow) {
            let unit = 0;
            for (const cell of contCells) {
              const span = cell.colspan || 1;
              const field = `cont_${contRowIdx}_${unit}`;
              const text = cell.text ?? stripHtml(cell.html);
              const filled = !!(text || cell.control);
              if (filled) {
                target[field] = text;
                target[`_contcell_${field}`] = cell;
              }
              if (cell.name) target[`${CONT_NAME_PREFIX}${field}`] = cell.name;
              const known = flatCols.get(field);
              if (known) {
                known.hasContent = known.hasContent || filled;
                known.ctrlType ??= cell.control?.type as string | undefined;
              } else {
                flatCols.set(field, { band: contRowIdx, unit, span, hasContent: filled, ctrlType: cell.control?.type as string | undefined });
              }
              unit += span;
            }
          }
          contRowIdx++;
          continue;
        }
        // Skip empty continuation rows (all dummy/empty cells) — tranne quelle di
        // un record nuovo con campi: li' finira' l'eco di quello che si scrive
        // nel pannello, e senza la banda non si vedrebbe (SXADV-6294).
        let mainOfRecord: Record<string, unknown> | undefined;
        for (let k = rows.length - 1; k >= 0 && !mainOfRecord; k--) {
          if (!rows[k]._isContinuationRow) mainOfRecord = rows[k];
        }
        const keepForNew = !!mainOfRecord?._isNew && contCells.some(c => c.name && !c.control);
        if (!keepForNew && contCells.every(c => !c.html && !c.text)) {
          contRowIdx++;
          continue;
        }
        rowObj._isContinuationRow = true;
        rowObj._continuationCells = contCells;
        rowObj._recordGroup = recordGroup;
        if (row.cls) rowObj._rowCls = row.cls;
        // Attach headers for this continuation row if available
        if (continuationHeaders && continuationHeaders[contRowIdx]) {
          rowObj._continuationHeaders = continuationHeaders[contRowIdx];
        }
        // Propagate selector from the preceding main row
        if (lastSelectorInfo.command) rowObj._selectorCommand = lastSelectorInfo.command;
        if (lastSelectorInfo.path) rowObj._selectorPath = lastSelectorInfo.path;
        rows.push(rowObj);
        contRowIdx++;
        continue;
      }

      // Normal row (first or only row of record)
      contRowIdx = 0;
      recordGroup++;
      // Server row class: zebra striping (evenRow/oddRow) and the view's
      // dynamic RowClass (whole-row state coloring). Applied in getRowClass.
      if (row.cls) rowObj._rowCls = row.cls;
      // Check if next row is a continuation — mark this as having continuations
      const nextRow = i + 1 < uiRows.length ? uiRows[i + 1] : null;
      // In one-line la continuazione confluisce in questa stessa riga: marcarla
      // come "record che prosegue sotto" le toglierebbe il bordo inferiore, cioè
      // il separatore fra un record e l'altro.
      if (!oneLine && nextRow && isContinuationRow(nextRow)) {
        rowObj._hasContination = true;
        rowObj._recordGroup = recordGroup;
      }
      const sel = buildSelectorInfo(row);
      lastSelectorInfo = sel;
      if (sel.command) rowObj._selectorCommand = sel.command;
      if (sel.path) rowObj._selectorPath = sel.path;
      // Instant edit panel: carry this record's edit data (values+dynProps) so
      // the panel hydrates client-side on selection with no round-trip.
      if (row.editData) rowObj._editData = row.editData;

      // Store dynamic row properties (e.g. evaluated isEditable expressions,
      // and — on the primary row — isNew: this record is an unsaved insert).
      const rowProps = row.props;
      if (rowProps?.isNew) {
        rowObj._isNew = true;
        // Row-level "Add just created this record" signal, independent of any
        // per-cell editable metadata — needed because a multiEdit row's cells
        // no longer carry it (field editing moved to the panel), so the
        // _editable_-scan below can never find "the new row" for such a view.
        if (serverEditingPath == null && sel.path) serverEditingPath = sel.path;
      }
      if (rowProps) {
        for (const [key, val] of Object.entries(rowProps)) {
          rowObj[`_prop_${key}`] = val;
        }
      }

      row.cells.forEach((cell: UICell, idx: number) => {
        if (selectorIndices.has(idx) || cell.elementType === ELTYPE_SELECTOR) return;
        if (cell.control) {
          // Per-cell styling from ViewItem contentStyle/contentClass (the
          // server evaluates static + dynamic ?expr per row). Applied by the
          // ColDef cellClass/cellStyle callbacks.
          if (cell.control.cls) rowObj[`_cls_${idx}`] = cell.control.cls;
          if (cell.control.style) rowObj[`_style_${idx}`] = cell.control.style;
          // Catenella NavigateView di QUESTA riga: il server la emette per
          // cella, non per colonna (SXADV-5759.3).
          if (cell.control.navigateView) rowObj[`_nav_${idx}`] = cell.control.navigateView;
          if (customColumns.has(idx)) {
            // Custom controls: store raw value + type + column meta for the
            // cell renderer. Also stash the full per-row control so renderers
            // can read row-specific fields (e.g. reportBar's reports list).
            rowObj[`col_${idx}`] = cell.control.value;
            rowObj[`_type_${idx}`] = customColumns.get(idx);
            rowObj[`_ctrl_${idx}`] = cell.control;
            const meta = customColumnMeta.get(idx);
            if (meta) rowObj[`_meta_${idx}`] = meta;
          } else if (editableColumns.has(idx)) {
            // Editable columns: use raw value for cell editors, not displayValue
            const colType = editableColumns.get(idx)?.type as string | undefined;
            if (isBooleanType(colType)) {
              // Editor (agCheckboxCellEditor) needs the actual boolean; the
              // renderer falls back on _display_${idx} (server-decoded text
              // from BOOLEAN_CODE_TABLE) for read-only display.
              const v = cell.control.value;
              rowObj[`col_${idx}`] = v === true || v === 'true' || v === '1' || v === 'Y' || v === 'S';
              if (cell.control.displayValue !== undefined) {
                rowObj[`_display_${idx}`] = cell.control.displayValue;
              }
            } else {
              rowObj[`col_${idx}`] = cell.control.value ?? '';
              // Server-decoded text for remote combos / lookups so the cell
              // shows the description (e.g. customer name) when not editing
              // while the editor still sees the raw key via col_${idx}.
              if (cell.control.displayValue !== undefined) {
                rowObj[`_display_${idx}`] = cell.control.displayValue;
              }
            }
          } else if (isBooleanType(cell.control.type as string | undefined)
              || isBooleanType(ui.columns?.[idx]?.control?.type as string | undefined)) {
            // Non-editable boolean: show decoded text from BOOLEAN_CODE_TABLE
            rowObj[`col_${idx}`] = cell.control.value;
            if (cell.control.displayValue !== undefined) {
              rowObj[`_display_${idx}`] = cell.control.displayValue;
            }
          } else {
            rowObj[`col_${idx}`] = cell.control.displayValue ?? cell.control.value ?? '';
          }
          // Store raw value for client-side sorting (avoids locale-formatted string comparison)
          if (cell.control.value !== undefined) {
            rowObj[`_raw_${idx}`] = cell.control.value;
          }
          // Per-cell editable flag (for multiEdit conditional editability)
          if (cell.control.editable !== undefined) {
            rowObj[`_editable_${idx}`] = cell.control.editable;
          }
          // For listEdit, if this cell has full metadata (type), it's an editable cell
          if (isListEdit && cell.control.type) {
            rowObj[`_editable_${idx}`] = true;
          }
        }
      });
      // For listEdit: if ANY cell in the row has editable metadata from the server,
      // also mark editable columns whose cells are empty (null value, not server-denied).
      // Cells with a value but no type/editable were explicitly rendered as non-editable by the server (e.g. key fields).
      if (isListEdit) {
        const rowIsEditing = editableColumns.size > 0 &&
          Array.from(editableColumns.keys()).some(ci => rowObj[`_editable_${ci}`]);
        if (rowIsEditing) {
          for (const ci of editableColumns.keys()) {
            if (rowObj[`_editable_${ci}`]) continue; // already marked
            // Only spread to cells that are empty (no value) — not to cells where
            // the server sent a value without editable metadata (server denied editing)
            if (emptyCellTakesEdit(row.cells[ci], rowObj[`col_${ci}`])) {
              rowObj[`_editable_${ci}`] = true;
            }
          }
          // Remember the first edit-path row and its first editable column so
          // the effect below can start the grid editor on it.
          if (serverEditingPath == null) {
            serverEditingPath = (rowObj._selectorPath as string | undefined) ?? null;
            for (const ci of Array.from(editableColumns.keys()).sort((a, b) => a - b)) {
              if (rowObj[`_editable_${ci}`]) { serverEditingFirstCol = ci; break; }
            }
          }
        }
      }
      rows.push(rowObj);
    }

    // Mark the last continuation row of each record group — only that one
    // keeps a bottom border, intermediate continuations merge visually
    // with their group.
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r._isContinuationRow) continue;
      const next = rows[i + 1];
      const isLast = !next
        || !next._isContinuationRow
        || next._recordGroup !== r._recordGroup;
      if (isLast) r._isLastContinuationRow = true;
    }

    /* Colonne nate dalle bande di continuazione. Le etichette si recuperano da
       `ui.continuationHeaders` per SOVRAPPOSIZIONE di unità e non per indice:
       bande e celle sono due sequenze indipendenti sulla stessa coordinata, e
       una banda può coprire più celle (allora la sua etichetta si ripete, che è
       meglio di una colonna senza nome). Le colonne vuote in tutti i record del
       pagina non vengono create: sono i riempitivi che il server emette per
       tenere l'allineamento, e da colonne sarebbero rumore. */
    if (oneLine && flatCols.size > 0) {
      const contHeaders = ui.continuationHeaders ?? [];
      // Etichetta E identità arrivano dalle stesse bande sovrapposte: una banda
      // che copre più celle presta il proprio nome a tutte, quindi bloccarla per
      // nome le blocca insieme — che è il comportamento voluto, sono lo stesso
      // campo spezzato su più celle.
      const bandInfoFor = (band: number, unit: number, span: number): { label: string; labelHtml?: string; tokens: string[]; totalsName?: string } => {
        const hdrs = contHeaders[band];
        if (!hdrs) return { label: '', tokens: [] };
        // Somma e Media sull'item della banda (SXADV-5490 §7): il primo sovrapposto
        // che ne ha.
        let totalsName: string | undefined;
        const labels: string[] = [];
        const htmls: string[] = [];
        let hasHtml = false;
        const tokens: string[] = [];
        let pos = 0;
        for (const h of hdrs) {
          const hs = h.colspan || 1;
          if (pos < unit + span && pos + hs > unit) {
            const l = listHeaderLabel(h.text);
            if (l.text || l.html) {
              labels.push(l.text);
              htmls.push(l.html ?? escapeHtml(l.text));
              hasHtml ||= l.html != null;
            }
            tokens.push(...headerTokens(h));
            if (!totalsName && h.control && totalsNames.has(h.control)) totalsName = h.control;
          }
          pos += hs;
        }
        return { label: labels.join(' '), labelHtml: hasHtml ? htmls.join(' ') : undefined, tokens, totalsName };
      };
      const perUnitPx = ui.totalCols && ui.totalWidth ? ui.totalWidth / ui.totalCols : 0;
      Array.from(flatCols.entries())
        // Anche vuota in tutta la pagina, la colonna resta se porta un totale acceso:
        // altrimenti il totale non avrebbe dove stare.
        .filter(([, m]) => {
          if (m.hasContent) return true;
          const t = bandInfoFor(m.band, m.unit, m.span).totalsName;
          return !!t && activeTotalsNames.has(t);
        })
        .sort((a, b) => a[1].band - b[1].band || a[1].unit - b[1].unit)
        .forEach(([field, m]) => {
          const { label, labelHtml, tokens, totalsName } = bandInfoFor(m.band, m.unit, m.span);
          colTokens.set(field, tokens);
          if (totalsName) flatTotals.push([field, totalsName]);
          const longest = label.split(/\s+/).reduce((a, b) => (a.length > b.length ? a : b), '');
          const minW = Math.max(FLAT_COL_MIN_WIDTH, headerLabelMinWidth(longest) + (totalsName ? HEADER_TOTALS_ICON_WIDTH : 0));
          // Sì/No: la larghezza non viene dal size della maschera (SXADV-5847).
          const width = isBooleanType(m.ctrlType) || perUnitPx <= 0
            ? minW
            : Math.max(minW, Math.round(m.span * perUnitPx));
          cols.push({
            field,
            headerName: label,
            headerComponentParams: {
              innerHeaderComponent: totalsName ? HeaderLabelWithTotals : HeaderLabel,
              innerHeaderComponentParams: { labelHtml, totalsName },
            },
            width,
            minWidth: Math.min(40, minW),
            resizable: true,
            // Ordinamento lato client escluso: il server ordina per colonna
            // della riga principale, e queste colonne non esistono per lui.
            sortable: false,
            cellRenderer: FlatContinuationRenderer,
            // A sinistra come ogni intestazione, anche sopra importi (SXADV-5736.2).
            headerClass: 'continuation-flat-header',
          });
        });
    }

    // Leftmost navigate-to-detail column (legacy selector) — only when the list
    // both edits in place (listEdit) and binds a detail view. Field click opens
    // the edit panel; this icon opens the full detail page.
    if (isListEdit && ui.hasDetailView) {
      cols.unshift({
        field: '_selnav',
        headerName: '',
        width: SELECTOR_NAV_WIDTH,
        minWidth: SELECTOR_NAV_WIDTH,
        maxWidth: SELECTOR_NAV_WIDTH,
        pinned: 'left',
        resizable: false,
        sortable: false,
        suppressMovable: true,
        suppressNavigable: true,
        cellClass: 'selector-nav-cell',
        headerClass: 'selector-nav-header',
        cellRenderer: SelectorNavRenderer,
        cellRendererParams: { onActionRef, openDetailRef },
      });
    }

    /* Prime colonne bloccate: con le bande promosse a colonne la griglia diventa
       più larga della finestra e si scorre in orizzontale, quindi ciò che
       identifica il record deve restare in vista. `pinned` è nativo di AG Grid;
       il selettore, quando c'è, è già bloccato e non conta nel budget. */
    if (oneLine) {
      if (pinnedSpec.kind === 'count') {
        let pinnedCount = 0;
        for (const col of cols) {
          if (col.pinned) continue; // il selettore è già bloccato e non conta
          if (pinnedCount >= pinnedSpec.count) break;
          col.pinned = 'left';
          pinnedCount++;
        }
      } else {
        // Per nome: l'ordine a schermo resta quello della griglia, non quello in
        // cui i nomi sono elencati — l'elenco dice QUALI colonne, non in che
        // ordine metterle.
        let matched = 0;
        for (const col of cols) {
          if (col.pinned || !col.field) continue;
          const tokens = colTokens.get(col.field);
          if (!tokens || !tokens.some((t) => pinnedSpec.names.has(t))) continue;
          col.pinned = 'left';
          matched++;
        }
        if (matched === 0) {
          console.warn(
            `[pinnedCols] nessuna colonna corrisponde a ${Array.from(pinnedSpec.names).join(', ')}`
            + ' — attesi il content o il tag del ViewItem',
          );
        }
      }
    }

    return { columnDefs: cols, rowData: rows, serverEditingPath, serverEditingFirstCol, flatTotals };
  }, [ui.rows, ui.headers, ui.columns, ui.continuationHeaders, ui.hasDetailView, ui.totalCols, ui.totalWidth, ui.path, sid, allDataLocal, isMultiEdit, isListEdit, editableColumns, oneLine, pinnedSpec, totalsNames, activeTotalsNames]);

  // Righe fissate in fondo (SXADV-5490): «Totale» con le colonne della griglia e,
  // sotto, una banda dei totali per ogni banda di continuazione con un item acceso,
  // allineata come la banda dei dati (§7). In una-riga le bande sono colonne: i
  // loro totali stanno nella riga «Totale», sotto la colonna promossa.
  const pinnedBottomRowData = useMemo(() => {
    const row = buildTotalsRow(ui.totals, ui.columns);
    if (!row) return undefined;
    if (oneLine) {
      for (const [field, name] of flatTotals ?? []) {
        const t = totalsCellText(ui.totals?.columns[name]);
        if (!t) continue;
        row[field] = t.text;
        row[`_totalsTitle_${field}`] = t.title;
      }
      return [row];
    }
    const bands = buildTotalsBandRows(ui.totals, ui.continuationHeaders).map((b) => ({
      _isTotalsRow: true,
      _isContinuationRow: true,
      _isLastContinuationRow: true,
      _totalsBand: b.band,
      _continuationCells: b.cells.map((c) => ({
        text: c.text,
        colspan: c.colspan,
        totals: !!c.text,
        style: 'white-space: pre; overflow: visible; font-weight: 600; text-align: right',
        title: c.title ?? (c.text || undefined),
      })),
    }));
    return [row, ...bands];
  }, [ui.totals, ui.columns, ui.continuationHeaders, oneLine, flatTotals]);

  /* Sezione impilata con molti record (SXADV-6300): alta quanto il contenuto
     fino a SECTION_MAX_RECORDS record; oltre si ferma lì e scorre per conto suo
     con le intestazioni ferme. Il tetto si calcola dai NODI della griglia
     (rowTop della prima riga visualizzata del primo record escluso: comprende
     bande di continuazione, rotture, ordinamento del client) più quello che la
     griglia occupa fuori dal corpo (intestazioni anche su più righe, totali,
     barra orizzontale). E si RIcalcola: i testi a capo e le bande crescono dopo
     il primo disegno (SXADV-5770.2), la larghezza cambia, le colonne pure. Prima
     della prima misura vale una stima a righe singole, mai la griglia distesa. */
  const sectionRecordCount = useMemo(
    () => rowData.reduce((n, r) => (!r._isContinuationRow && !r._isBreakRow ? n + 1 : n), 0),
    [rowData],
  );
  const needsSectionCap = contentHeight && sectionRecordCount > SECTION_MAX_RECORDS;
  const [sectionCapHeight, setSectionCapHeight] = useState<number | null>(null);
  if (!needsSectionCap && sectionCapHeight != null) setSectionCapHeight(null);
  const autoHeight = contentHeight && !needsSectionCap;
  const autoHeightRef = useRef(autoHeight);
  autoHeightRef.current = autoHeight;
  /** Rimisura del tetto, chiamata anche da onModelUpdated: un ordinamento nel
   *  browser cambia quali sono i primi record senza cambiare dati ne' DOM. */
  const scheduleCapRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!needsSectionCap) return;
    const host = gridContainerRef.current;
    if (!host) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const api = gridApiRef.current;
      const viewport = host.querySelector<HTMLElement>('.ag-body-viewport');
      if (!api || api.isDestroyed() || !viewport) return;
      let main = 0;
      let top: number | null | undefined = null;
      const count = api.getDisplayedRowCount();
      for (let i = 0; i < count; i++) {
        const node = api.getDisplayedRowAtIndex(i);
        const d = node?.data as Record<string, unknown> | undefined;
        if (d && !d._isContinuationRow && !d._isBreakRow && ++main > SECTION_MAX_RECORDS) { top = node?.rowTop; break; }
      }
      if (top == null) return;
      const chrome = host.getBoundingClientRect().height - viewport.clientHeight;
      const next = Math.ceil(chrome + top);
      setSectionCapHeight((prev) => (prev != null && Math.abs(prev - next) < 1 ? prev : next));
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(measure); };
    scheduleCapRef.current = schedule;
    // Il corpo della griglia cambia altezza a ogni riga che cresce, la griglia
    // cambia larghezza col layout: entrambi rimisurano.
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    ro?.observe(host);
    // Il contenitore delle righe cresce con le righe; il viewport si accorcia
    // quando compare la barra orizzontale.
    const watched = new Map<string, Element>();
    const watchBody = () => {
      for (const sel of ['.ag-center-cols-container', '.ag-body-viewport']) {
        const el = host.querySelector(sel);
        const prev = watched.get(sel);
        if (el && el !== prev) { if (prev) ro?.unobserve(prev); ro?.observe(el); watched.set(sel, el); }
      }
    };
    // Solo per riacquisire viewport e contenitore quando AG Grid li crea o li
    // ricrea: le righe disegnate scorrendo non devono svegliare la misura.
    const missing = () => ['.ag-center-cols-container', '.ag-body-viewport']
      .some((sel) => !watched.get(sel)?.isConnected);
    const mo = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => { if (missing()) { watchBody(); schedule(); } })
      : null;
    mo?.observe(host, { childList: true, subtree: true });
    watchBody();
    schedule();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
      mo?.disconnect();
      if (scheduleCapRef.current === schedule) scheduleCapRef.current = null;
    };
  }, [needsSectionCap, rowData]);


  // Report the ordered records (main rows: path + onboard edit data) so the
  // edit panel hydrates on selection and steps prev/next — all client-side,
  // no round-trip. Source of truth for _selectorPath/_editData is here.
  useEffect(() => {
    if (!isListEdit || !onRecordPaths) return;
    const records: ListRecord[] = rowData
      .filter((r) => !r._isContinuationRow && !r._isBreakRow && r._selectorPath)
      .map((r) => ({
        path: r._selectorPath as string,
        editData: r._editData as RowEditData | undefined,
        // Per-row, not per-grid: deletable="?expr" and the BO's workflow rules
        // make this a property of the record, so the panel's Elimina follows
        // the selected row (see CORE LayoutManager.startTableRowJSON).
        canDelete: r._prop_canDelete as boolean | undefined,
        // Il «>» del rigo, per il «Dettaglio» del pannello (SXADV-5927).
        detailCommand: r._selectorCommand as string | undefined,
      }));
    onRecordPaths(records);
  }, [rowData, isListEdit, onRecordPaths]);

  // Refs and helpers for grouped hover/selection on multi-row records
  const gridApiRef = useRef<GridApi | null>(null);

  /* SXADV-6001.0: la finestra «Aggiungi alla dashboard» legge da qui la posizione
     che l'utente ha dato alle colonne trascinandole: il server non la conosce. Solo
     la lista a pagina intera, perche' quelle incorporate non diventano widget. */
  const headersRef = useRef(ui.headers);
  useEffect(() => {
    headersRef.current = ui.headers;
  }, [ui.headers]);
  useEffect(() => {
    if (embedded || !sid) return;
    const togliOrdine = registraOrdineColonne(sid, () => {
      const api = gridApiRef.current;
      if (!api || api.isDestroyed()) return null;
      return nomiInOrdine(
        api.getAllDisplayedColumns().map((c) => c.getColId()),
        (headersRef.current || []).map((h) => h.name),
      );
    });
    // L'ordinamento cliccato quando la lista sta in una pagina: li' ordina AG Grid, e
    // il server non lo sa. A piu' pagine ordina il server e lo stato qui non ha sort.
    const togliOrdinamento = registraOrdinamentoLocale(sid, () => {
      const api = gridApiRef.current;
      if (!api || api.isDestroyed()) return null;
      return ordinamentoVisualizzato(
        api.getColumnState(),
        (headersRef.current || []).map((h) => h.name),
      );
    });
    return () => {
      togliOrdine();
      togliOrdinamento();
    };
  }, [sid, embedded]);

  // Extract selector info for building field names and determining click behavior
  const selectorInfo = useMemo(() => {
    // canUpdate defaults to true when absent so a server that predates the flag
    // keeps opening the panel (backward compat); a newer server sends false when
    // the view is read-only for the current object (updatable="?expr").
    for (const col of ui.columns ?? []) {
      if (col.selector) return {
        basePath: col.selector.basePath || '',
        canEdit: !!col.selector.canEdit,
        canUpdate: col.selector.canUpdate !== false,
        command: col.selector.command || 'NavigateDetail',
      };
    }
    // Lista listEdit dichiarata `selector="false"`: nessuna colonna selettore,
    // quindi nessun percorso di riga e nessun permesso — e il record non si
    // seleziona, cioe' non si modifica (SXADV-5796.3b). Il server manda le
    // stesse informazioni a livello di lista proprio per questo caso.
    const ps = ui.panelSelector;
    if (ps) return {
      basePath: '',
      canEdit: !!ps.canEdit,
      canUpdate: ps.canUpdate !== false,
      command: 'NavigateDetail',
    };
    return { basePath: '', canEdit: false, canUpdate: true, command: 'NavigateDetail' };
  }, [ui.columns, ui.panelSelector]);
  // Senza colonna selettore (selector="false") l'id del viewstate si ricava dal
  // percorso vivo della lista: senza, le spunte di una multiEdit partono come
  // `selected.` e il server non vede nessuna riga (SXADV-5995/5996).
  const selectorBasePath = useMemo(
    () => resolveListBasePath({
      selectorBasePath: selectorInfo.basePath,
      uiPath: ui.path,
      rowPaths: rowData.map((r) => r._selectorPath as string | undefined),
    }),
    [selectorInfo.basePath, ui.path, rowData],
  );

  // Collect all row values for an editable column and push to formValues, keyed
  // by the bare list id (selectorBasePath) — the same key format the server's
  // page-wide multiEdit post walk actually looks up (controlName + "." + the
  // viewstate's own id). ui.path carries a row-position suffix and would either
  // mismatch the server's lookup key or, worse, be misread as a single targeted
  // row (see CORE ToolViewState.getCurrentEditPosition) instead of the bulk walk
  // this array is meant for — used by the selection checkbox only now.
  const pushColumnValues = useCallback(
    (colIdx: number, colMeta: Record<string, unknown> | undefined) => {
      if (!onGridChange || !colMeta) return;
      const api = gridApiRef.current;
      if (!api) return;
      const fieldName = buildColumnFieldName(String(colMeta.name), selectorBasePath);
      const values: string[] = [];
      api.forEachNodeAfterFilterAndSort((node: { data?: Record<string, unknown> }) => {
        if (node.data?._isBreakRow || node.data?._isContinuationRow) return;
        const val = node.data?.[`col_${colIdx}`];
        values.push(val != null ? String(val) : '');
      });
      onGridChange(fieldName, values);
    },
    [onGridChange, selectorBasePath]
  );

  // Toggle a record-selection checkbox (multiEdit boolean column). setDataValue
  // updates the cell and fires onCellValueChanged → handleCellValueChanged, which
  // re-pushes the whole column to formValues (multi-row post). Works on a column
  // marked editable=false because setDataValue is programmatic, not grid editing.
  const handleBoolToggle = useCallback(
    (colIdx: number, node: unknown, checked: boolean) => {
      const n = node as { setDataValue?: (field: string, value: unknown) => void };
      n.setDataValue?.(`col_${colIdx}`, checked);
    },
    []
  );

  // Handle cell value changes from AG Grid editing
  const handleCellValueChanged = useCallback(
    (event: CellValueChangedEvent) => {
      const field = event.colDef.field;
      if (!field) return;
      const colIdx = parseInt(field.replace('col_', ''), 10);
      const colDef = ui.columns?.[colIdx];
      const colMeta = colDef?.control as Record<string, unknown> | undefined;

      // Update raw value to match
      if (event.node.data) {
        event.node.data[`_raw_${colIdx}`] = event.newValue;
      }

      if (isListEdit && !isMultiEdit && onChange && colMeta?.name) {
        // ListEdit: scalar value with field name = controlName.basePath
        const fieldName = buildColumnFieldName(String(colMeta.name), selectorBasePath);
        const val = event.newValue;
        onChange(fieldName, val != null ? String(val) : '');
      } else {
        // MultiEdit: array of all row values for the column (in practice, only
        // the selection checkbox reaches here now — see makeEditableCallback).
        pushColumnValues(colIdx, colMeta);
      }

      // Check if this column has a reload trigger
      if (colMeta?.reload && colMeta.reload !== 'false') {
        const api = gridApiRef.current;
        if (api) api.stopEditing();
        const command = (colMeta.command as string) || 'Post';
        const params: Record<string, string> = {};
        const reloadNavpath = resolveReloadNavpath({ isMultiEdit, selectorBasePath, uiPath: ui.path });
        if (reloadNavpath) params.navpath = reloadNavpath;
        if (colMeta.option1) params.option1 = colMeta.option1 as string;
        onAction(command, params);
      }
    },
    [ui.columns, ui.path, isListEdit, isMultiEdit, selectorBasePath, onChange, pushColumnValues, onAction]
  );
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const lastHoverPath = useRef<string | null>(null);
  // La riga evidenziata come corrente. La legge anche la regola di classe
  // della griglia, cosi' la trova addosso anche una riga che AG Grid disegna
  // DOPO (fuori vista, o ricreata scorrendo): la classe messa a mano sul DOM
  // valeva solo per le righe gia' disegnate (SXADV-5957.1).
  const selectedPathRef = useRef<string | null>(null);
  // La riga gia' riportata a vista dopo il ritorno. Si riallinea una volta
  // sola: le risposte successive che rimandano le righe (un campo della
  // testata, un refresh) non devono strappare la griglia a chi la sta
  // scorrendo. Un clic su una riga lo azzera: il prossimo ritorno riallinea.
  const alignedPathRef = useRef<string | null>(null);
  // La riga ricordata per cui si e' gia' chiesta la sua pagina: una volta per
  // ritorno, anche se la pagina arrivata non la contiene (5957.2B).
  const pagedForPathRef = useRef<{ path: string; until: number } | null>(null);
  const pageInfoRef = useRef(pageInfo);
  pageInfoRef.current = pageInfo;

  // An embedded grid fills the space its container actually leaves it, measured
  // in pixels. Sizing it to content (or to a fixed 60vh) makes a tall grid
  // overflow the tab, which forces a second, outer scrollbar and makes the grid's
  // own scroll fight the container's — you can only scroll "to a point". Tables
  // in the ancestor chain block CSS flex height propagation, hence the JS measure.
  const [fillCapHeight, setFillCapHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!embedded) return;
    const gridEl = gridContainerRef.current;
    if (!gridEl || typeof ResizeObserver === 'undefined') return;
    // A dual-area bottom panel has a definite height and clips overflow; when the
    // grid sits in one, its resizes have to re-trigger the measure (below).
    const bound = gridEl.closest<HTMLElement>('.view-split-bottom');
    // The edit panel is a sibling of .list-container (both in the Fragment). When
    // present the grid must FILL down to it.
    const panelEl = gridEl.closest('.list-container')?.parentElement?.querySelector<HTMLElement>('.edit-panel') ?? null;
    const measure = () => {
      const el = gridContainerRef.current;
      if (!el) return;
      // Fill from the grid's top down to the bottom of the nearest scrolling
      // ancestor, minus the edit panel when one is stacked below. The panel's
      // height is measured directly: deriving it from scrollHeight is circular
      // with a sibling panel — it just re-derives the grid's current height.
      // Fill to the scroll container's CONTENT bottom: clientHeight already
      // excludes the horizontal scrollbar and borders, so a wide grid's
      // scrollbar doesn't push content past the fold. Without a scrolling
      // ancestor the window is the scroller, filled to its very bottom as
      // before (no rounding slack there: hence the + SLACK).
      let scrollerEl: HTMLElement | null = null;
      let scroller: FillCapInput['scroller'] = {
        top: 0, borderTop: 0, paddingBottom: 0,
        clientHeight: window.innerHeight + FILL_CAP_SLACK, scrollTop: 0,
      };
      for (let p = el.parentElement; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.overflowY === 'auto' || s.overflowY === 'scroll') {
          scrollerEl = p;
          scroller = {
            top: p.getBoundingClientRect().top,
            borderTop: parseFloat(s.borderTopWidth) || 0,
            paddingBottom: parseFloat(s.paddingBottom) || 0,
            clientHeight: p.clientHeight,
            scrollTop: p.scrollTop,
          };
          break;
        }
      }
      const listCont = el.closest<HTMLElement>('.list-container');
      const panel = listCont?.parentElement?.querySelector<HTMLElement>('.edit-panel');
      const panelRect = panel ? panel.getBoundingClientRect() : null;
      // The grid is one part of .list-container (title/pagination/padding are
      // the rest — grid-height-independent). Fill so that the panel, stacked
      // right below .list-container, ends at the scroll container's bottom —
      // leaving room for what the container holds below it: the cell padding
      // at least. Ignoring it made the pane overflow by a few pixels and the
      // scrollbars chase each other (SXADV-6146/6147).
      const listRect = (listCont ?? el).getBoundingClientRect();
      const nonGridChrome = Math.max(0, listRect.height - el.getBoundingClientRect().height);
      const own = panel ?? listCont ?? el;
      const ownBottom = (panelRect ?? listRect).bottom;
      setFillCapHeight(computeFillCap({
        scroller,
        contentBottom: ownBottom + (scrollerEl ? tailBelow(own, scrollerEl) : 0),
        listTop: listRect.top,
        nonGridChrome,
        panelHeight: panelRect ? panelRect.height : 0,
        ownBottom,
      }));
    };
    measure();
    // AG Grid / fonts settle a frame later — re-measure once the layout is final.
    const raf = requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    if (bound) ro.observe(bound);
    if (panelEl) ro.observe(panelEl); // grid re-measures when the panel resizes
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [embedded, panelShown, rowData.length, isZoomed]);

  // In una pila di sezioni il pannello di riga nasce sotto l'ultima riga: si porta
  // a vista, altrimenti il clic sembra non aver fatto nulla (SXADV-5935).
  useEffect(() => {
    if (!contentHeight || !panelShown) return;
    const raf = requestAnimationFrame(() => {
      gridContainerRef.current?.closest('.list-container')?.parentElement
        ?.querySelector('.edit-panel')?.scrollIntoView?.({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [contentHeight, panelShown]);

  const getGridViewport = useCallback((): HTMLElement | null => {
    return gridContainerRef.current?.querySelector('.ag-body-viewport') ?? null;
  }, []);

  /** Le colonne sforano la larghezza della griglia? Decide se offrire la
   *  modalità una-riga anche senza bande di continuazione (SXADV-5965). */
  const measureColsOverflow = useCallback(() => {
    const api = gridApiRef.current;
    const viewport = getGridViewport();
    if (!api || api.isDestroyed() || !viewport) return;
    const widths = api.getAllDisplayedColumns().map((c) => c.getActualWidth());
    setColsOverflow(columnsOverflow(widths, viewport.clientWidth));
    // Le bande di continuazione finiscono dove finiscono le colonne, come il rigo
    // principale: il loro colore non prosegue nel vuoto a destra (SXADV-5915.1).
    const total = widths.reduce((n, w) => n + w, 0);
    if (total > 0 && total < viewport.clientWidth) gridContainerRef.current?.style.setProperty('--grid-cols-width', `${total}px`);
    else gridContainerRef.current?.style.removeProperty('--grid-cols-width');
  }, [getGridViewport]);

  /* Adaptive page size (SXADV-5742) ---------------------------------------
   * The server can't know how many rows fit: that depends on the window size,
   * the browser zoom and — once a record can be shown wrapped or flat — on the
   * row density the user picked. The client is the only party that knows, so it
   * measures and tells the server (SetPageSizeCommand); the page size lives in
   * the ViewState, so the choice is per session.
   *
   * Without this the page size is a fixed 20 and the mismatch is visible today:
   * on a 1265px-tall window 22 wrapped records fit and 20 are loaded, so every
   * list ends in a band of empty grid. */
  /** Memoria delle taglie chieste: per quale lista, per quale spazio, l'ultima
   *  (adaptivePageSize.ts). */
  const adaptiveMemRef = useRef<AdaptiveMemory>(newAdaptiveMemory());
  /** Letto dalla misura: a pannello di riga aperto la pagina non si ricalcola. */
  const panelShownRef = useRef(!!panelShown);
  useEffect(() => { panelShownRef.current = !!panelShown; }, [panelShown]);
  /** Identita' della lista: l'id del viewstate, che cambia a ogni rientro. */
  const adaptiveListId = selectorInfo.basePath || (ui.path ? ui.path.replace(/\.\d+$/, '') : null);

  /** Vertical pitch of one RECORD — main row plus its continuation rows. Measured
   *  from the rendered rows rather than computed from the height constants, so it
   *  stays right whatever a given view's records are made of.
   *
   *  Records no longer share one height (a record wraps to fit its content —
   *  SXADV-5770.2), so this is the AVERAGE gap over the rendered rows, not the
   *  smallest one: the shortest record in view says nothing about how many of the
   *  rest fit. AG Grid renders a contiguous window of rows, so the average over
   *  what's in the DOM is representative of the page. */
  const measureRecordPitch = useCallback((): number | null => {
    const host = gridContainerRef.current;
    if (!host) return null;
    const tops = Array.from(host.querySelectorAll('.ag-center-cols-container .ag-row'))
      .map(r => (r as HTMLElement).getBoundingClientRect().top)
      .sort((a, b) => a - b);
    let total = 0;
    let gaps = 0;
    for (let i = 1; i < tops.length; i++) {
      const d = tops[i] - tops[i - 1];
      if (d > 0) { total += d; gaps++; }
    }
    if (gaps > 0) return total / gaps;
    // Fewer than two rows on screen — fall back to the configured heights.
    const bands = ui.continuationHeaders?.length ?? 0;
    return GRID_ROW_HEIGHT + bands * GRID_CONTINUATION_ROW_HEIGHT;
  }, [ui.continuationHeaders]);

  /* Cambio di modalità di layout: cambia il PASSO delle righe, non lo spazio.
     La stessa finestra ospita il doppio dei record una volta linearizzati, ma il
     misuratore qui sotto si sveglia su un ResizeObserver dell'HOST — che in
     questo caso non scatta, perché l'host è grande uguale — e resterebbe con la
     pagina misurata sull'altra modalità: mezza griglia vuota in fondo.

     Va azzerata anche la memoria di "cosa ho già chiesto": è indicizzata sullo
     spazio disponibile, che non è cambiato, quindi senza azzerarla la taglia
     chiesta nell'altra modalità risulterebbe già richiesta e tornando indietro
     non si rimpicciolirebbe più. */
  useEffect(() => {
    adaptiveMemRef.current = newAdaptiveMemory();
  }, [oneLine]);

  useEffect(() => {
    // Top-level, server-paged lists only. Embedded grids size to their content
    // and are paged by DetailPageCommand against a different view state.
    if (embedded) return;
    // Server-advertised: absent both on views that declare their own pageSize and
    // on a server that predates SetPageSizeCommand, so the client never calls an
    // action that isn't there. Read from BOTH carriers: a FULL render (opening
    // the list) puts its paging numbers in the list header and emits no `paging`
    // object, which is exactly when this has to work.
    if (!(ui.paging?.adaptivePageSize ?? ui.header?.adaptivePageSize)) return;
    const currentPageSize = ui.paging?.pageSize ?? ui.header?.pageSize;
    if (!currentPageSize) return;

    let timer: number | undefined;
    const measure = () => {
      const viewport = getGridViewport();
      if (!viewport) return;
      const avail = viewport.clientHeight;
      const want = decidePageSize(adaptiveMemRef.current, {
        listId: adaptiveListId,
        avail,
        pitch: measureRecordPitch(),
        current: currentPageSize,
        panelShown: panelShownRef.current,
      });
      if (want === null) return;
      onAction('SetPageSize', { option1: String(want) });
    };

    timer = window.setTimeout(measure, 200);
    const ro = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 400);
    });
    const host = gridContainerRef.current;
    if (host) ro.observe(host);
    return () => {
      window.clearTimeout(timer);
      ro.disconnect();
    };
  }, [embedded, oneLine, adaptiveListId, ui.paging?.adaptivePageSize, ui.paging?.pageSize, ui.header?.adaptivePageSize, ui.header?.pageSize, getGridViewport, measureRecordPitch, onAction]);

  /** Apply a CSS class to all rows sharing the same _selectorPath */
  const applyClassByPath = useCallback((path: string | null, cls: string) => {
    const api = gridApiRef.current;
    const viewport = getGridViewport();
    if (!api || !viewport) return;
    viewport.querySelectorAll(`.${cls}`).forEach(el => el.classList.remove(cls));
    if (!path) return;
    api.forEachNode((node: { data?: Record<string, unknown>; id?: string }) => {
      if (node.data?._selectorPath === path) {
        viewport.querySelectorAll(`[row-id="${node.id}"]`).forEach(el => el.classList.add(cls));
      }
    });
  }, [getGridViewport]);

  /** La riga corrente: subito sulle righe gia' disegnate, e tramite
   *  `selectedRowClassRules` su quelle che AG Grid disegnera' dopo. */
  const markSelected = useCallback((path: string | null) => {
    selectedPathRef.current = path;
    applyClassByPath(path, 'record-group-selected');
  }, [applyClassByPath]);

  // Oggetto stabile: regole nuove farebbero ridisegnare tutte le righe, e le
  // righe a tutta larghezza rimontano i loro controlli. La regola legge la ref,
  // quindi vale al momento in cui AG Grid disegna la riga; una regola falsa
  // toglie la classe, cosi' non resta su una riga che ha cambiato record.
  // La riga in gestione nel pannello, letta dalla regola di classe (SXADV-6048.1).
  const editingPathRef = useRef<string | null>(null);
  // Il rigo il cui clic agisce: cursore a mano (SXADV-5921). Regola di classe e
  // non getRowClass, perche' AG Grid la classe di getRowClass non la toglie
  // piu', e l'elenco dei righi col pannello arriva un disegno dopo le righe.
  const isActivatableRef = useRef<(data?: Record<string, unknown>) => boolean>(() => false);
  const selectedRowClassRules = useMemo(() => ({
    'record-group-selected': (params: { data?: Record<string, unknown> }) =>
      selectedPathRef.current != null && params.data?._selectorPath === selectedPathRef.current,
    'record-row-editing': (params: { data?: Record<string, unknown> }) =>
      editingPathRef.current != null && params.data?._selectorPath === editingPathRef.current,
    [ROW_ACTIVATABLE_CLASS]: (params: { data?: Record<string, unknown> }) => isActivatableRef.current(params.data),
  }), []);

  // Stessa regola di activateRow; il pannello conta solo sui righi dove si
  // aprirebbe davvero. Cambiata la regola, si riallineano i righi gia' disegnati.
  useEffect(() => {
    const list = {
      isListEdit,
      isMultiEdit,
      hasGridCheckbox,
      hasPanelTemplate: !!ui.panelTemplateKey,
      canEdit: !!selectorInfo.canEdit,
      canUpdate: !!selectorInfo.canUpdate,
    };
    const panelOpensOn = editablePanelPaths && ((path: string) => editablePanelPaths.has(path));
    isActivatableRef.current = (data) => !!rowActivatableClass(data, list, panelOpensOn);
    const api = gridApiRef.current;
    const viewport = getGridViewport();
    if (!api || !viewport) return;
    api.forEachNode((node: { data?: Record<string, unknown>; id?: string }) => {
      const on = isActivatableRef.current(node.data);
      viewport.querySelectorAll(`[row-id="${node.id}"]`).forEach(el => el.classList.toggle(ROW_ACTIVATABLE_CLASS, on));
    });
  }, [isListEdit, isMultiEdit, hasGridCheckbox, ui.panelTemplateKey, selectorInfo, editablePanelPaths, getGridViewport]);

  // La riga in gestione nel pannello (SXADV-6048.1): come la riga corrente,
  // subito sulle righe gia' disegnate e con la regola di classe sulle altre.
  useEffect(() => {
    editingPathRef.current = editingPath ?? null;
    applyClassByPath(editingPath ?? null, 'record-row-editing');
  }, [editingPath, applyClassByPath, rowData]);

  // Il rigo in gestione nel pannello resta a vista quando le righe arrivano di
  // nuovo (SXADV-6261): dopo "Salva" la griglia tornava in cima, dopo "Nuovo"
  // le righe ad altezza automatica crescevano e spingevano il rigo nuovo sotto
  // il bordo. Solo all'arrivo di righe nuove: il clic su un rigo e l'apertura
  // del pannello hanno gia' chi li porta a vista (in una pila di sezioni e' il
  // pannello, SXADV-5935). Per una finestra breve, finche' l'utente non mette
  // mano alla griglia (rotella, clic, tasto): chi sta scorrendo non viene
  // strappato. Coordinate dai nodi (rowTop/rowHeight), valide anche per righe
  // non disegnate.
  // La finestra parte all'arrivo delle righe e vale anche per il giro dopo,
  // quando editingPath passa al rigo nuovo (dopo "Nuovo" arriva un disegno dopo).
  const keptRowDataRef = useRef(rowData);
  const rowsArrivedAtRef = useRef(Number.NEGATIVE_INFINITY);
  // Anche un passo delle frecce del pannello apre la finestra: la selezione
  // cambia solo nel client, righe nuove non ne arrivano, e la riga gialla
  // usciva dalla vista (SXADV-6295). Il clic su un rigo no: e' gia' a vista.
  // In una pila di sezioni pero' a scorrere sarebbe l'area intera, pannello
  // compreso: la freccia premuta scapperebbe da sotto il puntatore (SXADV-6290).
  // Li' il passo delle frecce non allinea.
  const keptRevealTickRef = useRef(revealEditingTick);
  const windowByTickRef = useRef(false);
  useEffect(() => {
    if (keptRowDataRef.current !== rowData) {
      keptRowDataRef.current = rowData;
      rowsArrivedAtRef.current = performance.now();
      windowByTickRef.current = false;
    }
    if (keptRevealTickRef.current !== revealEditingTick) {
      keptRevealTickRef.current = revealEditingTick;
      rowsArrivedAtRef.current = performance.now();
      windowByTickRef.current = true;
    }
    if (!panelShown || !editingPath) return;
    if (autoHeight && windowByTickRef.current) return;
    if (performance.now() - rowsArrivedAtRef.current >= ALIGN_WINDOW_MS) return;
    const container = gridContainerRef.current;
    let userTookOver = false;
    const takeOver = () => { userTookOver = true; };
    const USER_EVENTS = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
    USER_EVENTS.forEach((t) => container?.addEventListener(t, takeOver, { capture: true, passive: true }));
    const since = rowsArrivedAtRef.current;
    let raf = 0;
    const rowEl = (index: number) =>
      container?.querySelector<HTMLElement>(`.ag-row[row-index="${index}"]`) ?? null;
    const keep = () => {
      const api = gridApiRef.current;
      const viewport = getGridViewport();
      if (userTookOver || !api || api.isDestroyed() || !viewport) return;
      const nodes: { rowTop?: number | null; rowHeight?: number | null; data?: Record<string, unknown> }[] = [];
      api.forEachNodeAfterFilterAndSort((n: { rowTop?: number | null; rowHeight?: number | null; data?: Record<string, unknown> }) => { nodes.push(n); });
      const rows: DisplayedRow[] = nodes.map((n) => ({
        path: n.data?._selectorPath as string | undefined,
        continuation: !!n.data?._isContinuationRow,
      }));
      const span = recordRowSpan(rows, editingPath);
      const first = span && nodes[span.first];
      const last = span && nodes[span.last];
      if (span && first?.rowTop != null && last?.rowTop != null) {
        if (autoHeight) {
          // In una pila di sezioni, griglia alta quanto il contenuto: scorre
          // l'area, non la griglia. Con il tetto (SXADV-6300) scorre la griglia
          // e vale il ramo sotto, sulle coordinate dei nodi. Le bande sono
          // righe a tutta larghezza, in un altro contenitore: si cerca per
          // indice in tutta la griglia. Prima il fondo, poi la cima, cosi' un
          // record piu' alto dell'area mostra il rigo principale.
          rowEl(span.last)?.scrollIntoView?.({ block: 'nearest' });
          rowEl(span.first)?.scrollIntoView?.({ block: 'nearest' });
        } else {
          const record = { top: first.rowTop, bottom: last.rowTop + (last.rowHeight ?? 0) };
          const top = scrollTopFor(record, viewport.scrollTop, viewport.clientHeight);
          if (top != null) viewport.scrollTop = top;
        }
      }
      if (performance.now() - since < ALIGN_WINDOW_MS) raf = requestAnimationFrame(keep);
    };
    raf = requestAnimationFrame(keep);
    return () => {
      cancelAnimationFrame(raf);
      USER_EVENTS.forEach((t) => container?.removeEventListener(t, takeOver, { capture: true }));
    };
  }, [panelShown, editingPath, rowData, autoHeight, getGridViewport, revealEditingTick]);

  // L'eco del pannello sulla riga in gestione (SXADV-6048.2). Si scrivono
  // solo le celle dell'eco, sul SOLO nodo della riga, ricordando il valore del
  // server di ciascuna: togliendo l'eco si rimette quel valore, e solo dove la
  // cella porta ancora il testo dell'eco (una spunta di selezione multiEdit
  // scritta nel frattempo sullo stesso oggetto resta).
  //
  // Una voce vale finche' non arrivano righe dal server (`ui.rows` nuove) DOPO
  // che il campo e' partito: allora la riga del server la contiene gia', o
  // l'ha annullata. Non basta "non ancora partito": un campo con ricalcolo
  // (sottoconto, importi) parte nello stesso istante in cui lo si sceglie. Le
  // voci si segnano anche quando l'eco non e' in vista (pannello chiuso, altra
  // riga selezionata), altrimenti tornerebbero vecchie alla riapertura.
  const rowEchoRef = useRef(rowEcho);
  const echoLiveRef = useRef(isEchoLive);
  // Un record disteso su piu' righe ha l'eco su tutti i suoi nodi: la riga
  // principale e le bande di continuazione (SXADV-6294).
  type EchoApplied = { node: IRowNode; originals: Record<string, unknown>; texts: Record<string, unknown> };
  const echoAppliedRef = useRef<EchoApplied[]>([]);
  const echoAnsweredRef = useRef(new WeakSet<EchoEntry>());
  useEffect(() => {
    rowEchoRef.current = rowEcho;
    echoLiveRef.current = isEchoLive;
  }, [rowEcho, isEchoLive]);
  const syncRowEcho = useCallback(() => {
    const api = gridApiRef.current;
    if (!api) return;
    const prevAll = echoAppliedRef.current;
    echoAppliedRef.current = [];
    // I dati di un nodo senza l'eco messa qui: il valore del server dove la
    // cella porta ancora il testo dell'eco.
    const withoutEcho = (node: IRowNode): Record<string, unknown> => {
      const data = node.data as Record<string, unknown>;
      const prev = prevAll.find((p) => p.node === node);
      if (!prev) return data;
      let out: Record<string, unknown> | null = null;
      for (const [k, v] of Object.entries(prev.originals)) {
        if (data[k] !== prev.texts[k]) continue;
        out ??= { ...data };
        out[k] = v;
      }
      return out ?? data;
    };
    const want = rowEchoRef.current;
    // Anche fuori dal pannello (riga appena lasciata, pannello chiuso): finche'
    // il server non risponde la riga tiene il digitato invece di tornare per un
    // attimo al valore vecchio.
    const echo = want
      ? Object.fromEntries(Object.entries(want.echo).filter(([, e]) => !echoAnsweredRef.current.has(e)))
      : {};
    const targets: IRowNode[] = [];
    if (want && Object.keys(echo).length > 0) {
      api.forEachNode((n) => {
        const d = n.data as Record<string, unknown> | undefined;
        if (d && d._selectorPath === want.path && !d._isBreakRow && !d._isTotalsRow) targets.push(n);
      });
    }
    // I nodi che portavano l'eco e non la portano piu': si rimettono i valori
    // del server, se sono ancora nella griglia (righe nuove = nodi nuovi).
    for (const prev of prevAll) {
      if (targets.includes(prev.node) || prev.node.id == null || api.getRowNode(prev.node.id) !== prev.node) continue;
      const restored = withoutEcho(prev.node);
      if (restored !== prev.node.data) prev.node.updateData(restored);
    }
    for (const target of targets) {
      const base = withoutEcho(target);
      const patched = applyRowEcho(base, echo, ui.columns);
      if (patched !== target.data) target.updateData(patched);
      if (patched === base) continue;
      const originals: Record<string, unknown> = {};
      const texts: Record<string, unknown> = {};
      for (const k of Object.keys(patched)) {
        if (patched[k] !== base[k]) { originals[k] = base[k]; texts[k] = patched[k]; }
      }
      echoAppliedRef.current.push({ node: target, originals, texts });
    }
  }, [ui.columns]);
  useEffect(() => { syncRowEcho(); }, [rowEcho, isEchoLive, editingPath, syncRowEcho]);
  // Righe nuove dal server: le voci gia' partite hanno avuto risposta.
  useEffect(() => {
    const want = rowEchoRef.current;
    const live = echoLiveRef.current;
    if (want) {
      const unsent = live ? pruneEcho(want.echo, live) : null;
      for (const [name, entry] of Object.entries(want.echo)) {
        if (!unsent || unsent[name] !== entry) echoAnsweredRef.current.add(entry);
      }
    }
    syncRowEcho();
  }, [ui.rows, syncRowEcho]);
  // AG Grid prende il rowData nuovo anche dopo questo giro: si riapplica sui
  // nodi nuovi quando li ha.
  const onRowDataUpdated = useCallback(() => syncRowEcho(), [syncRowEcho]);

  // Track which row is currently in edit mode for listEdit views
  const editingRowPath = useRef<string | null>(null);

  // Activate a row: select the record (listEdit → the bottom panel edits it) or
  // navigate (non-editable lists). Shared between click and Enter key.
  const activateRow = useCallback((data: Record<string, unknown> | undefined) => {
    if (!data || data._isBreakRow) return;
    const path = data._selectorPath as string | undefined;
    rememberRow(memKey, path);
    alignedPathRef.current = null;
    pagedForPathRef.current = null;
    markSelected(path ?? null);

    const command = data._selectorCommand as string | undefined;
    if (!path) return;
    // La riga si modifica QUI solo se il server ha mandato il pannello
    // (ToolView.isRowEditedInPanel). Editing lives in the bottom panel, not in
    // the grid: AG Grid remounts full-width rows and destroys any stateful
    // control rendered in place. Il pannello si apre solo se la riga si puo'
    // modificare: canEdit (isEmbeddedEditable) e canUpdate (updatable="?expr",
    // es. documento non provvisorio); altrimenti la riga resta solo evidenziata.
    // Una multiEdit di selezione (casella in griglia) senza pannello: il clic
    // non naviga (SXADV-6014). Il comando serve solo per NAVIGARE; una lista
    // `selector="false"` non ne porta uno (SXADV-5796.3b).
    const outcome = rowClickOutcome({
      isListEdit,
      isMultiEdit,
      hasGridCheckbox,
      hasPanelTemplate: !!ui.panelTemplateKey,
      command,
      canEdit: !!selectorInfo.canEdit,
      canUpdate: !!selectorInfo.canUpdate,
    });
    if (outcome === 'panel') {
      onSelectRecord?.(path);
    } else if (outcome === 'navigate' && command) {
      // Al ritorno il fuoco va su questa riga (SXADV-5927), anche su una
      // listEdit senza pannello, se il clic apre davvero la pagina di dettaglio.
      if (detailOpensPage({ isListEdit, isMultiEdit, inlineEdit: ui.inlineEdit })) {
        armReturn(memKey, 'row', returnOwner);
      }
      onAction(command, { navpath: path });
    }
  }, [isListEdit, isMultiEdit, hasGridCheckbox, ui.panelTemplateKey, ui.inlineEdit, selectorInfo, onSelectRecord, onAction, markSelected, memKey, returnOwner]);
  openDetailRef.current = (command: string, path: string) => {
    // Sul micro-detail il «>» non cambia pagina (NavigateDetailCommand): nel
    // legacy porta il rigo in modifica, e qui la modifica del rigo e' il
    // pannello. Fa quindi quello che fa il clic sul rigo, invece di un
    // NavigateDetail che non apriva niente (SXADV-5859.e).
    if (!detailOpensPage({ isListEdit, isMultiEdit, inlineEdit: ui.inlineEdit })) {
      const data = rowData.find((r) => r._selectorPath === path && !r._isContinuationRow);
      if (data) {
        activateRow(data);
        return;
      }
    }
    if (detailOpensPage({ isListEdit, isMultiEdit, inlineEdit: ui.inlineEdit })) {
      rememberRow(memKey, path);
      alignedPathRef.current = null;
      pagedForPathRef.current = null;
      markSelected(path);
      armReturn(memKey, 'row', returnOwner);
    }
    onAction(command, { navpath: path });
  };

  // Lo stesso clic su una banda di continuazione arriva sia qui sia a
  // handleGridClick: si attiva una volta sola (SXADV-5920, vedi rowActivation).
  const firstActivation = useMemo(() => oncePerEvent(), []);

  const handleRowClicked = (event: RowClickedEvent) => {
    // La riga dei totali non e' un record (SXADV-5490).
    if (event.node?.rowPinned || event.data?._isTotalsRow) return;
    const src = event.event as MouseEvent | undefined;
    const target = src?.target as HTMLElement | undefined;
    if (target?.closest(ROW_ACTIVATION_IGNORE)) {
      return;
    }
    if (!firstActivation(src)) return;
    activateRow(event.data as Record<string, unknown> | undefined);
  };

  // Keyboard navigation: Enter and arrow keys activate the focused row
  const handleCellKeyDown = useCallback((event: { event?: Event; data?: Record<string, unknown> }) => {
    const keyEvent = event.event as KeyboardEvent | undefined;
    if (!keyEvent || !isListEdit) return;
    if (event.data?._isTotalsRow) return;

    if (keyEvent.key === 'Enter') {
      const path = event.data?._selectorPath as string | undefined;
      if (path && path !== editingRowPath.current) {
        keyEvent.preventDefault();
        activateRow(event.data);
      }
    } else if (keyEvent.key === 'ArrowUp' || keyEvent.key === 'ArrowDown') {
      // Activate after AG Grid moves focus to the new row (next tick)
      setTimeout(() => {
        const api = gridApiRef.current;
        if (!api) return;
        const focusedCell = api.getFocusedCell();
        if (!focusedCell) return;
        const node = api.getDisplayedRowAtIndex(focusedCell.rowIndex);
        const newPath = (node as unknown as { data?: Record<string, unknown> })?.data?._selectorPath as string | undefined;
        if (newPath && newPath !== editingRowPath.current) {
          activateRow((node as unknown as { data?: Record<string, unknown> })?.data);
        }
      }, 0);
    }
  }, [isListEdit, activateRow]);

  // Handle clicks on full-width rows (continuation rows) which may not trigger onRowClicked.
  // Skip interactive targets (buttons, selects, inputs, ant-dropdown items)
  // so clicks inside embedded controls like reportBar don't also trigger
  // row navigation.
  const handleGridClick = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest(ROW_ACTIVATION_IGNORE)) {
      return;
    }
    // La riga dei totali, fissata in fondo, non apre niente (SXADV-5490).
    if (target.closest('.ag-row-pinned, .ag-floating-bottom')) return;
    const api = gridApiRef.current;
    if (!api) return;
    const rowEl = target.closest('.ag-row') as HTMLElement | null;
    if (!rowEl) return;
    const rowId = rowEl.getAttribute('row-id');
    if (!rowId) return;
    const rowNode = api.getRowNode(rowId);
    if (!rowNode?.data || rowNode.data._isBreakRow) return;
    if (!rowNode.data._isContinuationRow) return;
    // Continuation rows (the 2nd+ line of a multi-row record) render as full-width
    // rows. Route them through the SAME activateRow the main rows use — a click on
    // a continuation field must edit the record (post-and-move), not navigate.
    // AG Grid 35 emette rowClicked anche per le righe a tutta larghezza, quindi
    // di solito handleRowClicked ha gia' attivato la riga con questo stesso
    // evento: un secondo NavigateDetail trovava la pagina cambiata e tornava
    // "Sessione non valida" (SXADV-5920).
    if (!firstActivation(e.nativeEvent)) return;
    activateRow(rowNode.data as Record<string, unknown>);
  }, [activateRow, firstActivation]);

  const isFullWidthRow = (params: { rowNode: { data?: Record<string, unknown> } }) =>
    !!params.rowNode.data?._isBreakRow || !!params.rowNode.data?._isContinuationRow;

  const fullWidthCellRenderer = (params: ICellRendererParams) => {
    if (params.data?._isBreakRow) return <BreakRowRenderer {...params} />;
    if (params.data?._isContinuationRow) return <ContinuationRowRenderer {...params} />;
    return null;
  };

  const getRowClass = (params: { data?: Record<string, unknown> }) => {
    const rowCls = params.data?._rowCls as string | undefined;
    if (params.data?._isBreakRow) return 'break-row';
    if (params.data?._isContinuationRow) {
      const base = params.data._isLastContinuationRow
        ? 'continuation-row continuation-row-last'
        : 'continuation-row continuation-row-middle';
      return rowCls ? `${base} ${rowCls}` : base;
    }
    if (params.data?._hasContination) return rowCls ? `record-first-row ${rowCls}` : 'record-first-row';
    return rowCls;
  };

  // Native DOM event listeners for grouped hover — React synthetic events
  // don't fire reliably for AG Grid's dynamically created DOM elements
  useEffect(() => {
    const container = gridContainerRef.current;
    if (!container) return;

    const onMouseOver = (e: MouseEvent) => {
      const api = gridApiRef.current;
      if (!api) return;
      const rowEl = (e.target as HTMLElement).closest('.ag-row') as HTMLElement | null;
      if (!rowEl) return;
      const rowId = rowEl.getAttribute('row-id');
      if (!rowId) return;
      const node = api.getRowNode(rowId);
      const path = node?.data?._selectorPath as string | undefined;
      if (path === lastHoverPath.current) return;
      lastHoverPath.current = path ?? null;
      applyClassByPath(path ?? null, 'record-group-hover');
    };

    const onMouseLeave = () => {
      if (lastHoverPath.current != null) {
        lastHoverPath.current = null;
        applyClassByPath(null, 'record-group-hover');
      }
    };

    container.addEventListener('mouseover', onMouseOver);
    container.addEventListener('mouseleave', onMouseLeave);
    return () => {
      container.removeEventListener('mouseover', onMouseOver);
      container.removeEventListener('mouseleave', onMouseLeave);
    };
  }, [applyClassByPath]);

  // Server-side sort dispatch (used by custom header components via ref)
  sortDispatchRef.current = useCallback((sortExpression: string) => {
    const params: Record<string, string> = { option1: sortExpression };
    if (ui.path) params.navpath = ui.path;
    onAction('SortColumn', params);
  }, [onAction, ui.path]);

  // ToggleItem dispatch for configure-mode column header icons
  toggleItemDispatchRef.current = useCallback((itemId: string) => {
    onAction('ToggleItem', { navpath: itemId });
  }, [onAction]);

  // Map column field → unit count (colspan) derived from server headers.
  // Needed because ColDef now uses fixed pixel widths (for resizing) and
  // the flex-unit-count is no longer readable from AG Grid.
  const headersByField = useMemo(() => {
    const map = new Map<string, number>();
    ui.headers?.forEach((hdr, idx) => {
      if (hdr.type === 'selector') return;
      map.set(`col_${idx}`, hdr.colspan || 1);
    });
    return map;
  }, [ui.headers]);

  /* Il «Σ» degli item delle bande (SXADV-5490 §7): le fasce d'intestazione sono DOM
     iniettato, quindi il pulsante React ci entra con un portale, in un posto
     preparato dall'iniezione accanto all'etichetta. */
  const [bandTotalsSlots, setBandTotalsSlots] = useState<Array<{ el: HTMLElement; name: string }>>([]);
  const publishBandTotalsSlots = useCallback((slots: Array<{ el: HTMLElement; name: string }>) => {
    setBandTotalsSlots((prev) => (prev.length === 0 && slots.length === 0 ? prev : slots));
  }, []);

  // Inject continuation header rows AFTER the ag-header. Each row is a
  // clipped viewport whose inner track has width = total cols width and
  // translates via --grid-scroll-x, mirroring the continuation cells.
  const injectContinuationHeaders = useCallback(() => {
    const container = gridContainerRef.current;
    if (!container) return;
    const slots: Array<{ el: HTMLElement; name: string }> = [];
    // Prima si tolgono le fasce della lista di prima, POI si guarda se questa
    // ne ha: il contenitore della griglia sopravvive al cambio di funzione, e
    // uscendo prima della pulizia le bande di una lista a piu' righe (Criteri
    // Raggruppamento Fatturazione) restavano sopra la lista successiva che non
    // ne ha (Tipi Evento).
    container.querySelectorAll('.continuation-header-row').forEach(el => el.remove());
    // Le fasce tolte si portano via i posti del Σ: si ripubblicano a ogni uscita.
    const contHeaders = ui.continuationHeaders;
    if (!contHeaders || contHeaders.length === 0) { publishBandTotalsSlots([]); return; }

    const agHeader = container.querySelector('.ag-header');
    if (!agHeader) { publishBandTotalsSlots([]); return; }
    // In one-line le bande sono diventate colonne vere, con la loro etichetta
    // nell'intestazione della griglia: la fascia iniettata sarebbe un doppione
    // sospeso su righe che non esistono più. La rimozione sopra deve comunque
    // essere passata, o entrando in one-line resterebbe quella di prima.
    if (oneLine) { publishBandTotalsSlots([]); return; }

    const api = gridApiRef.current;
    const offsets = api ? computeUnitOffsets(api, headersByField) : null;
    const totalWidth = offsets?.[offsets.length - 1];

    const selectorPad = isListEdit && ui.hasDetailView ? SELECTOR_NAV_WIDTH : 0;
    let insertAfter: Element = agHeader;
    contHeaders.forEach((rowHeaders) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'continuation-header-row';
      // flex:0 0 auto — the wrapper is a flex child of AG Grid's .ag-root
      // column; with overflow:hidden its automatic flex minimum is 0, so any
      // height shortfall (e.g. fractional-px rounding of the fixed container
      // height under browser zoom) would squash the header row vertically
      // before the body gives up a pixel (item 5455.2, reopened).
      wrapper.style.cssText = `width:100%;flex:0 0 auto;overflow:hidden;background:#fafafa;border-bottom:1px solid #f0f0f0;padding-left:${selectorPad}px;box-sizing:border-box;`;
      const widths = offsets
        ? widthsFromOffsets(offsets, rowHeaders.map(h => h.colspan || 1))
        : null;

      const track = document.createElement('div');
      if (totalWidth != null) {
        track.style.cssText = `display:flex;width:${totalWidth}px;font-size:var(--app-grid-font-size);font-weight:700;color:var(--ag-header-foreground-color, #181d1f);padding:0 4px;transform:translateX(calc(var(--grid-scroll-x, 0px) * -1));`;
      } else {
        track.style.cssText = 'display:flex;font-size:var(--app-grid-font-size);font-weight:700;color:var(--ag-header-foreground-color, #181d1f);padding:0 4px;';
      }
      rowHeaders.forEach((hdr, i) => {
        const cell = document.createElement('div');
        const w = widths?.[i];
        if (w != null) {
          // Wraps like the primary header does (SXADV-5770.1A): the width was
          // fitted to the longest WORD of these labels (secondaryMinWidth), so
          // a multi-word one only shows in full over two lines. The wrapper is
          // flex:0 0 auto, so the band grows with the tallest cell.
          // `overflow-wrap` e non `word-break: break-word`, per lo stesso motivo
          // dell'intestazione principale (SXADV-5759.5): la cella ha larghezza
          // fissa, quindi una parola troppo lunga si spezza comunque, ma
          // l'etichetta non si rompe a meta' solo perche' e' al limite.
          cell.style.cssText = `width:${w}px;min-width:${w}px;max-width:${w}px;padding:1px 4px;overflow:hidden;white-space:normal;overflow-wrap:break-word;line-height:14px;`;
        } else {
          cell.style.cssText = `flex:${hdr.colspan || 1};padding:1px 4px;`;
        }
        // Etichetta a sinistra anche sopra quantita' e importi, come nel legacy
        // e come l'intestazione principale (SXADV-5736.2C).
        // Il prompt e' HTML come nell'intestazione principale (SXADV-5771):
        // passa dallo stesso filtro, mai scritto cosi' com'e' arriva.
        const label = listHeaderLabel(hdr.text);
        if (label.html != null) cell.innerHTML = label.html;
        else cell.textContent = label.text;
        // Pallino di "Configura campi" anche sulle colonne delle bande (SXADV-5777).
        const ci = hdr.configureIcon;
        if (ci) {
          const dot = document.createElement('span');
          dot.className = `configure-icon ${ci.included ? 'configure-on' : 'configure-off'}`;
          dot.title = ci.included ? 'Colonna inclusa - clicca per escludere' : 'Colonna esclusa - clicca per includere';
          dot.textContent = ci.included ? '●' : '✕';
          dot.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleItemDispatchRef.current?.(ci.itemId);
          });
          cell.appendChild(dot);
        }
        if (hdr.control && totalsNames.has(hdr.control)) {
          const slot = document.createElement('span');
          slot.className = 'list-totals-band-slot';
          cell.appendChild(slot);
          slots.push({ el: slot, name: hdr.control });
        }
        track.appendChild(cell);
      });
      wrapper.appendChild(track);
      insertAfter.insertAdjacentElement('afterend', wrapper);
      insertAfter = wrapper;
    });
    publishBandTotalsSlots(slots);
  }, [ui.continuationHeaders, ui.hasDetailView, isListEdit, headersByField, oneLine, totalsNames, publishBandTotalsSlots]);

  // Propagate horizontal body scroll to continuation rows/headers via a CSS
  // variable. Uses a native scroll listener on the grid's horizontal-scroll
  // viewport — more reliable across AG Grid versions than the bodyScroll
  // API event.
  useEffect(() => {
    const container = gridContainerRef.current;
    if (!container) return;

    const findScroller = (): HTMLElement | null =>
      container.querySelector<HTMLElement>('.ag-body-horizontal-scroll-viewport') ||
      container.querySelector<HTMLElement>('.ag-center-cols-viewport') ||
      container.querySelector<HTMLElement>('.ag-body-viewport');

    let scroller = findScroller();
    let cleanup: (() => void) | null = null;

    const bind = (el: HTMLElement) => {
      const onScroll = () => {
        container.style.setProperty('--grid-scroll-x', `${el.scrollLeft}px`);
      };
      onScroll();
      el.addEventListener('scroll', onScroll, { passive: true });
      cleanup = () => el.removeEventListener('scroll', onScroll);
    };

    if (scroller) {
      bind(scroller);
    } else {
      // Grid DOM not mounted yet — retry on next frame
      const raf = requestAnimationFrame(() => {
        scroller = findScroller();
        if (scroller) bind(scroller);
      });
      return () => {
        cancelAnimationFrame(raf);
        cleanup?.();
      };
    }

    return () => cleanup?.();
  }, [rowData]);

  // Keep continuation row widths in sync with the main grid on column resize
  // or container resize. Re-renders the continuation cells (via redrawRows on
  // full-width rows) and re-injects the continuation header rows.
  useEffect(() => {
    const api = gridApiRef.current;
    if (!api) return;
    const resync = (event?: unknown) => {
      // Mid-drag columnResized events (finished === false) only re-lay the cells
      // out; the row heights are settled once, at the end of the drag. The other
      // events this is bound to carry no `finished` and count as settled.
      const settled = (event as { finished?: boolean } | undefined)?.finished !== false;
      const nodes: Parameters<GridApi['redrawRows']>[0] extends (infer P) | undefined
        ? P extends { rowNodes?: infer R } ? R : never : never = [] as never;
      let floored = false;
      api.forEachNode((n) => {
        const data = n.data as Record<string, unknown> | undefined;
        if (data?._isContinuationRow) {
          (nodes as unknown[]).push(n);
          // Back to the floor: the row grew to fit the text at the OLD widths, and
          // growth alone can't give those pixels back when a column gets wider.
          // The renderer re-measures on the redraw below and grows again from here.
          const floor = continuationRowFloor({ data });
          if (settled && floor != null && n.rowHeight !== floor) {
            n.setRowHeight(floor);
            floored = true;
          }
        }
      });
      // Le bande dei totali fissate in fondo (SXADV-5490 §7) non passano da
      // forEachNode: si ridisegnano a parte, o resterebbero sulle larghezze di prima.
      for (let i = 0; i < api.getPinnedBottomRowCount(); i++) {
        const pinned = api.getPinnedBottomRow(i);
        if ((pinned?.data as Record<string, unknown> | undefined)?._isContinuationRow) (nodes as unknown[]).push(pinned);
      }
      if ((nodes as unknown[]).length > 0) {
        api.redrawRows({ rowNodes: nodes });
      }
      if (floored) scheduleRowHeightFlush(api);
      injectContinuationHeaders();
    };
    api.addEventListener('columnResized', resync);
    api.addEventListener('displayedColumnsChanged', resync);
    api.addEventListener('gridSizeChanged', resync);
    api.addEventListener('firstDataRendered', resync);
    // Embedded grids (e.g. inside tabs) often finish DOM layout after
    // onGridReady fires — the initial inject finds an empty .ag-header and
    // leaves the continuation rows unattached. Retry on the next frame so
    // the headers show up on the first paint of the grid.
    const raf = requestAnimationFrame(() => injectContinuationHeaders());
    // For grids that mount hidden (inside a tab panel) the container has
    // width 0 and AG Grid's flex columns all resolve to 0 — our initial
    // injection produces 0-width continuation cells. A ResizeObserver on
    // the container re-injects when the tab becomes visible.
    const container = gridContainerRef.current;
    let ro: ResizeObserver | null = null;
    if (container && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => injectContinuationHeaders());
      ro.observe(container);
    }
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      api.removeEventListener('columnResized', resync);
      api.removeEventListener('displayedColumnsChanged', resync);
      api.removeEventListener('gridSizeChanged', resync);
      api.removeEventListener('firstDataRendered', resync);
    };
  }, [injectContinuationHeaders, rowData]);

  // After grid data changes, restore editing state if needed
  useEffect(() => {
    gridContainerRef.current?.classList.remove('grid-waiting');
    if (!isListEdit || !editingRowPath.current) return;
    // Re-apply selection highlight (may be lost during grid re-render from other actions)
    markSelected(editingRowPath.current);
  }, [rowData, isListEdit, markSelected]);

  // Auto-open the bottom edit panel on a NEW server edit-path row — the record
  // just added by "Nuovo" on an editable list. Gated on pendingAdd (consumed
  // once per Add): for a multiEdit list, virtually EVERY row is "in edit path"
  // server-side (see CORE ToolViewState.isInEditPath), so without this gate the
  // panel would auto-open on row 1 of every ordinary load/refresh, not just
  // right after Add. pendingAddSeenRef keeps that one-shot "yes, this is from
  // an Add" answer alive across the retry loop below, since the effect can
  // re-run (new rowData) before the freshly-added row has a rowIndex yet, and a
  // second pendingAdd() call would find the flag already consumed.
  // Retries a few frames until the grid has applied the new rowData.
  //
  // A decidere e' SOLO pendingAdd. C'era anche una guardia "la riga in edit e'
  // gia' quella su cui sono" (`editingRowPath`), ma il percorso di riga e'
  // POSIZIONALE (`S1-0.5`): due record nuovi diversi, creati in momenti diversi
  // e finiti nella STESSA posizione, hanno lo stesso percorso. Al secondo
  // "Salva +" la guardia scambiava il record nuovo per quello gia' agganciato,
  // usciva subito, e il pannello restava sul record precedente mentre la lista
  // mostrava il nuovo (SXADV-5860.1). Non impediva niente che pendingAdd non
  // impedisca gia': senza un Add appena partito qui non si entra comunque.
  //
  // QUALE riga lo dice il currField della risposta all'Add, non "la prima riga in
  // modifica": in una multiEdit lo sono tutte e vinceva sempre la riga 1, cosi'
  // il pannello restava li' mentre la lista mostrava la riga nuova vuota
  // (SXADV-6011). serverEditingPath resta il ripiego quando currField non nomina
  // una riga della lista.
  const pendingAddSeenRef = useRef(false);
  const pendingAddFieldRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isListEdit || !serverEditingPath) { pendingAddSeenRef.current = false; return; }
    if (!pendingAddSeenRef.current) {
      const add = pendingAdd?.();
      if (!add) return;
      pendingAddSeenRef.current = true;
      pendingAddFieldRef.current = add.currField;
    }
    const rowPaths: string[] = [];
    for (const r of rowData) {
      const p = r._selectorPath as string | undefined;
      if (p && !r._isContinuationRow) rowPaths.push(p);
    }
    // Il currField conta dalla cima della pagina (SXADV-6258).
    const info = pageInfoRef.current;
    const pageStart = info ? (info.currentPage - 1) * info.pageSize : 0;
    const target = addedRowPath(rowPaths, pendingAddFieldRef.current, serverEditingPath, pageStart) ?? serverEditingPath;
    let raf = 0;
    let tries = 0;
    const attempt = () => {
      const api = gridApiRef.current;
      if (!api) {
        if (tries++ < 10) raf = requestAnimationFrame(attempt);
        return;
      }
      let rowIndex: number | null = null;
      api.forEachNode((n: { data?: Record<string, unknown>; rowIndex?: number | null }) => {
        if (rowIndex == null && n.data?._selectorPath === target && n.rowIndex != null) {
          rowIndex = n.rowIndex;
        }
      });
      if (rowIndex == null) {
        if (tries++ < 10) raf = requestAnimationFrame(attempt);
        return;
      }
      editingRowPath.current = target;
      pendingAddSeenRef.current = false;
      markSelected(target);
      api.ensureIndexVisible(rowIndex, 'middle');
      // Riga appena creata: il cursore va nel pannello (SXADV-6052.1).
      onSelectRecord?.(target, { fromAdd: true });
    };
    raf = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(raf);
  }, [rowData, serverEditingPath, isListEdit, onSelectRecord, pendingAdd, markSelected]);

  // Returning to a list after a detail: re-highlight the originating record and
  // scroll it into view (item 5455.1C). The path is read from the module-level
  // memory so it survives the remount; retries a few frames until the grid API
  // and rows are ready.
  //
  // Lo scorrimento si ripete finche' la riga e' davvero a vista: con le righe
  // ad altezza automatica AG Grid parte da altezze stimate, e le bande di
  // continuazione crescono ancora per mezzo secondo e piu' dopo il primo
  // disegno. Il primo `ensureIndexVisible` verso il fondo della pagina si
  // fermava prima, con la riga ancora sotto il bordo (SXADV-5957.1). Si
  // riallinea per una finestra di tempo, e si smette appena l'utente mette
  // mano alla griglia: da li' lo scorrimento e' suo.
  useEffect(() => {
    // Un ritorno armato da questo stesso montaggio non vale: la pagina non e'
    // cambiata. Se la risposta resta sulla pagina lo toglie Shell
    // (rowReturn.settleReturns).
    const armed = armedReturn(memKey, returnOwner, mount);
    // Una listEdit la gestisce l'effetto sopra, salvo il ritorno da una pagina
    // di dettaglio aperta dal suo «Nuovo» o dal clic su un rigo (SXADV-5927).
    if (isListEdit && !armed) return;
    const stored = recallRow(memKey);
    // Il fuoco sulla riga si da' al ritorno armato dall'uscita verso il
    // dettaglio (SXADV-5927); un ridisegno qualsiasi della lista evidenzia e
    // riallinea come prima, ma non sposta il cursore. Il ritorno resta armato
    // per tutta la finestra di riallineamento: prendendo il fuoco l'area dei tab
    // si allarga, AG Grid ridisegna le righe e la riga focalizzata sparisce dal
    // DOM, quindi il fuoco si rimette finche' la finestra dura (anche attraverso
    // un rowData nuovo, che fa ripartire questo effetto).
    let focused = false;
    const giveUp = () => {
      if (!armed) return;
      panelReopenedRef.current = null;
      disarmReturn(memKey);
      gridContainerRef.current?.removeAttribute(ROW_RETURN_ATTR);
      // La lista non ha trovato la riga (cancellata nel dettaglio, su un'altra
      // pagina...): il cursore torna a chi lo dava prima, altrimenti resterebbe
      // sul <body> e il primo TAB andrebbe sulla barra dell'app (SXADV-5803).
      const active = document.activeElement;
      if (!focused && (!active || active === document.body)) focusNewPage();
    };
    // Il Nuovo accoda il rigo in fondo alla collezione: e' l'ultimo della
    // lista solo sull'ultima pagina e senza un ordinamento fatto nel browser.
    const newRowIsLast = (api: GridApi) =>
      newRowOnThisPage && !api.getColumnState().some((c) => c.sort);
    if (!stored && armed !== 'new') { giveUp(); return; }
    let raf = 0;
    let tries = 0;
    let since = 0;
    let userTookOver = false;
    let target: { path: string; rowIndex: number; id: string } | null = null;
    const container = gridContainerRef.current;
    const takeOver = () => { userTookOver = true; };
    const USER_SCROLL_EVENTS = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
    USER_SCROLL_EVENTS.forEach((t) => container?.addEventListener(t, takeOver, { capture: true, passive: true }));
    const inView = (id: string): boolean => {
      const viewport = getGridViewport();
      const el = viewport?.querySelector<HTMLElement>(`.ag-center-cols-container [row-id="${id}"]`);
      if (!viewport || !el) return false;
      const v = viewport.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      // In una pila di sezioni a scorrere e' l'area (o, a flusso unico, la pagina
      // intera — SXADV-6300): la griglia e' sempre "tutta a vista".
      const area = (el.closest('.view-flow') ?? el.closest('.view-split-bottom--stacked'))?.getBoundingClientRect();
      if (area && (r.top < area.top - 1 || r.bottom > area.bottom + 1)) return false;
      return r.top >= v.top - 1 && r.bottom <= v.bottom + 1;
    };
    // Il fuoco va sulla riga solo se non e' gia' altrove: sul <body> (perso nel
    // ridisegno) o dentro la griglia. Chi e' su un campo della testata ci resta.
    const focusRow = (api: GridApi, rowIndex: number) => {
      const active = document.activeElement;
      if (active && active !== document.body && !container?.contains(active)) return;
      const viewport = getGridViewport();
      const rowEl = viewport?.querySelector<HTMLElement>(`.ag-center-cols-container .ag-row[row-index="${rowIndex}"]`);
      if (!rowEl || rowEl.contains(active)) return;
      // Liste non modificabili: suppressCellFocus, il fuoco lo prende la riga.
      // Le multiEdit hanno il fuoco di cella: non sulla casella di selezione,
      // dove uno spazio cambierebbe la scelta.
      const cells = Array.from(rowEl.querySelectorAll<HTMLElement>('.ag-cell[tabindex]'));
      const cell = cells.find((c) => !c.querySelector('input[type="checkbox"]')) ?? cells[0];
      const colId = cell?.getAttribute('col-id') ?? api.getAllDisplayedColumns()[0]?.getColId();
      if (colId) api.setFocusedCell(rowIndex, colId);
      // setFocusedCell segna la riga ma non sposta il fuoco del browser.
      (cell ?? rowEl).focus({ preventScroll: true });
      focused = true;
    };
    const attempt = () => {
      const api = gridApiRef.current;
      if (!api || api.isDestroyed()) {
        if (tries++ < 10) raf = requestAnimationFrame(attempt);
        return;
      }
      if (!target) {
        const nodes: { path: string; rowIndex: number; id: string }[] = [];
        api.forEachNode((n: { data?: Record<string, unknown>; rowIndex?: number | null; id?: string }) => {
          const p = n.data?._selectorPath as string | undefined;
          if (p && !n.data?._isContinuationRow && n.rowIndex != null && n.id != null) {
            nodes.push({ path: p, rowIndex: n.rowIndex, id: n.id });
          }
        });
        if (armed === 'new' && !newRowIsLast(api)) { giveUp(); return; }
        const match = armed === 'new'
          ? lastRecordPath(nodes)
          : findRememberedRow(stored ?? '', nodes.map((n) => n.path), !!embedded);
        if (!match && (armed === 'row' || armed === 'panel') && embedded && stored) {
          // La lista del tab ricreata al ritorno riparte da pagina 1: si chiede
          // la pagina del rigo, e la risposta rifa' girare questo effetto con
          // le righe nuove (5957.2B). Si aspetta al piu' PAGE_WAIT_MS: se la
          // pagina non arriva (errore, sessione scaduta) il ritorno si chiude
          // come quando la riga non c'e', invece di restare armato.
          const asked = pagedForPathRef.current;
          if (!asked || asked.path !== stored) {
            const info = pageInfoRef.current;
            const page = info && ui.path
              ? pageOfRememberedRow(stored, nodes.map((n) => n.path), info.pageSize)
              : null;
            if (info && page !== null && page !== info.currentPage && page <= info.totalPages) {
              pagedForPathRef.current = { path: stored, until: performance.now() + PAGE_WAIT_MS };
              onActionRef.current('DetailPage', { navpath: ui.path as string, page: String(page) });
              raf = requestAnimationFrame(attempt);
              return;
            }
          } else if (performance.now() < asked.until) {
            raf = requestAnimationFrame(attempt);
            return;
          }
        }
        if (!match) {
          if (tries++ < 10) raf = requestAnimationFrame(attempt);
          else giveUp();
          return;
        }
        // La lista rinata con un viewstate nuovo (5957.2) da' alla riga un
        // percorso nuovo: da qui in poi vale quello.
        if (match !== stored) rememberRow(memKey, match);
        markSelected(match);
        if (alignedPathRef.current === match && !armed) return;
        alignedPathRef.current = match;
        target = nodes.find((n) => n.path === match) ?? null;
        if (!target) { giveUp(); return; }
        // Ritorno su una scheda di sessione: la posizione la rimette la Shell,
        // com'era quando la si e' lasciata (SXADV-6008); la riga ricordata si
        // evidenzia soltanto.
        if (!armed && isRestoringScroll(container)) return;
        since = performance.now();
      }
      if (userTookOver) { giveUp(); return; }
      // Usciti dal «Dettaglio» del pannello: si rientra nella «Gestione riga»
      // di quel rigo, non nella sola lista (SXADV-6293). Una volta per ritorno
      // (la finestra rifa' girare l'effetto a ogni rowData, e un pannello chiuso
      // con Esc non si riapre), e solo su un rigo il cui pannello si apre
      // davvero, come per il clic: l'elenco di quei righi arriva un disegno dopo
      // le righe, quindi si riprova a ogni giro finche' la finestra dura.
      if (armed === 'panel' && panelReopenedRef.current !== `${memKey}|${target.path}`) {
        const editable = editablePanelPathsRef.current;
        if (!editable || editable.has(target.path)) {
          panelReopenedRef.current = `${memKey}|${target.path}`;
          onSelectRecordRef.current?.(target.path);
        }
      }
      if (armed === 'new') {
        // Il rigo nuovo e' in fondo, con le sue bande sotto: la griglia va
        // scorsa fino in fondo, non con la riga a meta' (SXADV-5927).
        const viewport = getGridViewport();
        if (viewport && viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 1) {
          viewport.scrollTop = viewport.scrollHeight;
        }
        if (autoHeightRef.current) gridContainerRef.current?.querySelector('.ag-center-cols-container .ag-row:last-child')?.scrollIntoView?.({ block: 'nearest' });
      } else if (!inView(target.id)) {
        api.ensureIndexVisible(target.rowIndex, 'middle');
        if (autoHeightRef.current) gridContainerRef.current?.querySelector(`.ag-center-cols-container [row-id="${target.id}"]`)?.scrollIntoView?.({ block: 'nearest' });
      }
      if (armed && inView(target.id)) focusRow(api, target.rowIndex);
      if (performance.now() - since < ALIGN_WINDOW_MS) raf = requestAnimationFrame(attempt);
      else giveUp();
    };
    raf = requestAnimationFrame(attempt);
    return () => {
      cancelAnimationFrame(raf);
      USER_SCROLL_EVENTS.forEach((t) => container?.removeEventListener(t, takeOver, { capture: true }));
    };
  }, [rowData, memKey, isListEdit, embedded, markSelected, getGridViewport, newRowOnThisPage, ui.path, returnOwner, mount]);

  // The server emits gridActions for embedded lists only. `ui.footer` (the
  // legacy below-the-grid Add) is deliberately no longer rendered — its command
  // is the same one gridActions carries, now shown once above the grid.
  const gridActions = ui.gridActions;
  const gridPath = gridActions?.path || ui.path;
  const hasGridActions = !!gridActions && !!(gridActions.addCommand || gridActions.xlsCommand || gridActions.printCommand);

  // «Cerca» (SXADV-4569): il server trova il rigo e porta la lista sulla sua
  // pagina; qui, quando quella pagina c'e', la riga si evidenzia e si porta a
  // vista. Il pannello di riga non si apre e il cursore resta nel campo
  // (SXADV-6242: Invio deve poter passare al rigo successivo). Il bersaglio scade se la
  // pagina non arriva (il pannello di un albero non riceve i cambi pagina).
  const searchPath = gridPath;
  const recordCount = pageInfo?.totalRows
    ?? rowData.filter((r) => r._selectorPath && !r._isContinuationRow && !r._isBreakRow).length;
  // Il «Cerca» messo a filtro, come lo dice il server: `paging` dopo un cambio
  // pagina o un filtro (e allora vale lui, anche quando il filtro non c'e'
  // piu'), `gridActions` o `header` nella resa intera. Con un filtro il campo
  // resta anche su una lista rimasta con un rigo o vuota: e' da li' che si toglie.
  const textFilter = (ui.paging
    ? ui.paging.textFilter
    : gridActions?.textFilter ?? meta?.textFilter ?? ui.textFilter) ?? null;
  const showSearch = !!searchPath && (showsListSearch(recordCount) || !!textFilter);
  const [locateTarget, setLocateTarget] = useState<{ position: number; at: number } | null>(null);
  const revealTimerRef = useRef<number | undefined>(undefined);
  const onLocated = useCallback((position: number) => {
    // Il rigo della ricerca precedente non si riporta piu' a vista.
    window.clearTimeout(revealTimerRef.current);
    setLocateTarget({ position, at: performance.now() });
  }, []);
  // Il rigo trovato a vista anche FUORI dalla griglia: nei tab e nelle aree
  // divise la griglia e' spesso alta quanto il contenuto e scorre l'area che
  // la contiene, dove ensureIndexVisible non arriva. Si ripete dopo che il
  // pannello di riga si e' aperto, perche' aprendosi restringe la griglia.
  useEffect(() => () => window.clearTimeout(revealTimerRef.current), []);
  const revealRow = useCallback((index: number) => {
    const api = gridApiRef.current;
    if (!api || api.isDestroyed()) return;
    api.ensureIndexVisible(index);
    const el = gridContainerRef.current?.querySelector<HTMLElement>(
      `.ag-center-cols-container .ag-row[row-index="${index}"]`);
    // nearest: si scorre solo se serve, e di quanto basta; un rigo piu' largo
    // dell'area non sposta lo scorrimento orizzontale.
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, []);
  const locate = useCallback((params: Record<string, string>) => onAction('LocateRow', params), [onAction]);
  const applyFilter = useCallback(async (params: Record<string, string>) => {
    const resp = await onAction('FilterRows', params);
    if (readFiltered(resp)?.count !== undefined) onRowsReplaced?.();
    return resp;
  }, [onAction, onRowsReplaced]);
  // La tendina «dove cercare»: le colonne mostrate, dalle intestazioni del server.
  const searchCols = useMemo(() => searchColumns(
    ui.headers,
    (raw) => listHeaderLabel(raw).text,
    (idx) => isBooleanType(ui.columns?.[idx]?.control?.type as string | undefined),
  ), [ui.headers, ui.columns]);
  useEffect(() => {
    if (!locateTarget) return undefined;
    if (performance.now() - locateTarget.at > LOCATE_WAIT_MS) { setLocateTarget(null); return undefined; }
    const paths: string[] = [];
    for (const r of rowData) {
      const p = r._selectorPath as string | undefined;
      if (p && !r._isContinuationRow) paths.push(p);
    }
    const path = pathAtPosition(paths, locateTarget.position);
    // La pagina del rigo non e' ancora qui: riprova al prossimo rowData.
    if (!path) return undefined;
    let raf = 0;
    let tries = 0;
    const attempt = () => {
      const api = gridApiRef.current;
      if (!api || api.isDestroyed()) {
        if (tries++ < 10) raf = requestAnimationFrame(attempt);
        return;
      }
      let rowIndex: number | null = null;
      api.forEachNode((n: { data?: Record<string, unknown>; rowIndex?: number | null }) => {
        if (rowIndex == null && n.data?._selectorPath === path && !n.data?._isContinuationRow && n.rowIndex != null) {
          rowIndex = n.rowIndex;
        }
      });
      if (rowIndex == null) {
        if (tries++ < 10) raf = requestAnimationFrame(attempt);
        return;
      }
      const index: number = rowIndex;
      setLocateTarget(null);
      rememberRow(memKey, path);
      alignedPathRef.current = null;
      markSelected(path);
      api.ensureIndexVisible(index, 'middle');
      requestAnimationFrame(() => revealRow(index));
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = window.setTimeout(() => revealRow(index), REVEAL_AFTER_PANEL_MS);
      // Il pannello di riga non si apre (SXADV-6242.1): se il primo rigo trovato
      // non e' quello cercato, il pannello andrebbe chiuso prima di proseguire. Il
      // fuoco resta nel campo, Invio trova il rigo successivo come un «trova»
      // qualsiasi; la riga trovata e' quella evidenziata, e si apre col clic.
    };
    raf = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(raf);
  }, [locateTarget, rowData, memKey, markSelected, revealRow]);
  const searchBox = showSearch && (
    <ListSearchBox
      listPath={searchPath as string}
      locate={locate}
      onFound={onLocated}
      columns={searchCols}
      applyFilter={applyFilter}
      filter={textFilter}
    />
  );

  // The container never claims more than the available width: horizontal
  // overflow is AG Grid's job (internal scroll, per-column minWidths keep the
  // scroll width honest). The old colspan-based container minWidth pushed wide
  // grids past the tab viewport, so the scrolling ancestor (.tab-content,
  // overflow:auto) grew a SECOND horizontal scrollbar doing the same job as
  // the grid's own (5450.1A), and the grid's vertical scrollbar — glued to
  // the grid's right edge, now off-screen — only appeared after scrolling the
  // outer bar fully right (5450.1B).
  const listContainerStyle: React.CSSProperties = { maxWidth: '100%' };
  // Embedded grids size to content (capped); outer container shouldn't flex
  // to fill the parent — shrink to the grid's height so no empty space
  // below the last row.
  if (embedded) {
    listContainerStyle.flex = 'initial';
  }

  // Comandi di layout della griglia, in coda a destra.
  // - una-riga: le bande di continuazione diventano colonne, il record sta su
  //   una linea e si scorre in orizzontale con le prime colonne bloccate.
  //   Guadagna sull'asse ORIZZONTALE.
  // - zoom: collassa testata e barra tab. Guadagna sul VERTICALE. Non è un
  //   overlay — la griglia non si rimonta, quindi scroll, selezione e riga in
  //   editing restano dove sono.
  // Si compongono, ed entrambi fanno riadattare il page size da solo: più
  // record entrano, il client li misura e li chiede al server
  // (SetPageSizeCommand, SXADV-5742).
  // Stanno nella banda grid-actions; se quella non ha altro e c'è la barra
  // delle azioni di lista, vanno in coda a quest'ultima invece di occupare una
  // riga da soli (layoutButtonsPlacement).
  const showsGridTitle = !!gridActions?.title && !titleEchoesTab;
  const gridBandHasContent = hasGridActions || showsGridTitle;
  // Il «Cerca» segue la regola dei comandi di layout: nella banda dei bottoni
  // di griglia se c'e', altrimenti in coda alle azioni di lista, altrimenti in
  // una banda sua.
  const layoutPlacement = layoutButtonsPlacement({
    hasLayoutButtons: canFlatten || canZoom || showSearch,
    gridBandHasContent,
    hasListActions: !!ui.listActions && ui.listActions.length > 0,
  });
  const layoutButtons = layoutPlacement !== 'none' && (canFlatten || canZoom) && (
    <Space size="small" style={{ marginLeft: 'auto' }}>
      {canFlatten && (
        <Tooltip
          title={layoutToggleTooltip(oneLine)}
          placement="bottom"
        >
          <Button
            size="small"
            type={oneLine ? 'primary' : 'default'}
            icon={oneLine ? <ColumnHeightOutlined /> : <ColumnWidthOutlined />}
            aria-label={layoutToggleTooltip(oneLine)}
            aria-pressed={oneLine}
            onClick={() => setOneLine(gridId as string, !oneLine)}
          />
        </Tooltip>
      )}
      {canZoom && (
        <Tooltip title={sectionZoomTooltip(isZoomed)} placement="bottom">
          <Button
            size="small"
            type={isZoomed ? 'primary' : 'default'}
            icon={isZoomed ? <CompressOutlined /> : <ExpandOutlined />}
            aria-label={sectionZoomTooltip(isZoomed)}
            aria-pressed={isZoomed}
            onClick={() => setZoomedGridId(isZoomed ? null : gridId)}
          />
        </Tooltip>
      )}
    </Space>
  );

  return (
    <div className={`list-container${isZoomed ? ' list-container--zoomed' : ''}`} style={listContainerStyle}>
      {/* In zoom il titolo torna anche quando ripete l'etichetta del tab: la
          barra dei tab non c'è più, e resterebbe l'unica cosa a dire su quali
          righe si sta lavorando. */}
      {meta?.title && (!titleEchoesTab || isZoomed) && !(inStackedSections && gridActions?.title) && <div className="view-title">{meta.title}</div>}
      {meta?.subtitle && <div className="view-subtitle">{meta.subtitle}</div>}

      {/* Embedded-list action bar, above the grid and styled like the primary
          toolbar. The legacy renderer put Add *below* the grid (and again in the
          section header) so users who had scrolled a long list could reach it
          without scrolling back; detail grids paginate now, so a single bar on
          top is both enough and consistent with the page toolbar (SXADV-5693). */}
      {/* Il titolo da solo basta a tenere la banda: una griglia senza XLS e
          Stampa (gridExportActions="false" sull'item, SXADV-6318) non deve
          perdere anche il nome. */}
      {(hasGridActions || showsGridTitle || layoutPlacement === 'grid-band') && (
        <div className="toolbar grid-actions" style={{ display: 'flex', alignItems: 'center' }}>
          {gridActions && hasGridActions && (
          <Space wrap size="small">
            {gridActions.addCommand && (
              <Button
                size="small"
                icon={<PlusOutlined />}
                onClick={() => {
                  // Il Nuovo che apre il dettaglio del rigo nuovo: al ritorno
                  // il fuoco va sull'ultima riga, quella appena aggiunta
                  // (SXADV-5927). Le listEdit in linea aggiungono nel pannello e
                  // restano sulla pagina; quelle con inlineEdit="false" e una
                  // detailViewName aprono la pagina come le altre.
                  if (addOpensDetail({ isListEdit, inlineEdit: ui.inlineEdit, hasDetailView: ui.hasDetailView })) {
                    armReturn(memKey, 'new', returnOwner);
                  }
                  onAction(gridActions.addCommand!, gridPath ? { navpath: gridPath } : undefined);
                }}
              >
                {gridActions.addLabel || 'Nuovo'}
              </Button>
            )}
            {gridActions.xlsCommand && (
              <Tooltip title="Esporta in Excel" placement="bottom">
                <Button
                  size="small"
                  icon={<FileExcelOutlined />}
                  aria-label="Esporta in Excel"
                  onClick={() => onAction(gridActions.xlsCommand!, gridPath ? { navpath: gridPath } : undefined)}
                />
              </Tooltip>
            )}
            {gridActions.printCommand && (
              <Tooltip title="Stampa" placement="bottom">
                <Button
                  size="small"
                  icon={<PrinterOutlined />}
                  aria-label="Stampa"
                  onClick={() => onAction(gridActions.printCommand!, gridPath ? { navpath: gridPath } : undefined)}
                />
              </Tooltip>
            )}
          </Space>
          )}
          {/* Il nome della griglia, accanto ai bottoni della stessa banda come
              lo scriveva il legacy ("Azioni" sotto la testata di Eventi
              Clienti). Il server non lo manda quando la griglia sta dentro un
              tab, che l'etichetta ce l'ha gia'. */}
          {layoutPlacement === 'grid-band' && searchBox && (
            <span style={{ marginLeft: hasGridActions ? 8 : 0 }}>{searchBox}</span>
          )}
          {showsGridTitle && (
            <span className="grid-actions-title">{gridActions!.title}</span>
          )}
          {layoutPlacement === 'grid-band' && layoutButtons}
        </div>
      )}

      {ui.listActions && ui.listActions.length > 0 && (
        <div className="action-bar" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '4px 8px' }}>
          {ui.listActions.map((act: ListAction, i: number) => (
            <Button
              key={i}
              size="small"
              onClick={() => onAction(act.command, { navpath: act.path, ...(act.option ? { option1: act.option } : {}) })}
            >
              {act.label}
            </Button>
          ))}
          {layoutPlacement === 'action-bar' && searchBox}
          {layoutPlacement === 'action-bar' && layoutButtons}
        </div>
      )}

      <div
        ref={gridContainerRef}
        {...(returnArmed ? { [ROW_RETURN_ATTR]: '' } : {})}
        style={(() => {
          // Top-level list page: fill the route container (has a definite height).
          if (!embedded) {
            return { width: '100%', flex: 1, minHeight: 0 };
          }
          if (contentHeight) {
            if (autoHeight) return { width: '100%', maxWidth: '100%', boxSizing: 'border-box' };
            // Prima misura: stima a righe singole (intestazione + righe + barra).
            const height = sectionCapHeight ?? GRID_HEADER_HEIGHT + SECTION_MAX_RECORDS * GRID_ROW_HEIGHT + 16;
            return { width: '100%', maxWidth: '100%', boxSizing: 'border-box', height };
          }
          // Embedded grid (form section, tab, or stacked above the in-flow edit
          // panel): FILL the space measured down to the container bottom / the
          // panel top (fillCapHeight — the layout-table ancestors block CSS
          // flex-fill), and let AG Grid scroll internally past it. The 45vh is
          // only the first-paint value, before the layout effect has measured.
          // maxWidth constrains the box to the parent so AG Grid's horizontal
          // scroll kicks in when the columns exceed the viewport.
          return {
            width: '100%',
            maxWidth: '100%',
            height: Math.max(120, fillCapHeight ?? Math.round(window.innerHeight * 0.45)),
            minHeight: 0,
            overflow: 'hidden',
            boxSizing: 'border-box',
          };
        })()}
        onClick={handleGridClick}
      >
        <ListTotalsContext.Provider value={totalsContext}>
        <AgGridReact
          modules={[AllCommunityModule]}
          theme={gridTheme}
          columnDefs={columnDefs}
          defaultColDef={DEFAULT_COLDEF}
          rowData={rowData}
          pinnedBottomRowData={pinnedBottomRowData}
          onRowDataUpdated={onRowDataUpdated}
          components={cellEditorComponents}
          onGridReady={(params) => { gridApiRef.current = params.api; injectContinuationHeaders(); measureColsOverflow(); }}
          onGridSizeChanged={measureColsOverflow}
          onDisplayedColumnsChanged={measureColsOverflow}
          onColumnResized={(e) => { if (e.finished) measureColsOverflow(); }}
          // Righe nuove possono far comparire la barra verticale, che toglie
          // spazio in larghezza senza nessun evento di dimensione: si rimisura
          // dopo il disegno.
          onModelUpdated={() => { requestAnimationFrame(measureColsOverflow); scheduleCapRef.current?.(); }}
          context={{ onAction, onChange, headersByField, onBoolToggle: handleBoolToggle, selectorPad: isListEdit && ui.hasDetailView ? SELECTOR_NAV_WIDTH : 0 }}
          onRowClicked={handleRowClicked}
          onCellKeyDown={handleCellKeyDown as any}
          onCellValueChanged={handleCellValueChanged}
          isFullWidthRow={isFullWidthRow}
          fullWidthCellRenderer={fullWidthCellRenderer}
          getRowClass={getRowClass}
          rowClassRules={selectedRowClassRules}
          rowHeight={GRID_ROW_HEIGHT}
          getRowHeight={rowHeightOf}
          suppressRowClickSelection
          suppressCellFocus={!isMultiEdit && !isListEdit}
          singleClickEdit={isMultiEdit || isListEdit}
          enterNavigatesVerticallyAfterEdit
          domLayout={autoHeight ? 'autoHeight' : undefined}
          // Griglia vuota = solo intestazioni, come nel legacy: nessun messaggio
          // nel corpo, che finiva sopra i nomi colonna. Il conteggio a zero lo
          // danno già il paginatore e la toolbar (SXADV-5688.1).
          suppressOverlays={['noRows']}
        />
        {bandTotalsSlots.map((slot, i) => createPortal(<TotalsHeaderButton name={slot.name} />, slot.el, `bandtot-${i}`))}
        </ListTotalsContext.Provider>
      </div>

      {/* Pagination. Only the embedded detail pager lives here: it is the sole
          way to page a one-to-many grid (no toolbar of its own). A top-level list
          gets no footer band at all — its toolbar already carries the very same
          numbers (TableNavigator emits "pag: [n] di N … N righe."), so the band
          was spending a row of grid on a second copy (SXADV-5770.3A). */}
      {showDetailPager && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderTop: '1px solid #e8e8e8' }}>
          <Text type="secondary" style={{ fontSize: 12 }}>{pageInfo!.totalRows} record</Text>
          {/* Prima e ultima pagina. La paginazione antd `simple` si ferma a
              precedente/successiva, e su una fattura da 231 righi arrivare in
              fondo voleva dire dieci clic: la barra delle liste a tutta pagina
              (`TableNavigator`) i due salti li ha da sempre, questa griglia no
              (SXADV-5737.0). */}
          <Tooltip title="Prima pagina" placement="top">
            <Button
              size="small"
              type="text"
              icon={<VerticalRightOutlined />}
              disabled={pageInfo!.currentPage <= 1}
              onClick={() => goToDetailPage(1)}
            />
          </Tooltip>
          <Pagination
            size="small"
            simple
            current={pageInfo!.currentPage}
            total={pageInfo!.totalRows}
            pageSize={pageInfo!.pageSize}
            showSizeChanger={false}
            onChange={goToDetailPage}
          />
          <Tooltip title="Ultima pagina" placement="top">
            <Button
              size="small"
              type="text"
              icon={<VerticalLeftOutlined />}
              disabled={pageInfo!.currentPage >= pageInfo!.totalPages}
              onClick={() => goToDetailPage(pageInfo!.totalPages)}
            />
          </Tooltip>
        </div>
      )}

    </div>
  );
};

export default ListRenderer;
