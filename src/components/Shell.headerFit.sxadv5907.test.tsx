// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// SXADV-5907.3 — con lo zoom a 150/175% la testata cede pezzi (data-drop su
// <header>, vedi headerFit.ts): Rel., logo azienda, etichette Utente:/Profilo:,
// logo prodotto (rimpicciolito), riquadro login. Il CSS li aggancia per classe,
// quindi la Shell deve marcarli: hdr-release, hdr-logoaz, login-chip-label,
// hdr-product-logo. Cio' che si cede resta raggiungibile dal menu utente, che
// deve quindi mostrare anche "Rel. <dbVersion>".
//
// Motore: lo stesso di Shell.headerSelect.sxadv6137.test.tsx. La Shell si
// esegue come funzione con hook finti e si ispeziona l'albero degli elementi
// (i componenti figli non si eseguono).

const rt = vi.hoisted(() => ({
  active: false,
  i: 0,
  slots: [] as { v: unknown }[],
  effects: [] as (() => unknown)[],
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  type AnyFn = (...a: never[]) => unknown;
  const slot = (init: () => unknown) => {
    const i = rt.i++;
    if (!rt.slots[i]) rt.slots[i] = { v: init() };
    return rt.slots[i];
  };
  const on = <F extends AnyFn>(real: F, fake: AnyFn): F =>
    ((...a: never[]) => (rt.active ? fake(...a) : real(...a))) as unknown as F;
  const over = {
    useState: on(actual.useState as AnyFn, ((init: unknown) => {
      const s = slot(() => (typeof init === 'function' ? (init as () => unknown)() : init));
      const set = (nv: unknown) => {
        s.v = typeof nv === 'function' ? (nv as (p: unknown) => unknown)(s.v) : nv;
      };
      return [s.v, set];
    }) as AnyFn),
    useReducer: on(actual.useReducer as AnyFn, ((reducer: (s: unknown, a: unknown) => unknown, init: unknown) => {
      const s = slot(() => init);
      return [s.v, (a: unknown) => { s.v = reducer(s.v, a); }];
    }) as AnyFn),
    useRef: on(actual.useRef as AnyFn, ((init: unknown) => slot(() => ({ current: init })).v) as AnyFn),
    useCallback: on(actual.useCallback as AnyFn, ((fn: AnyFn) => fn) as AnyFn),
    useMemo: on(actual.useMemo as AnyFn, ((f: () => unknown) => f()) as AnyFn),
    // Gli effetti non partono da soli: si tengono per rieseguire l'ingresso dalla Home.
    useEffect: on(actual.useEffect as AnyFn, ((fn: () => unknown) => { rt.effects.push(fn); }) as AnyFn),
    useLayoutEffect: on(actual.useLayoutEffect as AnyFn, (() => {}) as AnyFn),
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

vi.mock('../hooks/feedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/feedback')>()),
  useFeedback: () => ({
    showServerMessages: () => {}, error: () => {}, warning: () => {}, info: () => {}, failure: () => {},
  }),
}));
vi.mock('../hooks/uiMode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/uiMode')>()),
  useUiMode: () => ({ immersive: false, setImmersive: () => {} }),
}));
vi.mock('../hooks/density', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/density')>()),
  useDensity: () => ({ density: 'normal', setDensity: () => {} }),
}));
vi.mock('../hooks/hotkeys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/hotkeys')>()),
  useHotkey: () => {},
}));
vi.mock('./BannerCard', () => ({ default: () => null }));
vi.mock('./CdmsTree', () => ({ default: () => null }));

const server = vi.hoisted(() => ({
  postAction: [] as { action: string; params: Record<string, string> }[],
  next: [] as unknown[],
}));
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  postAction: async (action: string, params: Record<string, string>) => {
    server.postAction.push({ action, params: { ...params } });
    return server.next.shift() ?? {};
  },
  executeMenuItem: async () => server.next.shift() ?? {},
  subscribeInFlight: () => () => {},
}));

