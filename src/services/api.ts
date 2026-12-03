import type { ServerResponse, AttachmentMeta } from '../types/ui';
import { LIST_PAGE_ACTIONS, withoutPositionalArrays } from './positionalValues';
import { disarmAllReturns } from './rowReturn';

const CMD_URL = '/entrasp/controller';
const CMD2_URL = '/entrasp/controller2';

function buildFormData(
  params: Record<string, string>,
  formValues?: Record<string, string | string[]>
): URLSearchParams {
  const data = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    data.append(k, v);
  }
  if (formValues) {
    for (const [k, v] of Object.entries(formValues)) {
      if (Array.isArray(v)) {
        for (const item of v) {
          data.append(k, item);
        }
      } else {
        data.append(k, v);
      }
    }
  }
  return data;
}

// --- In-flight request tracking -------------------------------------------
// Every controller request funnels through post(), so a single counter here
// lets the UI show a global "working" hint (top progress bar) without each
// caller having to manage its own flag.
type InFlightListener = (count: number) => void;
const inFlightListeners = new Set<InFlightListener>();
let inFlightCount = 0;

/** Subscribe to the in-flight request count. Fires immediately with the
 *  current value and returns an unsubscribe function. */
export function subscribeInFlight(fn: InFlightListener): () => void {
  inFlightListeners.add(fn);
  fn(inFlightCount);
  return () => { inFlightListeners.delete(fn); };
}

// Le richieste in volo per sessione (sid): chi deve sapere se la risposta che
// sta trattando e' l'ultima della SUA scheda non guarda le altre schede, ne' i
// job seguiti, ne' il Ping (SXADV-5927: pulizia dei ritorni sul rigo).
const inFlightBySid = new Map<string, number>();

/** Una richiesta della sessione `sid` e' ancora in volo. Il contatore scende
 *  prima che il chiamante applichi la risposta. */
export function isSidBusy(sid: string): boolean {
  return (inFlightBySid.get(sid) ?? 0) > 0;
}

function setInFlight(delta: number): void {
  inFlightCount = Math.max(0, inFlightCount + delta);
  for (const l of inFlightListeners) l(inFlightCount);
}

// --- Job asincroni seguiti ------------------------------------------------
// Fra un giro di JSONProgress e l'altro nessuna richiesta e' in volo, ma il
// server sta ancora lavorando sulla Session: il job gira senza il lock della
// Session e sulla sua connessione JDBC. Shell apre e chiude il conteggio
// attorno al polling del progresso.
let trackedJobs = 0;

export function beginTrackedJob(): void {
  trackedJobs += 1;
}

export function endTrackedJob(): void {
  trackedJobs = Math.max(0, trackedJobs - 1);
}

/** Un comando e' in lavorazione: una richiesta in volo o un job seguito. Il
 *  client legacy in questo stato non manda il Ping (ui.js: `inRequest`,
 *  `trackAsynchJob`). */
export function isServerBusy(): boolean {
  return inFlightCount > 0 || trackedJobs > 0;
}

/** Best-effort conversion of a JS object-literal ("relaxed" JSON) string into
 *  strict JSON: quote bare identifier keys and turn single-quoted string
 *  literals into double-quoted ones. Returns null when the input doesn't look
 *  like a simple object literal, so unrelated payloads are never mangled. */
function relaxedToJson(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{')) return null;
  // Single-quoted string values -> double-quoted. The auth layer never embeds a
  // single quote inside these values (they are URLs / booleans / short msgs).
  let out = trimmed.replace(/'([^']*)'/g, (_m, s: string) => JSON.stringify(s));
  // Bare identifier keys:  {foo:  / ,bar:  ->  {"foo":  / ,"bar":
  // (a preceding `{`/`,` anchors the key, so `https:` inside a value is safe)
  out = out.replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3');
  return out;
}

/** Parse a controller response, tolerating the *relaxed* JSON the CORE/SSO auth
 *  layer still emits — unquoted keys and single-quoted strings, e.g.
 *  `{redirect: 'https://…'}`, `{notLoggedIn: true}`. The legacy ExtJS client
 *  used `Ext.decode`, which accepted these; the browser's strict `JSON.parse`
 *  throws on them, which used to silently drop the SSO-map logout redirect
 *  (SXADV-5481.1). Normal UI/render responses are valid JSON and take the fast
 *  path; only auth-layer object-literals hit the fallback. Same-origin payloads. */
async function parseResponse(resp: Response): Promise<ServerResponse> {
  const text = await resp.text();
  try {
    return JSON.parse(text) as ServerResponse;
  } catch (strictErr) {
    const relaxed = relaxedToJson(text);
    if (relaxed !== null) {
      try {
        return JSON.parse(relaxed) as ServerResponse;
      } catch {
        // fall through and surface the original strict-parse error
      }
    }
    throw strictErr;
  }
}

