import { describe, it, expect, vi, beforeEach } from 'vitest';
import React, { type ReactElement } from 'react';

// SXADV-6289 .1 .2 — la barra sopra i widget della Home (GrigliaWidget).
//   .1  fra la barra dei comandi (Aggiungi widget / Disposizione) e la griglia dei
//       widget c'e' spazio visibile: almeno 12 px DICHIARATI nel foglio (padding/margin
//       della barra, della griglia, o gap del contenitore). La barra e' una riga
//       flessibile (display flex) e le regole delle barre dei grafici (RisultatoWidget,
//       li.dash-barra dentro .dash-barre) non la colpiscono: oggi `.dash-barra` le e'
//       comune, e la regola a griglia dei grafici, piu' in basso nel foglio, vince.
//   .2  in modalita' Disposizione l'area con l'aiuto «Trascina un widget...» e
//       Salva/Annulla ha un riquadro suo: un elemento che contiene aiuto e pulsanti, con
//       una classe che fuori dalla modalita' non c'e', a cui il foglio da' un bordo
//       visibile e uno sfondo o un padding propri.
//
// Le classi NON sono scritte qui: si prendono dal GrigliaWidget disegnato (la barra e'
// il figlio della radice che contiene «Disposizione», la griglia quello che contiene la
// GridLayout), cosi' la prova vale qualunque nome scelga chi implementa. Il foglio si
// legge con cascataCss.sxadv6326 (limiti in testa a quel file); in piu' qui padding e
// margin scritti in forma breve si espandono nei lati prima di leggere le regole.
// Dice cosa il foglio DICHIARA, non come appare a schermo.
//
// Niente DOM: GrigliaWidget si esegue come funzione con un motore di hook finto (come
// ritornoWidget.home.sxadv5999.test.tsx); react-grid-layout e' sostituita da un finto
// (larghezza 1200 gia' misurata, GridLayout che non si esegue).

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

vi.mock('react-grid-layout', async (importOriginal) => {
  const real = await importOriginal<typeof import('react-grid-layout')>();
  const GridLayout = (p: { children?: unknown }) => p.children as never;
  return {
    ...real,
    default: GridLayout,
    useContainerWidth: () => ({ width: 1200, containerRef: { current: null }, mounted: true }),
  };
});

const { default: GrigliaWidget } = await import('./GrigliaWidget');
const { globalCss, leggiRegole, regoleGlobali, stileVincente, valore } = await import('../../styles/cascataCss.sxadv6326');
type Nodo = import('../../styles/cascataCss.sxadv6326').Nodo;

const fsModule = 'node:fs';
const { readFileSync } = await import(/* @vite-ignore */ fsModule);
const tokensCss: string = readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8');

// ───────────────────────────────────────────── il foglio, coi lati espansi
const LATI = ['top', 'right', 'bottom', 'left'] as const;
/** `padding: 4px 8px` -> padding-top/right/bottom/left, nell'ordine in cui stanno. */
function espandiBox(css: string): string {
  return css.replace(/([;{\s])(padding|margin)(-block)?\s*:\s*([^;{}]+?)(\s*!\s*important)?\s*(?=[;}])/g,
    (_, prima: string, prop: string, block: string | undefined, v: string, imp: string | undefined) => {
      const p = v.trim().split(/\s+(?![^(]*\))/);
      const i = imp ? ' !important' : '';
      if (block) {
        const [a, b = a] = p;
        return `${prima}${prop}-top: ${a}${i}; ${prop}-bottom: ${b}${i}`;
      }
      const [t, r = t, b = t, l = r] = p;
      const val = { top: t, right: r, bottom: b, left: l };
      return prima + LATI.map((x) => `${prop}-${x}: ${val[x]}${i}`).join('; ');
    });
}
const regole = leggiRegole(espandiBox(globalCss));

const variabili = new Map<string, string>();
for (const css of [tokensCss, globalCss]) {
  const pulito = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of pulito.matchAll(/(?:^|[}\s;])\s*:root\s*\{([^{}]*)\}/g)) {
    for (const d of m[1].split(';')) {
      const i = d.indexOf(':');
      if (i > 0 && d.slice(0, i).trim().startsWith('--')) variabili.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
  }
}
function risolvi(v: string, giri = 0): string {
  const m = /var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/.exec(v);
  if (!m || giri > 20) return v;
  const val = variabili.get(m[1]) ?? m[2];
  if (val === undefined) throw new Error(`variabile non definita: ${m[1]}`);
  return risolvi(v.replace(m[0], val.trim()), giri + 1);
}
/** Un valore di lunghezza in px; undefined = non dichiarato (0). */
function px(v: string | undefined, cosa: string): number {
  if (v === undefined || v === '') return 0;
  const r = risolvi(v).trim();
  if (r === '0' || r === 'auto' || r === 'normal') return 0;
  const m = /^(-?[\d.]+)px$/.exec(r);
  if (m) return Number(m[1]);
  const rem = /^(-?[\d.]+)rem$/.exec(r);
  if (rem) return Number(rem[1]) * 16;
  throw new Error(`${cosa}: non so convertire in px "${v}"`);
}

