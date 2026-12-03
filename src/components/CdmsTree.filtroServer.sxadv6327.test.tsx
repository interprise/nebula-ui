import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement } from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// SXADV-6327 — filtro del Documentale lato server (CdmsCerca).
//
// Contratto: il campo sopra l'albero, dopo 300 ms di quiete e con testo non vuoto (trim),
// chiama api.cdmsCerca(testo) UNA volta e mostra l'albero dei nodi ricevuti (gerarchia da
// parentId, ordine come ricevuto). Il filtro da solo non chiede mai cdmsGetChildren: prima
// l'albero dichiarava espanse tutte le cartelle mostrate e rc-tree, con loadData, caricava
// da solo ogni cartella espansa non caricata -> una CdmsGet per cartella del sottoalbero.
// Espanse = le cartelle che nel risultato hanno figli; una trovata senza figli ha la freccia
// e si apre solo su clic. Tolto il filtro torna l'albero normale com'era.
//
// Harness copiato da CdmsTree.cartellaVuota.sxadv6327.test.tsx (motore di hook finto,
// albero di elementi visitato come dati, markup statico del Tree vero di antd). Il server
// finto e' un piccolo archivio con stato: CdmsGet, CdmsRoots, CdmsCerca e CdmsExec lo
// leggono e lo modificano in modo coerente, cosi' le prove non dipendono da COME il
// componente si riallinea dopo rinomina/elimina/nuova.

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
    useRef: on(actual.useRef as AnyFn, ((init: unknown) => slot(() => ({ current: init })).v) as AnyFn),
    useCallback: on(actual.useCallback as AnyFn, ((fn: AnyFn, deps?: unknown[]) => memo(() => fn, deps)) as AnyFn),
    useMemo: on(actual.useMemo as AnyFn, memo as AnyFn),
    useEffect: on(actual.useEffect as AnyFn, effect),
    useLayoutEffect: on(actual.useLayoutEffect as AnyFn, effect),
    useContext: on(actual.useContext as AnyFn, ((c: { _currentValue: unknown }) => c._currentValue) as AnyFn),
    useId: on(actual.useId as AnyFn, (() => ':t:') as AnyFn),
  };
  return { ...actual, ...over, default: { ...actual, ...over } };
});

const dialoghi = vi.hoisted(() => ({ aperti: [] as Record<string, unknown>[] }));

// antd e' fuori dal grafo mockato: il suo useApp userebbe il React vero.
vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const App = Object.assign(() => null, actual.App, {
    useApp: () => ({
      modal: { confirm: (cfg: Record<string, unknown>) => { dialoghi.aperti.push(cfg); return { destroy: () => {} }; } },
      message: {},
      notification: {},
    }),
  });
  return { ...actual, App };
});


const fb = vi.hoisted(() => ({ errori: [] as unknown[] }));
vi.mock('../hooks/feedback', async (importOriginal) => {
  const stabile = {
    error: (...a: unknown[]) => { fb.errori.push(a); },
    failure: (...a: unknown[]) => { fb.errori.push(a); },
    warning: () => {},
    info: () => {},
    showServerMessages: () => {},
  };
  return {
    ...(await importOriginal<typeof import('../hooks/feedback')>()),
    useFeedback: () => stabile,
  };
});

type Cart = { id: string; text: string; parent: string | null };
type NodoCerca = {
  cdmsId: string; path: string; text: string; editable: boolean; draggable: boolean; leaf: boolean;
  parentId: string | null; trovata: boolean;
};
type Risposta = { nodes: NodoCerca[]; troppi: boolean };

const server = vi.hoisted(() => ({
  db: [] as { id: string; text: string; parent: string | null }[],
  figli: [] as string[],
  radici: 0,
  cerca: [] as string[],
  exec: [] as Record<string, string>[],
  /** se valorizzata, risponde lei a CdmsCerca al posto dell'archivio */
  rispondi: null as null | ((testo: string) => Promise<unknown>),
}));

