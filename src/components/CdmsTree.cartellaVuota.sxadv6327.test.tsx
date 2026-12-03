import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement } from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// SXADV-6327 B — una cartella aperta dalla freccia che si rivela senza sottocartelle
// (cdmsGetChildren -> []) non resta «aperta»: niente fra le espanse, freccia non
// aperta, icona di cartella chiusa. Una cartella con figli si apre e si richiude come
// prima; il clic sul nome chiama onFolderClick.
//
// Harness copiato da CdmsTree.collapsed.sxadv5789.test.tsx (motore di hook finto,
// albero di elementi visitato come dati). In piu', per vedere quello che vede
// l'utente, le prop finali dell'albero si passano al Tree vero di antd e se ne legge
// il markup statico (react-dom/server): classi della freccia e icona della cartella.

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

vi.mock('../hooks/feedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/feedback')>()),
  useFeedback: () => ({ error: () => {}, warning: () => {}, info: () => {}, failure: () => {}, showServerMessages: () => {} }),
}));

const server = vi.hoisted(() => ({
  figli: [] as string[],
  exec: [] as Record<string, string>[],
  risposte: {} as Record<string, { cdmsId: string; text: string; leaf: boolean }[]>,
}));
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  cdmsExec: async (cmd: string, params: Record<string, string>) => {
    server.exec.push({ cmd, ...params });
    return { success: true };
  },
  cdmsGetRoots: async () => ({
    admin: true,
    nodes: [
      { cdmsId: 'ROOT|anno', text: 'ANNO', leaf: false },
      { cdmsId: 'ROOT|vuota', text: 'VUOTA', leaf: false },
    ],
  }),
  cdmsGetChildren: async (id: string) => {
    server.figli.push(id);
    return server.risposte[id] ?? [];
  },
}));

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
const iconaAperta = (titolo: string) => /aria-label="folder-open"/.test(treenode(titolo));
const iconaChiusa = (titolo: string) => /aria-label="folder"/.test(treenode(titolo));

beforeEach(async () => {
  rt.slots = [];
  rt.effects = [];
  banchi.clear();
  server.figli.length = 0;
  server.exec.length = 0;
  dialoghi.aperti.length = 0;
  server.risposte = {
    'ROOT|anno': [
      { cdmsId: 'ROOT|anno|2021', text: '2021', leaf: false },
      { cdmsId: 'ROOT|anno|2020', text: '2020', leaf: false },
    ],
    'ROOT|vuota': [],
    'ROOT|anno|2021': [],
  };
  onFolderClick.mockClear();
  await monta();
});

describe('SXADV-6327 B: cartella senza sottocartelle aperta dalla freccia', () => {
  it('l\'harness: prima di tutto nessuna cartella espansa, la freccia chiusa, la cartella chiusa', () => {
    expect(espanse()).toEqual([]);
    expect(frecciaAperta('VUOTA')).toBe(false);
    expect(iconaChiusa('VUOTA')).toBe(true);
  });

  it('dopo la freccia su una cartella vuota si chiedono i figli una volta, e la cartella non resta fra le espanse', async () => {
    await freccia('ROOT|vuota');
    expect(server.figli).toEqual(['ROOT|vuota']);
    expect(espanse()).not.toContain('ROOT|vuota');
  });

  it('la cartella vuota resta con la freccia non aperta (niente ant-tree-switcher_open)', async () => {
    await freccia('ROOT|vuota');
    expect(frecciaAperta('VUOTA')).toBe(false);
  });

  it('la cartella vuota mostra l\'icona di cartella chiusa, non quella aperta', async () => {
    await freccia('ROOT|vuota');
    expect(iconaAperta('VUOTA')).toBe(false);
    expect(iconaChiusa('VUOTA')).toBe(true);
  });

  it('anche una sottocartella vuota (2021 dentro ANNO) torna chiusa, e ANNO resta aperta', async () => {
    await freccia('ROOT|anno');
    await freccia('ROOT|anno|2021');
    expect(server.figli).toEqual(['ROOT|anno', 'ROOT|anno|2021']);
    expect(espanse()).not.toContain('ROOT|anno|2021');
    expect(espanse()).toContain('ROOT|anno');
    expect(frecciaAperta('2021')).toBe(false);
    expect(iconaChiusa('2021')).toBe(true);
    expect(frecciaAperta('ANNO')).toBe(true);
  });

  it('un secondo clic sulla freccia della cartella vuota (se la freccia c\'e\' ancora) non la lascia aperta', async () => {
    await freccia('ROOT|vuota');
    await freccia('ROOT|vuota');
    expect(espanse()).not.toContain('ROOT|vuota');
    expect(frecciaAperta('VUOTA')).toBe(false);
    expect(iconaAperta('VUOTA')).toBe(false);
  });

  it('il clic sul nome della cartella vuota chiama onFolderClick', async () => {
    await freccia('ROOT|vuota');
    await seleziona(nodo('ROOT|vuota'));
    expect(onFolderClick).toHaveBeenCalledWith('ROOT|vuota', 'VUOTA');
  });
});

