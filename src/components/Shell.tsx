import React, { useState, useCallback, useRef, useMemo, useEffect, useLayoutEffect, useReducer, Suspense } from 'react';
import { Layout, Menu, Tabs, Breadcrumb, Badge, Dropdown, Space, Typography, Modal, Input, Button, Tooltip, Spin, ConfigProvider, Empty } from 'antd';
import {
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  LogoutOutlined,
  UserOutlined,
  SearchOutlined,
  LockOutlined,
  MailOutlined,
  CalendarOutlined,
  PrinterOutlined,
  QuestionCircleOutlined,
  AppstoreOutlined,
  FileTextOutlined,
  BellOutlined,
  BulbOutlined,
  NotificationOutlined,
  TeamOutlined,
  ClockCircleOutlined,
  DatabaseOutlined,
  BuildOutlined,
  SettingOutlined,
  IdcardOutlined,
  HomeOutlined,
  FolderAddOutlined,
  DeleteOutlined,
  FullscreenOutlined,
  FullscreenExitOutlined,
  FontSizeOutlined,
  CheckOutlined,
  PlusOutlined,
  PlusSquareOutlined,
  AppstoreAddOutlined,
  InfoCircleOutlined,
} from '@ant-design/icons';
import type {
  MenuItem,
  LoginInfo,
  UITree,
  UIRow,
  UIControl,
  ToolbarItem,
  UIData,
  ErrorItem,
  ServerResponse,
  SessionPanel,
} from '../types/ui';
import { continuationTest } from './continuationRow';
import { isJobStillRunning } from './jobPolling';
import Toolbar from './Toolbar';
import AttachmentsBar from './AttachmentsBar';
import { viewHasOlapCube } from './olap/detect';
import ViewRenderer, { SidContext, FormValuesContext, EditRowContext, FlushEditsContext, FieldDirtyContext, PanelFieldContext, PendingAddContext, PageToolbarContext, PaneToolbarContext, AddWaitContext, type PendingAdd, type AddWaitValue } from './ViewRenderer';
import { addWaitReducer, isAddWaiting, respondsLater, ADD_WAIT_MAX_MS } from './addWait';
import { DataVersionContext } from '../controls/dataVersion';
import HomePanel from './HomePanel';
import ChangePasswordModal from './ChangePasswordModal';
import ImpersonateModal from './ImpersonateModal';
import BannerCard from './BannerCard';
import TopProgressBar from './TopProgressBar';
import LoadingOverlay from './LoadingOverlay';
import { ensureNotificationPermission, notify } from '../services/notifications';
import * as api from '../services/api';
import { putTemplate, getTemplate, panelTemplateKeysParam } from '../services/templateCache';
import { hydrate } from '../services/hydrate';
import { applyToggleItem, notifyToggleItem } from '../services/applyToggleItem';
import { withoutPagedArrays } from '../services/positionalValues';
import { extractFormValues, applyPendingValues, type PendingCaption } from './pendingEdits';
import { snapshotScroll, applyScroll, SCROLL_RESTORE_ATTR, SCROLL_RESTORE_WINDOW_MS, type ScrollSnapshot } from './tabScrollMemory';
import { effectiveMenuFilter, filterMenuTree } from './menuFilter';
import { buildMenuItems, sidebarMenuBehaviour } from './sidebarMenu';
import { consumePendingFocus, discardPendingFocus, focusAfterResponse } from '../services/focusRestore';
import { notePageChange, settleReturns } from '../services/rowReturn';
import { useUiMode, ZoomScopeContext } from '../hooks/uiMode';
import { useDensity, DENSITY_OPTIONS, type Density } from '../hooks/density';
import { useHotkey } from '../hooks/hotkeys';
import { useFeedback } from '../hooks/feedback';
import { schedaConModifiche, DOMANDA_MODIFICHE_NON_SALVATE } from './schedaModifiche';
import AddWidgetModal, { type WidgetAggiunto } from './AddWidgetModal';
import { headerColor } from './headerColor';
import { HeaderContextSelect } from './HeaderContextSelect';
import { useHeaderFit } from './headerFit';
import { centroIngranaggio } from './contextChangeGear';
import { productLogo, applyBrandFavicon } from '../branding';
import { treeHoldingTab, routesToTreePane, paneDetail } from './treeDetailRouting';
import { withRowNavpath, withRowPostPath } from './rowPostPath';
import { releasedEditRow } from './editRowLifetime';
import { cancelsUpload, clearPendingUpload, flushPendingUpload, hasPendingUpload } from '../services/pendingUpload';
import { markPanelField, scopePanelValues, type PanelFieldRows } from './panelFieldScope';
import { rowFlushNeeded, endsRowScope as endsRowScopeAction } from './rowFlush';
import { APERTURA_FUNZIONE, dimenticaSidDocumentale, schedeContateDalLimite, schedaDocumentaleVuota, isSchedaDocumentale, prendiSidOrfani, ricordaSidDocumentale, schedaChiudibile, schedeDiArea, sidDiArea, type CdmsFunzione, type FunzioneApribile, type SidebarMode } from './cdmsTabs';

const { Header, Content } = Layout;

/** Perche' la prima fotografia e' rimandata (motivi di dashboard.AddWidget, SXADV-62). */
const MOTIVI_FOTOGRAFIA: Record<string, string> = {
  TEMPO: 'la lista e\' lunga',
  MODIFICHE: 'ci sono modifiche non salvate',
  OCCUPATA: 'la sessione sta gia\' lavorando',
  ERRORE: 'la lettura non e\' riuscita',
  DATE_MOBILI: 'una data della ricerca si aggiorna da sola',
};
const { Text } = Typography;

/**
 * Re-issues the request that produced the current response, appending `token`
 * to an accumulating `messages` string. Used to answer server-side
 * CONFIRMATION/YESNOCANCEL prompts by replaying the *original* request (menu
 * navigation, Save, Delete, …) rather than a hardcoded Post — so the action
 * the confirmation was guarding actually proceeds (SXADV-5470.1). Mirrors the
 * legacy ExtJS processOkCancel/reqopt reuse.
 */
type ConfirmReplay = (token: string) => void;

interface TabState {
  key: string;
  label: string;
  sid: string;
  // La funzione del documentale che la scheda ospita (SXADV-5789.3): la stessa
  // funzione non apre una seconda scheda, come i pannelli con id del legacy.
  cdmsFunzione?: CdmsFunzione;
  // Menu item this tab was opened from. Drives the persistent selection
  // highlight in the sidebar menu and in the app bar (SXADV-5784), so the user
  // keeps seeing which function is open — hover alone gave no lasting clue.
  menuId?: string;
  // Stesso ruolo di menuId per le funzioni di primo livello che una voce di
  // menu non ce l'hanno e si aprono per azione (openFunctionByAction): senza,
  // il loro pulsante nella barra non poteva sapere di essere quello aperto
  // (Gestione Profili Menu, SXADV-5784.1).
  functionAction?: string;
  // Il widget della Home da cui si e' entrati nella scheda (clic su una riga o
  // «Apri la lista completa»): finche' c'e', la banda delle briciole offre il
  // ritorno a quel widget. Lo toglie il prossimo ingresso di primo livello
  // (SXADV-5999.3).
  daWidget?: DaWidget;
  ui?: UITree;
  toolbar?: ToolbarItem[];
  // Trail handed up by a pane that drives a viewstate of its own (TreeRenderer's
  // detail). It shadows `ui.breadcrumbs` while the pane is open: the tab's `ui`
  // is still the TREE, so its own trail knows nothing of the record on the
  // right — and it is the pane's trail that carries the way home (SXADV-5846).
  paneBreadcrumbs?: string;
  uiData?: UIData;
  currField?: string;
  formValues: Record<string, string | string[]>;
  // Didascalie delle scelte non ancora spedite fatte da un elenco remoto
  // (combo, selezione multipla), per nome di campo: nei formValues c'e' solo
  // il codice. Servono a ridisegnare la scheda al ritorno (SXADV-5989).
  formCaptions?: Record<string, PendingCaption>;
  loading?: boolean;
  // Richiesta in volo lanciata dalla scheda stessa per ricaricarsi
  // (refreshInterval): `loading` resta vero e blocca gli altri clic, ma il velo
  // non si mostra, altrimenti coprirebbe la lista ogni pochi secondi.
  quietLoading?: boolean;
  progressPct?: number; // 0-100 during async job polling
  /** Job in corso senza percentuale gestita: il velo dice subito
   *  «Elaborazione in corso...» come Ext.MessageBox.wait del legacy (SXADV-6309). */
  jobWait?: boolean;
  // Two-phase pipeline: the templateKey ("viewName:pageType") of the
  // template currently driving this tab's render. Echoed back to the
  // server on subsequent requests so it can serve DATA-only when the
  // resolved view matches.
  templateKey?: string;
  // Per-tab binding manifest: structural scope path -> viewstate id.
  // Populated from the METADATA response and used by hydrate() to
  // compose wire-form control names for form posts.
  bindings?: Record<string, string>;
  // Per-tab scope-path manifest: structural scope path -> navpath.
  // Used by hydrate() to populate navigateView/navigateAdd.navpath.
  scopePaths?: Record<string, string>;
  // Bumped every time a response re-renders this tab's form data (see
  // DataVersionContext). Lets controls tell a server refresh from a plain
  // React re-render, so a payload that re-sends an unchanged value still
  // overrides the user's local edit (SXADV-5014.1).
  dataVersion?: number;
  // Scheda ricostruita dopo un ricaricamento della pagina e non ancora resa:
  // la Session esiste sul server, la videata si chiede solo quando si entra
  // nella scheda (SXADV-5658).
  restorePending?: boolean;
}

interface ShellProps {
  menuItems: MenuItem[];
  /** Sessioni gia' vive sul server al caricamento della pagina (JSONMenu
   *  `panels`). Dopo un F5 diventano le schede. */
  initialPanels?: SessionPanel[];
  /** Tetto alle sessioni contemporanee (JSONMenu `sessionLimit`, run property
   *  `session.limit`). 0 o assente = nessun limite. */
  sessionLimit?: number;
  loginInfo: LoginInfo;
  onLogout: () => void;
  onReloadMenu: () => void | Promise<void>;
}

/**
 * Toglie dalla lista il record cancellato, senza far ridisegnare la pagina al
 * server.
 *
 * Una view di lista invariata risponde in render mode "I"
 * (`ToolViewRenderer.renderJSONListRow`): il patch della SOLA riga corrente.
 * Una riga TOLTA li' non e' esprimibile, e forzare il render pieno per una
 * cancellazione vorrebbe dire ridisegnare tutta la pagina per una riga in meno.
 * Il client sa gia' quello che serve: quale record e' stato cancellato, e che il
 * server dal canto suo lo ha tolto dal cursore.
 *
 * Oltre a togliere la riga (e le sue righe di continuazione) bisogna
 * RINUMERARE quelle che seguono: l'identita' di una riga e' il suo navpath, che
 * e' POSIZIONALE (`S1-11.<pos>`, vedi LayoutManager.startTableRowJSON). Il
 * cursore lato server ha gia' scalato le posizioni, quindi senza rinumerazione
 * il primo clic su una riga successiva aprirebbe - o cancellerebbe - il record
 * sbagliato. Stessa cosa per il `pos` della cella selettore: e' il ripiego con
 * cui si compone il percorso ed e' la chiave con cui si innesta un `rowUpdate`.
 *
 * Resta indietro il conteggio dei record nella toolbar: quello e' testo
 * renderizzato dal server ("pag: n di N ... N righe.") e si riallinea alla
 * prima richiesta successiva.
 */
function removeListRow(ui: UITree, path: string): UITree {
  const rows = ui.rows;
  if (!Array.isArray(rows) || rows.length === 0) return ui;
  const pathOf = (r: UIRow): string | undefined => {
    const p = r.props?.path;
    return typeof p === 'string' ? p : undefined;
  };
  // Riga di continuazione (stessa regola di ListRenderer, continuationRow.ts):
  // e' la prosecuzione del record che la precede, quindi se ne va con lui.
  const isContinuation = continuationTest(rows);
  const start = rows.findIndex((r) => pathOf(r) === path);
  if (start < 0) return ui;
  let end = start + 1;
  while (end < rows.length && isContinuation(rows[end])) end++;

  const m = /^(.*\.)(\d+)$/.exec(path);
  const prefix = m ? m[1] : null;
  const removedPos = m ? Number(m[2]) : null;
  const shift = (r: UIRow): UIRow => {
    if (prefix == null || removedPos == null) return r;
    let next = r;
    const p = pathOf(r);
    if (p && p.startsWith(prefix)) {
      const n = Number(p.slice(prefix.length));
      if (Number.isInteger(n) && n > removedPos) next = { ...r, props: { ...r.props, path: `${prefix}${n - 1}` } };
    }
    const cells = next.cells.map((c) => {
      const pos = (c as unknown as { pos?: number }).pos;
      return typeof pos === 'number' && pos > removedPos ? { ...c, pos: pos - 1 } : c;
    });
    if (cells.some((c, i) => c !== next.cells[i])) next = { ...next, cells };
    return next;
  };

  const newRows = [...rows.slice(0, start), ...rows.slice(end).map(shift)];
  const paging = ui.paging
    ? { ...ui.paging, totalRows: Math.max(0, ui.paging.totalRows - 1) }
    : ui.paging;
  return { ...ui, rows: newRows, paging };
}

/**
 * Apply a `detailPageOnly` slim pagination update. Walks the cached detail-form
 * tree, finds the embedded one-to-many grid whose child view-state `path`
 * matches, and swaps only its page of rows + paging state — every other branch
 * keeps referential identity so React re-renders just that grid, not the form.
 */
function applyDetailPage(
  ui: UITree,
  path: string,
  rows: UIRow[],
  paging: UITree['paging'],
  totals?: UITree['totals'],
): UITree {
  let changed = false;
  // Embedded detail grid rows travel under the `rows` key, which collides with
  // UIControl.rows (textarea row count, typed number) and UICell.rows — read it
  // structurally and only treat it as a row array when it actually is one.
  const getRows = (o: object): UIRow[] | undefined => {
    const r = (o as { rows?: unknown }).rows;
    return Array.isArray(r) ? (r as UIRow[]) : undefined;
  };
  const visitControl = (ctl: UIControl): UIControl => {
    // Mirror the client's own ui.path resolution (ViewRenderer, detailView case):
    // header.path || footer.path || control.path — the embedded list's path lives
    // in whichever of these the server emitted (header only when a titled header
    // is shown, footer only when an Add button is present, else on the control).
    const ctlPath = (ctl.header as { path?: string } | undefined)?.path
      ?? (ctl.footer as { path?: string } | undefined)?.path
      ?? (ctl.path as string | undefined);
    const ctlRows = getRows(ctl);
    if (ctlPath === path && (ctlRows || ctl.contentRows)) {
      changed = true;
      const oldHeader = (ctl.header ?? {}) as Record<string, unknown>;
      const base = {
        ...ctl,
        paging,
        header: { ...oldHeader, position: paging?.position, recordCount: paging?.totalRows },
        // Somma e Media della griglia (SXADV-5490) viaggiano con la sua pagina.
        ...(totals !== undefined ? { totals } : {}),
      };
      // The embedded grid's rows live under `rows` or `contentRows` depending on
      // the render path; replace whichever this control uses.
      return (ctlRows ? { ...base, rows } : { ...base, contentRows: rows }) as unknown as UIControl;
    }
    let next = ctl;
    if (ctlRows) {
      const r = ctlRows.map(visitRow);
      if (r.some((nr, i) => nr !== ctlRows[i])) next = { ...next, rows: r } as unknown as UIControl;
    }
    if (ctl.contentRows) {
      const r = ctl.contentRows.map(visitRow);
      if (r.some((nr, i) => nr !== ctl.contentRows![i])) next = { ...next, contentRows: r };
    }
    return next;
  };
  const visitRow = (row: UIRow): UIRow => {
    let rowChanged = false;
    const newCells = row.cells.map((cell) => {
      let newCell = cell;
      if (cell.control) {
        const newCtl = visitControl(cell.control);
        if (newCtl !== cell.control) { rowChanged = true; newCell = { ...newCell, control: newCtl }; }
      }
      const cellRows = getRows(cell);
      if (cellRows) {
        const r = cellRows.map(visitRow);
        if (r.some((nr, i) => nr !== cellRows[i])) { rowChanged = true; newCell = { ...newCell, rows: r }; }
      }
      return newCell;
    });
    return rowChanged ? { ...row, cells: newCells } : row;
  };
  const newRows = ui.rows.map(visitRow);
  if (!changed) return ui;
  return { ...ui, rows: newRows };
}

/** Etichetta di una voce di menu dal suo id (ricorsiva sull'albero). Fuori dal
 *  componente: non usa niente dello stato, e dentro sarebbe una funzione nuova
 *  a ogni render — quindi o falsa le dipendenze dei callback che la usano o li
 *  fa ricreare per nulla. */