vi.mock('../services/api', async (importOriginal) => {
  const figliDi = (id: string | null) => server.db.filter((c) => c.parent === id);
  const percorso = (c: { id: string; parent: string | null }): string => {
    const catena: string[] = [];
    for (let x: { id: string; parent: string | null } | undefined = c; x; x = server.db.find((d) => d.id === x!.parent)) catena.unshift(x.id);
    return catena.join('.') + '.';
  };
  const nodo = (c: { id: string; text: string; parent: string | null }) => ({
    cdmsId: c.id, path: percorso(c), text: c.text, editable: true, draggable: true, leaf: false,
  });
  const togli = (id: string) => {
    for (const f of figliDi(id)) togli(f.id);
    server.db = server.db.filter((c) => c.id !== id);
  };
  return {
    ...(await importOriginal<typeof import('../services/api')>()),
    cdmsGetRoots: async () => {
      server.radici++;
      return { admin: true, nodes: figliDi(null).map(nodo) };
    },
    cdmsGetChildren: async (id: string) => {
      server.figli.push(id);
      return figliDi(id).map(nodo);
    },
    cdmsExec: async (cmd: string, params: Record<string, string>) => {
      server.exec.push({ cmd, ...params });
      if (cmd === 'newdir') server.db.push({ id: `${params.path}|${params.text}`, text: params.text, parent: params.path });
      if (cmd === 'rename') server.db = server.db.map((c) => (c.id === params.path ? { ...c, text: params.newname } : c));
      if (cmd === 'delete') togli(params.path);
      return { success: true };
    },
    cdmsCerca: async (testo: string) => {
      server.cerca.push(testo);
      if (server.rispondi) return server.rispondi(testo);
      const t = testo.trim().toLowerCase();
      const trovate = new Set(server.db.filter((c) => c.text.toLowerCase().includes(t)).map((c) => c.id));
      const tenere = new Set<string>();
      for (const id of trovate)
        for (let x = server.db.find((d) => d.id === id); x; x = server.db.find((d) => d.id === x!.parent)) tenere.add(x.id);
      const nodes: unknown[] = [];
      const scendi = (p: string | null) => {
        for (const c of figliDi(p)) {
          if (!tenere.has(c.id)) continue;
          nodes.push({ ...nodo(c), parentId: c.parent, trovata: trovate.has(c.id) });
          scendi(c.id);
        }
      };
      scendi(null);
      return { nodes, troppi: false };
    },
  };
});

const noop = () => {};
const g = globalThis as Record<string, unknown>;
g.window ??= globalThis;
g.document ??= {
  body: { style: {} },
  activeElement: null,
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: noop,
  removeEventListener: noop,
};
g.addEventListener ??= noop;
g.removeEventListener ??= noop;

const antd = await import('antd');
const { default: CdmsTree } = await import('./CdmsTree');

const DA_ANTD = new Set<unknown>(Object.values(antd));
const SOVRAPPOSTI = ['content', 'overlay', 'popupRender', 'dropdownRender'];

type El = ReactElement<Record<string, unknown>>;
type Nodo = { key: string; title: string; children?: Nodo[] };
type Props = { collapsed: boolean; onFolderClick: (id: string, nome: string) => void };

// I sottocomponenti eseguiti hanno ciascuno i propri slot di hook.
const banchi = new Map<unknown, { v: unknown }[]>();
let props: Props;
let visibili: El[] = [];
let genitori = new Map<El, El | undefined>();

function esegui(comp: (p: unknown) => unknown, p: unknown): unknown {
  const slots = rt.slots;
  const i = rt.i;
  if (!banchi.has(comp)) banchi.set(comp, []);
  rt.slots = banchi.get(comp)!;
  rt.i = 0;
  try {
    return comp(p);
  } finally {
    rt.slots = slots;
    rt.i = i;
  }
}

/** Solo quello che l'utente vede: un sovrapposto chiuso conta per il suo innesco. */
function visita(node: unknown, padre?: El): void {
  if (node == null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const n of node) visita(n, padre);
    return;
  }
  const el = node as El;
  if (!el.props) return;
  if ((el.props.style as { display?: string } | undefined)?.display === 'none') return;
  const tipo = el.type as unknown;
  if (typeof tipo === 'function' && !DA_ANTD.has(tipo)) {
    visita(esegui(tipo as (p: unknown) => unknown, el.props), padre);
    return;
  }
  if ((tipo === antd.Modal || tipo === antd.Drawer) && !el.props.open) return;
  visibili.push(el);
  genitori.set(el, padre);
  visita(el.props.children, el);
  if (el.props.open === true) {
    for (const k of SOVRAPPOSTI) {
      const v = el.props[k];
      visita(typeof v === 'function' ? (v as (x: unknown) => unknown)(null) : v, el);
    }
  }
}