async function post(
  url: string,
  params: Record<string, string>,
  formValues?: Record<string, string | string[]>
): Promise<ServerResponse> {
  const body = buildFormData(params, formValues);
  setInFlight(1);
  const sid = params.sid;
  if (sid) inFlightBySid.set(sid, (inFlightBySid.get(sid) ?? 0) + 1);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      credentials: 'same-origin',
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${resp.statusText}`);
    }
    return await parseResponse(resp);
  } finally {
    setInFlight(-1);
    if (sid) {
      const n = (inFlightBySid.get(sid) ?? 1) - 1;
      if (n > 0) inFlightBySid.set(sid, n);
      else inFlightBySid.delete(sid);
    }
  }
}

export async function getConfig(): Promise<ServerResponse> {
  return post(CMD2_URL, { action: 'GetConfig' });
}

export async function login(username: string, password: string): Promise<ServerResponse> {
  // GetConfig establishes the HTTP session on the server
  await getConfig();
  return post(CMD2_URL, {
    action: 'JSONMenu',
    username,
    password,
    ui: 'react',
  });
}

export async function logout(): Promise<ServerResponse> {
  return post(CMD2_URL, { action: 'Logout' });
}

export async function executeMenuItem(
  menuId: string,
  sid: string = 'S1',
  // Extra params (e.g. `messages` when replaying a menu navigation after the
  // user answered an "unsaved changes" confirmation — see SXADV-5470.1).
  extra: Record<string, string> = {}
): Promise<ServerResponse> {
  // Ingresso di primo livello: nessuna lista aspetta piu' il suo ritorno.
  disarmAllReturns();
  return post(CMD_URL, {
    action: 'ExecuteMenuItem',
    menuId,
    sid,
    ...extra,
  });
}

export async function postAction(
  action: string,
  params: Record<string, string> = {},
  formValues?: Record<string, string | string[]>,
  sid: string = 'S1'
): Promise<ServerResponse> {
  // Gli array di colonna non partono con una richiesta puntata su una riga
  // della loro lista: il server li leggerebbe come valori di quella riga.
  const values = formValues
    && withoutPositionalArrays(formValues, params.navpath, params.option1, LIST_PAGE_ACTIONS.has(action));
  // Ingresso di primo livello senza voce di menu (SXADV-5783): come sopra.
  if (params.newTask === '1') disarmAllReturns();
  return post(CMD_URL, { action, sid, ...params }, values);
}

export async function postAction2(
  action: string,
  params: Record<string, string> = {}
): Promise<ServerResponse> {
  return post(CMD2_URL, { action, ...params });
}

/** Pattern emitted by `Util.sendJSONFile` for delayed downloads — server
 *  writes the file to a temp path and returns this descriptor; the client
 *  must call `LoadFile` with the same params to actually fetch the bytes. */
const FILE_CALLBACK_RE =
  /handleFileDownload\.createDelegate\(this,\s*\[\{fileName:\s*"([^"]+)",\s*type:\s*"([^"]+)",\s*index:\s*"([^"]+)"\}\]\)/;

const NO_FILE_MESSAGE = 'Download non riuscito: il server non ha restituito alcun file';

/** Nome da un valore percent-encoded: un % letterale non deve far perdere un
 *  file gia' arrivato. */
function decodeName(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Nome dichiarato dalla content-disposition, se c'e'. */
function nameFromDisposition(cd: string | null): string | null {
  const m = cd ? /filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(cd) : null;
  return m ? decodeName(m[1].replace(/"/g, '')) : null;
}

/** Corpo JSON di un download: mai l'errore del parser davanti all'utente. */
async function readDownloadJson(resp: Response): Promise<{
  uiData?: { callback?: string };
  errors?: Array<{ message: string }>;
}> {
  try {
    return await resp.json();
  } catch {
    throw new Error(NO_FILE_MESSAGE);
  }
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** POST to the controller and either stream the response body directly as a
 *  file (Download/Attachments/Report commands) or follow the server's
 *  delayed-download protocol — the legacy XLS/CSV/PDF/etc. flow returns a
 *  JSON envelope with `uiData.callback = "handleFileDownload.createDelegate(
 *  ...)"` carrying a temp `fileName` + MIME `type`; we parse those out and
 *  fetch the actual bytes via `LoadFile`. The temp file is deleted server-side
 *  after the LoadFile call. Filename falls back to `fallbackName` when the
 *  server does not advertise one. */