describe('SXADV-6327 B: cartella con figli, come prima', () => {
  it('la freccia la apre: fra le espanse, freccia aperta, icona aperta, figli a video', async () => {
    await freccia('ROOT|anno');
    expect(espanse()).toContain('ROOT|anno');
    expect(nodo('ROOT|anno').children?.map((n) => n.title)).toEqual(['2021', '2020']);
    expect(frecciaAperta('ANNO')).toBe(true);
    expect(iconaAperta('ANNO')).toBe(true);
    expect(markup()).toContain('>2020<');
  });

  it('la freccia di nuovo la richiude: fuori dalle espanse, freccia e icona chiuse', async () => {
    await freccia('ROOT|anno');
    await freccia('ROOT|anno');
    expect(espanse()).not.toContain('ROOT|anno');
    expect(frecciaAperta('ANNO')).toBe(false);
    expect(iconaChiusa('ANNO')).toBe(true);
  });

  it('riaprendola non si richiedono i figli', async () => {
    await freccia('ROOT|anno');
    await freccia('ROOT|anno');
    await freccia('ROOT|anno');
    expect(server.figli).toEqual(['ROOT|anno']);
    expect(espanse()).toContain('ROOT|anno');
  });

  it('il clic sul nome chiama onFolderClick(cdmsId, nome)', async () => {
    await seleziona(nodo('ROOT|anno'));
    expect(onFolderClick).toHaveBeenCalledWith('ROOT|anno', 'ANNO');
    await freccia('ROOT|anno');
    await seleziona(nodo('ROOT|anno|2020'));
    expect(onFolderClick).toHaveBeenCalledWith('ROOT|anno|2020', '2020');
  });
});

// ─────────────────────────────────────────────────────────────── menu contestuale

const ferma = { preventDefault: () => {}, stopPropagation: () => {}, clientX: 10, clientY: 10 };
const switcherNoop = (titolo: string) => /ant-tree-switcher-noop/.test(treenode(titolo));

/** Tasto destro sul nodo, poi la voce `voce` del menu contestuale. */
async function menuContestuale(key: string, voce: 'newdir' | 'delete'): Promise<void> {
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

/** Conferma l'ultimo dialogo, scrivendo `testo` nell'eventuale campo. */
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

describe('SXADV-6327 B: «Nuova cartella» in una cartella che era diventata foglia', () => {
  async function nuovaInVuota(): Promise<void> {
    await freccia('ROOT|vuota');
    expect(espanse()).not.toContain('ROOT|vuota');
    server.risposte['ROOT|vuota'] = [{ cdmsId: 'ROOT|vuota|nuova', text: 'NUOVA', leaf: false }];
    await menuContestuale('ROOT|vuota', 'newdir');
    await conferma('NUOVA');
    expect(server.exec).toEqual([{ cmd: 'newdir', path: 'ROOT|vuota', text: 'NUOVA' }]);
  }

  it('la cartella riacquista la freccia (non e\' piu\' foglia) e mostra la sottocartella', async () => {
    await nuovaInVuota();
    expect((nodo('ROOT|vuota') as { isLeaf?: boolean }).isLeaf).not.toBe(true);
    expect(switcherNoop('VUOTA')).toBe(false);
    expect(nodo('ROOT|vuota').children?.map((n) => n.title)).toEqual(['NUOVA']);
  });

  it('dopo la creazione si puo\' richiudere con la freccia: fuori dalle espanse, freccia e icona chiuse', async () => {
    await nuovaInVuota();
    if (!espanse().includes('ROOT|vuota')) await freccia('ROOT|vuota');
    expect(espanse()).toContain('ROOT|vuota');
    await freccia('ROOT|vuota');
    expect(espanse()).not.toContain('ROOT|vuota');
    expect(frecciaAperta('VUOTA')).toBe(false);
    expect(iconaChiusa('VUOTA')).toBe(true);
    expect(switcherNoop('VUOTA'), 'la freccia c\'e\' ancora per riaprirla').toBe(false);
  });

  it('e si riapre con la freccia mostrando la sottocartella', async () => {
    await nuovaInVuota();
    if (espanse().includes('ROOT|vuota')) await freccia('ROOT|vuota');
    await freccia('ROOT|vuota');
    expect(espanse()).toContain('ROOT|vuota');
    expect(markup()).toContain('>NUOVA<');
  });
});

describe('SXADV-6327 B: «Elimina» dell\'unica sottocartella', () => {
  beforeEach(() => {
    server.risposte['ROOT|anno'] = [{ cdmsId: 'ROOT|anno|2021', text: '2021', leaf: false }];
  });

  async function eliminaUnica(): Promise<void> {
    await freccia('ROOT|anno');
    expect(espanse()).toContain('ROOT|anno');
    server.risposte['ROOT|anno'] = [];
    await menuContestuale('ROOT|anno|2021', 'delete');
    await conferma();
    expect(server.exec).toEqual([{ cmd: 'delete', path: 'ROOT|anno|2021' }]);
  }

  it('la sottocartella sparisce', async () => {
    await eliminaUnica();
    expect(markup()).not.toContain('>2021<');
  });

  it('la cartella madre, rimasta vuota, non e\' piu\' fra le espanse', async () => {
    await eliminaUnica();
    expect(espanse()).not.toContain('ROOT|anno');
  });

  it('la cartella madre torna foglia: freccia non aperta, icona di cartella chiusa', async () => {
    await eliminaUnica();
    expect(frecciaAperta('ANNO')).toBe(false);
    expect(iconaAperta('ANNO')).toBe(false);
    expect(iconaChiusa('ANNO')).toBe(true);
  });

  it('eliminando una di due sottocartelle la madre resta aperta', async () => {
    server.risposte['ROOT|anno'] = [
      { cdmsId: 'ROOT|anno|2021', text: '2021', leaf: false },
      { cdmsId: 'ROOT|anno|2020', text: '2020', leaf: false },
    ];
    await freccia('ROOT|anno');
    server.risposte['ROOT|anno'] = [{ cdmsId: 'ROOT|anno|2020', text: '2020', leaf: false }];
    await menuContestuale('ROOT|anno|2021', 'delete');
    await conferma();
    expect(espanse()).toContain('ROOT|anno');
    expect(frecciaAperta('ANNO')).toBe(true);
    expect(markup()).toContain('>2020<');
    expect(markup()).not.toContain('>2021<');
  });
});