function disegna(): void {
  for (let giro = 0; giro < 40; giro++) {
    rt.dirty = false;
    rt.effects = [];
    rt.active = true;
    rt.i = 0;
    visibili = [];
    genitori = new Map();
    try {
      visita((CdmsTree as unknown as (p: Props) => unknown)(props));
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
  throw new Error('il componente non si stabilizza');
}

async function assesta(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    disegna();
    await new Promise((r) => setTimeout(r, 0));
  }
  disegna();
}

const albero = () => visibili.find((e) => Array.isArray(e.props.treeData));

async function seleziona(nodo: Nodo): Promise<void> {
  (albero()!.props.onSelect as (k: string[], i: { node: Nodo }) => void)([nodo.key], { node: nodo });
  await assesta();
}

const onFolderClick = vi.fn();

async function monta(): Promise<void> {
  props = { collapsed: false, onFolderClick };
  await assesta();
}

const nodi = () => albero()!.props.treeData as Nodo[];
const nodo = (key: string): Nodo => {
  const cerca = (l: Nodo[] | undefined): Nodo | undefined => {
    for (const n of l ?? []) {
      if (n.key === key) return n;
      const f = cerca(n.children);
      if (f) return f;
    }
    return undefined;
  };
  const n = cerca(nodi());
  expect(n, `il nodo ${key}`).toBeDefined();
  return n!;
};
const espanse = (): string[] => ((albero()!.props.expandedKeys as unknown[]) ?? []).map(String);

/** Il clic sulla freccia come lo fa antd: onExpand con la chiave aggiunta, poi loadData se il nodo non e' caricato. */
async function freccia(key: string): Promise<void> {
  // Una freccia «noop» (nodo foglia) a video non c'e': il clic non fa niente.
  if (/ant-tree-switcher-noop/.test(treenode(nodo(key).title))) return;
  const prima = espanse();
  const apre = !prima.includes(key);
  const chiavi = apre ? [...prima, key] : prima.filter((k) => k !== key);
  (albero()!.props.onExpand as (k: string[], i: unknown) => void)(chiavi, { expanded: apre, node: nodo(key) });
  await assesta();
  const load = albero()!.props.loadData as ((n: Nodo) => Promise<void>) | undefined;
  if (apre && load && !(nodo(key) as { isLeaf?: boolean }).isLeaf && !nodo(key).children?.length) {
    await load(nodo(key));
    await assesta();
  }
}

/** Il markup che antd disegna con le prop correnti dell'albero. */
function markup(): string {
  const p = { ...albero()!.props };
  delete p.children;
  return renderToStaticMarkup(createElement(antd.Tree as unknown as (q: unknown) => ReactElement, p));
}
/** Il nodo di antd (treenode) che contiene il titolo `titolo`, come HTML. */
function treenode(titolo: string): string {
  const pezzi = markup().split(/(?=<div[^>]*class="[^"]*ant-tree-treenode)/);
  const t = pezzi.find((s) => s.includes(`>${titolo}<`));
  expect(t, `il nodo «${titolo}» a video`).toBeDefined();
  return t!;
}
const frecciaAperta = (titolo: string) => /ant-tree-switcher_open/.test(treenode(titolo));

const switcherNoop = (titolo: string) => /ant-tree-switcher-noop/.test(treenode(titolo));

// ─────────────────────────────────────────────────────────────── archivio e filtro

//  Amministrazione (R_A)          Bilanci (R_B)
//    Fatture (A_F)                  2024 (B_24)
//      2024 (A_F_24)
//      2023 (A_F_23)
//    Contratti (A_C)
const ARCHIVIO: Cart[] = [
  { id: 'R_A', text: 'Amministrazione', parent: null },
  { id: 'R_B', text: 'Bilanci', parent: null },
  { id: 'A_F', text: 'Fatture', parent: 'R_A' },
  { id: 'A_C', text: 'Contratti', parent: 'R_A' },
  { id: 'A_F_24', text: '2024', parent: 'A_F' },
  { id: 'A_F_23', text: '2023', parent: 'A_F' },
  { id: 'B_24', text: '2024', parent: 'R_B' },
];

const n = (cdmsId: string, text: string, parentId: string | null, trovata: boolean): NodoCerca => ({
  cdmsId, path: `${parentId ? parentId + '.' : ''}${cdmsId}.`, text, editable: true, draggable: true, leaf: false, parentId, trovata,
});

const dorme = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Il campo del filtro: l'Input con placeholder «Cerca...» (o, in mancanza, l'unico Input a video). */
function campoFiltro(): El {
  const input = visibili.filter((e) => typeof e.props.onChange === 'function'
    && (e.type === antd.Input || e.type === antd.Input.Search || e.type === antd.AutoComplete));
  const conCerca = input.find((e) => /cerca/i.test(String(e.props.placeholder ?? '')));
  const f = conCerca ?? (input.length === 1 ? input[0] : undefined);
  expect(f, 'il campo del filtro').toBeDefined();
  return f!;
}

/** Scrive nel campo senza attendere il debounce. */
async function batti(testo: string): Promise<void> {
  (campoFiltro().props.onChange as (e: unknown) => void)({ target: { value: testo }, currentTarget: { value: testo } });
  await assesta();
}

/** Scrive e aspetta che il debounce (300 ms) scada e la risposta arrivi. */
async function filtra(testo: string): Promise<void> {
  await batti(testo);
  await dorme(380);
  await assesta();
}

/** Tutti i testi a video: figli stringa e prop testuali degli elementi visibili, piu' i titoli dell'albero. */
function testoVisibile(): string {
  const pezzi: string[] = [];
  for (const e of visibili)
    for (const [k, v] of Object.entries(e.props)) {
      if (k === 'treeData') continue;
      if (typeof v === 'string' || typeof v === 'number') pezzi.push(String(v));
      if (Array.isArray(v)) for (const x of v) if (typeof x === 'string') pezzi.push(x);
    }
  return pezzi.join(' | ');
}

/** Forma dell'albero a video: [chiave, [figli]] ricorsivo. */
type Forma = [string, Forma[]] | string;
function forma(l: Nodo[] | undefined = albero() ? nodi() : []): Forma[] {
  return (l ?? []).map((x) => (x.children?.length ? [x.key, forma(x.children)] as Forma : x.key));
}
const titoliFigli = (key: string) => nodo(key).children?.map((x) => x.title) ?? [];

const ferma = { preventDefault: () => {}, stopPropagation: () => {}, clientX: 10, clientY: 10 };