// ───────────────────────────────────────────── il componente eseguito
type El = ReactElement<Record<string, unknown>>;

function figliDi(el: El): unknown[] {
  const out: unknown[] = [];
  const giu = (n: unknown) => {
    if (Array.isArray(n)) n.forEach(giu);
    else if (n != null && typeof n === 'object') out.push(n);
  };
  giu(el.props.children);
  return out;
}
const eEl = (n: unknown): n is El =>
  n != null && typeof n === 'object' && (n as { $$typeof?: unknown }).$$typeof !== undefined && !!(n as El).props;

/** Tutti gli elementi con il percorso dalla radice. */
function visita(radice: unknown): { el: El; percorso: El[] }[] {
  const out: { el: El; percorso: El[] }[] = [];
  const giu = (n: unknown, percorso: El[]) => {
    if (Array.isArray(n)) { n.forEach((x) => giu(x, percorso)); return; }
    if (!eEl(n)) return;
    const p = [...percorso, n];
    out.push({ el: n, percorso: p });
    for (const f of figliDi(n)) giu(f, p);
    // le prop che portano elementi (extra, icone) non contano: i figli bastano
  };
  giu(radice, []);
  return out;
}

function testo(n: unknown): string {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(testo).join('');
  if (eEl(n)) return testo(n.props.children);
  return '';
}

const classi = (el: El) => String(el.props.className ?? '').split(/\s+/).filter(Boolean);
/** La catena per la cascata: solo gli elementi del DOM (tag stringa), con le loro classi. */
const catena = (percorso: El[]): Nodo[] =>
  percorso.filter((e) => typeof e.type === 'string').map((e) => ({ tag: e.type as string, classi: classi(e) }));

let tree: unknown = null;