function findMenuLabel(items: MenuItem[], id: string): string | undefined {
  for (const item of items) {
    if (item.id === id) return item.description;
    if (item.children) {
      const found = findMenuLabel(item.children, id);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

function collectOpenKeys(items: MenuItem[]): string[] {
  const keys: string[] = [];
  for (const item of items) {
    if (item.children && item.children.length > 0) {
      keys.push(item.id);
      keys.push(...collectOpenKeys(item.children));
    }
  }
  return keys;
}

// Fixed-width header labels so the Azienda/Sede selectors line up vertically
// regardless of label text width.
const hdrLabelStyle: React.CSSProperties = { color: '#fff', whiteSpace: 'nowrap', display: 'inline-block', width: 60, flexShrink: 0 };
// Azienda e Sede hanno la stessa larghezza, cosi' restano incolonnate.
const hdrSelectStyle: React.CSSProperties = { width: 400, minWidth: 0, flex: '0 1 auto' };

let tabCounter = 1;

// La scheda fissa «Home» (SXADV-62): sta in testa alla barra delle schede, non e' una
// Session (niente sid, niente TabState) e non conta nel limite delle sessioni.
const HOME_KEY = 'home';
/** Quanto si aspetta che la dashboard riarrivi, per rimettere la posizione (SXADV-6124). */
const HOME_SCROLL_MAX_MS = 8000;

// Un ingresso chiesto mentre si guarda la Home (voce di menu, Naviga, clic su una riga,
// avviso). Si esegue nella scheda di lavoro, dopo averla resa
// attiva: per questo e' un descrittore e non una funzione, perche' deve girare con i
// gestori del disegno successivo, quando la scheda attiva e' gia' quella giusta.
interface DaWidget {
  idWidget: number;
  titolo: string;
  /** La riga del widget da cui si e' aperto il record, da evidenziare al ritorno (SXADV-6289.4b). */
  chiave?: string;
}

type IngressoDallaHome =
  | { tipo: 'menu'; menuId: string; label: string }
  | { tipo: 'funzione'; label: string; action: string; params?: Record<string, string>; daWidget?: DaWidget }
  | { tipo: 'azione'; action: string };

const defaultTab: TabState = {
  key: 'tab_1',
  label: 'Sessione 1',
  sid: 'S1',
  formValues: {},
  formCaptions: {},
};

// Lazy-load CDMS tree component (separate chunk, downloaded on demand)
const CdmsTree = React.lazy(() => import('./CdmsTree'));

const Shell: React.FC<ShellProps> = ({ menuItems, initialPanels, sessionLimit = 0, loginInfo, onLogout, onReloadMenu }) => {
  // Messaggi, avvisi e domande all'utente: una regola sola per tipo, quella del
  // legacy (hooks/feedback.tsx, SXADV-5814).
  const feedback = useFeedback();
  const [collapsed, setCollapsed] = useState(false);
  // Modalità immersiva: letta anche dalle misure più in basso (la banda del
  // copyright), quindi dichiarata qui in alto. Gli attuatori stanno più sotto,
  // accanto agli altri comandi della app bar.
  const { immersive, setImmersive } = useUiMode();
  // User-adjustable expanded sidebar width (SXADV-5454.0.a) — matches the classic
  // client's draggable navigation column. Clamped to a sane range; ignored while
  // collapsed (fixed 80px). Drag handle lives on the sidebar's right edge.
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const startSidebarResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: MouseEvent) => {
      setSidebarWidth(Math.min(560, Math.max(180, startW + (ev.clientX - startX))));
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
  }, [sidebarWidth]);
  const [tabs, setTabs] = useState<TabState[]>([defaultTab]);
  // Mirror of `tabs` for callbacks that must not re-create on every tab change
  // (processResponseInner) but still need the tab's sid.
  const tabsRef = useRef<TabState[]>([defaultTab]);
  tabsRef.current = tabs;
  // Si entra sulla Home (SXADV-62); dopo un F5 il ripristino delle schede porta
  // invece sulla prima sessione ricostruita.
  const [activeTab, setActiveTabState] = useState<string>(HOME_KEY);
  const isHome = activeTab === HOME_KEY;
  // Per chi gira fuori dal render (la risposta di una richiesta): una pagina
  // nuova prende il fuoco solo se e' della scheda che si sta guardando.
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const tabContentRef = useRef<HTMLDivElement | null>(null);
  // Lo scorrimento delle schede lasciate, con la vista su cui e' stato preso
  // (SXADV-6008): si disegna solo la scheda in primo piano, e tornando le aree
  // scorrevoli rinascerebbero in cima. Lo si fotografa QUI, all'unico punto da
  // cui cambia la scheda, finche' il DOM e' ancora quello della scheda lasciata.
  const scrollByTabRef = useRef<Record<string, { ui: UITree; snap: ScrollSnapshot }>>({});
  // SXADV-5999.3: il widget da portare in vista alla prossima apertura della Home.
  // Lo arma solo «Torna al widget» (tornaAlWidget, dopo il cambio di scheda); ogni
  // altro cambio di scheda lo disarma — casetta, scheda «Home» della barra, cambio
  // azienda — cosi' il ritorno non si ripete da solo.
  const [mostraWidget, setMostraWidget] = useState<number | null>(null);
  // SXADV-6289.4b: con mostraWidget, la riga da cui si era aperto il record.
  const [rigaWidget, setRigaWidget] = useState<string | null>(null);
  const homeScrollRef = useRef(0);
  const homeRipristinoRef = useRef(false);
  const setActiveTab = useCallback((key: string) => {
    setMostraWidget(null);
    setRigaWidget(null);
    const leaving = activeTabRef.current;
    const root = tabContentRef.current;
    const ui = tabsRef.current.find((t) => t.key === leaving)?.ui;
    if (key !== leaving && leaving !== HOME_KEY && root && ui) {
      scrollByTabRef.current[leaving] = { ui, snap: snapshotScroll(root) };
    }
    // SXADV-6124: anche la Home ricorda dove si era arrivati fra i widget.
    // Uscendo a meta' ripristino la pagina e' ancora corta: vale quella ricordata.
    if (key !== leaving && leaving === HOME_KEY && root && !homeRipristinoRef.current)
      homeScrollRef.current = root.scrollTop;
    setActiveTabState(key);
  }, []);
  const [menuFilter, setMenuFilter] = useState('');
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>('menu');
  const [bannersModalOpen, setBannersModalOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [impersonateOpen, setImpersonateOpen] = useState(false);
  const [requestActive, setRequestActive] = useState(false);
  // Nuovo / Salva+ di riga dall'invio finche' il pannello non e' sul rigo
  // nuovo: il pannello intanto non si tocca (MD-NUOVO-IN-VOLO, addWait.ts).
  const [addWait, dispatchAddWait] = useReducer(addWaitReducer, null);
  const addWaitSeqRef = useRef(0);
  // Nuovo diventato un job: la risposta vera la porta il polling.
  const asyncAddWaitRef = useRef<{ tabKey: string; token: number } | null>(null);
  // La risposta e' arrivata: se il pannello non passa al rigo nuovo (la
  // risposta ha portato altrove) l'attesa la chiude il tetto.
  const answerAddWait = useCallback((token: number, resp: ServerResponse, tabKey: string) => {
    if (respondsLater(resp)) {
      asyncAddWaitRef.current = { tabKey, token };
      return;
    }
    dispatchAddWait({ type: 'response', token, errors: resp.errors });
    setTimeout(() => dispatchAddWait({ type: 'expire', token }), ADD_WAIT_MAX_MS);
  }, []);
  const formValuesRef = useRef<Record<string, Record<string, string | string[]>>>({ tab_1: defaultTab.formValues });
  // Monotonic counter behind TabState.dataVersion / DataVersionContext. Bumped
  // once per response that re-renders a tab's form data; controls only compare
  // it for change, so one counter shared by all tabs is enough.
  const dataVersionRef = useRef(0);
  // Breadcrumb-back is resolved client-side (SXADV-5659). The server never
  // re-emits the trail on the DATA-only response a BackTo produces, and it
  // doesn't need to: a successful BackTo onto crumb #i leaves exactly the
  // crumbs before it. Armed on click with the already-truncated HTML, consumed
  // by processResponseInner once the navigation is known to have gone through.
  const pendingBreadcrumbsRef = useRef<{ tabKey: string; html: string } | null>(null);
  // Riga da togliere dalla griglia quando la risposta conferma la cancellazione
  // (parametro `_removeRow`, armato da handleAction). Il server risponde con il
  // patch della sola riga corrente e non ha modo di dire "questa riga non c'e'
  // piu'": la toglie il client, vedi removeListRow.
  const pendingRowRemovalRef = useRef<{ tabKey: string; path: string } | null>(null);
  // L'azione rimasta in attesa dietro il Post di svuotamento della riga
  // (rowFlush.ts) quando quel Post fa una domanda: la risposta rigioca il Post,
  // e solo se il rigioco va a buon fine riparte l'azione. Per id del Post
  // (parametro `_flushThen`), cosi' nessun altro rigioco la fa partire; un
  // Annulla sulla stessa scheda la butta (revisione 6255).
  type FlushThen = { tabKey: string; action: string; params: Record<string, string> };
  const flushThenRef = useRef(new Map<string, FlushThen>());
  const flushSeqRef = useRef(0);
  // L'azione da far ripartire, presa dall'effetto al disegno successivo: con i
  // gestori di quel disegno la scheda non risulta piu' in caricamento (il
  // rigioco l'aveva messa cosi'), e un timer partiva a volte prima.
  const flushResumeRef = useRef<FlushThen | null>(null);
  const [flushResumeNonce, setFlushResumeNonce] = useState(0);
  // Bumped on every fresh menu payload to remount the sidebar Menu. The inline
  // Menu keeps its expanded submenus in internal state, so without a remount a
  // reload (Azienda/Sede change, manual reload) would inherit the previously
  // open branches. Remounting brings it back collapsed; an active text filter
  // still re-expands to the matches via the controlled openKeys below, and
  // filteredMenu re-derives from the new menuItems so the filter re-applies.
  // (SXADV-5542)
  const [menuNonce, setMenuNonce] = useState(0);
  // True while an Azienda/Sede change is in flight (post + menu reload). Drives
  // the busy indicator on the header selects — the reload takes a few seconds
  // and the switch would otherwise look unresponsive. (SXADV-5542)
  const [contextChanging, setContextChanging] = useState(false);

  // Reflect any in-flight controller request as a thin top progress bar.
  useEffect(() => api.subscribeInFlight((count) => setRequestActive(count > 0)), []);

  useEffect(() => { setMenuNonce((n) => n + 1); }, [menuItems]);
  // Icona della scheda col marchio del prodotto (SXADV-6115): il prodotto si sa
  // solo dopo l'accesso, e al logout torna l'icona della pagina.
  useEffect(() => applyBrandFavicon(loginInfo.brand), [loginInfo.brand]);

  // Col menu compresso il filtro non vale: vedi effectiveMenuFilter.
  const activeMenuFilter = effectiveMenuFilter(menuFilter, collapsed);
  const filteredMenu = activeMenuFilter ? filterMenuTree(menuItems, activeMenuFilter) : menuItems;
  const menuOpenKeys = activeMenuFilter ? collectOpenKeys(filteredMenu) : undefined;

  const getActiveTabState = useCallback((): TabState | undefined => {
    return tabs.find((t) => t.key === activeTab);
  }, [tabs, activeTab]);

  const updateTabState = useCallback(
    (tabKey: string, update: Partial<TabState>) => {
      setTabs((prev) =>
        prev.map((t) => (t.key === tabKey ? { ...t, ...update } : t))
      );
    },
    []
  );

  // Clic su una voce di menu: la scheda prende subito titolo e voce nuovi,
  // prima di sapere se la navigazione avverra'. Se il server chiede conferma
  // ("modifiche non salvate") e l'utente annulla, o la richiesta fallisce, si
  // resta sulla videata di prima e titolo e voce evidenziata tornano quelli di
  // prima del clic: restava il titolo della voce cliccata sopra la vecchia
  // videata (trovato provando SXADV-5952). Armato da handleMenuClick, consumato
  // dalla risposta che non e' piu' una domanda (processResponseInner).
  // Uno per scheda: un clic di menu su un'altra scheda non deve sovrascriverlo,
  // ne' l'Annulla di una domanda di un'altra scheda consumarlo.
  const pendingMenuUndoRef = useRef<Map<string, {
    tabKey: string;
    label: string;
    menuId?: string;
    functionAction?: string;
    daWidget?: DaWidget;
  }>>(new Map());
  const undoMenuChange = useCallback((tabKey: string | undefined) => {
    if (tabKey === undefined) return;
    const u = pendingMenuUndoRef.current.get(tabKey);
    if (!u) return;
    pendingMenuUndoRef.current.delete(tabKey);
    updateTabState(u.tabKey, {
      label: u.label, menuId: u.menuId, functionAction: u.functionAction, daWidget: u.daWidget, loading: false, progressPct: undefined,
    });
  }, [updateTabState]);

  // Append a session tab (own sid, own form values) and make it active.
  // Returns it synchronously so the caller can fire a request on it without
  // waiting for the state update — `tabs` is still the pre-append array here.
  const addTab = useCallback((label?: string, area: SidebarMode = 'menu'): TabState => {
    tabCounter++;
    const key = `tab_${tabCounter}`;
    const fv: Record<string, string | string[]> = {};
    formValuesRef.current[key] = fv;
    const tab: TabState = { key, label: label || `Sessione ${tabCounter}`, sid: sidDiArea(area, tabCounter), formValues: fv, formCaptions: {} };
    if (area === 'cdms') ricordaSidDocumentale(tab.sid);
    setTabs((prev) => [...prev, tab]);
    setActiveTab(key);
    return tab;
  }, [setActiveTab]);

  // La scheda di lavoro: l'ultima scheda di sessione su cui si e' stati. Chi apre
  // qualcosa dalla Home lo apre li', come farebbe un clic sul menu da quella scheda.
  const workTabRef = useRef<string>('tab_1');
  useEffect(() => {
    // Solo del gestionale: e' li' che la Home manda chi apre qualcosa (SXADV-5789).
    if (activeTab !== HOME_KEY && tabs.some((t) => t.key === activeTab && !isSchedaDocumentale(t))) workTabRef.current = activeTab;
  }, [activeTab, tabs]);
  const getWorkTab = useCallback(
    (): TabState | undefined => tabsRef.current.find((t) => t.key === workTabRef.current) ?? schedeDiArea(tabsRef.current, 'menu')[0],
    [],
  );

  // Un ingresso chiesto dalla Home: si passa alla scheda di lavoro e lo si esegue al
  // disegno successivo (l'effetto e' piu' in basso, dopo i gestori che chiama).
  const ingressoRef = useRef<{ ingresso: IngressoDallaHome; chiave: string } | null>(null);
  const [ingressoNonce, setIngressoNonce] = useState(0);
  // La scheda di lavoro puo' ricevere un ingresso dalla Home? Se sta ancora lavorando
  // (un job, un report), stando sulla Home non lo si vede e il clic sembrerebbe morto:
  // si porta l'utente li', dove c'e' la barra di avanzamento, e glielo si dice. La
  // dashboard lo chiede PRIMA dei suoi controlli sul server (PreparaNaviga,
  // ApriRecord), che altrimenti partirebbero per niente.
  const schedaDiLavoroLibera = useCallback((): boolean => {
    if (activeTabRef.current !== HOME_KEY) return true;
    const tab = getWorkTab();
    if (!tab) return false;
    if (!tab.loading) return true;
    setActiveTab(tab.key);
    feedback.info(`"${tab.label}" sta ancora lavorando: quando ha finito, riprova.`);
    return false;
  }, [getWorkTab, feedback, setActiveTab]);
  // Dopo setActiveTab, che disarma: i due aggiornamenti vanno nello stesso disegno.
  const tornaAlWidget = useCallback((idWidget: number, chiave?: string) => {
    setActiveTab(HOME_KEY);
    setMostraWidget(idWidget);
    setRigaWidget(chiave ?? null);
  }, [setActiveTab]);
  // Dove si rientra passando da un'area all'altra (SXADV-5789.4). Il gestionale
  // puo' essere sulla Home, il documentale no.
  const ultimaSchedaRef = useRef<Record<SidebarMode, string | null>>({ menu: null, cdms: null });
  // Un ingresso del gestionale chiesto stando nel documentale (avviso, banner): non
  // deve finire in una scheda del documentale. Stesso meccanismo della Home.
  const entraDalDocumentale = useCallback((ingresso: IngressoDallaHome) => {
    const tab = getWorkTab();
    if (!tab) return;
    ultimaSchedaRef.current.cdms = activeTabRef.current;
    setSidebarMode('menu');
    if (tab.loading) {
      // Come dalla Home: l'ingresso non partirebbe, lo si dice invece di perderlo.
      setActiveTab(tab.key);
      feedback.info(`"${tab.label}" sta ancora lavorando: quando ha finito, riprova.`);
      return;
    }
    if (tab.restorePending) updateTabState(tab.key, { restorePending: false });
    ingressoRef.current = { ingresso, chiave: tab.key };
    setActiveTab(tab.key);
    setIngressoNonce((n) => n + 1);
  }, [getWorkTab, updateTabState, setActiveTab, feedback]);
  const schedaInUso = (t: TabState) => !!(t.ui || t.menuId || t.functionAction || t.restorePending);
  const puoAggiungereScheda = useCallback((): boolean => {
    // Come atSessionLimit nel gestionale: le schede del documentale non contano (SXADV-5789).
    if (sessionLimit <= 0 || schedeDiArea(tabsRef.current, 'menu').length < sessionLimit) return true;
    feedback.warning(`Non si possono tenere aperte piu' di ${sessionLimit} sessioni: chiuderne una per aprirne un'altra.`);
    return false;
  }, [sessionLimit, feedback]);
  // SXADV-6125: la lista completa va in una scheda nuova se quella di lavoro e' in uso:
  // che stia lavorando non la ferma, la ferma solo il limite delle sessioni.
  const puoNavigare = useCallback((): boolean => {
    const tab = activeTabRef.current === HOME_KEY ? getWorkTab() : undefined;
    return tab && schedaInUso(tab) ? puoAggiungereScheda() : schedaDiLavoroLibera();
  }, [getWorkTab, puoAggiungereScheda, schedaDiLavoroLibera]);
  const entraDallaHome = useCallback((ingresso: IngressoDallaHome, nuovaScheda = false): boolean => {
    if (activeTabRef.current !== HOME_KEY) return false;
    const tab = getWorkTab();
    // SXADV-6125: chi lo chiede non sovrascrive una sessione gia' in uso, ne apre una.
    if (nuovaScheda && tab && schedaInUso(tab)) {
      if (!puoAggiungereScheda()) return false;
      const nuova = addTab('label' in ingresso ? ingresso.label : undefined);
      ingressoRef.current = { ingresso, chiave: nuova.key };
      setIngressoNonce((n) => n + 1);
      return true;
    }
    if (!tab || !schedaDiLavoroLibera()) return false;
    // L'ingresso sostituisce la videata: una scheda ricostruita dopo un F5 e mai
    // aperta non deve piu' ridisegnare quella vecchia quando ci si torna.
    if (tab.restorePending) updateTabState(tab.key, { restorePending: false });
    ingressoRef.current = { ingresso, chiave: tab.key };
    setActiveTab(tab.key);
    setIngressoNonce((n) => n + 1);
    return true;
  }, [getWorkTab, addTab, puoAggiungereScheda, schedaDiLavoroLibera, updateTabState, setActiveTab]);

  const handleErrors = useCallback((errors: ErrorItem[], replay?: ConfirmReplay, tabKey?: string) => {
    feedback.showServerMessages(errors, {
      // Refusing the prompt aborts the guarded action, so a breadcrumb-back
      // waiting on this answer never happens — un-arm it (SXADV-5659).
      // Stessa cosa per la riga da togliere: la cancellazione rifiutata
      // non avviene, e la riga deve restare in griglia.
      onCancel: () => {
        pendingBreadcrumbsRef.current = null;
        pendingRowRemovalRef.current = null;
        // Domanda rifiutata sul Post della riga: l'azione che aspettava non parte.
        for (const [id, t] of flushThenRef.current) if (t.tabKey === tabKey) flushThenRef.current.delete(id);
        undoMenuChange(tabKey);
        // La domanda rifiutata ferma anche l'uscita verso il dettaglio: il
        // ritorno armato da chi l'ha chiesta non arrivera' (SXADV-5927).
        const sid = tabsRef.current.find((t) => t.key === tabKey)?.sid;
        if (sid) settleReturns(sid);
      },
      onAnswer: (prompt, answer) => {
        if (!prompt.mnemonic) return;
        // Answer token per CORE's message grammar (Session.addConfirmation):
        // plain confirmations are matched on "<mnemonic>,"; yes/no/cancel
        // prompts expect "<mnemonic>:S," or "<mnemonic>:N,". The trailing
        // comma is required.
        const token = prompt.type === 'YESNOCANCEL'
          ? `${prompt.mnemonic}:${answer === 'yes' ? 'S' : 'N'},`
          : `${prompt.mnemonic},`;
        if (replay) {
          // Re-run the request that raised the prompt so its guarded
          // action (menu change, save, …) actually proceeds.
          replay(token);
        } else {
          // No replay context (e.g. a dialog-driven action) — fall back to
          // re-posting on the active tab so the prompt isn't a dead end.
          // Dalla Home (che non e' una sessione) si risponde sulla scheda di lavoro.
          const tab = getActiveTabState() ?? getWorkTab();
          // Senza riga: il digitato del pannello non parte (panelFieldScope.ts).
          if (tab) api.postAction('Post', { messages: token }, scopePanelValues(tab.formValues, panelFieldRowsRef.current[tab.key] ?? new Map(), null).values, tab.sid);
        }
      },
    });
  }, [getActiveTabState, getWorkTab, feedback, undoMenuChange]);

  // Changing Azienda/Sede di accesso wipes the whole server session pool
  // (CambioAziendaCommand: clearSession + sessions.clear()). The legacy client
  // mirrored that by tearing down every open tab and landing on the home page
  // (ui.js showMenu, lines 2606-2647). Reproduce it here: collapse the tab area
  // back to a single fresh session tab so no stale document/session survives,
  // and the Home tab is shown again. (SXADV-5542, SXADV-62)
  const resetToHome = useCallback(() => {
    tabCounter = 1;
    formValuesRef.current = { tab_1: {} };
    // Le chiavi tab_N ripartono da tab_1: niente digitato ereditato.
    pendingByTabRef.current = {};
    chiusuraInVerificaRef.current.clear();
    setTabs([{ key: 'tab_1', label: 'Sessione 1', sid: 'S1', formValues: {}, formCaptions: {} }]);
    // Dopo il cambio si torna sulla Home, che si rilegge per il contesto nuovo.
    workTabRef.current = 'tab_1';
    // Le schede del documentale se ne vanno con le altre: si riparte dal gestionale,
    // e l'albero si rilegge per l'azienda nuova al prossimo ingresso (SXADV-5789).
    setSidebarMode('menu');
    ultimaSchedaRef.current = { menu: null, cdms: null };
    prendiSidOrfani(); // il cambio ha gia' svuotato le Session sul server
    setActiveTab(HOME_KEY);
    // Dopo setActiveTab, che fotografa la scheda lasciata: le chiavi tab_N
    // ripartono e nessuna fotografia del contesto vecchio deve restare.
    scrollByTabRef.current = {};
    homeScrollRef.current = 0;
  }, [setActiveTab]);

  const changeContext = useCallback(
    async (action: 'CambioAzienda' | 'CambioSede', value: string) => {
      // Busy clue for the multi-second switch: a full-screen Spin overlay
      // (rendered in-tree below, so it inherits the ConfigProvider theme —
      // unlike the detached static `message`, which renders invisibly under the
      // CSS-variable theme). Mirrors the legacy MessageBox.wait modal.
      setContextChanging(true);
      try {
        const resp = await api.postAction2(action, { navpath: value });
        // A dirty in-flight session makes the server reject the change
        // (SAVE_BEFORE_NEW_ERR) without touching anything. Surface the message and
        // leave the tabs alone; the header Select reverts on its own because it is
        // bound to the unchanged loginInfo. (legacy ui.js 3168-3172)
        if (resp?.errors && resp.errors.length > 0) {
          handleErrors(resp.errors);
          if (resp.errors.some((e) => e.type === 'ERROR')) return;
        }
        resetToHome();
        // Await the reload — it is the slow part — so the busy clue stays up
        // until the fresh menu/home is actually in place.
        await onReloadMenu();
      } finally {
        setContextChanging(false);
      }
    },
    [handleErrors, resetToHome, onReloadMenu]
  );

  const handleAziendaChange = useCallback(
    (value: string) => {
      if (value === loginInfo.customerKey) return;
      void changeContext('CambioAzienda', value);
    },
    [changeContext, loginInfo.customerKey]
  );

  const handleSedeChange = useCallback(
    (value: string) => {
      if (value === loginInfo.sede) return;
      void changeContext('CambioSede', value);
    },
    [changeContext, loginInfo.sede]
  );

  // Handle grid column value changes (array of values for all rows in a column)
  const handleGridChange = useCallback(
    (name: string, values: string[]) => {
      const tab = getActiveTabState();
      if (!tab) return;
      tab.formValues[name] = values;
      formValuesRef.current[tab.key] = tab.formValues;
    },
    [getActiveTabState]
  );

  const processResponseInnerRef = useRef<(tabKey: string, resp: ServerResponse, replay?: ConfirmReplay) => void>(() => {});

  // `showPct`: il job ha dichiarato all'avvio (uiData.showProgress e
  // uiData.progress) di gestire la percentuale. Solo allora la si mostra, come
  // il legacy (ui.js handleErrors: Ext.MessageBox.progress, altrimenti
  // Ext.MessageBox.wait senza numero). Un comando che non la gestisce lascia
  // il progress della Session a 0 per tutta l'attesa — il Bilancio per minuti —
  // e uno 0% fermo sembra un blocco (SXADV-6309).
  //
  // `replay`: la richiesta che ha avviato il job. Se il job finisce con una
  // domanda (CONFIRMATION), OK la rigioca con la risposta, come il legacy
  // (ui.js: origOptions); senza, la risposta finiva su un Post qualunque e
  // l'azione non ripartiva (SXADV-6349).
  // Le schede che stanno seguendo un lavoro (polling di JSONProgress in corso).
  const jobTabsRef = useRef<Set<string>>(new Set());
  const pollProgress = useCallback(
    async (tabKey: string, sid: string, showPct: boolean, replay?: ConfirmReplay) => {
      jobTabsRef.current.add(tabKey);
      let delay = 500;
      const poll = async (): Promise<void> => {
        const resp = await api.checkProgress(sid);
        const progress = (resp as Record<string, unknown>).progress as number | undefined;
        // Update progress percentage for the loading indicator
        if (showPct && progress != null && progress >= 0 && progress < 100) {
          updateTabState(tabKey, { progressPct: progress });
        }
        // Il job e' finito quando la risposta porta il risultato (pagina
        // rifatta, errori, domande) o non dice piu' trackAsynchJob. Finche' il
        // job e' vivo JSONProgress manda SOLO {progress, trackAsynchJob}, piu'
        // millisToRestart se e' previsto un riavvio (CORE, JSONProgressCommand;
        // regola in jobPolling.ts). progress -1 o 100 li' vuol dire "l'azione si e'
        // chiusa, il thread sta ancora rendendo la pagina". Fermarsi li' perdeva
        // il risultato, e con esso la domanda di Contabilizza documenti in
        // Fatt. massiva (SXADV-6349).
        if (!isJobStillRunning(resp)) {
          jobTabsRef.current.delete(tabKey);
          updateTabState(tabKey, { loading: false, progressPct: undefined });
          processResponseInnerRef.current(tabKey, resp, replay);
          const add = asyncAddWaitRef.current;
          if (add && add.tabKey === tabKey) {
            asyncAddWaitRef.current = null;
            answerAddWait(add.token, resp, tabKey);
          }
          return;
        }
        // Still running — poll again with exponential backoff (max 5s)
        delay = Math.min(delay * 2, 5000);
        await new Promise((resolve) => setTimeout(resolve, delay));
        return poll();
      };
      api.beginTrackedJob();
      try {
        await poll();
      } catch (e) {
        // Il job non arriva a una risposta: il ripristino armato per lui non
        // deve passare alla prossima. Ne' l'attesa di un Nuovo, ne' il clic di
        // menu che l'ha lanciato (un Annulla molto dopo lo farebbe tornare).
        discardPendingFocus();
        pendingMenuUndoRef.current.delete(tabKey);
        // Ne' un ritorno sul rigo armato su questa pagina (SXADV-5927).
        settleReturns(sid);
        const add = asyncAddWaitRef.current;
        if (add && add.tabKey === tabKey) {
          asyncAddWaitRef.current = null;
          dispatchAddWait({ type: 'failure', token: add.token });
        }
        throw e;
      } finally {
        jobTabsRef.current.delete(tabKey);
        api.endTrackedJob();
        updateTabState(tabKey, { jobWait: undefined });
      }
    },
    [updateTabState, answerAddWait]
  );

  const processResponseInner = useCallback(
    (tabKey: string, resp: ServerResponse, replay?: ConfirmReplay) => {
      // Il ripristino del fuoco armato da un campo con reload appartiene a
      // QUESTA risposta: lo si consuma subito, prima delle uscite anticipate
      // qui sotto (sessione scaduta, redirect). Lasciato armato lo prendeva la
      // risposta dopo — anche una pagina nuova aperta dal menu, che rimetteva
      // il fuoco sul campo di prima invece di portarlo nella maschera
      // (SXADV-5803). Il fuoco si legge adesso, all'arrivo della risposta
      // (useControlChange arma solo il ripiego), e lo si ridà dopo il ridisegno.
      const pendingFocus = consumePendingFocus();
      const r = resp as Record<string, unknown>;
      if (r.notLoggedIn) {
        updateTabState(tabKey, { loading: false, progressPct: undefined });
        undoMenuChange(tabKey);
        feedback.error('Sessione scaduta. Effettuare nuovamente il login.');
        return;
      }
      if (r.noSession) {
        updateTabState(tabKey, { loading: false, progressPct: undefined });
        undoMenuChange(tabKey);
        feedback.error('Sessione non valida. Riprovare.');
        return;
      }
      if (resp.errors && resp.errors.length > 0) {
        handleErrors(resp.errors, replay, tabKey);
      }
      if (resp.redirect) {
        window.location.href = resp.redirect;
        return;
      }
      // This is the terminal handler for a completed (non-async) response —
      // always drop the loading overlay that handleMenuClick/handleAction/
      // replay raised, so a menu click can't leave the tab spinning (or the
      // HomePanel showing behind a dialog) — SXADV-5470.0.
      // Tranne mentre la scheda segue un lavoro: una risposta arrivata nel
      // frattempo (il rifiuto JOB_IN_CORSO di un secondo clic) non e' la fine del
      // lavoro, e togliere il velo lasciava premere altro mentre gira (SXADV-6346).
      const update: Partial<TabState> = jobTabsRef.current.has(tabKey) ? {} : { loading: false, progressPct: undefined };
      // Resolve a pending breadcrumb-back (armed by the crumb's onClick).
      // BackTo can refuse to move — dirty transaction, stale viewstate id —
      // and then the server re-renders the CURRENT view, so the trail must
      // stay as it is. A confirmation prompt is not an outcome yet: the
      // answer replays the same request, so keep the arming for that response.
      let backTrail: string | undefined;
      // Tree+detail routing. While a tree view holds the tab, its OWN detail
      // view travels into TreeRenderer's right pane instead of replacing the
      // tab (the merge itself happens at the end of this function, once the
      // per-record flags have been applied to the detail). Anything else that
      // lands in the tab — another view from the menu, a link action, a back —
      // replaces the tree as usual (SXADV-5650).
      const existingUi = tabs.find((t) => t.key === tabKey)?.ui;
      const treeUi = treeHoldingTab(existingUi);
      const pendingBack = pendingBreadcrumbsRef.current;
      if (pendingBack && pendingBack.tabKey === tabKey) {
        const errs = resp.errors ?? [];
        if (!errs.some((e) => e.type === 'CONFIRMATION' || e.type === 'YESNOCANCEL')) {
          pendingBreadcrumbsRef.current = null;
          if (!errs.some((e) => e.type === 'ERROR')) backTrail = pendingBack.html;
        }
      }
      // Ritorni sul rigo armati uscendo verso un dettaglio (SXADV-5927): la
      // pagina e' cambiata se e' cambiata la briciola (ogni navigazione la
      // allunga o la accorcia, un ricaricamento la lascia o non la manda).
      // Una risposta finale che resta sulla pagina - Nuovo o Salva+ respinto,
      // un ">" che non naviga - chiude i ritorni armati su questa pagina; una
      // domanda non e' ancora un esito, e con un'altra richiesta in volo la
      // risposta puo' non essere quella di chi ha armato.
      {
        const asks = (resp.errors ?? []).some((e) => e.type === 'CONFIRMATION' || e.type === 'YESNOCANCEL');
        const sid = tabs.find((t) => t.key === tabKey)?.sid;
        if (sid && !asks) {
          const trail = backTrail ?? resp.breadcrumbs ?? resp.ui?.breadcrumbs;
          if (trail !== undefined && trail !== existingUi?.breadcrumbs) notePageChange(sid);
          else if (!api.isSidBusy(sid)) settleReturns(sid);
        }
      }
      // Clic di menu in sospeso (pendingMenuUndoRef): una domanda non e' ancora
      // un esito. Una risposta senza videata e con un errore vuol dire che la
      // navigazione non e' avvenuta: si torna allo stato di prima del clic.
      // Altrimenti la videata nuova e' arrivata: il digitato e la riga in
      // modifica della videata di prima non valgono piu' (la videata nuova
      // porta i suoi valori piu' sotto).
      if (pendingMenuUndoRef.current.has(tabKey)) {
        const errs = resp.errors ?? [];
        if (!errs.some((e) => e.type === 'CONFIRMATION' || e.type === 'YESNOCANCEL')) {
          if (!resp.ui && !resp.templateKey && errs.some((e) => e.type === 'ERROR')) {
            undoMenuChange(tabKey);
          } else {
            pendingMenuUndoRef.current.delete(tabKey);
            const freshValues: Record<string, string | string[]> = {};
            formValuesRef.current[tabKey] = freshValues;
            panelFieldRowsRef.current[tabKey] = new Map();
            update.formValues = freshValues;
            update.formCaptions = {};
            if (tabKey === activeTabRef.current) editNavpathRef.current = null;
          }
        }
      }
      // Two-phase pipeline — METADATA+DATA: cache the stable template and
      // render the initial hydrated tree. The binding manifest is per-tab
      // (not cached with the template) — it maps each structural scope to
      // the viewstate id the server allocated for this tab, so form posts
      // can compose wire-form keys.
      //
      // The server omits the template blob (mode "MC") when this tab already
      // advertised its key: a NEW page — its own history entry, its own
      // breadcrumb and viewstate, so a DATA-only response won't do — laid out
      // by a template that's already on screen (opening a second record from
      // the same list, chain-link between records of one view). Everything
      // else travels as usual; the layout comes from the cache.
      const metaTemplate = resp.templateKey
        ? resp.template ?? getTemplate(resp.templateKey)
        : undefined;
      if (resp.templateKey && !metaTemplate) {
        console.warn('[template-cache] missed key', resp.templateKey, '— server omitted the template but the client has none');
      }
      if (metaTemplate && resp.templateKey) {
        // Navigating to a DIFFERENT view (e.g. a listEdit list → "Nuovo" → the
        // record detail) leaves the inline list-edit context. Drop the stale
        // edit-row navpath so the new view's Save/Post resolves on its own
        // viewstate — otherwise the detail's Save injected the previous list
        // row's navpath (S1-11) while its fields were keyed to the new record
        // (S1-12), and the server rejected it as NoSession.
        const prevTemplateKey = tabs.find((t) => t.key === tabKey)?.templateKey;
        // ...and so does a new page that happens to reuse the layout on screen
        // (mode "MC" — key advertised, template omitted): same key, different
        // page, so the key comparison alone wouldn't catch it.
        // Solo se e' la scheda attiva: la risposta di una scheda dietro (i Documenti
        // recenti che arrivano quando si e' gia' tornati al gestionale) non deve far
        // perdere la riga aperta in quella davanti (SXADV-5789).
        if ((resp.templateKey !== prevTemplateKey || !resp.template) && tabKey === activeTabRef.current) editNavpathRef.current = null;
        // Stessa uscita dalla lista, ma per l'armamento del "Nuovo": un Add
        // su una lista con `detailViewName` e `inlineEdit="false"` NON aggiunge
        // una riga, apre la mappa di dettaglio (ToolView.isInlineEdited), quindi
        // nessun pannello consuma il flag e questo resta armato. Al primo
        // ritorno sulla lista - un passo indietro, il Salva della mappa - la
        // riga nuova e' quella in edit path lato server e il micro-detail si
        // apriva da solo su di lei (SXADV-5888). Il cambio di template dice
        // che si e' lasciata la lista: da qui in avanti quell'Add non riguarda
        // piu' nessun pannello.
        //
        // Tranne quando la risposta e' il pannello di destra di un albero: la
        // scheda resta l'albero, e il template e' quello del dettaglio (mai
        // uguale a quello della scheda) anche per il Nuovo di una lista
        // incorporata nel dettaglio, che la lista non la lascia affatto. Li'
        // il reset disarmava il Nuovo prima che il pannello rientrato in
        // modifica lo leggesse: riga vuota nella lista e nessun micro-detail
        // (SXADV-5918.1, Categorie Statistiche -> Figlie -> Nuovo).
        if (resp.template) putTemplate(resp.templateKey, resp.template);
        const bindings = resp.bindings ?? {};
        const scopePaths = resp.scopePaths ?? {};
        const hydrated = hydrate(metaTemplate, resp.values, resp.dynProps, bindings, scopePaths);
        // Un Add finito in ERROR la riga non l'ha aggiunta: nel pannello
        // dell'albero il flag resterebbe armato per la prima lista che passa.
        const addFailed = (resp.errors ?? []).some((e) => e.type === 'ERROR');
        if (resp.templateKey !== prevTemplateKey
            && (addFailed || !routesToTreePane(treeUi, hydrated, !!resp.newRecord))) {
          pendingAddRef.current = false;
        }
        // Breadcrumbs vary per navigation and are NOT cached in the template
        // -- merge them in from the response root.
        update.ui = resp.breadcrumbs !== undefined ? { ...hydrated, breadcrumbs: resp.breadcrumbs } : hydrated;
        update.templateKey = resp.templateKey;
        update.bindings = bindings;
        update.scopePaths = scopePaths;
        const newFormValues = extractFormValues(hydrated);
        formValuesRef.current[tabKey] = newFormValues;
        panelFieldRowsRef.current[tabKey] = new Map();
        update.formValues = newFormValues;
        update.dataVersion = ++dataVersionRef.current;
      }
      // Two-phase pipeline — DATA-only: reuse the cached template and the
      // tab's existing bindings. Cache miss (tab drift, first render after
      // a reload) falls through to a warning — the next action will force
      // the server back to METADATA mode.
      else if (resp.ui?.dataOnly && resp.ui.templateKey) {
        const tpl = getTemplate(resp.ui.templateKey);
        const existingTab = tabs.find(t => t.key === tabKey);
        // A reused (cached) template can map to a DIFFERENT live viewstate id
        // than when first cached, so the server now re-sends bindings/scopePaths
        // on DATA-only responses. Prefer the fresh manifest; fall back to the
        // tab's last-known one only if the server didn't send it. Persisting the
        // refreshed manifest keeps subsequent posts on the current navpath
        // (fixes the stale "S1-0.0" vs live "S1-21.0" desync).
        const bindings = resp.bindings ?? existingTab?.bindings ?? {};
        const scopePaths = resp.scopePaths ?? existingTab?.scopePaths ?? {};
        if (tpl) {
          const hydrated = hydrate(tpl, resp.ui.values, resp.ui.dynProps, bindings, scopePaths);
          update.bindings = bindings;
          update.scopePaths = scopePaths;
          // DATA-only is a reload on the same view: carry the breadcrumbs
          // forward from the existing tab state (the template doesn't cache
          // them and the server doesn't re-emit them on reloads). The one
          // exception is a breadcrumb-back that landed on an already-cached
          // template — it comes back DATA-only too, but the trail has to
          // shrink to the crumbs before the one clicked (SXADV-5659).
          const carried = backTrail ?? existingTab?.ui?.breadcrumbs;
          update.ui = carried !== undefined ? { ...hydrated, breadcrumbs: carried } : hydrated;
          update.templateKey = resp.ui.templateKey;
          const newFormValues = extractFormValues(hydrated);
          formValuesRef.current[tabKey] = newFormValues;
          panelFieldRowsRef.current[tabKey] = new Map();
          update.formValues = newFormValues;
          update.dataVersion = ++dataVersionRef.current;
        } else {
          console.warn('[template-cache] missed key', resp.ui.templateKey, '— server emitted DATA-only but client has no template');
        }
      }
      else if (resp.ui) {
        // A slim in-place merge (row / list page / embedded detail page) patches
        // the view the tab already holds. Inside a tree tab that view is the
        // TREE, while the rows belong to the detail pane TreeRenderer owns —
        // there is nothing here to patch, and applyDetailPage would walk a UI
        // with no `rows` at all. Leave the tab untouched instead.
        if (treeUi && (resp.ui.rowUpdate || resp.ui.pageOnly || resp.ui.detailPageOnly)) {
          console.warn('[tree] ignoring slim update for the detail pane', resp.ui.path);
        } else if (resp.ui.rowUpdate) {
          // Incremental row update: merge single row into existing grid data
          const existingTab = tabs.find(t => t.key === tabKey);
          if (existingTab?.ui) {
            const pos = resp.ui.position;
            const updatedRow = resp.ui.rows?.[0];
            if (updatedRow != null && pos != null) {
              const newRows = existingTab.ui.rows.map(row => {
                const rowPos = (row.cells[0] as unknown as { pos?: number }).pos;
                return rowPos === pos ? updatedRow : row;
              });
              update.ui = {
                ...existingTab.ui,
                rows: newRows,
                // Il rigo postato puo' cambiare Somma e Media (SXADV-5490).
                ...(resp.ui.totals !== undefined ? { totals: resp.ui.totals } : {}),
              };
            }
          }
        } else if (resp.ui.pageOnly) {
          // Pagination-only response: merge rows into existing UI, keep columns/headers/toolbar
          const existingTab = tabs.find(t => t.key === tabKey);
          if (existingTab?.ui) {
            update.ui = {
              ...existingTab.ui,
              rows: resp.ui.rows,
              paging: resp.ui.paging,
              // Somma e Media (SXADV-5490): il server le rimanda a ogni pagina, e
              // con l'azione ListTotals questa e' anche la risposta che le accende.
              totals: resp.ui.totals,
            };
          }
        } else if (resp.ui.detailPageOnly) {
          // Embedded detail pagination: swap just the matching grid's page in the
          // cached detail-form tree, leaving the rest of the form untouched.
          const existingTab = tabs.find(t => t.key === tabKey);
          if (existingTab?.ui && resp.ui.path) {
            update.ui = applyDetailPage(existingTab.ui, resp.ui.path, resp.ui.rows, resp.ui.paging, resp.ui.totals);
          }
        } else {
          update.ui = resp.ui;
          // Una resa completa non viene da un template: la chiave e il
          // manifesto della videata di prima non descrivono piu' quello che
          // c'e' a schermo. Rimasti li', una scheda ripristinata da F5 come
          // dettaglio e poi riaperta dal menu su un albero mandava ancora
          // `templateKey=...Detail:2` dal pannello, e il Salva tornava con
          // "Sessione non valida" invece di rinominare il nodo.
          update.templateKey = undefined;
          update.bindings = undefined;
          update.scopePaths = undefined;
          // Initialize form values from all controls in the UI tree
          const newFormValues = extractFormValues(resp.ui);
          formValuesRef.current[tabKey] = newFormValues;
          panelFieldRowsRef.current[tabKey] = new Map();
          // Also update the tab state's formValues
          update.formValues = newFormValues;
          update.dataVersion = ++dataVersionRef.current;
        }
      }
      // Cancellazione andata a buon fine: la riga esce dalla griglia. Stessa
      // logica del breadcrumb-back qui sopra — una CONFERMA non e' ancora un
      // esito (la risposta alla domanda rigioca la stessa richiesta, quindi si
      // tiene l'armamento), un ERRORE vuol dire che il record e' ancora li'.
      const pendingRemoval = pendingRowRemovalRef.current;
      if (pendingRemoval && pendingRemoval.tabKey === tabKey) {
        const errs = resp.errors ?? [];
        if (!errs.some((e) => e.type === 'CONFIRMATION' || e.type === 'YESNOCANCEL')) {
          pendingRowRemovalRef.current = null;
          if (!errs.some((e) => e.type === 'ERROR')) {
            const base = update.ui ?? tabs.find((t) => t.key === tabKey)?.ui;
            if (base) update.ui = removeListRow(base, pendingRemoval.path);
          }
        }
      }
      // attachmentsInfo is per-record and emitted at response root (not
      // cached with the template). Merge into update.ui in all flows.
      if (resp.attachmentsInfo !== undefined && update.ui) {
        update.ui = { ...update.ui, attachmentsInfo: resp.attachmentsInfo };
      }
      // Same for the insert-state flag: per-record, emitted at response root on
      // the two-phase flows (on `ui` itself in the legacy full render, which the
      // branches above keep as-is). ViewRenderer opens a new record with the
      // testata expanded (SXADV-5691).
      if (resp.newRecord && update.ui) {
        update.ui = { ...update.ui, newRecord: true };
      }
      // Il titolo della pagina dipende dal record ("... - Nuovo Record" finche' e'
      // in inserimento, "... - Dettaglio" dopo il Salva), ma il template in cache
      // porta quello del record su cui e' nato. Il server lo manda a parte, alla
      // radice, su M / MC / D: lo si applica sopra la copia idratata, mai sul
      // template in cache (SXADV-6346).
      if (typeof resp.pageTitle === 'string' && update.ui) {
        update.ui = { ...update.ui, title: resp.pageTitle };
      }
      if (resp.toolbar) update.toolbar = resp.toolbar;
      if (resp.uiData) {
        update.uiData = resp.uiData;
        // Server-driven "open this URL" directive from workflow navigateUrl
        // events (e.g. visualizzaFE → VisFE styled-XML viewer / foglio di
        // stile). The legacy client did window.open(uiData.openUrl); mirror
        // that here so the action actually opens its window instead of just
        // reloading the list (SXADV-5457.3).
        const openUrl = resp.uiData.openUrl;
        if (openUrl) {
          const full = /^https?:\/\//i.test(openUrl)
            ? openUrl
            : `/entrasp/${openUrl.replace(/^\//, '')}`;
          window.open(full, '_blank', 'noopener,noreferrer');
        }
        // Handle file download callback from server
        const cb = resp.uiData.callback as string | undefined;
        if (cb && cb.includes('handleFileDownload')) {
          const m = cb.match(/fileName:\s*"([^"]+)".*?type:\s*"([^"]+)".*?index:\s*"([^"]*)"/)
               || cb.match(/fileName:\s*\\?"([^"\\]+)\\?".*?type:\s*\\?"([^"\\]+)\\?".*?index:\s*\\?"([^"\\]*)\\?"/);
          if (m) {
            const fileName = decodeURIComponent(m[1]);
            const fileType = m[2];
            const index = decodeURIComponent(m[3]);
            const CMD2 = '/entrasp/controller2';
            if (fileType === 'application/pdf') {
              // LoadPdf runs the report's post-render action on the session it
              // lands in; without an explicit sid the server falls back to S1
              // and the action hits the wrong tab's session (or a stale key).
              const tabSid = tabsRef.current.find((t) => t.key === tabKey)?.sid;
              window.open(`${CMD2}?action=LoadPdf&fileName=${encodeURIComponent(fileName)}&index=${encodeURIComponent(index)}&type=application/pdf${tabSid ? `&sid=${encodeURIComponent(tabSid)}` : ''}`);
            } else if (fileType === 'text/html') {
              window.open(`${CMD2}?action=LoadHtml&fileName=${encodeURIComponent(fileName)}&index=${encodeURIComponent(index)}`);
            } else {
              // Excel, CSV, ZIP, etc. — trigger download
              const url = `${CMD2}?action=LoadFile&fileName=${encodeURIComponent(fileName)}&index=${encodeURIComponent(index)}&type=${encodeURIComponent(fileType)}`;
              window.location.href = url;
            }
          }
        }
      }
      if (resp.currField) update.currField = resp.currField;
      // La riga che l'Add ha creato la nomina il server con currField: la lista
      // la legge insieme al flag (SXADV-6011).
      if (pendingAddRef.current) {
        // Un Add (o un Salva+) finito in errore la riga non l'ha creata: se il
        // flag restasse armato la lista aprirebbe il pannello sulla riga di
        // ripiego (la prima nuova), lontano dall'errore. Davanti a una domanda
        // del server il flag si sospende e torna quando la richiesta viene
        // rigiocata con la risposta (SXADV-6010).
        const types = (resp.errors ?? []).map((e) => e.type);
        if (types.includes('ERROR')) {
          pendingAddRef.current = false;
          pendingAddFieldRef.current = null;
        } else if (types.includes('CONFIRMATION') || types.includes('YESNOCANCEL')) {
          pendingAddRef.current = false;
          pendingAddFieldRef.current = null;
          pendingAddOnReplayRef.current = true;
        } else {
          pendingAddFieldRef.current = resp.currField ?? null;
        }
      }
      // Tree+detail: the response turned out to be the pane's own view, so the
      // tab keeps the tree and TreeRenderer picks the detail up from here. This
      // runs last so the detail carries the per-record extras (attachmentsInfo,
      // newRecord) that were merged into it above.
      //
      // A brand-new record is deliberately left out: the pane re-enters edit
      // mode by re-navigating to the SELECTED node, which a record that has no
      // key yet cannot do — "Nuovo" keeps opening as a full page.
      if (treeUi && update.ui && routesToTreePane(treeUi, update.ui, !!update.ui.newRecord)) {
        // Un Nuovo (o Salva+) di riga andato a buon fine lascia il pannello in
        // modifica sullo stesso view state: niente rientro, e la toolbar della
        // risposta e' quella giusta per il pannello (SXADV-6052). Un ERROR o
        // una domanda del server hanno gia' spento il flag qui sopra.
        const keepsEdit = pendingAddRef.current;
        update.ui = paneDetail(treeUi, update.ui, keepsEdit);
        // The tab still IS the tree, so its manifest has to keep describing the
        // tree. TreeRenderer re-enters edit mode with a LocateAndNavigate of its
        // own, which allocates a fresh viewstate for the pane: adopting the
        // response's template/bindings here would key the pane's field posts to
        // the superseded one. Same for the toolbar — the layout on screen is
        // unchanged, so the tree's toolbar stays.
        delete update.templateKey;
        delete update.bindings;
        delete update.scopePaths;
        if (!keepsEdit) delete update.toolbar;
      }
      // Il trail del pannello vale finche' il pannello c'e'. Una risposta che
      // ridisegna la vista SENZA portarsi dietro un dettaglio significa che il
      // pannello non c'e' piu' — il ritorno dalla briciola atterra proprio cosi'
      // — quindi il trail torna a essere quello della scheda. E' la stessa
      // condizione con cui TreeRenderer chiude il pannello (SXADV-5846).
      if (update.ui !== undefined
          && (update.ui as unknown as Record<string, unknown>)._detailResponse === undefined) {
        update.paneBreadcrumbs = undefined;
      }
      // Uscendo dalla vista il campo file del legacy spariva col suo file: un
      // file scelto e mai salvato non sale col Post di un'altra (SXADV-5761).
      // Vale anche per un altro record della stessa vista (record successivo,
      // altra riga): il file andrebbe a quello (SXADV-5761).
      if (update.ui !== undefined && existingUi !== undefined
          && (update.ui.viewName !== existingUi.viewName
            || (update.ui.path !== undefined && existingUi.path !== undefined && update.ui.path !== existingUi.path))) {
        const sid = tabs.find((t) => t.key === tabKey)?.sid;
        if (sid) clearPendingUpload(sid);
      }
      if (Object.keys(update).length > 0) {
        updateTabState(tabKey, update);
      }
      // Ricaricamento armato = stessa pagina, anche se la risposta porta il
      // template (le mappe di interrogazione lo portano sempre, SXADV-5958);
      // altrimenti pagina nuova: il cursore va nella mappa (SXADV-5803).
      focusAfterResponse(pendingFocus, resp, tabKey === activeTabRef.current);
    },
    // `tabs`: ogni percorso di merge (hydrate da template in cache, rowUpdate,
    // pageOnly, detailPageOnly, instradamento albero+dettaglio) legge la scheda
    // com'e' adesso. Finora ci arrivava di rimbalzo — handleErrors dipende da
    // getActiveTabState, che dipende da tabs — quindi bastava stabilizzare
    // handleErrors per congelare qui un elenco di schede vecchio e far ripartire
    // i merge da dati superati, senza che niente lo segnalasse.
    [handleErrors, updateTabState, tabs, feedback, undoMenuChange]
  );

  processResponseInnerRef.current = processResponseInner;

  const processResponse = useCallback(
    (tabKey: string, resp: ServerResponse, sid?: string, replay?: ConfirmReplay) => {
      // Server says "poll me for progress" — show spinner and start polling
      if ((resp.uiData?.showProgress || resp.uiData?.trackAsynchJob || resp.trackAsynchJob) && !resp.ui) {
        const tabSid = sid || tabs.find((t) => t.key === tabKey)?.sid || 'S1';
        updateTabState(tabKey, { loading: true, progressPct: undefined });
        const showPct = resp.uiData?.showProgress === true && resp.uiData?.progress === true;
        updateTabState(tabKey, { jobWait: !showPct });
        pollProgress(tabKey, tabSid, showPct, replay);
        return;
      }
      processResponseInner(tabKey, resp, replay);
    },
    [processResponseInner, pollProgress, tabs, updateTabState]
  );

  // Build a confirmation-replay bound to the request that produced a response.
  // `request(extra)` must re-issue that exact request with the extra params
  // merged in; `messages` accumulates across chained prompts (each answer is a
  // pre-formatted token ending in ","). See ConfirmReplay / SXADV-5470.1.
  const makeConfirmReplay = useCallback(
    (tabKey: string, sid: string, request: (extra: Record<string, string>) => Promise<ServerResponse>): ConfirmReplay => {
      let messages = '';
      const replay: ConfirmReplay = (token) => {
        messages += token;
        // Il Nuovo sospeso dalla domanda riparte: di nuovo in attesa.
        let addToken = 0;
        if (pendingAddOnReplayRef.current) {
          pendingAddOnReplayRef.current = false;
          pendingAddRef.current = true;
          pendingAddFieldRef.current = null;
          addToken = ++addWaitSeqRef.current;
          dispatchAddWait({ type: 'send', tabKey, token: addToken });
        }
        document.body.style.cursor = 'wait';
        updateTabState(tabKey, { loading: true, progressPct: undefined });
        request({ messages })
          .then((resp) => {
            processResponse(tabKey, resp, sid, replay);
            if (addToken) answerAddWait(addToken, resp, tabKey);
          })
          .catch((e) => {
            if (addToken) dispatchAddWait({ type: 'failure', token: addToken });
            updateTabState(tabKey, { loading: false, progressPct: undefined });
            pendingBreadcrumbsRef.current = null;
            undoMenuChange(tabKey);
            discardPendingFocus();
            // La risposta alla domanda non e' arrivata: il ritorno sul rigo
            // armato da chi l'ha chiesta non arrivera' (SXADV-5927).
            settleReturns(sid);
            feedback.failure(e);
          })
          .finally(() => { document.body.style.cursor = ''; });
      };
      return replay;
    },
    [processResponse, updateTabState, feedback, answerAddWait, undoMenuChange]
  );

  const handleMenuClick = useCallback(
    async (menuId: string, menuLabel: string) => {
      const tab = getActiveTabState();
      if (!tab) {
        entraDallaHome({ tipo: 'menu', menuId, label: menuLabel });
        return;
      }
      if (tab.loading) return; // Block while a request is pending

      // Quello che c'era prima del clic, se la navigazione non avviene
      // (pendingMenuUndoRef). Digitato e riga in modifica invece non si toccano
      // qui: si azzerano quando la videata nuova arriva (processResponseInner),
      // cosi' una navigazione che non avviene non li porta via.
      pendingMenuUndoRef.current.set(tab.key, {
        tabKey: tab.key, label: tab.label, menuId: tab.menuId, functionAction: tab.functionAction, daWidget: tab.daWidget,
      });
      // Keep the current view mounted under a loading overlay while the new
      // screen loads, instead of blanking `ui` to undefined. Blanking made the
      // HomePanel ("BENVENUTO…") flash on every menu click, and linger behind
      // the confirm dialog when the navigation hit an "unsaved changes" prompt
      // (SXADV-5470.0 / .1). processResponse installs the new view (and clears
      // loading) once it arrives.
      updateTabState(tab.key, { label: menuLabel, menuId, functionAction: undefined, daWidget: undefined, loading: true, progressPct: undefined });

      document.body.style.cursor = 'wait';
      // If the navigation raises a confirmation ("annullare TUTTE le modifiche?"),
      // replay THIS ExecuteMenuItem with the answer appended so the menu change
      // actually proceeds — the old code posted a hardcoded Post and dropped the
      // navigation, leaving the user stuck on the previous view (SXADV-5470.1).
      const replay = makeConfirmReplay(tab.key, tab.sid, (extra) => api.executeMenuItem(menuId, tab.sid, extra));
      try {
        const resp = await api.executeMenuItem(menuId, tab.sid);
        processResponse(tab.key, resp, tab.sid, replay);
      } catch (e) {
        updateTabState(tab.key, { loading: false, progressPct: undefined });
        undoMenuChange(tab.key);
        // Un campo lasciato mentre questa richiesta era in volo ha armato il
        // ripristino per lei (handleAction esce su `loading`): non arriva.
        discardPendingFocus();
        feedback.failure(e);
      } finally {
        document.body.style.cursor = '';
      }
    },
    [getActiveTabState, entraDallaHome, processResponse, updateTabState, makeConfirmReplay, feedback, undoMenuChange]
  );

  // After an identity change (impersonate), reload the menu and refresh the
  // active tab's view. Lifted to component scope so ImpersonateModal can call it.
  const refreshAfterIdentityChange = useCallback(async () => {
    onReloadMenu();
    // Dalla Home si rinfresca la scheda di lavoro: la videata dell'identita' di
    // prima non deve restare li' ad aspettare.
    const tab = getActiveTabState() ?? getWorkTab();
    if (!tab || !tab.ui) return;
    try {
      const resp = await api.postAction('Refresh', {}, undefined, tab.sid);
      processResponse(tab.key, resp);
    } catch {
      discardPendingFocus();
      // View not accessible — clear the tab
      updateTabState(tab.key, { ui: undefined, toolbar: undefined, uiData: undefined });
    }
  }, [onReloadMenu, getActiveTabState, getWorkTab, processResponse, updateTabState]);

  // Rende una scheda ricostruita dopo un ricaricamento della pagina. La Session
  // e' ancora quella di prima e conserva la sua videata corrente: `Refresh`
  // con `full=1` la ridisegna daccapo (setViewReloaded -> risposta completa,
  // template compreso, che dopo un reload serve perche' la cache dei template
  // del client e' vuota). E' l'ajaxDo({action:'Refresh', full:'1'}) che faceva
  // il client legacy in checkForRefresh (SXADV-5658).
  const loadRestoredTab = useCallback(
    async (tab: TabState) => {
      updateTabState(tab.key, { restorePending: false, loading: true, progressPct: undefined });
      document.body.style.cursor = 'wait';
      try {
        const resp = await api.postAction('Refresh', { full: '1', hasTemplate: '1' }, undefined, tab.sid);
        processResponse(tab.key, resp, tab.sid);
      } catch (e) {
        updateTabState(tab.key, { loading: false, progressPct: undefined });
        discardPendingFocus();
        feedback.failure(e);
      } finally {
        document.body.style.cursor = '';
      }
    },
    [processResponse, updateTabState, feedback],
  );

  // Ricostruzione delle schede dopo un F5. Le Session vivono dentro
  // l'HttpSession, quindi il ricaricamento della pagina non le tocca: il
  // JSONMenu le elenca in `panels` (una voce per Session che ha una videata
  // corrente). Senza questo il client ripartiva sempre da una sola scheda
  // vuota sulla Home, e le sessioni restavano vive ma irraggiungibili — con in
  // piu' il fatto che la scheda "nuova" successiva si riprendeva il sid di una
  // di loro. Come il client legacy (setupPanels): si ricreano tutte le schede,
  // si rende subito solo la prima e le altre quando ci si entra sopra.
  // Le schede del documentale un F5 non le ricostruisce (JSONMenu non le elenca), ma
  // le loro Session restano vive sul server: si chiudono, e il contatore non riusa
  // i loro sid, altrimenti una scheda "nuova" si ritroverebbe il lavoro di quella.
  useEffect(() => {
    const orfani = prendiSidOrfani();
    for (const sid of orfani) {
      tabCounter = Math.max(tabCounter, Number(sid.substring(1)) || 0);
      void api.postAction2('CloseSession', { sid }).catch(() => {});
    }
  }, []);
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    // Solo le sessioni di scheda: il server esclude gia' documentale ("D") e
    // job ("J"), qui cade anche l'agenda ("A"), che in React non c'e'.
    const panels = (initialPanels ?? []).filter((p) => /^S\d+$/.test(p.id));
    if (panels.length === 0) return;
    restoredRef.current = true;
    // Si ricostruisce solo su una Shell ancora intonsa (la scheda vuota
    // iniziale): se per qualche motivo l'elenco arrivasse a lavoro gia'
    // avviato, sostituire le schede butterebbe via quello che c'e' dentro.
    const start = tabsRef.current;
    if (start.length !== 1 || start[0].ui || start[0].loading) return;
    const fvs: Record<string, Record<string, string | string[]>> = {};
    const restored: TabState[] = panels.map((p) => {
      const n = Number(p.id.substring(1));
      const key = `tab_${n}`;
      fvs[key] = {};
      // L'etichetta che la scheda aveva prima dell'F5: la voce di menu da cui e'
      // stata aperta, come in handleMenuClick; il titolo della vista se non ce n'e'.
      const label = (p.menuId ? findMenuLabel(menuItems, p.menuId) : undefined) || p.title || `Sessione ${n}`;
      return { key, label, sid: p.id, menuId: p.menuId, formValues: fvs[key], formCaptions: {}, restorePending: true };
    });
    // Le schede aperte dopo il ripristino non devono riusare il sid di una
    // Session gia' viva: il contatore riparte dal massimo ricostruito.
    tabCounter = Math.max(tabCounter, ...restored.map((t) => Number(t.sid.substring(1))));
    formValuesRef.current = fvs;
    setTabs(restored);
    setActiveTab(restored[0].key);
    void loadRestoredTab(restored[0]);
  }, [initialPanels, menuItems, loadRestoredTab, setActiveTab]);

  /* "Aggiungi alla dashboard" (SXADV-62): il pulsante compare sulle liste, e la
     finestra chiede al server la bozza con gli stessi filtri che verranno
     rieseguiti. Il widget nasce gia' popolato; se il server risponde che la
     fotografia e' in preparazione (lista lenta, modifiche in sospeso) la si
     chiede con dashboard.Fotografa, che passa dalla barra di avanzamento come
     le ricerche. */
  const [addWidgetOpen, setAddWidgetOpen] = useState(false);

  // Campi scritti nel pannello di riga, per scheda: su quale riga (panelFieldScope.ts).
  const panelFieldRowsRef = useRef<Record<string, PanelFieldRows>>({});
  const panelFieldRows = useCallback((tabKey: string): PanelFieldRows => (
    panelFieldRowsRef.current[tabKey] ??= new Map()
  ), []);
  const markPanelFieldEdit = useCallback((name: string, rowPath: string) => {
    const tab = getActiveTabState();
    if (tab) markPanelField(panelFieldRows(tab.key), name, rowPath);
  }, [getActiveTabState, panelFieldRows]);
  /** Toglie un campo del pannello dai valori della scheda. */
  const forgetPanelField = useCallback((tabKey: string, name: string) => {
    panelFieldRowsRef.current[tabKey]?.delete(name);
    dirtyFieldsRef.current.delete(name);
    pendingByTabRef.current[tabKey]?.delete(name);
    const fvs = formValuesRef.current[tabKey];
    if (fvs) delete fvs[name];
    const tab = tabsRef.current.find((t) => t.key === tabKey);
    if (tab) {
      delete tab.formValues[name];
      if (tab.formCaptions) delete tab.formCaptions[name];
    }
  }, []);

  // handleAction che chiama se stesso (il Post prima di una navigazione).
  const handleActionRef = useRef<(action: string, params?: Record<string, string>) => Promise<ServerResponse | undefined>>(
    async () => undefined);
  const handleAction = useCallback(
    async (action: string, params: Record<string, string> = {}): Promise<ServerResponse | undefined> => {
      const tab = getActiveTabState();
      if (!tab) {
        discardPendingFocus();
        return;
      }

      // Block while a request is pending. Un ripristino del fuoco armato qui
      // resta: lo consuma la risposta in volo.
      if (tab.loading) return;

      // ToggleItem is a lightweight JSONCommand on controller2 that only flips
      // server-side state and returns a minimal { toggleItem: { itemId, included } }.
      // No need to go through the full render/processResponse pipeline.
      if (action === 'ToggleItem') {
        try {
          const resp = await api.postAction2('ToggleItem', params);
          const toggle = (resp as ServerResponse).toggleItem;
          // Sullo stato di ADESSO, non su quello letto prima della risposta: due clic
          // ravvicinati, o una navigazione nel frattempo, non si cancellano a vicenda.
          if (toggle) {
            setTabs((prev) => prev.map((t) => {
              if (t.key !== tab.key || !t.ui) return t;
              const ui = applyToggleItem(t.ui, toggle.itemId, toggle.included);
              return ui === t.ui ? t : { ...t, ui };
            }));
            notifyToggleItem(toggle.itemId, toggle.included);
          }
        } catch (e) {
          feedback.failure(e);
        }
        // Nessuna risposta passa da processResponse.
        discardPendingFocus();
        return;
      }

      // Impersonate dialog: ImpersonateModal handles input + inline "user not
      // found"; on success it calls refreshAfterIdentityChange.
      if (action === 'impersonateDialog') {
        discardPendingFocus();
        setImpersonateOpen(true);
        return;
      }

      // doActionAndMenu pattern: call via controller (Command class), process
      // the re-rendered view, then reload the menu.
      // (used by BackToAdmin and similar identity-change commands)
      if (params._reloadMenu === 'true') {
        const serverParams = { ...params };
        delete serverParams._reloadMenu;
        document.body.style.cursor = 'wait';
        try {
          const resp = await api.postAction(action, serverParams, undefined, tab.sid);
          processResponse(tab.key, resp);
          onReloadMenu();
        } catch (e) {
          discardPendingFocus();
          feedback.failure(e);
        } finally {
          document.body.style.cursor = '';
        }
        return;
      }

      // Il file scelto in un campo `upload` sale prima del Save/Post, come nel
      // legacy (doUpload); se il caricamento fallisce l'azione non parte e il
      // file resta in attesa (SXADV-5761). Niente `loading` sulla scheda: un
      // Salva cliccato mentre sale il file del Post di un campo verrebbe
      // scartato; lo fa aspettare flushPendingUpload. Il CdmsEdit che prende
      // il posto dell'azione prosegue qui, con la scheda di chi l'ha chiesto.
      if (cancelsUpload(action)) clearPendingUpload(tab.sid);
      if ((action === 'Save' || action === 'Post') && hasPendingUpload(tab.sid)) {
        const up = await flushPendingUpload(tab.sid, action, params);
        if (!up.ok) {
          discardPendingFocus();
          if (up.errors) feedback.showServerMessages(up.errors);
          else if (up.error !== undefined) feedback.failure(up.error);
          return;
        }
        action = up.action;
        params = up.params;
      }

      const noFormValues = params._noFormValues === 'true';
      const serverParams = { ...params };
      delete serverParams._noFormValues;
      delete serverParams._afterFlush;
      const flushThen = params._flushThen;
      delete serverParams._flushThen;

      // Pagine, ordinamento, Refresh e pagine di una griglia incorporata: la
      // riga del pannello non vale piu' (i suoi valori si scartano, piu' sotto).
      // Se ha digitato non ancora partito, prima lo si manda alla riga con un
      // Post normale (stessa strada del cambio rigo) e si naviga solo se il
      // Post va a buon fine: i comandi di pagina postano sulla posizione che
      // ricorda il server, non sul navpath, quindi portarlo nella navigazione
      // lo scriveva su un altro rigo (MD-VALORI-RESIDUI-DOPO-SALVA).
      //
      // Lo stesso per un'azione che non e' per la riga: il "Salva +" della barra
      // in alto porta il navpath del documento, e il digitato del pannello
      // restava indietro - riga nuova salvata vuota, poi un Post su un documento
      // gia' lasciato (SXADV-6255, SXADV-6256). Regola in rowFlush.ts.
      const navActions = ['NextPage', 'PrevPage', 'FirstPage', 'LastPage', 'GotoPage', 'SortColumn', 'Refresh'];
      const isNav = navActions.includes(action);
      const endsRowScope = endsRowScopeAction(action);
      const openRow = editNavpathRef.current;
      {
        const rows = panelFieldRows(tab.key);
        // Campi del pannello che il server non ha ancora accettato: la mappa li
        // toglie solo dopo una risposta senza errori. dirtyFieldsRef non basta,
        // si svuota all'invio: dopo un Post respinto il secondo Salva+ partiva
        // senza il digitato (revisione 6255).
        const openRowDirty = !!openRow && [...rows.values()].includes(openRow);
        // La riga a cui la richiesta darebbe i valori: la stessa regola di
        // rowTarget piu' sotto, sui parametri come partirebbero.
        const prospective = withRowPostPath(withRowNavpath(serverParams, openRow, tab.sid), openRow, tab.sid);
        const prospectiveTarget = action === 'Add' ? (prospective.postPath ?? prospective.navpath) : prospective.navpath;
        if (rowFlushNeeded({
          action, rowTarget: prospectiveTarget, openRow, openRowDirty, afterFlush: params._afterFlush === '1',
        }) && openRow) {
          // Se il Post fa una domanda, la risposta lo rigioca: l'azione resta
          // in attesa del rigioco andato a buon fine, invece di perdersi
          // (Salva+ da ricliccare, revisione 6255).
          const flushId = `f${++flushSeqRef.current}`;
          flushThenRef.current.set(flushId, { tabKey: tab.key, action, params: { ...params, _afterFlush: '1' } });
          const flushed = await handleActionRef.current('Post', { navpath: openRow, _flushThen: flushId });
          const errs = flushed?.errors ?? [];
          const asks = errs.some((e) => e.type === 'CONFIRMATION' || e.type === 'YESNOCANCEL');
          if (!flushed || !asks || errs.some((e) => e.type === 'ERROR')) flushThenRef.current.delete(flushId);
          const blocked = !flushed || errs.some(
            (e) => e.type === 'ERROR' || e.type === 'CONFIRMATION' || e.type === 'YESNOCANCEL');
          if (blocked) return flushed;
          return handleActionRef.current(action, { ...params, _afterFlush: '1' });
        }
      }
      // Riga da togliere dalla griglia se la richiesta va a buon fine (Elimina
      // dal pannello di una lista). Non e' un parametro del server.
      const removeRow = params._removeRow;
      delete serverParams._removeRow;
      pendingRowRemovalRef.current = removeRow ? { tabKey: tab.key, path: removeRow } : null;

      // Two-phase pipeline: opt into the template/data protocol. If this tab
      // already holds a template, advertise its key so the server can decide
      // DATA-only vs METADATA+DATA based on whether the resolved view matches.
      serverParams.hasTemplate = '1';
      if (tab.templateKey) serverParams.templateKey = tab.templateKey;
      // Advertise the instant edit-panel templates the client already holds so
      // the server omits those (cacheable) blobs from list renders, sending only
      // the key. Client falls back to its cache when the blob is absent.
      const pk = panelTemplateKeysParam();
      if (pk) serverParams.panelKeys = pk;

      // For listEdit: include the editing row's navpath for data-modifying actions
      // (Save, Post, etc.) so the server positions on the correct row.
      // Don't inject for navigation actions that have their own positioning.
      // For listEdit: include the editing row's navpath for data-modifying actions
      // (Save, Post, etc.) so the server positions on the correct row.
      // Navigation actions have their own positioning — clear edit state instead.
      // Il Cerca (LocateRow) puo' cambiare pagina come loro: il rigo trovato, se ha
      // il pannello, lo riapre da se' (onSelectRecord).
      if (isNav || action === 'LocateRow' || action === 'FilterRows') {
        editNavpathRef.current = null;
        pendingAddRef.current = false;
      }
      // La riga del pannello anche quando il navpath dice altro (il Nuovo manda
      // la lista): e' la riga a cui il server deve dare i valori digitati.
      const sentParams = withRowPostPath(
        withRowNavpath(serverParams, editNavpathRef.current, tab.sid),
        editNavpathRef.current,
        tab.sid,
      );
      // Il record nuovo lo crea "Nuovo", ma anche "Salva +" (SaveAndNew, dalla
      // barra di navigazione record): senza armare anche quello il pannello
      // restava sul record appena salvato invece di spostarsi su quello nuovo
      // (SXADV-5735 p).
      pendingAddOnReplayRef.current = false;
      // Si arma all'ARRIVO della risposta, non all'invio: un Post di ricalcolo
      // partito un attimo prima (l'importo digitato, che perde il fuoco sul
      // clic di Salva+) risponde mentre questa richiesta e' in volo, e con il
      // flag gia' armato veniva preso per la risposta all'Add: il pannello si
      // fissava sulla riga salvata invece di passare a quella nuova (SXADV-6045).
      const armsAdd = action === 'Add' || action === 'SaveAndNew';
      // Un Add che non ha creato la riga (Salva+ senza diritto di inserimento,
      // Add che CORE fa finire senza messaggio) lascia il flag armato: nessuna
      // riga lo consuma. Senza spegnerlo qui, il Salva successivo nell'albero
      // passerebbe per un Nuovo e salterebbe il rientro in modifica (SXADV-6052).
      if (!armsAdd) {
        pendingAddRef.current = false;
        pendingAddFieldRef.current = null;
      }
      // Dall'invio il pannello di riga aspetta il rigo nuovo: fino alla
      // risposta mostra ancora quello di prima, e scriverci voleva dire
      // scrivere sul rigo sbagliato (MD-NUOVO-IN-VOLO).
      const addToken = armsAdd ? ++addWaitSeqRef.current : 0;
      if (addToken) dispatchAddWait({ type: 'send', tabKey: tab.key, token: addToken });

      document.body.style.cursor = 'wait';
      // Istantanea, non il riferimento vivo: chi manda la richiesta puo' voler
      // ripulire subito i valori appena spediti (il pannello di riga lo fa
      // quando cambia record) e una mutazione arrivata mentre la richiesta e'
      // in volo si porterebbe via i valori dalla richiesta stessa.
      let fv = noFormValues ? undefined : { ...(formValuesRef.current[tab.key] ?? {}) };
      // Il digitato del pannello di riga parte solo con una richiesta per la
      // sua riga (MD-VALORI-RESIDUI-DOPO-SALVA). La riga e' quella del navpath:
      // solo AddCommand legge postPath. Quello che non parte resta da mandare;
      // con una navigazione (pagine, ordinamento, Refresh) la riga non vale piu'
      // e si scarta, dopo averlo spedito alla riga se era ancora da spedire.
      // Quello che parte esce dai valori della scheda quando la risposta
      // arriva senza errori, se nel frattempo non e' cambiato.
      const rowTarget = action === 'Add' ? (sentParams.postPath ?? sentParams.navpath) : sentParams.navpath;
      let sentPanel: { name: string; value: string | string[] | undefined }[] = [];
      let keptPanel: string[] = [];
      // Il digitato del pannello che resta da spedire, letto sull'insieme di
      // QUESTA scheda: dirtyFieldsRef lo svuota anche una richiesta di un'altra.
      let keptPending: string[] = [];
      if (fv) {
        const scoped = scopePanelValues(fv, panelFieldRows(tab.key), endsRowScope ? null : rowTarget);
        fv = scoped.values;
        if (endsRowScope) for (const n of scoped.dropped) forgetPanelField(tab.key, n);
        else {
          keptPanel = scoped.dropped.filter((n) => dirtyFieldsRef.current.has(n));
          keptPending = scoped.dropped.filter((n) => pendingByTabRef.current[tab.key]?.has(n));
        }
        sentPanel = scoped.sent.map((name) => ({ name, value: fv?.[name] }));
      }
      const settlePanelFields = (resp: ServerResponse) => {
        if ((resp.errors ?? []).some((e) => e.type === 'ERROR' || e.type === 'CONFIRMATION' || e.type === 'YESNOCANCEL')) return;
        // La pagina e' cambiata, anche dal rigioco di una conferma: le spunte le
        // ha gia' il server (SXADV-6015). DetailPage: la pagina di una griglia
        // incorporata, i suoi array e basta (l'ultimo segmento del navpath).
        if (isNav || action === 'SetPageSize' || action === 'LocateRow' || action === 'FilterRows'
          || action === 'DetailPage') {
          const live = formValuesRef.current[tab.key];
          if (live) {
            const rest = withoutPagedArrays(live, sentParams.navpath ?? tab.ui?.path);
            formValuesRef.current[tab.key] = rest;
            // Anche nello stato: il prossimo campo battuto riparte da li'.
            updateTabState(tab.key, { formValues: rest });
          }
        }
        const rows = panelFieldRows(tab.key);
        for (const { name, value } of sentPanel) {
          if (!rows.has(name) || formValuesRef.current[tab.key]?.[name] !== value) continue;
          forgetPanelField(tab.key, name);
        }
      };
      if (fv) {
        dirtyFieldsRef.current.clear();
        for (const n of keptPanel) dirtyFieldsRef.current.add(n);
        pendingByTabRef.current[tab.key] = new Set(keptPending);
      }
      // Replay THIS action (Save/Delete/navigation/…) with the answer appended
      // if it raises a confirmation — instead of the old hardcoded Post that
      // discarded the real action and its response (SXADV-5470.1).
      const replay = makeConfirmReplay(tab.key, tab.sid, (extra) =>
        api.postAction(action, { ...sentParams, ...extra }, fv, tab.sid).then((r) => {
          settlePanelFields(r);
          // Il rigioco del Post di svuotamento: andato a buon fine, riparte
          // l'azione che aspettava, al disegno dopo la risposta (effetto
          // flushResumeNonce); con un errore non parte; con un'altra domanda
          // aspetta ancora.
          const then = flushThen ? flushThenRef.current.get(flushThen) : undefined;
          if (flushThen && then) {
            const errs = r.errors ?? [];
            const asks = errs.some((e) => e.type === 'CONFIRMATION' || e.type === 'YESNOCANCEL');
            const failed = errs.some((e) => e.type === 'ERROR');
            if (failed || !asks) flushThenRef.current.delete(flushThen);
            if (!failed && !asks) {
              flushResumeRef.current = then;
              setFlushResumeNonce((n) => n + 1);
            }
          }
          return r;
        }, (e) => {
          if (flushThen) flushThenRef.current.delete(flushThen);
          throw e;
        }));
      try {
        const resp = await api.postAction(action, sentParams, fv, tab.sid);
        if (armsAdd) {
          pendingAddRef.current = true;
          pendingAddFieldRef.current = null;
        }
        settlePanelFields(resp);
        processResponse(tab.key, resp, tab.sid, replay);
        if (addToken) answerAddWait(addToken, resp, tab.key);
        return resp;
      } catch (e) {
        if (addToken) dispatchAddWait({ type: 'failure', token: addToken });
        updateTabState(tab.key, { loading: false, progressPct: undefined });
        // A request that never produced a response leaves no navigation to
        // account for — drop any armed breadcrumb-back so it can't be applied
        // to some later, unrelated response on this tab. Lo stesso per il
        // ripristino del fuoco armato dal campo che l'ha fatta partire.
        pendingBreadcrumbsRef.current = null;
        discardPendingFocus();
        // Lo stesso per i ritorni sul rigo armati su questa pagina (SXADV-5927).
        settleReturns(tab.sid);
        feedback.failure(e);
      } finally {
        document.body.style.cursor = '';
      }
    },
    [getActiveTabState, processResponse, updateTabState, onReloadMenu, makeConfirmReplay, feedback, answerAddWait, panelFieldRows, forgetPanelField]
  );
  useEffect(() => { handleActionRef.current = handleAction; }, [handleAction]);
  // Riparte l'azione rimasta dietro il Post della riga che ha fatto una domanda
  // (flushResumeRef). Aspetta che la scheda non sia piu' in caricamento (anche
  // un lavoro asincrono partito dal rigioco); se nel frattempo e' attiva
  // un'altra scheda, o la scheda non c'e' piu', l'azione non e' piu' sua.
  useEffect(() => {
    const r = flushResumeRef.current;
    if (!r) return;
    const tab = tabs.find((t) => t.key === r.tabKey);
    if (!tab || activeTab !== r.tabKey) { flushResumeRef.current = null; return; }
    if (tab.loading) return;
    flushResumeRef.current = null;
    void handleAction(r.action, r.params);
  }, [flushResumeNonce, tabs, activeTab, handleAction]);

  // CDMS: open one of the documentale views (ricerca, document list, cestino,
  // gestione profili/utenti) in a given tab. Not menu items — these views live
  // in the cdms module and are reached only from the documentale sidebar/app bar.
  // Takes the tab explicitly so it can also target a tab that was just appended,
  // before `tabs` has caught up with it.
  const openCdmsViewInTab = useCallback(
    async (
      tab: Pick<TabState, 'key' | 'sid'>,
      opts: { viewName: string; title: string; titoloVista?: string; action?: string; filter?: string; orderBy?: string },
    ) => {
      // Come handleMenuClick: la videata resta sotto la rotella e digitato e riga in
      // modifica si azzerano quando arriva quella nuova. Se il server chiede conferma
      // ("annullare le modifiche?") un Annulla lascia tutto com'era, e un Si' rigioca
      // QUESTA richiesta sulla sua Session, qualunque scheda sia attiva nel frattempo.
      const prima = tabsRef.current.find((t) => t.key === tab.key);
      pendingMenuUndoRef.current.set(tab.key, { tabKey: tab.key, label: prima?.label ?? opts.title, menuId: prima?.menuId, functionAction: prima?.functionAction, daWidget: prima?.daWidget });
      updateTabState(tab.key, { label: opts.title, daWidget: undefined, loading: true, progressPct: undefined });
      document.body.style.cursor = 'wait';
      // Ingresso di primo livello (barra del documentale, cartella dell'albero):
      // la scheda riparte da zero, quindi il percorso non deve accodarsi a
      // quello della funzione precedente (SXADV-5783).
      const params: Record<string, string> = { viewName: opts.viewName, title: opts.titoloVista ?? opts.title, newTask: '1' };
      if (opts.filter) params.filter = opts.filter;
      if (opts.orderBy) params.orderBy = opts.orderBy;
      const action = opts.action || 'ListPage';
      const replay = makeConfirmReplay(tab.key, tab.sid, (extra) => api.postAction(action, { ...params, ...extra }, undefined, tab.sid));
      try {
        const resp = await api.postAction(action, params, undefined, tab.sid);
        processResponse(tab.key, resp, tab.sid, replay);
      } catch (e) {
        updateTabState(tab.key, { loading: false, progressPct: undefined });
        undoMenuChange(tab.key);
        discardPendingFocus();
        feedback.failure(e);
      } finally {
        document.body.style.cursor = '';
      }
    },
    [updateTabState, processResponse, makeConfirmReplay, undoMenuChange, feedback],
  );

  // Una funzione del documentale sta in una scheda sua, in coda alle altre, come
  // nel legacy (SXADV-5789.3): sovrapposta alla scheda attiva ne prendeva la
  // Session, e il rigo vuoto lasciato da un Nuovo in Gestione Profili bloccava poi
  // il Salva di Gestione Utenti. Richiederla torna sulla sua scheda e la riapre da
  // capo, come il legacy: un Cestino gia' aperto deve mostrare l'ultimo cestinato e
  // Aggiungi Albero un modulo vuoto. Se c'e' lavoro in sospeso lo chiede il server.
  const openCdmsFunzione = useCallback(
    (funzione: FunzioneApribile) => {
      const opts = APERTURA_FUNZIONE[funzione];
      const aperta = tabsRef.current.find((t) => t.cdmsFunzione === funzione);
      if (aperta) {
        setActiveTab(aperta.key);
        if (!aperta.loading) void openCdmsViewInTab(aperta, opts);
        return;
      }
      const tab = addTab(opts.title, 'cdms');
      updateTabState(tab.key, { cdmsFunzione: funzione });
      void openCdmsViewInTab(tab, opts);
    },
    [addTab, updateTabState, openCdmsViewInTab, setActiveTab],
  );

  // Il documentale ha le sue schede, come nel legacy dove e' una pagina a se': la
  // barra mostra solo le sue, "Ricerca" e "Documenti recenti" in posizione 1 e 2
  // (SXADV-5789.1), e quelle del gestionale restano vive dietro.
  const enterDocumentale = useCallback(() => {
    ultimaSchedaRef.current.menu = activeTabRef.current;
    setSidebarMode('cdms');
    const aperte = schedeDiArea(tabsRef.current, 'cdms');
    if (aperte.length > 0) {
      const ultima = ultimaSchedaRef.current.cdms;
      const scheda = aperte.find((t) => t.key === ultima) ?? aperte[0];
      setActiveTab(scheda.key);
      // Apertura fallita (VPN, errore), anche della scheda che sta dietro: Ricerca e
      // Recenti non si chiudono, e senza questo resterebbero vuote fino a un F5.
      for (const t of aperte) {
        const funzione = t.cdmsFunzione;
        if (!t.ui && !t.loading && funzione && funzione !== 'listaNodo') {
          void openCdmsViewInTab(t, APERTURA_FUNZIONE[funzione]);
        }
      }
      return;
    }
    const searchTab = addTab('Ricerca', 'cdms');
    const recentTab = addTab('Documenti recenti', 'cdms');
    updateTabState(searchTab.key, { cdmsFunzione: 'ricerca' });
    updateTabState(recentTab.key, { cdmsFunzione: 'recenti' });
    void openCdmsViewInTab(searchTab, APERTURA_FUNZIONE.ricerca);
    void openCdmsViewInTab(recentTab, APERTURA_FUNZIONE.recenti);
    setActiveTab(searchTab.key);
  }, [addTab, updateTabState, openCdmsViewInTab, setActiveTab]);

  // CDMS: una cartella dell'albero apre la lista filtrata in una scheda di cartella
  // (`listaNodo` del legacy), che le cartelle successive riusano. Da SXADV-6327 le
  // schede di cartella possono essere piu' d'una, per confrontare due cartelle: la
  // cartella va nella scheda attiva se e' di cartella o vuota (appena aperta col «+»),
  // altrimenti in una scheda di cartella libera, poi in una vuota, o in una nuova.
  const handleCdmsFolderClick = useCallback(
    (cdmsId: string, folderName: string) => {
      // Extract UUID from cdmsId (part after last |)
      const uuid = cdmsId.substring(cdmsId.lastIndexOf('|') + 1);
      // La scheda porta il nome della cartella; lista, dettaglio e link di ritorno sono
      // di "Gestione Documentale", come nel legacy (SXADV-5815.9).
      const opts = { viewName: 'cdmsRisorseList', title: folderName, titoloVista: 'Gestione Documentale', orderBy: 'nickname', filter: `exists(nodi[idNodoClass = '${uuid}'])` };
      const attiva = tabsRef.current.find((t) => t.key === activeTabRef.current);
      const cartella = (t: TabState) => isSchedaDocumentale(t) && t.cdmsFunzione === 'listaNodo';
      const aperta = attiva && (cartella(attiva) || schedaDocumentaleVuota(attiva))
        ? attiva
        : tabsRef.current.find((t) => cartella(t) && !t.loading)
          ?? tabsRef.current.find((t) => cartella(t))
          ?? tabsRef.current.find((t) => schedaDocumentaleVuota(t));
      if (aperta?.loading) return;
      const tab = aperta ?? addTab(folderName, 'cdms');
      if (tab.cdmsFunzione !== 'listaNodo') updateTabState(tab.key, { cdmsFunzione: 'listaNodo' });
      setActiveTab(tab.key);
      void openCdmsViewInTab(tab, opts);
    },
    [addTab, updateTabState, openCdmsViewInTab, setActiveTab],
  );

  // Campi digitati e non ancora spediti al server. Ogni richiesta si porta
  // dietro TUTTI i valori di form, quindi appena ne parte una l'insieme si
  // svuota: quello che resta qui e' esattamente cio' che il server non sa.
  const dirtyFieldsRef = useRef<Set<string>>(new Set());
  // Lo stesso, per scheda: dirtyFieldsRef e' unico per tutte le schede, e alla
  // chiusura di una scheda serve sapere se il SUO digitato e' ancora da spedire.
  const pendingByTabRef = useRef<Record<string, Set<string>>>({});
  // Le schede in attesa della risposta di PendingChanges: un secondo clic sulla
  // stessa «x» non manda una seconda verifica.
  const chiusuraInVerificaRef = useRef<Set<string>>(new Set());

  const handleFieldChange = useCallback(
    (name: string, value: unknown, caption?: PendingCaption) => {
      const tab = getActiveTabState();
      if (!tab) return;
      dirtyFieldsRef.current.add(name);
      (pendingByTabRef.current[tab.key] ??= new Set()).add(name);
      // Preserve arrays (multi-valued form fields like `assegnaInput`
      // where the server reads parameterValues() — legacy behavior).
      const stored = Array.isArray(value)
        ? value.map((v) => (v == null ? '' : String(v)))
        : value == null ? '' : String(value);
      tab.formValues[name] = stored;
      formValuesRef.current[tab.key] = tab.formValues;
      if (caption !== undefined) (tab.formCaptions ??= {})[name] = caption;
    },
    [getActiveTabState]
  );

  // Banner click: treat navigateTo as a menu item ID if it matches, else as an action
  const handleBannerClick = useCallback(
    (navigateTo: string) => {
      const label = findMenuLabel(menuItems, navigateTo);
      if (sidebarMode === 'cdms') {
        entraDalDocumentale(label ? { tipo: 'menu', menuId: navigateTo, label } : { tipo: 'azione', action: navigateTo });
      } else if (label) {
        handleMenuClick(navigateTo, label);
      } else if (!entraDallaHome({ tipo: 'azione', action: navigateTo })) {
        // Fall back to generic action (server decides what to do)
        handleAction(navigateTo);
      }
    },
    [menuItems, sidebarMode, entraDalDocumentale, handleMenuClick, handleAction, entraDallaHome],
  );

  // Ingresso di primo livello che NON ha una voce di menu (Gestione Profili
  // Menu, Aggiungi Albero): fa quello che fa handleMenuClick — intitola la
  // scheda alla funzione che si sta aprendo e chiede al server di ripartire da
  // zero (newTask), cosi' il percorso non si accoda a quello di prima
  // (SXADV-5783).
  const openFunctionByAction = useCallback(
    (label: string, action: string, params?: Record<string, string>, daWidget?: DaWidget): boolean => {
      const tab = getActiveTabState();
      if (!tab) return entraDallaHome({ tipo: 'funzione', label, action, params, daWidget });
      if (tab.loading) return false;
      // La scheda cambia funzione: la voce di menu di prima non e' piu' quella
      // aperta, e il pulsante che la segnava non deve restare acceso. Il widget
      // di provenienza c'e' solo se l'ingresso viene da un widget.
      updateTabState(tab.key, { label, menuId: undefined, functionAction: action, daWidget });
      handleAction(action, { ...params, newTask: '1' });
      return true;
    },
    [getActiveTabState, updateTabState, handleAction, entraDallaHome],
  );

  // SXADV-62: il clic su una riga di un widget apre il suo record come ingresso di
  // primo livello: la scheda prende il titolo del widget e la history riparte da zero.
  // Il record lo cerca ViewByKey con la chiave della riga. Dalla Home, come la lista
  // completa, non sovrascrive una sessione gia' in uso: ne apre una (SXADV-6276).
  // Le righe stanno solo sulla Home: se nel frattempo (ApriRecord e' asincrona)
  // l'utente e' passato a una scheda, quella non si tocca e il clic cade.
  const handleApriDettaglio = useCallback(
    (titolo: string, viewName: string, chiave: string, idWidget?: number) =>
      entraDallaHome({
        tipo: 'funzione', label: titolo, action: 'ViewByKey',
        params: { viewName, DOKey: chiave },
        daWidget: idWidget !== undefined ? { idWidget, titolo, chiave } : undefined,
      }, true),
    [entraDallaHome],
  );

  // SXADV-5999.2: «Naviga» su un widget apre la lista della sua ricerca, rifatta oggi,
  // nella scheda della Home e come ingresso di primo livello (vedi NavigaCommand).
  const handleNaviga = useCallback(
    (titolo: string, idWidget: number) => {
      const params = { idWidget: String(idWidget) };
      const daWidget = { idWidget, titolo };
      return activeTabRef.current === HOME_KEY
        ? entraDallaHome({ tipo: 'funzione', label: titolo, action: 'dashboard.Naviga', params, daWidget }, true)
        : openFunctionByAction(titolo, 'dashboard.Naviga', params, daWidget);
    },
    [openFunctionByAction, entraDallaHome],
  );

  // Esegue l'ingresso chiesto dalla Home (entraDallaHome), ora che la scheda di lavoro
  // e' quella attiva e i gestori la vedono. Il riferimento si svuota prima di partire,
  // quindi un ridisegno con gestori nuovi non lo ripete.
  useEffect(() => {
    const atteso = ingressoRef.current;
    if (!atteso || activeTab === HOME_KEY) return;
    ingressoRef.current = null;
    // Se nel frattempo e' diventata attiva un'altra scheda, l'ingresso non e' piu' suo.
    if (activeTab !== atteso.chiave) return;
    const ingresso = atteso.ingresso;
    switch (ingresso.tipo) {
      case 'menu': void handleMenuClick(ingresso.menuId, ingresso.label); break;
      case 'funzione': openFunctionByAction(ingresso.label, ingresso.action, ingresso.params, ingresso.daWidget); break;
      case 'azione': void handleAction(ingresso.action); break;
    }
  }, [ingressoNonce, activeTab, handleMenuClick, openFunctionByAction, handleAction]);

  // Request notification permission once on mount
  useEffect(() => {
    ensureNotificationPermission();
  }, []);

  // Fire native browser notifications for new banNotification banners.
  // Tracks "already notified" locally so refreshes don't re-notify.
  const notifiedBannerKeysRef = useRef<Set<string>>(new Set());
  // La notifica si clicca molto dopo: deve trovare il gestore di quel momento, non
  // quello del disegno che l'ha creata, per cui si era ancora nel gestionale (SXADV-5789).
  const handleBannerClickRef = useRef(handleBannerClick);
  useEffect(() => { handleBannerClickRef.current = handleBannerClick; }, [handleBannerClick]);
  useEffect(() => {
    const banners = loginInfo.banners || [];
    for (const b of banners) {
      if (b.banNotification === false) continue;
      const key = (b.text || '') + '|' + (b.banDate || '');
      if (b.notified || notifiedBannerKeysRef.current.has(key)) continue;
      notifiedBannerKeysRef.current.add(key);
      notify({
        title: 'Avviso',
        body: b.text || '',
        onClick: b.navigateTo ? () => handleBannerClickRef.current(b.navigateTo!) : undefined,
      });
    }
  }, [loginInfo.banners]);

  // Il campo e' stato scritto e non e' ancora partito con nessuna richiesta:
  // la riga in gestione ne tiene l'eco finche' il server non la rimanda
  // (SXADV-6048).
  const isFieldDirty = useCallback((name: string) => dirtyFieldsRef.current.has(name), []);

  // Manda al server le modifiche digitate nel pannello di riga e ancora non
  // spedite, indicando la riga a cui appartengono. Lo chiama il pannello quando
  // cambia record o quando si chiude: prima non succedeva niente fino al Salva,
  // e siccome i valori viaggiano con una chiave che NON dice la riga
  // (controlName.idViewstate: la riga la dice il navpath), il digitato sul
  // record precedente restava in mappa e finiva scritto sul record successivo
  // (SXADV-5735 e/f).
  //
  // I nomi spediti escono anche dalla mappa dei valori: il server adesso li ha,
  // e rimandarli su un'altra riga e' esattamente il travaso da evitare.
  const flushFieldEdits = useCallback((navpath: string) => {
    const tab = getActiveTabState();
    if (!tab || !navpath || dirtyFieldsRef.current.size === 0) return;
    // Con una richiesta gia' in volo handleAction non manda niente: non si
    // tolgono valori dalla mappa che nessuno ha spedito. Restano segnati come
    // da mandare e partiranno con la richiesta successiva.
    if (tab.loading) return;
    // I campi del pannello escono quando la risposta al Post arriva senza
    // errori (handleAction, panelFieldScope.ts): con un errore il server ha
    // annullato i valori, e il digitato deve poter ripartire.
    const rows = panelFieldRowsRef.current[tab.key];
    const names = [...dirtyFieldsRef.current].filter((n) => !rows?.has(n));
    void handleAction('Post', { navpath });
    for (const n of names) delete tab.formValues[n];
    formValuesRef.current[tab.key] = tab.formValues;
  }, [getActiveTabState, handleAction]);

  // Il pannello e' passato al rigo nuovo dopo un Nuovo: quello che ha ancora di
  // sporco e' stato scritto dopo l'invio e non e' del rigo che lascia. Esce dai
  // valori della scheda senza partire (MD-NUOVO-IN-VOLO).
  const discardFieldEdits = useCallback((names: readonly string[]) => {
    const tab = getActiveTabState();
    if (!tab) return;
    for (const n of names) {
      pendingByTabRef.current[tab.key]?.delete(n);
      if (!dirtyFieldsRef.current.delete(n)) continue;
      panelFieldRowsRef.current[tab.key]?.delete(n);
      delete tab.formValues[n];
      if (tab.formCaptions) delete tab.formCaptions[n];
    }
    formValuesRef.current[tab.key] = tab.formValues;
  }, [getActiveTabState]);
  const settleAddWait = useCallback(() => {
    dispatchAddWait({ type: 'settled', tabKey: activeTabRef.current });
  }, []);

  // Track which row is being edited in listEdit mode (navpath sent with Save/Post)
  // Use a ref to avoid triggering re-renders on every row switch
  const editNavpathRef = useRef<string | null>(null);
  // `releasing`: chi chiama e' una lista che se ne va e lascia la sua riga,
  // che si azzera solo se nessun altro l'ha gia' sostituita (SXADV-6146).
  const handleEditRow = useCallback(
    (navpath: string | null, releasing?: string) => {
      if (releasing !== undefined) {
        editNavpathRef.current = releasedEditRow(editNavpathRef.current, releasing);
        return;
      }
      editNavpathRef.current = navpath;
    },
    []
  );

  // Was the Nuovo/Add toolbar action just dispatched? Set in handleAction below,
  // consumed-and-cleared by ListRenderer's auto-open-panel effect (see
  // PendingAddContext) so it only fires right after a real Add, never on an
  // ordinary reload of a multiEdit list (where almost every row is "in edit
  // path" server-side). Covers the default "Add" command name — a handful of
  // views with a customAddCommand override won't get the auto-open, matching
  // their pre-existing behaviour (not a regression).
  const pendingAddRef = useRef(false);
  // currField della risposta arrivata mentre l'Add era armato: dice quale riga
  // e' quella nuova (SXADV-6011).
  const pendingAddFieldRef = useRef<string | null>(null);
  // Add sospeso da una domanda del server (conferma): torna armato quando la
  // richiesta viene rigiocata (SXADV-6010).
  const pendingAddOnReplayRef = useRef(false);
  const consumePendingAdd = useCallback((): PendingAdd => {
    const was = pendingAddRef.current;
    const currField = pendingAddFieldRef.current;
    pendingAddRef.current = false;
    pendingAddFieldRef.current = null;
    return was ? { currField } : false;
  }, []);

  // Tetto alle sessioni contemporanee (run property `session.limit`; 0 =
  // nessun limite, ed e' anche il valore che si vede su un server che non lo
  // manda). Il legacy disabilitava il "+" della barra schede quando il conto
  // era pieno (ui.js checkSessionLimit): qui il bottone si spegne allo stesso
  // modo e il clic, che antd lascia comunque passare, si ferma con un avviso.
  // Ogni area ha il suo conto, con lo stesso tetto: il gestionale conta le sue
  // schede, il documentale (che ha il suo «+» dal SXADV-6327) solo le schede di
  // cartella e quelle vuote; le sue funzioni no (schedeContateDalLimite).
  const atSessionLimit = sessionLimit > 0 && schedeContateDalLimite(tabs, sidebarMode).length >= sessionLimit;
  const schedeVisibili = schedeDiArea(tabs, sidebarMode);

  const handleTabChange = (key: string) => {
    setActiveTab(key);
    // Scheda ripristinata da un reload e mai aperta finora: si rende adesso.
    const tab = tabsRef.current.find((t) => t.key === key);
    if (tab?.restorePending) void loadRestoredTab(tab);
  };

  // La Home e' del gestionale: dal documentale si esce (SXADV-5789).
  const vaiAllaHome = () => {
    if (sidebarMode === 'cdms') {
      ultimaSchedaRef.current.cdms = activeTabRef.current;
      setSidebarMode('menu');
    }
    setActiveTab(HOME_KEY);
  };

  // Si torna al gestionale dov'era (SXADV-5789.4): Home compresa.
  const tornaAlGestionale = () => {
    ultimaSchedaRef.current.cdms = activeTabRef.current;
    setSidebarMode('menu');
    const ultima = ultimaSchedaRef.current.menu;
    const scheda = tabsRef.current.find((t) => t.key === ultima && !isSchedaDocumentale(t));
    handleTabChange(ultima === HOME_KEY ? HOME_KEY : scheda?.key ?? getWorkTab()?.key ?? HOME_KEY);
  };

  const handleTabEdit = (
    targetKey: React.MouseEvent | React.KeyboardEvent | string,
    action: 'add' | 'remove'
  ) => {
    if (action === 'add') {
      if (atSessionLimit) {
        feedback.warning(`Non si possono tenere aperte piu' di ${sessionLimit} sessioni: chiuderne una per aprirne un'altra.`);
        return;
      }
      addTab(undefined, sidebarMode);
    } else if (action === 'remove') {
      const key = typeof targetKey === 'string' ? targetKey : '';
      const closed = tabsRef.current.find((t) => t.key === key);
      if (!closed) return;
      // Chiudere la scheda chiude la sua Session sul server, e con lei le
      // modifiche non salvate: si chiede, con la stessa domanda del menu e del
      // ritorno indietro (SXADV-6301). Modifiche = digitato di QUELLA scheda non
      // ancora spedito, oppure Annulla acceso nella sua toolbar, oppure il server
      // (PendingChanges) che ne vede in una transazione qualunque della pila:
      // l'Annulla guarda solo quella in cima.
      const chiedi = () =>
        feedback.confirm('Richiesta di conferma', DOMANDA_MODIFICHE_NON_SALVATE, () => chiudiScheda(key));
      // Rilette al momento: durante l'attesa del server si puo' battere ancora.
      const modificheNelClient = () => {
        const t = tabsRef.current.find((x) => x.key === key);
        return (pendingByTabRef.current[key]?.size ?? 0) > 0 || schedaConModifiche(t?.toolbar);
      };
      if (modificheNelClient()) {
        chiedi();
        return;
      }
      if (chiusuraInVerificaRef.current.has(key)) return;
      chiusuraInVerificaRef.current.add(key);
      void api
        .postAction2('PendingChanges', { sid: closed.sid })
        .then((r) => (r as { modifiche?: unknown }).modifiche === true)
        // Senza risposta si resta al criterio del client, gia' negativo: si chiude.
        .catch(() => false)
        .then((modifiche) => {
          chiusuraInVerificaRef.current.delete(key);
          if (modifiche || modificheNelClient()) chiedi();
          else chiudiScheda(key);
        });
    }
  };

  const chiudiScheda = (key: string) => {
    const closed = tabsRef.current.find((t) => t.key === key);
    // Un secondo OK sulla stessa scheda (due domande aperte) non fa niente.
    if (!closed) return;
    // Si chiude la scheda di lavoro: la sostituisce quella che la chiusura
    // renderebbe attiva (la successiva, o la precedente se era l'ultima), anche
    // quando la si chiude stando sulla Home.
    if (workTabRef.current === key) {
      const prima = schedeDiArea(tabsRef.current, 'menu');
      const idx = prima.findIndex((t) => t.key === key);
      const resto = prima.filter((t) => t.key !== key);
      if (resto.length > 0) workTabRef.current = resto[Math.min(idx, resto.length - 1)].key;
    }
    // La scheda da attivare si sceglie qui e non dentro l'updater di setTabs:
    // setActiveTab fotografa lo scorrimento (SXADV-6008), e un updater
    // eseguito piu' tardi, nel render, rimetterebbe in memoria quello della
    // scheda appena chiusa.
    // Nella stessa area: dal documentale non si finisce su una scheda del gestionale.
    const prev = schedeDiArea(tabsRef.current, isSchedaDocumentale(closed) ? 'cdms' : 'menu');
    const idx = prev.findIndex((t) => t.key === key);
    const next = prev.filter((t) => t.key !== key);
    // activeTabRef e non activeTab: dopo la domanda la chiusura arriva da una
    // callback nata in un render precedente.
    if (activeTabRef.current === key && next.length > 0) {
      setActiveTab(next[Math.min(idx, next.length - 1)].key);
    } else if (next.length === 0) {
      setActiveTab('');
    }
    setTabs((p) => p.filter((t) => t.key !== key));
    dimenticaSidDocumentale(closed.sid);
    delete formValuesRef.current[key];
    delete pendingByTabRef.current[key];
    delete scrollByTabRef.current[key];
    // La Session resta viva sul server finche' non gliela si chiude: senza
    // questo si accumulano (e dopo un F5 le schede appena chiuse
    // ricomparirebbero, ricostruite da `panels`). Come il closeSession() del
    // client legacy.
    void api.postAction2('CloseSession', { sid: closed.sid }).catch(() => {});
    clearPendingUpload(closed.sid);
  };

  const currentTab = getActiveTabState();
  // La vista si disegna dallo stato di sessione della scheda, non solo dalla
  // risposta del server: tornando su una scheda i controlli rinascono, e senza
  // questo perdevano tutto quello che si era scritto e non ancora spedito
  // (SXADV-5989). Si ricalcola quando cambiano la vista o i formValues interi
  // (una risposta, un cambio di scheda), non a ogni tasto: i formValues si
  // aggiornano sul posto e i controlli, finche' restano montati, il valore
  // digitato ce l'hanno gia'.
  const currentUi = currentTab?.ui;
  const currentFormValues = currentTab?.formValues;
  const currentCaptions = currentTab?.formCaptions;
  const shownUi = useMemo(
    () => (currentUi && currentFormValues ? applyPendingValues(currentUi, currentFormValues, currentCaptions) : currentUi),
    [currentUi, currentFormValues, currentCaptions],
  );
  // Tornando su una scheda le sue aree scorrevoli ritrovano la posizione che
  // avevano quando la si e' lasciata (SXADV-6008), come nel legacy, dove i
  // pannelli delle sessioni restano nel DOM. Si riapplica per una finestra di
  // tempo: AG Grid disegna le righe dopo, ad altezze prima stimate e poi
  // misurate, e un valore oltre l'escursione del momento il browser lo tronca.
  // Si smette appena l'utente mette mano all'area, o se la scheda cambia vista
  // (un ingresso dal menu sulla scheda di lavoro): la fotografia era dell'altra.
  useLayoutEffect(() => {
    const saved = scrollByTabRef.current[activeTab];
    const root = tabContentRef.current;
    const uiNow = () => tabsRef.current.find((t) => t.key === activeTab)?.ui;
    if (!saved || !root || uiNow() !== saved.ui) return;
    let raf = 0;
    const start = performance.now();
    const USER_EVENTS = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
    const stop = () => {
      cancelAnimationFrame(raf);
      USER_EVENTS.forEach((t) => root.removeEventListener(t, stop, { capture: true }));
      root.removeAttribute(SCROLL_RESTORE_ATTR);
    };
    const step = () => {
      if (uiNow() !== saved.ui) { stop(); return; }
      applyScroll(root, saved.snap);
      if (performance.now() - start < SCROLL_RESTORE_WINDOW_MS) raf = requestAnimationFrame(step);
      else stop();
    };
    root.setAttribute(SCROLL_RESTORE_ATTR, '');
    USER_EVENTS.forEach((t) => root.addEventListener(t, stop, { capture: true, passive: true }));
    step();
    return stop;
  }, [activeTab]);
  // SXADV-6124: la Home rinasce e i widget arrivano dopo: si rimette la posizione mentre
  // la pagina cresce, finche' l'utente non scorre o un «Torna al widget» non decide lui.
  useLayoutEffect(() => {
    const root = tabContentRef.current;
    const top = homeScrollRef.current;
    if (activeTab !== HOME_KEY || !root || top <= 0 || mostraWidget != null) return;
    const start = performance.now();
    let raf = 0;
    const USER_EVENTS = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
    const stop = () => {
      homeRipristinoRef.current = false;
      cancelAnimationFrame(raf);
      USER_EVENTS.forEach((t) => root.removeEventListener(t, stop, { capture: true }));
    };
    homeRipristinoRef.current = true;
    const step = () => {
      // Azzerata nel frattempo (cambio azienda): la posizione era di un'altra dashboard.
      if (homeScrollRef.current !== top) return stop();
      root.scrollTop = top;
      if (root.scrollTop >= top - 1 || performance.now() - start > HOME_SCROLL_MAX_MS) stop();
      else raf = requestAnimationFrame(step);
    };
    USER_EVENTS.forEach((t) => root.addEventListener(t, stop, { capture: true, passive: true }));
    step();
    return stop;
    // mostraWidget si guarda solo all'ingresso sulla Home: dopo non conta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);
  const addWaiting = isAddWaiting(addWait, currentTab?.key);
  const addWaitValue = useMemo<AddWaitValue>(
    () => ({ waiting: addWaiting, settle: settleAddWait, discard: discardFieldEdits }),
    [addWaiting, settleAddWait, discardFieldEdits],
  );
  // While a pane owns the current viewstate its trail wins: the tab's `ui` is
  // still the enclosing view and its own trail stops short of the pane.
  const breadcrumbs = currentTab?.paneBreadcrumbs ?? currentTab?.ui?.breadcrumbs;

  // Viste che si ricaricano da sole: `refreshInterval` nella view (Comandi in
  // esecuzione ogni 3 s, Connessioni attive ogni 5). Come il loadUI.defer del
  // client legacy si rigioca la voce di menu che ha aperto la scheda, e solo
  // finche' la scheda e' in primo piano e mostra ancora quella vista. Un
  // Refresh non basta: ridisegna i dati gia' letti senza rifare l'elenco.
  // Senza, la lista restava ferma alla foto dell'apertura, dove la colonna
  // "SQL in esec." e' spesso vuota (SXADV-5782).
  const refreshTabKey = currentTab?.key;
  const refreshSid = currentTab?.sid;
  const refreshMenuId = currentTab?.menuId;
  const refreshUiData = currentTab?.uiData;
  const refreshSecs = refreshUiData?.refreshInterval;
  const refreshBlocked = !!currentTab?.loading;
  useEffect(() => {
    if (!refreshTabKey || !refreshSid || !refreshMenuId || !refreshSecs || refreshBlocked) return;
    const timer = window.setTimeout(async () => {
      const tab = tabsRef.current.find((t) => t.key === refreshTabKey);
      if (!tab || tab.loading || tab.menuId !== refreshMenuId) return;
      updateTabState(refreshTabKey, { loading: true, quietLoading: true });
      // Un errore si mostra una volta sola: da li' la scheda smette di
      // ricaricarsi, fino alla prossima volta che si apre la funzione.
      const stop = () => updateTabState(refreshTabKey, { uiData: { ...refreshUiData, refreshInterval: undefined } });
      try {
        const resp = await api.executeMenuItem(refreshMenuId, refreshSid);
        const r = resp as Record<string, unknown>;
        processResponse(refreshTabKey, resp, refreshSid);
        if (r.notLoggedIn || r.noSession || (resp.errors?.length ?? 0) > 0) stop();
      } catch {
        updateTabState(refreshTabKey, { loading: false });
        discardPendingFocus();
        stop();
      } finally {
        updateTabState(refreshTabKey, { quietLoading: false });
      }
    }, refreshSecs * 1000);
    return () => window.clearTimeout(timer);
  }, [refreshTabKey, refreshSid, refreshMenuId, refreshUiData, refreshSecs, refreshBlocked, updateTabState, processResponse]);

  // A pane that drives a viewstate of its own (TreeRenderer's detail) hands its
  // toolbar up here: from the moment the pane loads, the session's current
  // viewstate is the pane's record, and the toolbar rendered with the enclosing
  // view is stale — its Add still carries the old path and comes back
  // NoSession. See PaneToolbarContext.
  //
  // The pane hands up its BREADCRUMBS through the same channel and for the same
  // reason. Loading it pushes a history entry server-side, so the trail that
  // comes back already carries the way home — its first crumb is a BackTo onto
  // the enclosing view. TreeRenderer used to drop that trail, which is why a
  // tree+detail had no way back to the full-width tree short of leaving the
  // function and coming back (SXADV-5846).
  const currentTabKey = currentTab?.key;
  const setPaneToolbar = useCallback(
    (toolbar: ToolbarItem[], breadcrumbs?: string) => {
      if (currentTabKey) updateTabState(currentTabKey, { toolbar, paneBreadcrumbs: breadcrumbs });
    },
    [currentTabKey, updateTabState]
  );

  // Parse HTML breadcrumbs into structured items
  const parsedBreadcrumbs = useMemo(() => {
    if (!breadcrumbs) return [];
    // `html` is the crumb's own markup, kept so a breadcrumb-back can rebuild
    // the shortened trail by re-joining the crumbs that survive it — no
    // re-parse, and the indexes can't drift from what's on screen.
    const items: { title: string; html: string; action?: string; navpath?: string; option1?: string; isBack?: boolean }[] = [];
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${breadcrumbs}</div>`, 'text/html');
    doc.querySelectorAll('.breadcrumbElement, [onclick]').forEach((el) => {
      const rawTitle = (el.getAttribute('title') || el.textContent || '');
      // The "go back one step" element is marked with a leading "<<" — keep a
      // flag so it can render with a clear back-link affordance (item 5455.0).
      const isBack = /^\s*<<\s*/.test(rawTitle);
      const title = rawTitle.replace(/^\s*<<\s*/, '');
      const onclick = el.getAttribute('onclick') || '';
      const m = onclick.match(/doAction[23]?\(\s*'([^']+)'(?:\s*,\s*'([^']*)')?(?:\s*,\s*'([^']*)')?\s*\)/);
      if (title) {
        items.push({
          title,
          html: el.outerHTML,
          action: m?.[1],
          navpath: m?.[2],
          option1: m?.[3],
          isBack,
        });
      }
    });
    return items;
  }, [breadcrumbs]);

  // Copyright line: shown only when the view leaves room for it at the foot of
  // the tab. It is positioned out of flow (see .view-copyright), so it never
  // shortens the view — a grid sized to fill the tab keeps the full height and
  // the label simply doesn't appear, which is what the legacy UI effectively
  // did: the .ftl templates closed the page with <br/><br/>… + the label, so it
  // sat past the fold and only surfaced on short pages (SXADV-5688.2).
  //
  // It is taken away at once but put back only after the room has stayed free
  // for a moment: a view still settling (a tab's content swapped by ChangeTab, a
  // grid growing to its measured height) would otherwise flash it for as long
  // as the settling lasts — a blink testers can see and cannot photograph.
  const [copyrightFits, setCopyrightFits] = useState(false);
  const copyrightRevealTimer = useRef<number | undefined>(undefined);
  const copyrightHasRoom = useCallback((): boolean => {
    const tc = tabContentRef.current;
    if (!tc) return false;
    const COPYRIGHT_H = 26; // label box + the gap that keeps it off the content
    const tcRect = tc.getBoundingClientRect();
    const limit = tcRect.bottom - (parseFloat(getComputedStyle(tc).paddingBottom) || 0) - COPYRIGHT_H;
    // Deepest bottom edge actually painted by the view. Elements that scroll
    // internally, grids (JS-sized to fill their panel) and the bottom area of a
    // two-area view (flexed down to the foot of the tab, whatever its current
    // tab holds) own their whole box — recursing into them says nothing about
    // free space. Measured through its children, a short tab in that area
    // ("Dettagli Fatturabili") left the label painted inside the panel
    // (SXADV-5688.2). Everything else is measured through its children, so a
    // container stretched by flex but holding a short form reports the form's
    // bottom, not its own.
    const contentBottom = (el: HTMLElement, depth: number): number => {
      if (el.scrollHeight > el.clientHeight + 1) return el.getBoundingClientRect().bottom;
      if (el.classList.contains('ag-root-wrapper') || el.classList.contains('view-split-bottom')) {
        return el.getBoundingClientRect().bottom;
      }
      let max = -Infinity;
      if (depth < 24) {
        for (const child of Array.from(el.children) as HTMLElement[]) {
          if (child.classList.contains('view-copyright')) continue;
          const cs = getComputedStyle(child);
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'absolute' || cs.position === 'fixed') continue;
          max = Math.max(max, contentBottom(child, depth + 1));
          if (max > limit) return max; // already out of room — stop descending
        }
      }
      // A leaf occupies its own box (nothing inside to measure it by).
      return max === -Infinity ? el.getBoundingClientRect().bottom : max;
    };
    return contentBottom(tc, 0) <= limit;
  }, []);
  const measureCopyrightRoom = useCallback(() => {
    window.clearTimeout(copyrightRevealTimer.current);
    if (!copyrightHasRoom()) {
      setCopyrightFits(false);
      return;
    }
    copyrightRevealTimer.current = window.setTimeout(() => {
      if (copyrightHasRoom()) setCopyrightFits(true);
    }, 400);
  }, [copyrightHasRoom]);
  // Layout effect: a view that no longer leaves room loses the label before the
  // browser paints it, not one frame later.
  useLayoutEffect(() => {
    measureCopyrightRoom();
    // Grids and fonts settle a frame (and a beat) later — re-measure after both.
    const raf = requestAnimationFrame(measureCopyrightRoom);
    const timer = window.setTimeout(measureCopyrightRoom, 350);
    const tc = tabContentRef.current;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measureCopyrightRoom) : null;
    if (tc && ro) {
      ro.observe(tc);
      // The tab keeps its size while its inside is rearranged — dragging the
      // form/panel splitter, a grid settling on its measured height. Watch the
      // regions that do change so the label follows the room they leave.
      tc.querySelectorAll<HTMLElement>('.view-container, .view-body, .view-split-form, .view-split-bottom, .list-container')
        .forEach((el) => ro.observe(el));
    }
    window.addEventListener('resize', measureCopyrightRoom);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      window.clearTimeout(copyrightRevealTimer.current);
      ro?.disconnect();
      window.removeEventListener('resize', measureCopyrightRoom);
    };
  }, [measureCopyrightRoom, isHome, currentTab?.key, currentTab?.ui, currentTab?.loading, collapsed, sidebarWidth, immersive]);

  // L'ingranaggio del cambio azienda/sede sta al centro dello spazio di lavoro,
  // in asse con le scritte della Home, non al centro dello schermo (SXADV-5980.a).
  // Il cambio riporta sulla Home, che e' un altro .tab-content: si rimisura.
  const [gearAt, setGearAt] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!contextChanging) return;
    const measure = () => {
      // Il box client, senza la barra di scorrimento: e' su quello che si
      // centrano le scritte (col bordo esterno l'ingranaggio cadeva 7 px a destra).
      const el = tabContentRef.current;
      const b = el?.getBoundingClientRect();
      const r = el && b
        ? { left: b.left + el.clientLeft, top: b.top + el.clientTop, width: el.clientWidth, height: el.clientHeight }
        : null;
      const c = centroIngranaggio(r, { width: window.innerWidth, height: window.innerHeight });
      setGearAt((prev) => (prev && prev.x === c.x && prev.y === c.y ? prev : c));
    };
    measure();
    const tc = tabContentRef.current;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (tc && ro) ro.observe(tc);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [contextChanging, isHome, currentTab?.key, collapsed, sidebarWidth, immersive]);

  const APPBAR_WIDTH = 48;
  // Collapsed, the sidebar is a rail of module glyphs: 48px, the width of the
  // app bar beside it, instead of antd's 80px default (SXADV-5454.5). The
  // matching Menu width override lives in global.css.
  const siderWidth = collapsed ? 48 : sidebarWidth;

  // ChangePasswordModal owns the form + inline validation; opened on demand.
  const showChangePasswordDialog = useCallback(() => setChangePasswordOpen(true), []);

  /* Modalità immersiva — vedi docs/planned/20260817_immersive_zoom_hotkeys_spec.md.
     Nasconde app bar, sidebar, header e strip sessioni: ~86px verticali e ~310
     orizzontali. La toolbar del record NON sparisce: sta nel content ed è ciò
     che serve mentre si lavora.

     Ci si accompagna il fullscreen del browser, unico modo di recuperare anche
     i ~90px della sua chrome. Va chiesto dentro il gesto dell'utente (click o
     tasto), non da un effect, altrimenti il browser lo rifiuta. */
  // Il fullscreen si spegne solo se l'abbiamo acceso noi: l'utente può esserci
  // già arrivato per conto suo, e non è cosa nostra da disfare.
  const ownsFullscreenRef = useRef(false);

  const enterImmersive = useCallback(() => {
    setImmersive(true);
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) {
      el.requestFullscreen().then(() => { ownsFullscreenRef.current = true; }).catch(() => {});
    }
  }, [setImmersive]);

  const exitImmersive = useCallback(() => setImmersive(false), [setImmersive]);

  // L'uscita arriva da tre parti — Esc (registrata dal provider), il pulsante
  // flottante, F11 — quindi il fullscreen si chiude di conseguenza qui, una
  // volta sola, invece che su ognuna delle tre.
  useEffect(() => {
    if (immersive) return;
    if (ownsFullscreenRef.current && document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    ownsFullscreenRef.current = false;
  }, [immersive]);

  // A schermo intero Esc è del browser, non nostro: la pagina non vede il tasto,
  // e senza questo riallineamento si uscirebbe dal fullscreen restando immersivi
  // — chrome del browser tornata, header dell'applicazione ancora nascosto.
  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement && ownsFullscreenRef.current) {
        ownsFullscreenRef.current = false;
        setImmersive(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [setImmersive]);

  // La modalità non sopravvive alla Shell: al logout si torna alla schermata di
  // login, che non ha né chrome da nascondere né un modo per uscirne.
  useEffect(() => () => {
    setImmersive(false);
    if (ownsFullscreenRef.current && document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    ownsFullscreenRef.current = false;
  }, [setImmersive]);

  /* Ambito dello zoom griglia: sessione + vista. Chi zooma i righi lo fa per
     lavorare su più record — apre il dettaglio di un rigo, torna, apre il
     successivo — quindi il ritorno deve ritrovare lo schermo com'era. Con lo
     zoom memorizzato per ambito non c'è niente da azzerare alla navigazione: la
     vista di dettaglio nuova non ha una voce e si vede intera, al ritorno la
     griglia si rizooma da sé. Calcolato in render, non in un effect, o la vista
     nuova si dipingerebbe per un frame con lo zoom di quella vecchia. */
  const zoomScope = `${activeTab}|${currentTab?.ui?.viewName ?? ''}`;

  /* Tasto della modalità immersiva.

     F11 **deliberatamente non è legata**: il keydown arriva alla pagina e
     `preventDefault` ferma davvero il fullscreen nativo — verificato — ma è
     proprio questo il problema, l'applicazione si approprierebbe di una
     funzione del browser che l'utente si aspetta di trovare dov'è sempre stata.
     Shift+F11 resta nella stessa famiglia di tasti, non è rivendicata da nessun
     browser, e lascia F11 al suo mestiere.

     `allowWhileTyping`: è un tasto funzione, non digita niente, e passare a
     schermo intero mentre si compila un campo è legittimo. Senza, la
     scorciatoia sembra rotta ogni volta che il fuoco è dentro un input — che
     durante la compilazione di una testata è la condizione normale.

     Sui portatili però la fila dei funzione non è sempre raggiungibile: dove
     F11 di fabbrica è un tasto multimediale ci vuole anche `fn`, e una combo
     a tre tasti tenuti insieme o non arriva alla pagina o non si prova
     nemmeno (SXADV-5744.1, portatile Dell). Da qui la seconda combo:
     `Ctrl+Shift+F` sta sulla fila alfabetica, nessun browser la rivendica,
     ed è la stessa azione — due strade per la stessa porta, non due
     comportamenti. */
  const toggleImmersive = useCallback(
    () => (immersive ? exitImmersive() : enterImmersive()),
    [immersive, exitImmersive, enterImmersive],
  );
  useHotkey('Shift+F11', toggleImmersive, { allowWhileTyping: true });
  useHotkey('Ctrl+Shift+F', toggleImmersive, { allowWhileTyping: true });

  type AppBarButton = {
    key: string;
    icon: React.ReactNode;
    tooltip: string;
    onClick: () => void;
    visible: boolean;
    badge?: boolean;
    badgeCount?: number;
    danger?: boolean;
    // Persistent "this is what you are looking at" highlight (SXADV-5784.1).
    // Only buttons that open something durable set it; one-shot actions
    // (logout, cambio password, modali) get the press feedback only.
    active?: boolean;
    // Spento a vista ma cliccabile, come il «+» delle schede al limite di
    // sessioni: il clic spiega perche' non si apre (SXADV-5786).
    off?: boolean;
  };

  // The menu function the active tab is showing, if it was opened from the menu
  // or from one of the app-bar shortcuts.
  const activeMenuId = currentTab?.menuId;

  // Corpo del carattere dell'interfaccia (SXADV-5745): e' una preferenza
  // personale, quindi vive nel menu utente insieme a login/profilo/uscita e non
  // si prende pixel di chrome — che e' proprio cio' che il ticket chiede di
  // restituire all'area di editing.
  const { density, setDensity } = useDensity();

  // Testata che cede pezzi quando non ci sta (SXADV-5907.3): perche' Azienda/Sede
  // si leggano per intero cedono, in quest'ordine, Rel., logo azienda, etichette,
  // logo grande e riquadro utente (login, profilo e release restano nel menu
  // utente). Vedi headerFit.ts.
  const headerRef = useRef<HTMLElement>(null);
  const refitHeader = useHeaderFit(headerRef, [
    immersive, density, loginInfo.customerKey, loginInfo.sede, loginInfo.aziende, loginInfo.sedi,
    loginInfo.login, loginInfo.profile, loginInfo.dbVersion, loginInfo.logoaz, loginInfo.alfa, loginInfo.brand,
  ]);

  // Session-level functions, kept in both sidebar modes.
  const commonBarButtons: AppBarButton[] = [
    { key: 'logout', icon: <LogoutOutlined />, tooltip: 'Esci', onClick: onLogout, visible: true, danger: true },
    // Hidden when the credentials live in an external IdP (SSO): there the
    // password is not ours to change.
    { key: 'changePwd', icon: <LockOutlined />, tooltip: 'Cambio Password', onClick: () => showChangePasswordDialog(), visible: loginInfo.changePassword !== false },
    // Solo l'ingresso: in immersiva questa barra non c'è più, si esce con Esc o
    // col pulsante flottante.
    { key: 'immersive', icon: <FullscreenOutlined />, tooltip: 'Schermo intero (Ctrl+Shift+F o Shift+F11)', onClick: enterImmersive, visible: true },
  ];

  // The menu/documentale toggle, in both modes too. It comes after Posta
  // Elettronica so that Schermo intero stays near the top, right after the
  // session functions (SXADV-5955; Nuova sessione sits between Esci and Cambio
  // Password since SXADV-5786); in documentale mode there is no email button
  // and it follows Schermo intero.
  const cdmsToggleButton: AppBarButton =
    { key: 'cdms', icon: sidebarMode === 'cdms' ? <AppstoreOutlined /> : <FileTextOutlined />, tooltip: sidebarMode === 'cdms' ? 'Gestionale' : 'Documentale', onClick: () => sidebarMode === 'cdms' ? tornaAlGestionale() : enterDocumentale(), visible: !!loginInfo.cdms, active: sidebarMode === 'cdms' };

  // Nuova sessione anche qui, subito dopo Esci, come nel legacy (SXADV-5786):
  // e' il «+» della barra schede, con lo stesso gestore (limite di sessioni
  // compreso). Anche nel documentale, che dal SXADV-6327 ha il suo «+».
  const newSessionButton: AppBarButton = {
    key: 'newSession',
    icon: <PlusSquareOutlined />,
    tooltip: atSessionLimit ? `Limite di ${sessionLimit} sessioni raggiunto` : 'Nuova sessione',
    onClick: () => handleTabEdit('', 'add'),
    visible: true,
    off: atSessionLimit,
  };

  const [esciButton, ...dopoEsciButtons] = commonBarButtons;
  const appBarButtons: AppBarButton[] = [
    esciButton,
    newSessionButton,
    ...dopoEsciButtons,
    { key: 'email', icon: <MailOutlined />, tooltip: 'Posta Elettronica', onClick: () => handleMenuClick('menu.emailSent', 'Posta Elettronica'), visible: !!loginInfo.emailSent, active: activeMenuId === 'menu.emailSent' },
    cdmsToggleButton,
    // Agenda nascosta per ora: il pannello agenda non è ancora portato sul
    // client React. Per riattivarla: visible: !!loginInfo.agendaList
    { key: 'agenda', icon: <CalendarOutlined />, tooltip: 'Agenda', onClick: () => api.postAction2('ViewAgenda'), visible: false },
    { key: 'areaDoc', icon: <PrinterOutlined />, tooltip: 'Area Documenti', onClick: () => handleMenuClick('menu.cdmsRisorseDocAreaList', 'Area Documenti'), visible: !!loginInfo.areaDocumenti, active: activeMenuId === 'menu.cdmsRisorseDocAreaList' },
    { key: 'help', icon: <QuestionCircleOutlined />, tooltip: 'Aiuto', onClick: () => {
      const fw = (window as unknown as Record<string, unknown>).FreshworksWidget as ((...args: unknown[]) => void) | undefined;
      if (fw) fw('open');
    }, visible: !!loginInfo.assistenza },
    { key: 'avvisi', icon: <BellOutlined />, tooltip: 'Avvisi', onClick: () => handleMenuClick('menu.avvisi', 'Avvisi'), visible: !!loginInfo.avvisi, active: activeMenuId === 'menu.avvisi' },
    { key: 'notifier', icon: <BulbOutlined />, tooltip: 'Notifiche', onClick: () => handleMenuClick('menu.notifications', 'Notifiche'), visible: !!loginInfo.notifications, badge: true, active: activeMenuId === 'menu.notifications' },
    { key: 'banners', icon: <NotificationOutlined />, tooltip: 'Banner Informativi', onClick: () => setBannersModalOpen(true), visible: !!(loginInfo.banners && loginInfo.banners.length > 0), badgeCount: loginInfo.banners?.length || 0 },
    // Le tre funzioni qui sotto sono ingressi di primo livello come una voce di
    // menu, e come quelle devono intitolare la scheda e far ripartire il
    // percorso da zero: le prime due sono voci di menu invisibili (menu.xml,
    // `_$commstatList`/`_$jdbcstatList`) e il client legacy le apriva per id, la
    // terza non ha voce di menu e passa da openFunctionByAction (SXADV-5783).
    // Il tooltip e' "Gestione Profili" come nel documentale (SXADV-5784.Z); la
    // scheda resta intitolata alla funzione.
    { key: 'profmanager', icon: <TeamOutlined />, tooltip: 'Gestione Profili', onClick: () => openFunctionByAction('Gestione Profili', 'ProfileManager', { navpath: 'menu' }), visible: true, active: currentTab?.functionAction === 'ProfileManager' },
    { key: 'stats', icon: <ClockCircleOutlined />, tooltip: 'Comandi in esecuzione', onClick: () => handleMenuClick('menu._$commstatList', 'Comandi in esecuzione'), visible: true, active: activeMenuId === 'menu._$commstatList' },
    { key: 'jdbc', icon: <DatabaseOutlined />, tooltip: 'Connessioni attive', onClick: () => handleMenuClick('menu._$jdbcstatList', 'Connessioni attive'), visible: true, active: activeMenuId === 'menu._$jdbcstatList' },
    { key: 'expb', icon: <BuildOutlined />, tooltip: 'Costruttore Espressioni', onClick: () => handleMenuClick('menu.expBuilderList', 'Costruttore Espressioni'), visible: true, active: activeMenuId === 'menu.expBuilderList' },
  ];

  // Documentale mode swaps the gestionale functions for the documentale ones —
  // the toolbar of the legacy documentale client (newdocs.js): gestione profili
  // e utenti (admin), aggiungi albero (admin), cestino. Its "Gestionale"
  // button has no counterpart: the documentale is integrated here, and the
  // toggle above already goes back to the menu (SXADV-5790). Its wiki button is
  // not offered: that wiki is obsolete and no longer exists, the documentation
  // now lives in the database as per-field help (SXADV-5818.2).
  const cdmsBarButtons: AppBarButton[] = [
    esciButton,
    newSessionButton,
    ...dopoEsciButtons,
    cdmsToggleButton,
    { key: 'cdmsProfili', icon: <TeamOutlined />, tooltip: 'Gestione Profili', onClick: () => openCdmsFunzione('profili'), visible: !!loginInfo.cdmsAdmin },
    { key: 'cdmsUtenti', icon: <IdcardOutlined />, tooltip: 'Gestione Utenti', onClick: () => openCdmsFunzione('utenti'), visible: !!loginInfo.cdmsAdmin },
    { key: 'cdmsNewTree', icon: <FolderAddOutlined />, tooltip: 'Aggiungi Albero', onClick: () => openCdmsFunzione('nuovoAlbero'), visible: !!loginInfo.cdmsAdmin },
    { key: 'cdmsTrash', icon: <DeleteOutlined />, tooltip: 'Cestino', onClick: () => openCdmsFunzione('cestino'), visible: true },
  ];

  const visibleBarButtons = (sidebarMode === 'cdms' ? cdmsBarButtons : appBarButtons).filter((b) => b.visible);

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      {/* Global in-flight hint; suppressed while the heavy async-job overlay is up */}
      <TopProgressBar active={requestActive && !currentTab?.loading} />
      {/* Prominent busy overlay for the multi-second Azienda/Sede switch — an
          in-tree dimmed backdrop so it inherits the theme and can't be missed
          (the static toast rendered invisibly under the CSS-var theme). SXADV-5542 */}
      {/* Niente scritta ne' sfondo scuro: un messaggio al centro dello schermo che
          dura un attimo sembrava un errore (SXADV-5980). Resta l'ingranaggio che
          gira, come chiede il collaudo, e uno strato trasparente che ferma i clic
          finche' il cambio non e' finito (un secondo cambio a meta' del primo). */}
      {contextChanging && (
        <div
          role="status"
          aria-label="Cambio di azienda o sede in corso"
          style={{ position: 'fixed', inset: 0, zIndex: 3000, cursor: 'wait', background: 'transparent' }}
        >
          {/* Il posizionamento sta sul contenitore: l'animazione di `spin` scrive
              `transform` sull'icona e cancellerebbe il translate. */}
          <div
            className="context-change-gear"
            style={{
              position: 'absolute',
              left: gearAt ? gearAt.x : '50%',
              top: gearAt ? gearAt.y : '50%',
              transform: 'translate(-50%, -50%)',
              display: 'flex',
            }}
          >
            {/* Colore fisso, non quello della testata: il bkColor e' ancora
                quello dell'azienda che si lascia, e con un'azienda rossa
                l'ingranaggio sembrava un errore (SXADV-5980.z). Il grigio del
                token si legge sia sul chiaro sia sullo scuro (tokens.css). */}
            <SettingOutlined spin style={{ fontSize: 40, color: 'var(--app-context-gear)' }} />
          </div>
        </div>
      )}
      {/* Uscita dalla modalità immersiva: senza header spariscono anche utente,
          profilo e sede, quindi una via d'uscita deve restare sempre visibile
          (Esc da sola non si scopre). */}
      {immersive && (
        <Tooltip title="Esci da schermo intero (Esc)" placement="left">
          <Button
            className="immersive-exit"
            type="text"
            icon={<FullscreenExitOutlined />}
            onClick={exitImmersive}
            aria-label="Esci da schermo intero"
          />
        </Tooltip>
      )}
      {/* Vertical app bar */}
      {!immersive && (
      <div className="app-bar">
        {visibleBarButtons
          .map((b) => (
            <Tooltip key={b.key} title={b.tooltip} placement="right">
              <Badge
                count={b.badgeCount || 0}
                dot={b.badge && !b.badgeCount}
                size="small"
                offset={b.badgeCount ? [-2, 6] : [-4, 4]}
                overflowCount={99}
                // azzurro e non rosso: e' un conteggio, non un errore (SXADV-5639, 5454.2)
                color={b.badgeCount || b.badge ? 'var(--app-badge-bg)' : undefined}
              >
                <Button
                  type="text"
                  danger={b.danger}
                  icon={b.icon}
                  onClick={b.onClick}
                  aria-label={b.key === 'newSession' ? 'Nuova sessione' : b.tooltip}
                  className={['app-bar-btn', b.active && 'app-bar-btn-active', b.off && 'app-bar-btn-off'].filter(Boolean).join(' ')}
                  aria-current={b.active ? 'true' : undefined}
                  aria-disabled={b.off || undefined}
                />
              </Badge>
            </Tooltip>
          ))}
      </div>
      )}

      {/* Sidebar with menu */}
      {!immersive && (
      <div
        // Nel Documentale espanso la colonna e' flessibile e l'albero prende lo
        // spazio che resta (SXADV-6326, global.css).
        className={sidebarMode === 'cdms' && !collapsed ? 'sidebar sidebar-cdms' : 'sidebar'}
        style={{
          width: siderWidth,
          minWidth: siderWidth,
          height: '100vh',
          position: 'fixed',
          left: APPBAR_WIDTH,
          top: 0,
          bottom: 0,
          overflow: 'auto',
          background: '#fff',
          borderRight: '1px solid #e8e8e8',
          // Don't animate width while dragging — the transition fights the drag.
          transition: 'width 0.2s',
          zIndex: 99,
        }}
      >
        {/* Right-edge drag handle to resize the expanded sidebar (SXADV-5454.0.a) */}
        {!collapsed && (
          <div
            className="sidebar-resize-handle"
            onMouseDown={startSidebarResize}
            role="separator"
            aria-orientation="vertical"
            aria-label="Ridimensiona menu"
            style={{ left: APPBAR_WIDTH + siderWidth - 3 }}
          />
        )}
        {/* The sidebar's coloured band must stay exactly as tall as the main
            header — they read as one continuous strip across the top of the app,
            and any difference shows up as a step at the sidebar edge. Both derive
            from --app-header-h (SXADV-5742). */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: collapsed ? 'center' : 'flex-end', gap: 8, height: 'var(--app-header-h)', boxSizing: 'border-box', padding: collapsed ? '0' : '0 8px', background: headerColor(loginInfo.bkColor) }}>
          <Tooltip title={collapsed ? 'Espandi menu' : 'Comprimi menu'} placement="right">
            <Button
              type="text"
              aria-label={collapsed ? 'Espandi menu' : 'Comprimi menu'}
              style={{ color: '#fff' }}
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed(!collapsed)}
            />
          </Tooltip>
        </div>
        {/* Vendor mark, on white rather than on the coloured band. logo_dx is a
            dark-navy wordmark on transparency: over the brand background it had
            almost no contrast, and shrinking the band to header height (5742)
            made it unreadable. Below the band it sits on white at a legible size
            and costs the editing area nothing — the sidebar is not where the
            vertical budget is tight. */}
        {!collapsed && (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '10px 12px 6px' }}>
            {/* The asset is 386×128 with generous transparent margins, so the
                wordmark itself is much smaller than the box — it needs a
                generous height to read at all. */}
            <img src="/entrasp/images/logos/logo_dx.png" alt="Sixtema" style={{ maxHeight: 58, maxWidth: '85%', minWidth: 0, objectFit: 'contain' }} />
          </div>
        )}
        {/* La casetta sta accanto alla ricerca, dove l'occhio va gia' a cercare il
            menu, e non nella barra verticale (Luca, 01/10, SXADV-62). Resta anche col
            menu compresso e col documentale, dove la ricerca non c'e'. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: collapsed ? 'center' : undefined, padding: collapsed ? '8px 0' : '0 12px 8px' }}>
          <Tooltip title="Torna alla Home" placement={collapsed ? 'right' : 'bottom'}>
            <Button
              aria-label="Torna alla Home"
              aria-pressed={isHome}
              type={isHome ? 'primary' : 'default'}
              icon={<HomeOutlined />}
              onClick={vaiAllaHome}
            />
          </Tooltip>
          {sidebarMode === 'menu' && !collapsed && (
            <Input
              placeholder="Cerca nel menu..."
              prefix={<SearchOutlined />}
              allowClear
              value={menuFilter}
              onChange={(e) => setMenuFilter(e.target.value)}
            />
          )}
        </div>
        {sidebarMode === 'menu' ? (
          <>
            <ConfigProvider theme={{ components: { Menu: { itemHeight: 28, itemColor: 'rgba(0,0,0,0.88)', itemHoverColor: '#1677ff', subMenuItemBg: '#eaeef5', popupBg: '#eaeef5', itemBg: '#fff', itemSelectedColor: '#1677ff', itemSelectedBg: '#e6f4ff', itemMarginBlock: 0, itemMarginInline: 0, iconMarginInlineEnd: 8 } } }}>
              <Menu
                key={menuNonce}
                mode="inline"
                inlineCollapsed={collapsed}
                // Collassato: popup a clic e dentro la finestra (SXADV-6264/6270/6271).
                {...sidebarMenuBehaviour(collapsed)}
                items={buildMenuItems(filteredMenu, 0, collapsed, headerColor(loginInfo.bkColor))}
                // Controlled selection: the internal (uncontrolled) one is lost on
                // every remount (menuNonce) and is per-Menu, not per-tab. Keying it
                // off the active tab keeps the open function highlighted and makes
                // the highlight follow tab switches (SXADV-5784.2).
                selectedKeys={currentTab?.menuId ? [currentTab.menuId] : []}
                {...(menuOpenKeys !== undefined ? { openKeys: menuOpenKeys } : {})}
                onClick={({ key }) => {
                  const label = findMenuLabel(menuItems, key) || key;
                  handleMenuClick(key, label);
                }}
              />
            </ConfigProvider>
          </>
        ) : (
          <Suspense fallback={<div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>}>
            <CdmsTree
              collapsed={collapsed}
              onFolderClick={handleCdmsFolderClick}
            />
          </Suspense>
        )}
      </div>
      )}

      {/* Main content. In immersiva l'area riprende i margini della chrome
          nascosta e occupa tutta la finestra. */}
      <Layout style={{ marginLeft: immersive ? 0 : APPBAR_WIDTH + siderWidth, transition: 'margin-left 0.2s', minWidth: 0, maxWidth: immersive ? '100vw' : `calc(100vw - ${APPBAR_WIDTH + siderWidth}px)`, height: '100vh', overflow: 'hidden' }}>
        {!immersive && (
        <Header
          ref={headerRef}
          className="app-header"
          style={{
            padding: '0 16px',
            background: headerColor(loginInfo.bkColor),
            // Tre colonne e non una riga flex: con flex il blocco centrale stava
            // nel mezzo dello spazio AVANZATO fra logo e utente, che hanno
            // larghezze diverse, e Azienda/Sede finivano spostati rispetto
            // all'area di lavoro sotto (SXADV-5639, 5454.1B). Le due colonne
            // laterali si dividono il resto in parti uguali, cosi' il centro e'
            // il centro della testata, cioe' dell'area sotto; non scendono sotto
            // il proprio contenuto, e quando lo spazio manca e' il centro a
            // stringersi.
            display: 'grid',
            gridTemplateColumns: 'minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr)',
            alignItems: 'center',
            columnGap: 16,
            // Vertical density (SXADV-5742): the header is the single largest
            // fixed band above the editing area. Height and logo size come from
            // the chrome scale in tokens.css so the whole band can be retuned in
            // one place instead of here and in the <img> below.
            height: 'var(--app-header-h)',
            minHeight: 'var(--app-header-h)',
            lineHeight: 'normal',
          }}
        >
          {/* Left: product logo (brand-driven) + ALFA env badge + release.
              Pandora instances show the new Pandora mark (SXADV-6115: navy on an
              opaque white ground, so it sits on a white plate over the coloured
              band); Nebula instances keep logo_sx.png. "Rel." sits beside the mark for topical grouping and is
              prefixed "Rel." (SXADV-5454.2A). ALFA goes between the two, as in the
              classic client ("PANDORA ALFA"): it qualifies the product, not the
              release. The server raises the flag (SXADV-5454.2B). */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, justifySelf: 'start' }}>
            <img
              src={productLogo(loginInfo.brand)}
              alt={loginInfo.brand || 'Pandora'}
              className={loginInfo.brand === 'Pandora' ? 'hdr-product-logo product-logo-plate' : 'hdr-product-logo'}
              style={{ objectFit: 'contain', flexShrink: 0 }}
              onLoad={refitHeader}
            />
            {loginInfo.alfa && <span className="alfa-badge">ALFA</span>}
            {loginInfo.dbVersion && (
              <Text className="hdr-release" style={{ color: '#fff', whiteSpace: 'nowrap', opacity: 0.9, fontSize: 12 }}>Rel. {loginInfo.dbVersion}</Text>
            )}
          </div>

          {/* Center: company/site selectors */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap', justifyContent: 'center', minWidth: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
              {loginInfo.aziende && loginInfo.aziende.length === 1 && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}>
                  <Text style={hdrLabelStyle}>Azienda:</Text>
                  <Text strong style={{ color: '#fff' }}>{loginInfo.aziende[0].text}</Text>
                </div>
              )}
              {loginInfo.aziende && loginInfo.aziende.length > 1 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'nowrap', whiteSpace: 'nowrap', minWidth: 0 }}>
                  <Text style={hdrLabelStyle}>Azienda:</Text>
                  {/* La descrizione sta in un input selezionabile, come nel
                      legacy: si copia il codice azienda (SXADV-6137). */}
                  <HeaderContextSelect
                    aria-label="Azienda di accesso"
                    value={loginInfo.customerKey}
                    onChange={handleAziendaChange}
                    loading={contextChanging}
                    disabled={contextChanging}
                    // Largo quanto basta per leggere codice e ragione sociale
                    // (SXADV-5639, 5454.1A: a 240px si leggeva "C.N.A. SERVIZI M...");
                    // si stringe solo se la testata non ha posto.
                    style={hdrSelectStyle}
                    onDropdownClose={refitHeader}
                    options={loginInfo.aziende}
                  />
                </div>
              )}
              {loginInfo.sedi && loginInfo.sedi.length === 1 && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}>
                  <Text style={hdrLabelStyle}>Sede:</Text>
                  <Text strong style={{ color: '#fff' }}>{loginInfo.sedi[0].text}</Text>
                </div>
              )}
              {loginInfo.sedi && loginInfo.sedi.length > 1 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'nowrap', whiteSpace: 'nowrap', minWidth: 0 }}>
                  <Text style={hdrLabelStyle}>Sede:</Text>
                  <HeaderContextSelect
                    aria-label="Sede di accesso"
                    value={loginInfo.sede}
                    onChange={handleSedeChange}
                    loading={contextChanging}
                    disabled={contextChanging}
                    style={hdrSelectStyle}
                    onDropdownClose={refitHeader}
                    options={loginInfo.sedi}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Right: company logo + identity block + user menu. Login/Profilo is
              anchored here, right before the login icon (SXADV-5454.4b); its
              background is highlighted for immediate legibility (SXADV-5454.3) and
              the status dot is green — active login — not red (SXADV-5454.4a). */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, justifySelf: 'end' }}>
            {loginInfo.logoaz && !loginInfo.logoaz.endsWith('/') && !loginInfo.logoaz.includes('null') && (
              <img
                src={`/entrasp/${loginInfo.logoaz}`}
                alt="Azienda"
                className="hdr-logoaz"
                style={{ height: 'var(--app-header-logo-h)', maxWidth: 160, objectFit: 'contain' }}
                onLoad={refitHeader}
                onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; refitHeader(); }}
              />
            )}
            <div className="login-chip">
              <Text style={{ color: '#fff' }}><span className="login-chip-label">Utente: </span><Text strong style={{ color: '#fff' }}>{loginInfo.login}</Text></Text>
              <Text style={{ color: '#fff' }}><span className="login-chip-label">Profilo: </span><Text strong style={{ color: '#fff' }}>{loginInfo.profile}</Text></Text>
            </div>
            <Dropdown
              menu={{
                items: [
                  { key: 'user', label: `${loginInfo.login} (${loginInfo.profile})`, icon: <UserOutlined />, disabled: true },
                  // La testata stretta cede la release (SXADV-5907.3): qui resta sempre leggibile.
                  ...(loginInfo.dbVersion ? [{ key: 'release', label: `Rel. ${loginInfo.dbVersion}`, icon: <InfoCircleOutlined />, disabled: true }] : []),
                  { type: 'divider' as const, key: 'div' },
                  {
                    key: 'density',
                    label: 'Dimensione caratteri',
                    icon: <FontSizeOutlined />,
                    children: DENSITY_OPTIONS.map((o) => ({
                      key: `density:${o.value}`,
                      label: (
                        <Space size={6}>
                          <CheckOutlined style={{ visibility: o.value === density ? 'visible' : 'hidden' }} />
                          <span>{o.label}</span>
                          <Text type="secondary" style={{ fontSize: 'var(--app-font-size-sm)' }}>{o.hint}</Text>
                        </Space>
                      ),
                    })),
                  },
                  { type: 'divider' as const, key: 'div2' },
                  { key: 'logout', label: 'Esci', icon: <LogoutOutlined />, danger: true },
                ],
                onClick: ({ key }) => {
                  if (key === 'logout') onLogout();
                  else if (key.startsWith('density:')) setDensity(key.slice('density:'.length) as Density);
                },
              }}
            >
              <Space style={{ cursor: 'pointer', color: '#fff', flexShrink: 0 }}>
                {/* No status dot here: the old red dot (notifications) read as a
                    "login disabled" signal, and a fixed green dot carried no real
                    information — removed rather than kept as decoration (SXADV-5454.4a). */}
                <UserOutlined style={{ fontSize: 18, color: '#fff' }} />
              </Space>
            </Dropdown>
          </div>
        </Header>
        )}

        {/* In immersiva il margine destro fa posto al pulsante di uscita, che è
            flottante: senza, si sovrappone ai comandi allineati a destra della
            toolbar e li rende non cliccabili. */}
        <Content style={{ padding: 'var(--app-chrome-gap-sm) var(--app-chrome-pad-x)', paddingRight: immersive ? 'calc(var(--app-chrome-pad-x) + 30px)' : undefined, margin: 0, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', flex: 1, minHeight: 0 }}>
          {/* Session tabs. `size="small"` + the .session-tabs rules trim the card
              tabs to roughly the legacy tab-link height (SXADV-5742.2), and
              tabBarStyle kills antd's 16px nav margin, which was the entire gap
              between the tab strip and the editing area (SXADV-5742.3). */}
          {/* Nascosta in immersiva insieme al resto della chrome: si perde il
              cambio sessione finché si è dentro, ed è il motivo per cui l'uscita
              deve costare un tasto solo. */}
          {!immersive && (
          <Tabs
            className={atSessionLimit ? 'session-tabs session-tabs-full' : 'session-tabs'}
            type="editable-card"
            size="small"
            tabBarStyle={{ margin: 0 }}
            activeKey={activeTab}
            onChange={handleTabChange}
            onEdit={handleTabEdit}
            addIcon={
              <Tooltip title={atSessionLimit ? `Limite di ${sessionLimit} sessioni raggiunto` : 'Nuova sessione'}>
                <PlusOutlined />
              </Tooltip>
            }
            items={[
              // La Home in testa: non si chiude e non e' una sessione (SXADV-62). Nel
              // documentale no: le sue schede partono dalla posizione 1 (SXADV-5789.1).
              ...(sidebarMode === 'cdms' ? [] : [{ key: HOME_KEY, label: <span><HomeOutlined /> Home</span>, closable: false }]),
              ...schedeVisibili.map((t) => ({
                key: t.key,
                label: t.label,
                closable: schedaChiudibile(t, schedeVisibili.length),
              })),
            ]}
          />
          )}
          {isHome && (
            <div className="tab-content" ref={tabContentRef} style={{ position: 'relative' }}>
              {/* La chiave lega la Home al CONTESTO: cambiando azienda o sede si
                  rimonta e rilegge la dashboard di quella giusta, e rinascono anche
                  la finestra dei 30 s e il conto degli avvisi nuovi. Si rimonta
                  anche a ogni ritorno sulla Home, quindi la dashboard e' sempre
                  quella di adesso. */}
              <HomePanel
                key={`${loginInfo.customerKey || ''}|${loginInfo.sede || ''}|${loginInfo.login || ''}`}
                loginInfo={loginInfo}
                onBannerClick={handleBannerClick}
                onApriDettaglio={handleApriDettaglio}
                onNaviga={handleNaviga}
                puoAprire={schedaDiLavoroLibera}
                puoNavigare={puoNavigare}
                mostraWidget={mostraWidget}
                rigaWidget={rigaWidget}
              />
              {loginInfo.copyright && copyrightFits && (
                <div className="view-copyright">&copy; {loginInfo.copyright}</div>
              )}
            </div>
          )}
          {currentTab && (
            <ZoomScopeContext.Provider value={zoomScope}>
            <SidContext.Provider value={currentTab.sid}>
            <PaneToolbarContext.Provider value={setPaneToolbar}>
            <FormValuesContext.Provider value={() => formValuesRef.current[currentTab.key] || {}}>
              <div className="tab-content" ref={tabContentRef} style={{ position: 'relative' }}>
                {currentTab.loading && !currentTab.quietLoading && (
                  <LoadingOverlay progressPct={currentTab.progressPct} jobWait={currentTab.jobWait} />
                )}
                {currentTab.ui ? (
                  <>
                    {/* marginBottom keeps the breadcrumb ("« Ritorno un passo indietro")
                        clear of the action toolbar below it, so a slightly-off click
                        doesn't land on a button (SXADV-5685.2) — kept, but on the
                        chrome scale: the band's own padding carries most of the
                        separation, so the margin no longer has to be 8px on top of
                        it (SXADV-5742). */}
                    {(parsedBreadcrumbs.length > 0 || currentTab.ui?.attachmentsInfo || currentTab.daWidget) && (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '0 8px', marginBottom: 'var(--app-chrome-gap-sm)' }}>
                        {/* SXADV-5999.3: entrati da un widget, si torna a quel widget
                            della Home da qualunque punto del percorso. Primo a sinistra,
                            prima delle briciole, che sono il percorso DENTRO la scheda. */}
                        {currentTab.daWidget && (
                          <a
                            className="breadcrumb-back-link torna-al-widget"
                            title={`Torna al widget «${currentTab.daWidget.titolo}» della Home`}
                            style={{ maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '0 1 auto', color: '#1677ff', cursor: 'pointer', fontWeight: 600, padding: 'var(--app-chrome-band-pad-y) 12px var(--app-chrome-band-pad-y) 0', borderRight: parsedBreadcrumbs.length > 0 ? '1px solid var(--app-border)' : undefined }}
                            role="button"
                            tabIndex={0}
                            onClick={() => tornaAlWidget(currentTab.daWidget!.idWidget, currentTab.daWidget!.chiave)}
                            onKeyDown={(e) => {
                              if (e.key !== 'Enter' && e.key !== ' ') return;
                              e.preventDefault();
                              tornaAlWidget(currentTab.daWidget!.idWidget, currentTab.daWidget!.chiave);
                            }}
                          >« Torna al widget «{currentTab.daWidget.titolo}»</a>
                        )}
                        {parsedBreadcrumbs.length > 0 ? (
                          <Breadcrumb
                            style={{ padding: 'var(--app-chrome-band-pad-y) 0', maxWidth: '100%', flex: 1, minWidth: 0 }}
                            items={parsedBreadcrumbs.map((b, i) => ({
                              title: b.action ? (
                                <a
                                  title={b.title}
                                  className={b.isBack ? 'breadcrumb-back-link' : 'breadcrumb-link'}
                                  style={{ maxWidth: 250, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block', verticalAlign: 'bottom', color: '#1677ff', cursor: 'pointer', fontWeight: b.isBack ? 600 : undefined }}
                                  onClick={() => {
                                    const params: Record<string, string> = {};
                                    if (b.navpath) params.navpath = b.navpath;
                                    if (b.option1) params.option1 = b.option1;
                                    // Going back to crumb #i leaves the trail that
                                    // precedes it (the view landed on is the last
                                    // history entry, and the trail omits it). Arm the
                                    // shortened trail; processResponseInner applies it
                                    // if the navigation actually happened (SXADV-5659).
                                    pendingBreadcrumbsRef.current = {
                                      tabKey: currentTab.key,
                                      html: parsedBreadcrumbs.slice(0, i).map((c) => c.html).join(''),
                                    };
                                    handleAction(b.action!, Object.keys(params).length > 0 ? params : undefined);
                                  }}
                                >{b.isBack ? '« ' : ''}{b.title}</a>
                              ) : (
                                <span
                                  title={b.title}
                                  style={{ maxWidth: 250, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block', verticalAlign: 'bottom' }}
                                >{b.title}</span>
                              ),
                            }))}
                          />
                        ) : <span style={{ flex: 1 }} />}
                        {currentTab.ui?.attachmentsInfo && (
                          <AttachmentsBar
                            info={currentTab.ui.attachmentsInfo}
                            sid={currentTab.sid}
                            navpath={currentTab.ui?.path}
                            onRefresh={() => handleAction('Refresh')}
                            onOpenMetadata={(key) => handleAction('CdmsEdit', { navpath: key })}
                          />
                        )}
                      </div>
                    )}
                    {!viewHasOlapCube(currentTab.ui) && (
                      <Toolbar
                        items={currentTab.toolbar || []}
                        paging={currentTab.ui?.paging}
                        pageType={currentTab.ui?.pageType}
                        onAction={handleAction}
                        extraRight={
                          currentTab.ui?.pageType === 1 ? (
                            <Tooltip title="Aggiungi alla dashboard: questa lista, con i filtri di adesso">
                              <Button
                                size="small"
                                icon={<AppstoreAddOutlined />}
                                onClick={() => setAddWidgetOpen(true)}
                                /* Sola icona, come gli altri pulsanti della barra: il testo
                                   sta nel suggerimento. aria-label lo tiene per chi usa un
                                   lettore di schermo, che di un pulsante muto non saprebbe
                                   che farsene. */
                                aria-label="Aggiungi alla dashboard"
                              />
                            </Tooltip>
                          ) : undefined
                        }
                      />
                    )}
                    <EditRowContext.Provider value={handleEditRow}>
                      <FlushEditsContext.Provider value={flushFieldEdits}>
                      <FieldDirtyContext.Provider value={isFieldDirty}>
                      <PanelFieldContext.Provider value={markPanelFieldEdit}>
                      <PendingAddContext.Provider value={consumePendingAdd}>
                      <AddWaitContext.Provider value={addWaitValue}>
                      <PageToolbarContext.Provider value={currentTab.toolbar}>
                        <DataVersionContext.Provider value={currentTab.dataVersion ?? 0}>
                          <ViewRenderer
                            ui={shownUi ?? currentTab.ui}
                            onAction={handleAction}
                            onChange={handleFieldChange}
                            onGridChange={handleGridChange}
                            onEditRow={handleEditRow}
                          />
                        </DataVersionContext.Provider>
                      </PageToolbarContext.Provider>
                      </AddWaitContext.Provider>
                      </PendingAddContext.Provider>
                      </PanelFieldContext.Provider>
                      </FieldDirtyContext.Provider>
                      </FlushEditsContext.Provider>
                    </EditRowContext.Provider>
                  </>
                ) : (
                  currentTab.loading ? null : (
                    /* Una scheda di sessione vuota non ripete la Home: la dashboard ha
                       la sua scheda fissa (SXADV-62). */
                    <Empty
                      style={{ marginTop: 64 }}
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description={sidebarMode === 'cdms' ? 'Scegli una cartella o una funzione' : 'Scegli una funzione dal menu'}
                    >
                      <Button icon={<HomeOutlined />} onClick={vaiAllaHome}>
                        Vai alla Home
                      </Button>
                    </Empty>
                  )
                )}
                {/* Copyright: out of flow at the foot of the tab, and only when
                    the view leaves room for it — see measureCopyrightRoom. */}
                {loginInfo.copyright && copyrightFits && (
                  <div className="view-copyright">&copy; {loginInfo.copyright}</div>
                )}
              </div>
            </FormValuesContext.Provider>
            </PaneToolbarContext.Provider>
            </SidContext.Provider>
            </ZoomScopeContext.Provider>
          )}
        </Content>
      </Layout>

      <AddWidgetModal
        open={addWidgetOpen}
        sid={currentTab?.sid || 'S1'}
        onClose={() => setAddWidgetOpen(false)}
        onAggiunto={(esito: WidgetAggiunto) => {
          const nome = esito.widget?.titolo || 'Widget';
          if (esito.fotografia?.stato === 'PRE') {
            // Il perche' del rinvio lo dice il server: senza, l'utente legge solo
            // "sto preparando" e non sa che cosa e' successo.
            const motivo = esito.fotografia.motivo || '';
            const perche = MOTIVI_FOTOGRAFIA[motivo];
            // Il dettaglio del server si AGGIUNGE alla frase, non la sostituisce: da
            // solo puo' essere un messaggio di JDBC, che non dice niente a chi legge.
            const dettaglio = motivo === 'ERRORE' ? esito.fotografia.messaggio : undefined;
            const fra = [perche, dettaglio].filter(Boolean).join(': ');
            feedback.info(
              `"${nome}" aggiunto alla dashboard. Sto preparando i dati` +
                (fra ? ` (${fra})` : '') + '.'
            );
            // Si richiede la fotografia solo per i motivi che ha senso ritentare
            // subito. MODIFICHE lo rifarebbe fallire dallo stesso controllo (le
            // modifiche dell'utente non sono cambiate) e l'utente riceverebbe una
            // finestra bloccante dopo l'avviso che gliel'ha gia' detto; con OCCUPATA
            // il comando non parte nemmeno, e la scheda si aggancerebbe alla barra di
            // avanzamento del job di qualcun altro. La prende il primo aggiornamento.
            const id = esito.widget?.idWidget;
            if (id != null && (motivo === 'TEMPO' || motivo === 'ERRORE'))
              void handleAction('dashboard.Fotografa', { idWidget: String(id) });
          } else {
            // Il conteggio e' quello VERO della lista: la fotografia ne tiene fino a
            // 1.000, e dire "1000 righe" di una lista da 5.000 sarebbe una bugia.
            const totale = esito.fotografia?.totaleRighe;
            const parziale = esito.fotografia?.parziale;
            // col punto delle migliaia, come ogni altro numero dell'applicativo
            const quante = totale != null ? totale.toLocaleString('it-IT') : '';
            feedback.info(
              `"${nome}" aggiunto alla dashboard` +
                (totale != null
                  ? ` (${quante} righe${parziale ? ', ne conservo le prime 1.000' : ''}).`
                  : '.')
            );
          }
        }}
      />
      {loginInfo.changePassword !== false && (
        <ChangePasswordModal
          open={changePasswordOpen}
          onClose={() => setChangePasswordOpen(false)}
          onServerErrors={handleErrors}
        />
      )}

      <ImpersonateModal
        open={impersonateOpen}
        onClose={() => setImpersonateOpen(false)}
        onSuccess={refreshAfterIdentityChange}
      />

      {/* Banners modal: shows all active banners regardless of banHomePage */}
      <Modal
        title={<><NotificationOutlined style={{ color: '#1677ff', marginRight: 8 }} />Banner Informativi</>}
        open={bannersModalOpen}
        onCancel={() => setBannersModalOpen(false)}
        footer={null}
        width={680}
      >
        {(loginInfo.banners || []).length === 0 ? (
          <div style={{ textAlign: 'center', padding: 40, color: '#999' }}>Nessun avviso</div>
        ) : (
          <div style={{ maxHeight: '60vh', overflow: 'auto', paddingRight: 4 }}>
            {(loginInfo.banners || []).map((b, i) => (
              <BannerCard
                key={i}
                banner={b}
                onNavigate={(to) => {
                  setBannersModalOpen(false);
                  handleBannerClick(to);
                }}
                compact
              />
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
};

export default Shell;