async function menuContestuale(key: string, voce: 'newdir' | 'delete' | 'rename'): Promise<void> {
  (albero()!.props.onRightClick as (i: unknown) => void)({ event: ferma, node: nodo(key) });
  await assesta();
  const dd = visibili.find((e) => Array.isArray((e.props.menu as { items?: unknown[] } | undefined)?.items));
  expect(dd, 'il menu contestuale').toBeDefined();
  const items = (dd!.props.menu as { items: { key: string; onClick: () => void }[] }).items;
  const v = items.find((i) => i.key === voce);
  expect(v, `la voce ${voce}`).toBeDefined();
  v!.onClick();
  await assesta();
}

async function conferma(testo?: string): Promise<void> {
  const d = dialoghi.aperti.at(-1);
  expect(d, 'il dialogo di conferma').toBeDefined();
  if (testo !== undefined) {
    const input = d!.content as El;
    (input.props.onChange as (e: unknown) => void)({ target: { value: testo } });
  }
  await (d!.onOk as () => Promise<void>)();
  await assesta();
}

const azzera = () => {
  server.figli.length = 0;
  server.cerca.length = 0;
  server.exec.length = 0;
};

beforeEach(async () => {
  rt.slots = [];
  rt.effects = [];
  banchi.clear();
  dialoghi.aperti.length = 0;
  fb.errori.length = 0;
  server.db = ARCHIVIO.map((c) => ({ ...c }));
  server.radici = 0;
  server.rispondi = null;
  azzera();
  onFolderClick.mockClear();
  await monta();
});

describe('SXADV-6327 filtro lato server: la chiamata', () => {
  it('l\'harness: albero normale con le due radici, nessuna espansa', () => {
    expect(forma()).toEqual(['R_A', 'R_B']);
    expect(espanse()).toEqual([]);
    expect(server.radici).toBe(1);
  });

  it('un testo stabilizzato = una sola cdmsCerca, col testo finale', async () => {
    await batti('f');
    await batti('fa');
    await batti('fatt');
    expect(server.cerca, 'prima dei 300 ms nessuna ricerca').toEqual([]);
    await dorme(380);
    await assesta();
    expect(server.cerca).toEqual(['fatt']);
  });

  it('il filtro da solo non chiede nessuna cdmsGetChildren (niente caricamento a cascata)', async () => {
    await filtra('2024');
    await dorme(50);
    await assesta();
    expect(server.figli).toEqual([]);
  });

  it('nessuna cartella espansa senza figli gia\' presenti (rc-tree con loadData la caricherebbe da sola)', async () => {
    // L'harness non ha il DOM di rc-tree, che chiama loadData per ogni chiave espansa non
    // caricata (TreeNode.js:176): la cascata si vede qui come «espansa ma senza figli».
    for (const testo of ['2024', 'fatt', 'contr']) {
      await filtra(testo);
      const senzaFigli = espanse().filter((k) => !nodo(k).children?.length && (nodo(k) as { isLeaf?: boolean }).isLeaf !== true);
      expect(senzaFigli, `espanse senza figli con «${testo}»`).toEqual([]);
    }
  });

  it('il testo si cerca senza gli spazi attorno', async () => {
    await filtra('  fatt  ');
    expect(server.cerca.map((t) => t.trim())).toEqual(['fatt']);
    expect(server.cerca).toHaveLength(1);
  });

  it('solo spazi = nessuna ricerca, resta l\'albero normale', async () => {
    await filtra('   ');
    expect(server.cerca).toEqual([]);
    expect(forma()).toEqual(['R_A', 'R_B']);
  });

  it('lo stesso testo ribattuto dopo una modifica intermedia non stabilizzata non rifa\' la ricerca due volte', async () => {
    await filtra('fatt');
    await batti('fat');
    await batti('fatt');
    await dorme(380);
    await assesta();
    expect(server.cerca.filter((t) => t.trim() === 'fat')).toEqual([]);
    expect(server.cerca.length).toBeLessThanOrEqual(2);
  });
});