// Contratto rivisto: l'hook ritorna refit(). Si sostituisce per sapere quale
// ref riceve e per riconoscere la funzione che ritorna.
const fit = vi.hoisted(() => ({
  calls: [] as { ref: unknown; deps: unknown[] }[],
  refit: null as null | (() => void),
}));
vi.mock('./headerFit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./headerFit')>();
  return {
    ...actual,
    useHeaderFit: (ref: unknown, deps: unknown[]) => {
      fit.calls.push({ ref, deps });
      return fit.refit;
    },
  };
});

const { default: Shell } = await import('./Shell');
const { HeaderContextSelect } = await import('./HeaderContextSelect');
const { Dropdown } = await import('antd');

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };

const AZIENDE = [
  { value: '44', text: '44 - C.N.A. SERVIZI MODENA SRL' },
  { value: '45', text: '45 - C.N.A. SERVIZI REGGIO EMILIA' },
];
const SEDI = [
  { value: '01', text: '01 - SEDE CENTRALE' },
  { value: '02', text: '02 - FILIALE CARPI' },
];

function shellProps(loginInfo: Record<string, unknown>) {
  return {
    menuItems: [],
    loginInfo: {
      login: '44AMM', profile: 'AMM', customerKey: '44', sede: '01', aziende: AZIENDE, sedi: SEDI,
      dbVersion: '1.560.10#d', logoaz: 'images/logos/44.png', brand: 'Pandora',
      ...loginInfo,
    },
    onLogout: () => {},
    onReloadMenu: () => {},
  };
}

let tree: unknown;

function render(p: ReturnType<typeof shellProps>): void {
  rt.slots = [];
  rt.active = true;
  rt.i = 0;
  rt.effects = [];
  try {
    tree = (Shell as unknown as (p: unknown) => unknown)(p);
  } finally {
    rt.active = false;
  }
}

function elements(node: unknown, out: El[] = []): El[] {
  if (node == null || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const n of node) elements(n, out);
    return out;
  }
  const el = node as El;
  if ((el as unknown as { $$typeof?: unknown }).$$typeof !== undefined && el.props) {
    out.push(el);
    elements(el.props.children, out);
  }
  return out;
}

/** Testo dell'albero di un nodo (solo stringhe/numeri nei children; i componenti non si eseguono). */
function text(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  const el = node as El;
  if (el && typeof el === 'object' && el.props) return text(el.props.children);
  return '';
}

const hasClass = (e: El, c: string) =>
  typeof e.props.className === 'string' && e.props.className.split(/\s+/).includes(c);
const byClass = (c: string) => elements(tree).filter((e) => hasClass(e, c));

/** Il Dropdown del menu utente: quello con la voce "Esci" (key logout). */
function userMenuItems(): { key?: string; label?: unknown; type?: string }[] {
  const dd = elements(tree).filter((e) => e.type === Dropdown);
  for (const d of dd) {
    const items = (d.props.menu as { items?: { key?: string }[] } | undefined)?.items ?? [];
    if (items.some((i) => i && i.key === 'logout')) return items as { key?: string; label?: unknown }[];
  }
  return [];
}

beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});

beforeEach(() => { rt.slots = []; });

describe('SXADV-5907.3 — testata: pezzi cedibili marcati per classe', () => {
  it('il testo "Rel. <versione>" ha la classe hdr-release', () => {
    render(shellProps({}));
    const rel = byClass('hdr-release');
    expect(rel).toHaveLength(1);
    expect(text(rel[0]).replace(/\s+/g, ' ').trim()).toBe('Rel. 1.560.10#d');
  });

  it('senza dbVersion non c\'e\' nessun hdr-release', () => {
    render(shellProps({ dbVersion: undefined }));
    expect(byClass('hdr-release')).toHaveLength(0);
  });

  it('il logo dell\'azienda ha la classe hdr-logoaz', () => {
    render(shellProps({}));
    const az = byClass('hdr-logoaz');
    expect(az).toHaveLength(1);
    expect(az[0].props.src).toBe('/entrasp/images/logos/44.png');
  });

  it('il logo del prodotto ha la classe hdr-product-logo (anche Nebula, senza piastra)', () => {
    for (const brand of ['Pandora', 'Nebula']) {
      render(shellProps({ brand }));
      const logo = byClass('hdr-product-logo');
      expect(logo, brand).toHaveLength(1);
      expect(logo[0].type, brand).toBe('img');
    }
  });

  it('le etichette "Utente:" e "Profilo:" hanno la classe login-chip-label, i valori no', () => {
    render(shellProps({}));
    const labels = byClass('login-chip-label').map((e) => text(e).trim());
    expect(labels).toEqual(['Utente:', 'Profilo:']);
    for (const l of byClass('login-chip-label')) {
      expect(text(l)).not.toContain('44AMM');
      expect(text(l)).not.toContain('AMM');
    }
  });

  it('le etichette stanno dentro .login-chip insieme ai valori', () => {
    render(shellProps({}));
    const chip = byClass('login-chip');
    expect(chip).toHaveLength(1);
    const inside = elements(chip[0].props.children);
    expect(inside.filter((e) => hasClass(e, 'login-chip-label'))).toHaveLength(2);
    const t = text(chip[0]);
    expect(t).toContain('44AMM');
    expect(t).toContain('AMM');
  });
});