export async function triggerDownload(
  action: string,
  params: Record<string, string>,
  // Obbligatorio: con un default S1 un download da un'altra scheda finiva nella
  // sessione sbagliata senza dire nulla (SXADV-5947).
  sid: string,
  fallbackName: string = 'download',
  // Some download commands are Command2 (resolved at /controller2) — e.g.
  // DocDownload for CDMS attachments, which streams the file directly. Posting
  // such a command to /controller fails with HTTP 400 (unknown command), so
  // callers must route it to the Command2 endpoint (SXADV-5457.2).
  useCommand2: boolean = false,
): Promise<void> {
  const body = buildFormData({ action, sid, ...params });
  const resp = await fetch(useCommand2 ? CMD2_URL : CMD_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    credentials: 'same-origin',
  });
  if (!resp.ok) throw new Error(`Download non riuscito: il server ha risposto HTTP ${resp.status}`);

  const ct = resp.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    const json = await readDownloadJson(resp);
    // Un comando di download che fallisce risponde con la busta degli errori,
    // non con il file: senza questo ramo l'utente vedeva "unexpected JSON
    // response" al posto del motivo (p.es. il file non c'e' piu' sul server).
    // SXADV-5869.
    if (json.errors && json.errors.length > 0) throw new Error(json.errors[0].message);
    const cb = json.uiData?.callback;
    const m = cb ? FILE_CALLBACK_RE.exec(cb) : null;
    if (!m) throw new Error('Download non riuscito: risposta inattesa del server');
    const fileName = decodeURIComponent(m[1]);
    const fileType = m[2];
    // Util.sendJSONFile codifica con URLEncoder: lo spazio arriva come +.
    const indexName = decodeName(m[3].replace(/\+/g, ' '));
    const loadBody = buildFormData({
      action: 'LoadFile',
      sid,
      fileName,
      type: fileType,
      index: indexName,
    });
    const fileResp = await fetch(CMD2_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: loadBody,
      credentials: 'same-origin',
    });
    if (!fileResp.ok) throw new Error(`Download non riuscito: il server ha risposto HTTP ${fileResp.status}`);
    if ((fileResp.headers.get('content-type') || '').includes('application/json')) {
      const failed = await readDownloadJson(fileResp);
      throw new Error(failed.errors?.[0]?.message || NO_FILE_MESSAGE);
    }
    const loaded = await fileResp.blob();
    if (loaded.size === 0) throw new Error(NO_FILE_MESSAGE);
    // Il nome buono e' index: LoadFile ci accoda .zip nella disposition anche se
    // c'e' gia' (Vista.zip.zip), e la disposition non regge ; ed euro nel nome.
    const name = indexName || fallbackName;
    saveBlob(loaded, fileType === 'application/zip' && !/\.zip$/i.test(name) ? `${name}.zip` : name);
    return;
  }

  const cd = resp.headers.get('content-disposition');
  const blob = await resp.blob();
  // Un Command che torna false senza scrivere nulla risponde 200 a corpo vuoto:
  // salvarlo darebbe all'utente un file vuoto al posto di un errore (SXADV-5947).
  if (blob.size === 0 && !cd) throw new Error(NO_FILE_MESSAGE);
  saveBlob(blob, nameFromDisposition(cd) || fallbackName);
}

/** Multipart POST of a single file. `action` defaults to the CORE
 *  FileUploadCommand, but a view can route the upload to its own command via
 *  ViewItem commandName (e.g. CdmsUpload) — the server emits it as
 *  `control.uploadAction`. The command parks the file on the Session; the
 *  caller then dispatches the follow-up (Post) that consumes it. */
export async function uploadFile(
  file: File,
  sid: string = 'S1',
  extraParams: Record<string, string> = {},
  action: string = 'FileUpload'
): Promise<ServerResponse> {
  const formData = new FormData();
  formData.append('action', action);
  formData.append('sid', sid);
  for (const [k, v] of Object.entries(extraParams)) {
    formData.append(k, v);
  }
  formData.append('file', file);
  setInFlight(1);
  try {
    const resp = await fetch(CMD_URL, {
      method: 'POST',
      body: formData,
      credentials: 'same-origin',
    });
    return await parseResponse(resp);
  } finally {
    setInFlight(-1);
  }
}

export async function reloadMenu(extra: Record<string, string> = {}): Promise<ServerResponse> {
  return post(CMD2_URL, { action: 'JSONMenu', ui: 'react', ...extra });
}

export async function checkProgress(sid: string = 'S1'): Promise<ServerResponse> {
  return post(CMD2_URL, { action: 'JSONProgress', sid });
}

/** Una pagina dell'elenco di un lookup. `start`/`limit` sono i parametri che
 *  `ListUIControlListCommand` gia' leggeva: servono a scorrere oltre la prima
 *  pagina invece di fermarsi al tetto (SXADV-5642). */
export async function fetchComboOptions(
  navpath: string,
  controlName: string,
  query: string,
  sid: string = 'S1',
  start = 0,
  limit = 100,
): Promise<{ value: string; text: string }[]> {
  const resp = await post(CMD_URL, {
    action: 'ListUIControlList',
    sid,
    navpath,
    option1: controlName,
    query,
    limit: String(limit),
    start: String(start),
  });
  // Server returns { rows: [{ value, text }], resultSize }
  return (resp as unknown as { rows: { value: string; text: string }[] }).rows || [];
}