describe('SXADV-6327 filtro lato server: l\'albero mostrato', () => {
  it('l\'albero e\' quello dei nodi ricevuti, con la gerarchia da parentId', async () => {
    await filtra('2024');
    expect(forma()).toEqual([['R_A', [['A_F', ['A_F_24']]]], ['R_B', ['B_24']]]);
  });

  it('l\'ordine e\' quello ricevuto dal server, non riordinato dal client', async () => {
    server.rispondi = async () => ({
      troppi: false,
      nodes: [
        n('R_B', 'Bilanci', null, false), n('B_24', '2024', 'R_B', true),
        n('R_A', 'Amministrazione', null, false), n('A_F', 'Fatture', 'R_A', false),
        n('A_F_24', '2024', 'A_F', true),
      ],
    } satisfies Risposta);
    await filtra('2024');
    expect(forma()).toEqual([['R_B', ['B_24']], ['R_A', [['A_F', ['A_F_24']]]]]);
  });

  it('i titoli sono il testo delle cartelle ricevute', async () => {
    await filtra('fatt');
    expect(nodo('R_A').title).toBe('Amministrazione');
    expect(nodo('A_F').title).toBe('Fatture');
    expect(markup()).toContain('>Fatture<');
    expect(markup()).not.toContain('>Contratti<');
    expect(markup()).not.toContain('>Bilanci<');
  });

  it('sono espanse le cartelle che nel risultato hanno figli, e solo quelle', async () => {
    await filtra('2024');
    expect([...espanse()].sort()).toEqual(['A_F', 'R_A', 'R_B']);
  });

  it('una trovata senza figli nel risultato non e\' espansa ma ha la freccia (non e\' foglia)', async () => {
    await filtra('fatt');
    expect(espanse()).toContain('R_A');
    expect(espanse()).not.toContain('A_F');
    expect((nodo('A_F') as { isLeaf?: boolean }).isLeaf).not.toBe(true);
    expect(switcherNoop('Fatture'), 'la freccia c\'e\'').toBe(false);
    expect(frecciaAperta('Fatture')).toBe(false);
    expect(frecciaAperta('Amministrazione')).toBe(true);
  });

  it('la freccia di una trovata senza figli carica le sottocartelle con cdmsGetChildren, solo allora', async () => {
    await filtra('fatt');
    expect(server.figli).toEqual([]);
    await freccia('A_F');
    expect(server.figli).toEqual(['A_F']);
    expect(titoliFigli('A_F')).toEqual(['2024', '2023']);
    expect(espanse()).toContain('A_F');
    expect(markup()).toContain('>2023<');
  });

  it('il clic sul nome di una cartella del risultato chiama onFolderClick(cdmsId, testo)', async () => {
    await filtra('fatt');
    await seleziona(nodo('A_F'));
    expect(onFolderClick).toHaveBeenCalledWith('A_F', 'Fatture');
    await seleziona(nodo('R_A'));
    expect(onFolderClick).toHaveBeenCalledWith('R_A', 'Amministrazione');
  });

  it('risultato vuoto: «Nessuna cartella trovata»', async () => {
    await filtra('zzz');
    expect(server.cerca).toEqual(['zzz']);
    expect(testoVisibile()).toContain('Nessuna cartella trovata');
  });

  it('risultato vuoto: non resta a video l\'albero normale', async () => {
    await filtra('zzz');
    const t = albero() ? markup() : '';
    expect(t).not.toContain('>Amministrazione<');
    expect(t).not.toContain('>Bilanci<');
  });

  it('troppi: true -> avviso «prime 200»', async () => {
    server.rispondi = async () => ({ troppi: true, nodes: [n('R_A', 'Amministrazione', null, true)] });
    await filtra('a');
    expect(testoVisibile()).toContain('prime 200');
    expect(forma()).toEqual(['R_A']);
  });

  it('troppi: false -> nessun avviso «prime 200»', async () => {
    await filtra('fatt');
    expect(testoVisibile()).not.toContain('prime 200');
  });

  it('errore della ricerca -> messaggio d\'errore all\'utente', async () => {
    server.rispondi = async () => { throw new Error('rete giu\''); };
    await filtra('fatt');
    expect(fb.errori.length).toBeGreaterThan(0);
  });
});

describe('SXADV-6327 filtro lato server: risposte fuori ordine', () => {
  it('la risposta di un testo vecchio arrivata dopo non sostituisce quella del testo corrente', async () => {
    let sblocca: () => void = () => {};
    server.rispondi = (testo) => {
      if (testo.trim() === 'fatt')
        return new Promise((r) => { sblocca = () => r({ troppi: false, nodes: [n('R_A', 'Amministrazione', null, false), n('A_F', 'Fatture', 'R_A', true)] }); });
      return Promise.resolve({ troppi: false, nodes: [n('R_A', 'Amministrazione', null, false), n('A_C', 'Contratti', 'R_A', true)] });
    };
    await filtra('fatt');
    await filtra('contr');
    expect(forma()).toEqual([['R_A', ['A_C']]]);
    sblocca();
    await assesta();
    await dorme(20);
    await assesta();
    expect(forma()).toEqual([['R_A', ['A_C']]]);
    expect(markup()).not.toContain('>Fatture<');
  });

  it('svuotato il filtro mentre la ricerca e\' in volo, la risposta tardiva non rimpiazza l\'albero normale', async () => {
    let sblocca: () => void = () => {};
    server.rispondi = () => new Promise((r) => { sblocca = () => r({ troppi: false, nodes: [n('R_A', 'Amministrazione', null, false), n('A_F', 'Fatture', 'R_A', true)] }); });
    await filtra('fatt');
    await filtra('');
    expect(forma()).toEqual(['R_A', 'R_B']);
    sblocca();
    await assesta();
    await dorme(20);
    await assesta();
    expect(forma()).toEqual(['R_A', 'R_B']);
    expect(espanse()).toEqual([]);
  });
});