describe('SXADV-5907.3 — menu utente: i dati ceduti restano raggiungibili', () => {
  it('il menu utente contiene una voce "Rel. <dbVersion>"', () => {
    render(shellProps({}));
    const items = userMenuItems();
    expect(items.length, 'menu utente trovato').toBeGreaterThan(0);
    const labels = items.map((i) => text(i.label).replace(/\s+/g, ' ').trim());
    expect(labels).toContain('Rel. 1.560.10#d');
  });

  it('la prima voce resta "login (profilo)"', () => {
    render(shellProps({}));
    const items = userMenuItems();
    expect(text(items[0]?.label)).toBe('44AMM (AMM)');
  });

  it('senza dbVersion il menu non ha voci "Rel."', () => {
    render(shellProps({ dbVersion: undefined }));
    const labels = userMenuItems().map((i) => text(i.label));
    expect(labels.some((l) => l.includes('Rel.'))).toBe(false);
    expect(labels.some((l) => l.includes('undefined'))).toBe(false);
  });
});

// --- contratto rivisto: <Header className="app-header"> con la ref dell'hook ---

describe('SXADV-5907.3 (rev.) — la testata e\' l\'elemento misurato', () => {
  beforeEach(() => {
    fit.calls = [];
    fit.refit = vi.fn<() => void>();
  });

  const appHeader = () => byClass('app-header');

  it('il <Header> della testata ha className "app-header"', () => {
    render(shellProps({}));
    const h = appHeader();
    expect(h).toHaveLength(1);
    // e' proprio la testata: contiene Rel., il riquadro login e le select
    const inside = elements(h[0].props.children);
    expect(inside.some((e) => hasClass(e, 'hdr-release'))).toBe(true);
    expect(inside.some((e) => hasClass(e, 'login-chip'))).toBe(true);
    expect(inside.filter((e) => e.type === HeaderContextSelect)).toHaveLength(2);
  });

  it('la Shell usa useHeaderFit', () => {
    render(shellProps({}));
    expect(fit.calls.length).toBeGreaterThan(0);
  });

  it('il <Header> riceve proprio la ref passata a useHeaderFit (data-drop finisce sulla testata)', () => {
    render(shellProps({}));
    const h = appHeader()[0];
    expect(h, 'header app-header').toBeTruthy();
    const ref = fit.calls[fit.calls.length - 1]?.ref;
    expect(ref, 'ref passata all\'hook').toBeTruthy();
    expect(typeof ref).toBe('object');
    expect(h.props.ref).toBe(ref);
  });

  it('entrambe le HeaderContextSelect ricevono onDropdownClose', () => {
    render(shellProps({}));
    const sel = elements(tree).filter((e) => e.type === HeaderContextSelect);
    expect(sel).toHaveLength(2);
    for (const s of sel) expect(typeof s.props.onDropdownClose, String(s.props['aria-label'])).toBe('function');
  });

  it('chiudere la tendina di Azienda o Sede rifa\' il calcolo della testata (refit)', () => {
    render(shellProps({}));
    const sel = elements(tree).filter((e) => e.type === HeaderContextSelect);
    for (const s of sel) {
      (fit.refit as ReturnType<typeof vi.fn>).mockClear();
      (s.props.onDropdownClose as () => void)();
      expect(fit.refit, String(s.props['aria-label'])).toHaveBeenCalledTimes(1);
    }
  });
});