export interface MultiSelectRow {
  value: string;
  text: string;       // chip text (compact, lookup expression)
  listText?: string;  // richer display text for the drawer list
}

export interface MultiSelectListResponse {
  rows: MultiSelectRow[];
  viewType: string; // 'LIST' | 'QUERY' | etc.
}

export async function fetchMultiSelectOptions(
  navpath: string,
  controlName: string,
  query: string,
  sid: string = 'S1'
): Promise<MultiSelectListResponse> {
  const resp = await post(CMD2_URL, {
    action: 'MultiSelectList',
    sid,
    navpath,
    option1: controlName,
    query,
  });
  const r = resp as unknown as MultiSelectListResponse;
  return { rows: r.rows || [], viewType: r.viewType || 'LIST' };
}

// --- Expression Builder metadata ---

export interface MetadataRow {
  name: string;
  type: 'A' | 'R'; // Attribute or Relationship
  target?: string; // target BO name for relationships
  method?: boolean;
  javaType?: string;
}

export async function fetchMetadata(
  boName: string,
  allowMethods: boolean,
  query: string,
): Promise<MetadataRow[]> {
  const resp = await post(CMD2_URL, {
    action: 'Metadata',
    boName,
    allowMethods: allowMethods ? 'true' : 'false',
    query: query || '',
  });
  return (resp as unknown as { rows: MetadataRow[] }).rows || [];
}

// --- CDMS (Document Management) ---

export interface CdmsNode {
  cdmsId: string;
  path: string;
  text: string;
  editable?: boolean;
  draggable?: boolean;
  leaf?: boolean;
}

// L'albero ha la sua Session, come nel legacy: senza sid finiva in S1, e CdmsExec
// (nuova cartella, rinomina...) fa un save che si portava dietro il lavoro in sospeso
// della prima scheda del gestionale (SXADV-5789).
const CDMS_TREE_SID = 'D0';

export async function cdmsGetRoots(): Promise<{ nodes: CdmsNode[]; admin: boolean }> {
  const resp = await post(CMD2_URL, { action: 'CdmsRoots', sid: CDMS_TREE_SID });
  return resp as unknown as { nodes: CdmsNode[]; admin: boolean };
}

export async function cdmsGetChildren(path: string): Promise<CdmsNode[]> {
  const resp = await post(CMD2_URL, { action: 'CdmsGet', path, sid: CDMS_TREE_SID });
  return resp as unknown as CdmsNode[];
}

/** Una cartella del filtro: i padri arrivano prima dei figli, trovata = il nome corrisponde. */
export interface CdmsCercaNode extends CdmsNode {
  parentId: string | null;
  trovata: boolean;
}

// Il filtro dell'albero lo fa il server (SXADV-6327): le cartelle il cui nome contiene il
// testo, coi loro padri, gia' nell'ordine dell'albero. troppi = risposta limitata alle prime.
export async function cdmsCerca(testo: string): Promise<{ nodes: CdmsCercaNode[]; troppi: boolean }> {
  const resp = await post(CMD2_URL, { action: 'CdmsCerca', testo, sid: CDMS_TREE_SID });
  return resp as unknown as { nodes: CdmsCercaNode[]; troppi: boolean };
}

export async function cdmsExec(
  cmd: string,
  params: Record<string, string>
): Promise<{ success?: boolean; error?: string }> {
  const resp = await post(CMD2_URL, { action: 'CdmsExec', cmd, ...params, sid: CDMS_TREE_SID });
  return resp as unknown as { success?: boolean; error?: string };
}

// --- Attachments ---

/** Multipart upload of a single attachment for the BO bound to the current
 *  DETAIL view of the given session. Server-side handler is `CdmsUpload`. */
export async function uploadAttachment(
  file: File,
  sid: string = 'S1'
): Promise<ServerResponse> {
  const formData = new FormData();
  formData.append('action', 'CdmsUpload');
  formData.append('sid', sid);
  formData.append('file', file);
  const resp = await fetch(CMD_URL, {
    method: 'POST',
    body: formData,
    credentials: 'same-origin',
  });
  return parseResponse(resp);
}

/** Fetch the metadata list of attachments for the BO bound to the current
 *  DETAIL view. The server activates the view via setPostPath(navpath). */
export async function fetchAttachments(
  sid: string = 'S1',
  navpath: string = '',
): Promise<AttachmentMeta[]> {
  const params: Record<string, string> = { action: 'AttachmentList', sid };
  if (navpath) params.navpath = navpath;
  const resp = await post(CMD2_URL, params);
  return ((resp as unknown as { rows?: AttachmentMeta[] }).rows) || [];
}