describe('SXADV-6327 filtro lato server: tolto il filtro torna l\'albero normale', () => {
  async function aperturaNormale(): Promise<void> {
    await freccia('R_A');
    expect(titoliFigli('R_A')).toEqual(['Fatture', 'Contratti']);
    expect(espanse()).toEqual(['R_A']);
    azzera();
  }

  it('stesse cartelle espanse di prima, niente espansioni ereditate dal filtro', async () => {
    await aperturaNormale();
    await filtra('2024');
    expect([...espanse()].sort()).toEqual(['A_F', 'R_A', 'R_B']);
    await filtra('');
    expect(espanse()).toEqual(['R_A']);
  });

  it('stessi figli gia\' caricati, senza nuove cdmsGetChildren ne\' cdmsGetRoots', async () => {
    await aperturaNormale();
    const radici = server.radici;
    await filtra('2024');
    await filtra('');
    expect(forma()).toEqual([['R_A', ['A_F', 'A_C']], 'R_B']);
    expect(server.figli).toEqual([]);
    expect(server.radici).toBe(radici);
  });

  it('la cartella non caricata prima del filtro resta da caricare: la freccia la carica allora', async () => {
    await aperturaNormale();
    await filtra('2024');
    await filtra('');
    expect(espanse()).not.toContain('R_B');
    await freccia('R_B');
    expect(server.figli).toEqual(['R_B']);
    expect(titoliFigli('R_B')).toEqual(['2024']);
  });

  it('nessuna espansione ereditata anche partendo dall\'albero tutto chiuso', async () => {
    await filtra('2024');
    await filtra('');
    expect(espanse()).toEqual([]);
    expect(frecciaAperta('Amministrazione')).toBe(false);
    expect(frecciaAperta('Bilanci')).toBe(false);
    expect(server.figli).toEqual([]);
  });

  it('due giri di filtro e ritorno lasciano l\'albero normale com\'era', async () => {
    await aperturaNormale();
    await filtra('fatt');
    await filtra('');
    await filtra('2024');
    await filtra('');
    expect(espanse()).toEqual(['R_A']);
    expect(forma()).toEqual([['R_A', ['A_F', 'A_C']], 'R_B']);
    expect(server.figli).toEqual([]);
  });
});

describe('SXADV-6327 filtro lato server: menu contestuale nella vista filtrata', () => {
  async function prima(): Promise<void> {
    await freccia('R_A');
    await freccia('A_F');
    expect(titoliFigli('A_F')).toEqual(['2024', '2023']);
    azzera();
    await filtra('fatt');
    expect(forma()).toEqual([['R_A', ['A_F']]]);
  }

  it('Rinomina: va al server sulla cartella filtrata', async () => {
    await prima();
    await menuContestuale('A_F', 'rename');
    await conferma('Fatture passive');
    expect(server.exec).toEqual([{ cmd: 'rename', path: 'A_F', newname: 'Fatture passive' }]);
  });

  it('Rinomina: la vista filtrata mostra il nome nuovo', async () => {
    await prima();
    await menuContestuale('A_F', 'rename');
    await conferma('Fatture passive');
    expect(markup()).toContain('>Fatture passive<');
    expect(markup()).not.toContain('>Fatture<');
  });

  it('Rinomina: tolto il filtro l\'albero normale ha il nome nuovo', async () => {
    await prima();
    await menuContestuale('A_F', 'rename');
    await conferma('Fatture passive');
    await filtra('');
    expect(titoliFigli('R_A')).toEqual(expect.arrayContaining(['Fatture passive', 'Contratti']));
    expect(titoliFigli('R_A')).not.toContain('Fatture');
  });

  it('Elimina: va al server, sparisce dalla vista filtrata', async () => {
    await prima();
    await menuContestuale('A_F', 'delete');
    await conferma();
    expect(server.exec).toEqual([{ cmd: 'delete', path: 'A_F' }]);
    expect(albero() ? markup() : '').not.toContain('>Fatture<');
  });

  it('Elimina: tolto il filtro la cartella cancellata non c\'e\' nell\'albero normale', async () => {
    await prima();
    await menuContestuale('A_F', 'delete');
    await conferma();
    await filtra('');
    expect(titoliFigli('R_A')).toEqual(['Contratti']);
    expect(markup()).not.toContain('>Fatture<');
    expect(markup()).not.toContain('>2023<');
  });

  it('Nuova cartella: va al server sotto la cartella filtrata', async () => {
    await prima();
    await menuContestuale('A_F', 'newdir');
    await conferma('Nuova');
    expect(server.exec).toEqual([{ cmd: 'newdir', path: 'A_F', text: 'Nuova' }]);
  });

  it('Nuova cartella: tolto il filtro l\'albero normale la mostra fra i figli gia\' aperti', async () => {
    await prima();
    await menuContestuale('A_F', 'newdir');
    await conferma('Nuova');
    await filtra('');
    expect(espanse()).toEqual(expect.arrayContaining(['R_A', 'A_F']));
    expect(titoliFigli('A_F')).toEqual(expect.arrayContaining(['2024', '2023', 'Nuova']));
  });

  it('il menu contestuale si apre anche su un padre aggiunto (non trovato)', async () => {
    await prima();
    await menuContestuale('R_A', 'newdir');
    await conferma('Altra');
    expect(server.exec).toEqual([{ cmd: 'newdir', path: 'R_A', text: 'Altra' }]);
    await filtra('');
    expect(titoliFigli('R_A')).toEqual(expect.arrayContaining(['Fatture', 'Contratti', 'Altra']));
  });
});