function disegna(p: Record<string, unknown>): void {
  for (let giro = 0; giro < 40; giro++) {
    rt.dirty = false;
    rt.active = true;
    rt.i = 0;
    rt.effects = [];
    try {
      tree = (GrigliaWidget as unknown as (x: unknown) => unknown)(p);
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

const articolo = (id: number) => React.createElement('article', { className: 'dash-widget', 'data-widget': id }, `W${id}`);
const PROPS = {
  widget: [
    { idWidget: 1, x: 0, y: 0, w: 6, h: 8 },
    { idWidget: 2, x: 6, y: 0, w: 6, h: 8 },
  ],
  articoli: new Map([[1, articolo(1)], [2, articolo(2)]]),
  extra: React.createElement('button', { className: 'ant-btn' }, 'Aggiungi widget'),
  onSalva: async () => true,
};

const trova = (pred: (el: El) => boolean) => visita(tree).find((x) => pred(x.el));
const conTesto = (t: string) => (el: El) => typeof el.type !== 'string' || el.type === 'button' ? testo(el.props.children).trim() === t : false;

/** La radice, la barra dei comandi e la griglia, nella modalita' normale. */
function parti() {
  const radice = tree as El;
  const figli = figliDi(radice).filter(eEl);
  const contiene = (el: El, pred: (e: El) => boolean) => visita(el).some((x) => pred(x.el));
  const barra = figli.find((f) => contiene(f, conTesto('Disposizione')));
  const griglia = figli.find((f) => contiene(f, (e) => e.type !== 'article' && visita(e).some((x) => x.el.type === 'article') && typeof e.type !== 'string'));
  expect(barra, 'la barra dei comandi (figlio della radice con «Disposizione»)').toBeDefined();
  expect(griglia, 'la griglia dei widget (figlio della radice con la GridLayout)').toBeDefined();
  expect(barra).not.toBe(griglia);
  return { radice, barra: barra!, griglia: griglia! };
}

beforeEach(() => {
  rt.slots = [];
  rt.effects = [];
  disegna(PROPS);
});

describe('SXADV-6289.1: la barra dei comandi', () => {
  it('contiene «Aggiungi widget» e «Disposizione»', () => {
    const { barra } = parti();
    const t = testo(barra.props.children);
    expect(t).toContain('Aggiungi widget');
    expect(t).toContain('Disposizione');
  });

  it('e\' una riga flessibile: display flex', () => {
    const { radice, barra } = parti();
    expect(valore(stileVincente(catena([radice, barra])), 'display')).toBe('flex');
  });

  it('le regole delle barre dei grafici (li.dash-barra in .dash-barre) non la colpiscono', () => {
    const { radice, barra } = parti();
    const cBarra = catena([radice, barra]);
    // una barra di grafico com'e' in RisultatoWidget
    const cGrafico: Nodo[] = [
      { tag: 'article', classi: ['dash-widget'] },
      { tag: 'div', classi: ['dash-barre'] },
      { tag: 'ul', classi: [] },
      { tag: 'li', classi: ['dash-barra'] },
    ];
    const colpisce = (c: Nodo[], r: (typeof regoleGlobali)[number]) => stileVincente(c, [r]).size > 0;
    const comuni = regoleGlobali
      .filter((r) => /\.[\w-]/.test(r.selettore))
      .filter((r) => colpisce(cGrafico, r) && colpisce(cBarra, r))
      .map((r) => `${r.selettore} { ${[...r.dichiarazioni.keys()].join(', ')} }`);
    expect(comuni, 'regole delle barre dei grafici che arrivano alla barra dei comandi').toEqual([]);
  });

  it('fra la barra e la griglia dei widget ci sono almeno 12 px dichiarati', () => {
    const { radice, barra, griglia } = parti();
    const sR = stileVincente(catena([radice]), regole);
    const sB = stileVincente(catena([radice, barra]), regole);
    const sG = stileVincente(catena([radice, griglia]), regole);
    const pb = px(valore(sB, 'padding-bottom'), 'padding-bottom della barra');
    const mb = px(valore(sB, 'margin-bottom'), 'margin-bottom della barra');
    const mt = px(valore(sG, 'margin-top'), 'margin-top della griglia');
    const pt = px(valore(sG, 'padding-top'), 'padding-top della griglia');
    // In un contenitore flex/grid i margini non si fondono e conta il gap; in un blocco
    // i margini verticali adiacenti si fondono (vale il maggiore).
    const contenitore = /flex|grid/.test(valore(sR, 'display') ?? '');
    const gap = contenitore ? px(valore(sR, 'row-gap') ?? valore(sR, 'gap')?.split(/\s+/)[0], 'gap del contenitore') : 0;
    const margini = contenitore ? mb + mt : Math.max(mb, mt);
    const spazio = pb + margini + gap + pt;
    expect(spazio, `padding-bottom ${pb} + margini ${margini} + gap ${gap} + padding-top ${pt}`).toBeGreaterThanOrEqual(12);
  });
});

describe('SXADV-6289.2: in Disposizione l\'aiuto e Salva/Annulla stanno in un riquadro proprio', () => {
  function apriDisposizione() {
    const b = trova((e) => typeof e.type !== 'string' && testo(e.props.children).trim() === 'Disposizione' && typeof e.props.onClick === 'function');
    expect(b, 'il pulsante «Disposizione»').toBeDefined();
    (b!.el.props.onClick as () => void)();
    disegna(PROPS);
  }

  it('fuori dalla modalita\' l\'aiuto non c\'e\'', () => {
    expect(testo(tree)).not.toMatch(/Trascina un widget/);
  });

  it('c\'e\' un elemento che contiene aiuto, Salva e Annulla, con una classe propria della modalita\', bordo visibile e sfondo o padding', () => {
    const classiNormali = new Set(visita(tree).flatMap((x) => classi(x.el)));
    apriDisposizione();
    const aiuto = trova((e) => /Trascina un widget/.test(testo(e.props.children)) && !figliDi(e).some((f) => eEl(f) && /Trascina un widget/.test(testo(f))));
    const salva = trova((e) => typeof e.props.onClick === 'function' && testo(e.props.children).trim() === 'Salva');
    const annulla = trova((e) => typeof e.props.onClick === 'function' && testo(e.props.children).trim() === 'Annulla');
    expect(aiuto, 'l\'aiuto «Trascina un widget...»').toBeDefined();
    expect(salva, 'Salva').toBeDefined();
    expect(annulla, 'Annulla').toBeDefined();

    // gli antenati comuni del DOM (tag stringa), dal piu' esterno al piu' interno
    const comuni = aiuto!.percorso.filter(
      (e) => typeof e.type === 'string' && salva!.percorso.includes(e) && annulla!.percorso.includes(e),
    );
    const candidati = comuni.filter((e) => classi(e).some((c) => !classiNormali.has(c)));
    expect(candidati.length, `nessun contenitore di aiuto+pulsanti con una classe solo della modalita' (classi dei contenitori: ${comuni.map((e) => classi(e).join('.') || '(nessuna)').join(' > ')})`).toBeGreaterThan(0);

    const esiti = candidati.map((el) => {
      const percorso = aiuto!.percorso.slice(0, aiuto!.percorso.indexOf(el) + 1);
      const s = stileVincente(catena(percorso), regole);
      const bordo = valore(s, 'border') ?? '';
      const stileBordo = valore(s, 'border-style') ?? '';
      const STILI = /\b(solid|dashed|dotted|double|groove|ridge|inset|outset)\b/;
      const bordoVisibile =
        (STILI.test(bordo) && !/^\s*(0|none)\b/.test(bordo)) ||
        (STILI.test(stileBordo) && !/^\s*0(px)?\s*$/.test(valore(s, 'border-width') ?? '1px'));
      const sfondo = valore(s, 'background') ?? valore(s, 'background-color');
      const conSfondo = !!sfondo && !/^(transparent|none|inherit|initial|unset)$/.test(sfondo.trim());
      const conPadding = LATI.some((l) => px(valore(s, `padding-${l}`), `padding-${l}`) > 0);
      return { classi: classi(el).join('.'), bordo: bordo || stileBordo, bordoVisibile, sfondo: conSfondo ? sfondo : undefined, conPadding };
    });
    const buono = esiti.find((e) => e.bordoVisibile && (e.sfondo || e.conPadding));
    expect(buono, `riquadro della modalita': ${JSON.stringify(esiti)}`).toBeDefined();
  });
});