// ─────────────────────────────────────────── revisione: loadedKeys, Elimina e Nuova nel filtro
//
// rc-tree tiene un suo insieme di cartelle «gia' caricate» che sopravvive al cambio di
// treeData. Contratto: <Tree> riceve loadedKeys = esattamente le chiavi dei nodi mostrati che
// hanno gia' `children` (anche []). Gli helper qui sotto imitano rc-tree: loadData parte per
// ogni nodo montato (antenati tutti espansi), espanso, non foglia e non in loadedKeys
// (TreeNode.js:176), e sul clic della freccia se la chiave non e' in loadedKeys.

function caricate(): string[] {
  const lk = albero()!.props.loadedKeys as unknown[] | undefined;
  expect(lk, 'la prop loadedKeys passata a <Tree>').toBeDefined();
  return lk!.map(String);
}
function conFigli(l: Nodo[] = nodi()): string[] {
  return l.flatMap((x) => (Array.isArray(x.children) ? [x.key, ...conFigli(x.children)] : []));
}
const ordinate = (l: string[]) => [...l].sort();
const foglia = (key: string) => (nodo(key) as { isLeaf?: boolean }).isLeaf === true;

/** Le chiavi per cui rc-tree chiamerebbe loadData da solo, senza clic. */
function cascataRc(): string[] {
  const esp = new Set(espanse());
  const lk = new Set(caricate());
  const out: string[] = [];
  const giu = (l: Nodo[] | undefined) => {
    for (const x of l ?? []) {
      if (esp.has(x.key) && !lk.has(x.key) && !(x as { isLeaf?: boolean }).isLeaf) out.push(x.key);
      if (esp.has(x.key)) giu(x.children);
    }
  };
  giu(nodi());
  return out;
}

/** Freccia come rc-tree: onExpand, poi loadData se la chiave non e' fra le loadedKeys. */
async function frecciaRc(key: string): Promise<void> {
  const prima = espanse();
  const apre = !prima.includes(key);
  const chiavi = apre ? [...prima, key] : prima.filter((k) => k !== key);
  const daCaricare = apre && !foglia(key) && !caricate().includes(key);
  (albero()!.props.onExpand as (k: string[], i: unknown) => void)(chiavi, { expanded: apre, node: nodo(key) });
  await assesta();
  const load = albero()!.props.loadData as ((n: Nodo) => Promise<void>) | undefined;
  if (daCaricare && load) {
    await load(nodo(key));
    await assesta();
  }
}

describe('SXADV-6327 revisione (a): loadedKeys = nodi mostrati che hanno gia\' i figli', () => {
  it('all\'apertura e dopo la freccia nell\'albero normale', async () => {
    expect(ordinate(caricate())).toEqual(ordinate(conFigli()));
    await frecciaRc('R_A');
    expect(ordinate(caricate())).toEqual(ordinate(conFigli()));
    expect(caricate()).toContain('R_A');
  });

  it('nella vista filtrata: i padri coi figli del risultato si, la trovata senza figli no', async () => {
    await filtra('2024');
    expect(ordinate(caricate())).toEqual(ordinate(conFigli()));
    await filtra('fatt');
    expect(ordinate(caricate())).toEqual(ordinate(conFigli()));
    expect(caricate()).toContain('R_A');
    expect(caricate()).not.toContain('A_F');
  });

  it('nella vista filtrata rc-tree non caricherebbe niente da solo', async () => {
    await frecciaRc('R_A');
    azzera();
    for (const t of ['2024', 'fatt', 'contr']) {
      await filtra(t);
      expect(cascataRc(), `caricamenti automatici con «${t}»`).toEqual([]);
    }
  });

  it('(A) cartella caricata nell\'albero normale, poi trovata senza figli nel filtro: non e\' fra le loadedKeys', async () => {
    await frecciaRc('R_A');
    await frecciaRc('A_F');
    expect(caricate()).toContain('A_F');
    await filtra('fatt');
    expect(caricate()).not.toContain('A_F');
  });

  it('(A) e la sua freccia nel filtro la carica davvero e ne mostra le sottocartelle', async () => {
    await frecciaRc('R_A');
    await frecciaRc('A_F');
    azzera();
    await filtra('fatt');
    await frecciaRc('A_F');
    expect(server.figli).toEqual(['A_F']);
    expect(titoliFigli('A_F')).toEqual(['2024', '2023']);
  });

  it('(B) cartella caricata nella vista filtrata, filtro tolto col padre mai caricato: non e\' fra le loadedKeys', async () => {
    await filtra('fatt');
    await frecciaRc('A_F');
    expect(titoliFigli('A_F')).toEqual(['2024', '2023']);
    await filtra('');
    expect(ordinate(caricate())).toEqual(ordinate(conFigli()));
    expect(caricate()).not.toContain('A_F');
    expect(cascataRc()).toEqual([]);
  });

  it('(B) aperto poi il padre nell\'albero normale, la cartella si carica alla sua freccia', async () => {
    await filtra('fatt');
    await frecciaRc('A_F');
    await filtra('');
    azzera();
    await frecciaRc('R_A');
    expect(caricate()).not.toContain('A_F');
    await frecciaRc('A_F');
    expect(server.figli).toEqual(['R_A', 'A_F']);
    expect(titoliFigli('A_F')).toEqual(['2024', '2023']);
  });

  it('tolto il filtro, le loadedKeys sono quelle dell\'albero normale di prima', async () => {
    await frecciaRc('R_A');
    const prima = ordinate(caricate());
    await filtra('2024');
    await filtra('');
    expect(ordinate(caricate())).toEqual(prima);
    expect(cascataRc()).toEqual([]);
  });
});

describe('SXADV-6327 revisione (b): Elimina dell\'unico figlio MOSTRATO nel filtro', () => {
  async function eliminaNelFiltro(): Promise<void> {
    await frecciaRc('R_A');
    await frecciaRc('A_F');
    expect(ordinate(espanse())).toEqual(['A_F', 'R_A']);
    azzera();
    await filtra('2023');
    expect(forma()).toEqual([['R_A', [['A_F', ['A_F_23']]]]]);
    await menuContestuale('A_F_23', 'delete');
    await conferma();
    expect(server.exec).toEqual([{ cmd: 'delete', path: 'A_F_23' }]);
  }

  it('nel filtro il padre non diventa foglia (ha altri figli reali) e si richiude', async () => {
    await eliminaNelFiltro();
    expect(foglia('A_F')).toBe(false);
    expect(switcherNoop('Fatture'), 'la freccia c\'e\' ancora').toBe(false);
    expect(espanse()).not.toContain('A_F');
    expect(markup()).not.toContain('>2023<');
  });

  it('nel filtro il padre ha i figli da caricare a richiesta: la freccia li chiede al server', async () => {
    await eliminaNelFiltro();
    expect(caricate()).not.toContain('A_F');
    azzera();
    await frecciaRc('A_F');
    expect(server.figli).toEqual(['A_F']);
    expect(titoliFigli('A_F')).toEqual(['2024']);
  });

  it('tolto il filtro, l\'albero normale ha le stesse espansioni e il padre non e\' foglia', async () => {
    await eliminaNelFiltro();
    await filtra('');
    expect(ordinate(espanse())).toEqual(['A_F', 'R_A']);
    expect(foglia('A_F')).toBe(false);
    expect(switcherNoop('Fatture')).toBe(false);
    expect(titoliFigli('A_F')).toContain('2024');
    expect(titoliFigli('A_F')).not.toContain('2023');
  });

  it('le espansioni dell\'albero normale non perdono cartelle che non sono state svuotate davvero', async () => {
    await frecciaRc('R_A');
    await frecciaRc('A_F');
    await frecciaRc('R_B');
    expect(ordinate(espanse())).toEqual(['A_F', 'R_A', 'R_B']);
    await filtra('2024');
    await menuContestuale('A_F_24', 'delete');
    await conferma();
    await filtra('');
    expect(ordinate(espanse())).toEqual(['A_F', 'R_A', 'R_B']);
    expect(titoliFigli('A_F')).toEqual(['2023']);
    expect(titoliFigli('R_B')).toEqual(['2024']);
  });
});

describe('SXADV-6327 revisione (c): Nuova cartella nel filtro non tocca le espansioni dell\'albero normale', () => {
  it('nel filtro la madre si apre e mostra la cartella nuova', async () => {
    await filtra('contr');
    expect(forma()).toEqual([['R_A', ['A_C']]]);
    await menuContestuale('A_C', 'newdir');
    await conferma('Nuova');
    expect(server.exec).toEqual([{ cmd: 'newdir', path: 'A_C', text: 'Nuova' }]);
    expect(espanse()).toContain('A_C');
    expect(titoliFigli('A_C')).toContain('Nuova');
  });

  it('tolto il filtro la madre, che nell\'albero normale non era aperta, resta chiusa', async () => {
    await frecciaRc('R_A');
    expect(espanse()).toEqual(['R_A']);
    await filtra('contr');
    await menuContestuale('A_C', 'newdir');
    await conferma('Nuova');
    await filtra('');
    expect(espanse()).toEqual(['R_A']);
    expect(frecciaAperta('Contratti')).toBe(false);
  });

  it('tolto il filtro, con l\'albero normale tutto chiuso, resta tutto chiuso', async () => {
    await filtra('fatt');
    await menuContestuale('A_F', 'newdir');
    await conferma('Nuova');
    await filtra('');
    expect(espanse()).toEqual([]);
    expect(cascataRc()).toEqual([]);
  });

  it('tolto il filtro, la madre aperta poi nell\'albero normale mostra la cartella nuova', async () => {
    await frecciaRc('R_A');
    await filtra('contr');
    await menuContestuale('A_C', 'newdir');
    await conferma('Nuova');
    await filtra('');
    await frecciaRc('A_C');
    expect(titoliFigli('A_C')).toContain('Nuova');
  });
});
