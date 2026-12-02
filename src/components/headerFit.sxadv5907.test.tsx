// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HEADER_DROP_ORDER, headerFits, fitHeader, useHeaderFit } from './headerFit';
import { HeaderContextSelect } from './HeaderContextSelect';

// SXADV-5907.3 — con lo zoom a 150/175% la testata non ha posto: Azienda/Sede
// si stringevano fino a non leggersi e Utente/Profilo finiva sopra di loro.
// Regola: la testata cede pezzi meno importanti in un ordine fisso
// (release, logoaz, labels, logo, chip) finche' Azienda/Sede si leggono per
// intero e niente sborda. Il cedere passa da `data-drop` sull'header.
//
// jsdom non fa layout: le misure sono simulate con getter su scrollWidth /
// clientWidth che leggono `header.dataset.drop` AL MOMENTO della lettura, cosi'
// cedere un pezzo libera davvero spazio nella simulazione.

// --- simulatore di testata -------------------------------------------------

/** Spazio occupato da ciascun pezzo cedibile (px). */
const PIECE_W: Record<string, number> = { release: 60, logoaz: 100, labels: 50, logo: 40, chip: 150 };
const ALL_PIECES_W = Object.values(PIECE_W).reduce((a, b) => a + b, 0); // 400

interface Sim {
  header: HTMLElement;
  left: HTMLElement;
  center: HTMLElement;
  right: HTMLElement;
  inputs: HTMLInputElement[];
  /** Larghezza dell'header: cambiarla simula zoom/ridimensionamento. */
  width: number;
  /** Stati di `data-drop` osservati durante le misure (consecutivi distinti). */
  seen: string[];
}

function dropped(header: HTMLElement): string[] {
  const d = header.getAttribute('data-drop');
  return d ? d.split(/\s+/).filter(Boolean) : [];
}

function usedByPieces(header: HTMLElement): number {
  const d = new Set(dropped(header));
  let w = 0;
  for (const [k, v] of Object.entries(PIECE_W)) if (!d.has(k)) w += v;
  return w;
}

function measure(el: Element, prop: 'scrollWidth' | 'clientWidth', get: () => number) {
  Object.defineProperty(el, prop, { configurable: true, get });
}

/**
 * Costruisce un header a tre colonne.
 * - `mode: 'select'`: il centro ha uno o piu' input (in span.header-select-wrap)
 *   con testo largo `textW`; lo spazio dell'input e' quello che avanza dopo i
 *   pezzi non ceduti. Le colonne non traboccano mai (il centro si stringe).
 * - `mode: 'static'`: un'azienda sola, testo statico senza input; e' la colonna
 *   centrale a traboccare quando lo spazio non basta.
 * - `mode: 'none'`: nessuna select, centro vuoto; non trabocca mai.
 */
function buildHeader(opts: {
  width: number;
  textW?: number;
  mode?: 'select' | 'static' | 'none';
  inputs?: number;
  initialDrop?: string | null;
}): Sim {
  const mode = opts.mode ?? 'select';
  const header = document.createElement('header');
  if (opts.initialDrop != null) header.setAttribute('data-drop', opts.initialDrop);
  const left = document.createElement('div');
  const center = document.createElement('div');
  const right = document.createElement('div');
  header.append(left, center, right);
  document.body.appendChild(header);

  const sim: Sim = { header, left, center, right, inputs: [], width: opts.width, seen: [] };
  const note = () => {
    const d = header.hasAttribute('data-drop') ? header.getAttribute('data-drop')! : '<unset>';
    if (sim.seen[sim.seen.length - 1] !== d) sim.seen.push(d);
  };
  const free = () => sim.width - usedByPieces(header);
  const textW = opts.textW ?? 200;

  measure(header, 'clientWidth', () => { note(); return sim.width; });
  measure(header, 'scrollWidth', () => { note(); return sim.width; });
  for (const col of [left, right]) {
    measure(col, 'clientWidth', () => { note(); return 100; });
    measure(col, 'scrollWidth', () => { note(); return 100; });
  }

  if (mode === 'select') {
    const n = opts.inputs ?? 2;
    for (let i = 0; i < n; i++) {
      const wrap = document.createElement('span');
      wrap.className = 'header-select-wrap';
      const input = document.createElement('input');
      input.value = 'x'.repeat(30);
      wrap.appendChild(input);
      center.appendChild(wrap);
      measure(input, 'scrollWidth', () => { note(); return textW; });
      measure(input, 'clientWidth', () => { note(); return Math.max(0, Math.min(textW, free())); });
      sim.inputs.push(input);
    }
    measure(center, 'clientWidth', () => { note(); return Math.max(0, free()); });
    measure(center, 'scrollWidth', () => { note(); return Math.max(0, free()); });
  } else if (mode === 'static') {
    center.textContent = 'Azienda: 44 - C.N.A. SERVIZI MODENA SRL';
    measure(center, 'clientWidth', () => { note(); return Math.max(0, free()); });
    measure(center, 'scrollWidth', () => { note(); return Math.max(textW, free()); });
  } else {
    measure(center, 'clientWidth', () => { note(); return 0; });
    measure(center, 'scrollWidth', () => { note(); return 0; });
  }
  return sim;
}

/** Larghezza dell'header con cui, avendo ceduto i primi `k` pezzi, il testo sta per intero. */
function widthFittingAfter(k: number, textW = 200): number {
  let used = ALL_PIECES_W;
  for (let i = 0; i < k; i++) used -= PIECE_W[HEADER_DROP_ORDER[i]];
  return used + textW; // esatto: free === textW
}

afterEach(() => {
  document.body.innerHTML = '';
});

// --- HEADER_DROP_ORDER -------------------------------------------------------

describe('HEADER_DROP_ORDER (SXADV-5907.3)', () => {
  it('cede nell\'ordine fisso release, logoaz, labels, logo, chip', () => {
    expect([...HEADER_DROP_ORDER]).toEqual(['release', 'logoaz', 'labels', 'logo', 'chip']);
  });
});

// --- headerFits --------------------------------------------------------------

describe('headerFits (SXADV-5907.3)', () => {
  it('sta: nessuna colonna trabocca e le select mostrano il testo per intero', () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    expect(headerFits(s.header)).toBe(true);
  });

  it('non sta se il testo di una select e\' troncato, anche se nessuna colonna trabocca', () => {
    const s = buildHeader({ width: ALL_PIECES_W + 150, textW: 200 }); // input largo 150 < 200
    // premessa della simulazione: le colonne non traboccano
    for (const c of [s.left, s.center, s.right]) expect(c.scrollWidth).toBeLessThanOrEqual(c.clientWidth);
    expect(headerFits(s.header)).toBe(false);
  });

  it('non sta se anche una sola delle select e\' troncata', () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    measure(s.inputs[1], 'scrollWidth', () => 260);
    measure(s.inputs[1], 'clientWidth', () => 120);
    expect(headerFits(s.header)).toBe(false);
  });

  it('tollera 1px di arrotondamento sulla select (scrollWidth = clientWidth + 1 sta)', () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    measure(s.inputs[0], 'scrollWidth', () => 201);
    measure(s.inputs[0], 'clientWidth', () => 200);
    expect(headerFits(s.header)).toBe(true);
  });

  it('oltre 1px la select e\' troncata (scrollWidth = clientWidth + 2 non sta)', () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    measure(s.inputs[0], 'scrollWidth', () => 202);
    measure(s.inputs[0], 'clientWidth', () => 200);
    expect(headerFits(s.header)).toBe(false);
  });

  it('non sta se la colonna centrale trabocca (azienda sola: testo statico, nessun input)', () => {
    const s = buildHeader({ width: ALL_PIECES_W + 150, textW: 200, mode: 'static' });
    expect(s.center.querySelector('input')).toBeNull();
    expect(headerFits(s.header)).toBe(false);
  });

  it('con azienda sola e spazio sufficiente sta', () => {
    const s = buildHeader({ width: 1000, textW: 200, mode: 'static' });
    expect(headerFits(s.header)).toBe(true);
  });

  it('non sta se trabocca una colonna laterale', () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    measure(s.right, 'scrollWidth', () => 180);
    measure(s.right, 'clientWidth', () => 100);
    expect(headerFits(s.header)).toBe(false);
  });

  it('tollera 1px di arrotondamento su una colonna', () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    measure(s.left, 'scrollWidth', () => 101);
    measure(s.left, 'clientWidth', () => 100);
    expect(headerFits(s.header)).toBe(true);
  });

  it('non sta se trabocca l\'header stesso', () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    measure(s.header, 'scrollWidth', () => 1100);
    measure(s.header, 'clientWidth', () => 1000);
    expect(headerFits(s.header)).toBe(false);
  });

  it('l\'assenza di select (nessun input) non blocca: sta se niente trabocca', () => {
    const s = buildHeader({ width: 300, mode: 'none' });
    expect(s.header.querySelector('input')).toBeNull();
    expect(headerFits(s.header)).toBe(true);
  });

  it('un input fuori da .header-select-wrap non conta', () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    const other = document.createElement('input');
    s.right.appendChild(other);
    measure(other, 'scrollWidth', () => 500);
    measure(other, 'clientWidth', () => 10);
    expect(headerFits(s.header)).toBe(true);
  });
});

// --- fitHeader ---------------------------------------------------------------

describe('fitHeader (SXADV-5907.3)', () => {
  it('se tutto sta non cede niente: ritorna [] e data-drop vuoto', () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    expect(fitHeader(s.header)).toEqual([]);
    expect(s.header.getAttribute('data-drop')).toBe('');
  });

  it('prova i prefissi nell\'ordine fisso e si ferma al primo con cui sta', () => {
    // sta solo dopo aver ceduto release, logoaz e labels
    const s = buildHeader({ width: widthFittingAfter(3), textW: 200 });
    const res = fitHeader(s.header);
    expect(res).toEqual(['release', 'logoaz', 'labels']);
    expect(s.header.getAttribute('data-drop')).toBe('release logoaz labels');
    expect(s.seen.filter((d) => d !== '<unset>')).toEqual(['', 'release', 'release logoaz', 'release logoaz labels']);
  });

  it('non salta al prefisso successivo quando basta cedere il primo pezzo', () => {
    const s = buildHeader({ width: widthFittingAfter(1), textW: 200 });
    expect(fitHeader(s.header)).toEqual(['release']);
    expect(s.header.getAttribute('data-drop')).toBe('release');
  });

  it.each([1, 2, 3, 4, 5])('se servono %i pezzi, cede esattamente i primi %i dell\'ordine', (k) => {
    const s = buildHeader({ width: widthFittingAfter(k), textW: 200 });
    const res = fitHeader(s.header);
    expect(res).toEqual(HEADER_DROP_ORDER.slice(0, k));
    expect(s.header.getAttribute('data-drop')).toBe(HEADER_DROP_ORDER.slice(0, k).join(' '));
  });

  it('se nemmeno cedendo tutto sta, lascia tutto ceduto', () => {
    const s = buildHeader({ width: 100, textW: 200 });
    const res = fitHeader(s.header);
    expect(res).toEqual([...HEADER_DROP_ORDER]);
    expect(s.header.getAttribute('data-drop')).toBe('release logoaz labels logo chip');
  });

  it('ritorna i token che ha scritto in data-drop', () => {
    const s = buildHeader({ width: widthFittingAfter(2), textW: 200 });
    const res = fitHeader(s.header);
    expect(res.join(' ')).toBe(s.header.getAttribute('data-drop'));
  });

  it('riparte da zero: se lo spazio torna, i pezzi tornano', () => {
    const s = buildHeader({ width: 100, textW: 200 });
    fitHeader(s.header);
    expect(s.header.getAttribute('data-drop')).toBe('release logoaz labels logo chip');
    s.width = 1000;
    s.seen = [];
    expect(fitHeader(s.header)).toEqual([]);
    expect(s.header.getAttribute('data-drop')).toBe('');
  });

  it('riparte da zero anche quando lo spazio torna solo in parte', () => {
    const s = buildHeader({ width: 100, textW: 200 });
    fitHeader(s.header);
    s.width = widthFittingAfter(2);
    expect(fitHeader(s.header)).toEqual(['release', 'logoaz']);
    expect(s.header.getAttribute('data-drop')).toBe('release logoaz');
  });

  it('non ricorda la chiamata precedente: la prima prova e\' sempre senza cedere niente', () => {
    const s = buildHeader({ width: widthFittingAfter(1), textW: 200, initialDrop: 'release logoaz labels logo chip' });
    s.seen = [];
    fitHeader(s.header);
    expect(s.seen[0]).toBe('');
  });

  it('un data-drop impostato prima della chiamata non sopravvive se lo spazio c\'e\'', () => {
    const s = buildHeader({ width: 1000, textW: 200, initialDrop: 'chip' });
    expect(fitHeader(s.header)).toEqual([]);
    expect(s.header.getAttribute('data-drop')).toBe('');
  });

  it('azienda sola (testo statico): cede finche\' la colonna centrale non trabocca piu\'', () => {
    const s = buildHeader({ width: widthFittingAfter(4), textW: 200, mode: 'static' });
    expect(fitHeader(s.header)).toEqual(['release', 'logoaz', 'labels', 'logo']);
  });

  it('senza select e senza traboccamenti non cede niente', () => {
    const s = buildHeader({ width: 50, mode: 'none' });
    expect(fitHeader(s.header)).toEqual([]);
    expect(s.header.getAttribute('data-drop')).toBe('');
  });

  it('il risultato non e\' HEADER_DROP_ORDER stesso (modificarlo non altera l\'ordine)', () => {
    const s = buildHeader({ width: 100, textW: 200 });
    const res = fitHeader(s.header);
    try { res.pop(); } catch { /* array congelato: va bene lo stesso */ }
    expect([...HEADER_DROP_ORDER]).toEqual(['release', 'logoaz', 'labels', 'logo', 'chip']);
  });
});

// --- useHeaderFit ------------------------------------------------------------

interface FakeRO {
  cb: ResizeObserverCallback;
  observed: Element[];
  disconnected: number;
  unobserved: Element[];
}
let observers: FakeRO[] = [];
let originalRO: unknown;

class FakeResizeObserver {
  rec: FakeRO;
  constructor(cb: ResizeObserverCallback) {
    this.rec = { cb, observed: [], disconnected: 0, unobserved: [] };
    observers.push(this.rec);
  }
  observe(el: Element) { this.rec.observed.push(el); }
  unobserve(el: Element) { this.rec.unobserved.push(el); }
  disconnect() { this.rec.disconnected++; }
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('useHeaderFit (SXADV-5907.3)', () => {
  let root: Root | null = null;
  let box: HTMLElement | null = null;

  beforeEach(() => {
    observers = [];
    originalRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  });
  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    box?.remove();
    box = null;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalRO;
  });

  function Probe({ target, deps }: { target: React.RefObject<HTMLElement | null>; deps: unknown[] }) {
    useHeaderFit(target, deps);
    return null;
  }

  async function settle() {
    // l'hook puo' rinviare il calcolo a un frame: si lascia correre un po' di tempo
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });
  }

  async function mount(target: React.RefObject<HTMLElement | null>, deps: unknown[]) {
    box = document.createElement('div');
    document.body.appendChild(box);
    root = createRoot(box);
    act(() => root!.render(React.createElement(Probe, { target, deps })));
    await settle();
  }

  async function rerender(target: React.RefObject<HTMLElement | null>, deps: unknown[]) {
    act(() => root!.render(React.createElement(Probe, { target, deps })));
    await settle();
  }

  function fireResize(el: Element) {
    act(() => {
      for (const o of observers) {
        if (o.disconnected) continue;
        o.cb(
          [{ target: el, contentRect: el.getBoundingClientRect() } as unknown as ResizeObserverEntry],
          {} as ResizeObserver,
        );
      }
    });
  }

  it('al montaggio applica fitHeader all\'elemento della ref', async () => {
    const s = buildHeader({ width: widthFittingAfter(2), textW: 200 });
    const ref = { current: s.header };
    await mount(ref, ['a']);
    expect(s.header.getAttribute('data-drop')).toBe('release logoaz');
  });

  it('osserva con ResizeObserver proprio l\'elemento della ref', async () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    const ref = { current: s.header };
    await mount(ref, ['a']);
    const live = observers.filter((o) => !o.disconnected);
    expect(live.some((o) => o.observed.includes(s.header))).toBe(true);
  });

  it('a un cambio di dimensione dell\'elemento rifa\' il calcolo (cede quando si stringe)', async () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    const ref = { current: s.header };
    await mount(ref, ['a']);
    expect(s.header.getAttribute('data-drop')).toBe('');
    s.width = widthFittingAfter(3);
    fireResize(s.header);
    await settle();
    expect(s.header.getAttribute('data-drop')).toBe('release logoaz labels');
  });

  it('a un cambio di dimensione rifa\' il calcolo (i pezzi tornano quando si allarga)', async () => {
    const s = buildHeader({ width: 100, textW: 200 });
    const ref = { current: s.header };
    await mount(ref, ['a']);
    expect(s.header.getAttribute('data-drop')).toBe('release logoaz labels logo chip');
    s.width = 1000;
    fireResize(s.header);
    await settle();
    expect(s.header.getAttribute('data-drop')).toBe('');
  });

  it('quando cambiano le deps rifa\' il calcolo anche senza resize', async () => {
    // es. il cambio di azienda allunga il testo della select senza cambiare la larghezza dell'header
    const s = buildHeader({ width: 1000, textW: 200 });
    const ref = { current: s.header };
    await mount(ref, ['44']);
    expect(s.header.getAttribute('data-drop')).toBe('');
    s.width = widthFittingAfter(1);
    await rerender(ref, ['45']);
    expect(s.header.getAttribute('data-drop')).toBe('release');
  });

  it('all\'unmount si stacca: disconnect del ResizeObserver', async () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    const ref = { current: s.header };
    await mount(ref, ['a']);
    expect(observers.length).toBeGreaterThan(0);
    act(() => root!.unmount());
    root = null;
    expect(observers.every((o) => o.disconnected > 0)).toBe(true);
  });

  it('con la ref vuota non fallisce', async () => {
    const ref = { current: null } as React.RefObject<HTMLElement | null>;
    await expect(mount(ref, ['a'])).resolves.toBeUndefined();
  });
});

// =============================================================================
// Contratto rivisto (SXADV-5907.3, dopo revisione)
// =============================================================================

// --- (1) select gia' alla larghezza piena dichiarata --------------------------

/**
 * Header con una select la cui larghezza dichiarata e' `declared` px (o nessuna
 * se null). Lo spazio della select e' cio' che avanza dopo i pezzi non ceduti,
 * al massimo `declared`; il testo e' largo `textW`. Le colonne non traboccano.
 */
function buildDeclared(opts: { width: number; textW: number; declared: number | null; offset?: () => number }) {
  const header = document.createElement('header');
  const left = document.createElement('div');
  const center = document.createElement('div');
  const right = document.createElement('div');
  header.append(left, center, right);
  document.body.appendChild(header);
  const sim = { header, width: opts.width, wrap: null as unknown as HTMLElement, input: null as unknown as HTMLInputElement };
  const free = () => Math.max(0, sim.width - usedByPieces(header));
  const cap = opts.declared ?? Infinity;
  const wrapW = opts.offset ?? (() => Math.min(cap, free()));
  measure(header, 'clientWidth', () => sim.width);
  measure(header, 'scrollWidth', () => sim.width);
  for (const col of [left, right]) {
    measure(col, 'clientWidth', () => 100);
    measure(col, 'scrollWidth', () => 100);
  }
  measure(center, 'clientWidth', () => free());
  measure(center, 'scrollWidth', () => free());
  const wrap = document.createElement('span');
  wrap.className = 'header-select-wrap';
  if (opts.declared != null) wrap.style.width = `${opts.declared}px`;
  Object.defineProperty(wrap, 'offsetWidth', { configurable: true, get: wrapW });
  const input = document.createElement('input');
  wrap.appendChild(input);
  center.appendChild(wrap);
  measure(input, 'scrollWidth', () => opts.textW);
  measure(input, 'clientWidth', () => Math.min(opts.textW, wrapW()));
  sim.wrap = wrap;
  sim.input = input;
  return sim;
}

describe('headerFits — troncamento conta solo se la select e\' stata ristretta (rev.)', () => {
  it('select alla larghezza piena dichiarata (400px) con testo piu\' lungo: il troncamento non conta, sta', () => {
    const s = buildDeclared({ width: 2000, textW: 520, declared: 400 });
    expect(s.wrap.offsetWidth).toBe(400);
    expect(s.input.scrollWidth).toBeGreaterThan(s.input.clientWidth + 1);
    expect(headerFits(s.header)).toBe(true);
  });

  it('select ristretta sotto la larghezza dichiarata e testo troncato: non sta', () => {
    const s = buildDeclared({ width: 2000, textW: 520, declared: 400, offset: () => 300 });
    expect(headerFits(s.header)).toBe(false);
  });

  it('1px di arrotondamento: offsetWidth = dichiarata - 1 vale come piena, sta', () => {
    const s = buildDeclared({ width: 2000, textW: 520, declared: 400, offset: () => 399 });
    expect(headerFits(s.header)).toBe(true);
  });

  it('offsetWidth = dichiarata - 2 e\' ristretta: con testo troncato non sta', () => {
    const s = buildDeclared({ width: 2000, textW: 520, declared: 400, offset: () => 398 });
    expect(headerFits(s.header)).toBe(false);
  });

  it('larghezza dichiarata con decimali (400.5px): letta con parseFloat, piena a 400 sta', () => {
    const s = buildDeclared({ width: 2000, textW: 520, declared: null, offset: () => 400 });
    s.wrap.style.width = '400.5px';
    expect(headerFits(s.header)).toBe(true);
  });

  it('larghezza non dichiarata e testo troncato: conta, non sta', () => {
    const s = buildDeclared({ width: 2000, textW: 520, declared: null, offset: () => 400 });
    expect(s.wrap.style.width).toBe('');
    expect(headerFits(s.header)).toBe(false);
  });

  it('select ristretta ma testo per intero: sta (stringere non e\' di per se\' un difetto)', () => {
    const s = buildDeclared({ width: 2000, textW: 200, declared: 400, offset: () => 250 });
    expect(headerFits(s.header)).toBe(true);
  });

  it('la select piena non nasconde un traboccamento di colonna: non sta', () => {
    const s = buildDeclared({ width: 2000, textW: 520, declared: 400 });
    const right = s.header.children[2] as HTMLElement;
    measure(right, 'scrollWidth', () => 180);
    expect(headerFits(s.header)).toBe(false);
  });
});

describe('fitHeader — ragione sociale piu\' lunga della select piena (rev.)', () => {
  it('a testata larga, con testo piu\' lungo della select piena, non cede niente', () => {
    const s = buildDeclared({ width: 2000, textW: 520, declared: 400 });
    expect(fitHeader(s.header)).toEqual([]);
    expect(s.header.getAttribute('data-drop')).toBe('');
  });

  it('con la select ristretta continua a cedere finche\' torna alla larghezza piena', () => {
    // free con nulla ceduto = 400 + 400 - 400 - 60 = 340 -> ristretta; cedendo release torna a 400
    const s = buildDeclared({ width: ALL_PIECES_W + 400 - 60, textW: 520, declared: 400 });
    expect(fitHeader(s.header)).toEqual(['release']);
    expect(s.header.getAttribute('data-drop')).toBe('release');
  });

  it('con la select ristretta e spazio che non basta mai: cede tutto', () => {
    const s = buildDeclared({ width: 300, textW: 520, declared: 400 });
    expect(fitHeader(s.header)).toEqual([...HEADER_DROP_ORDER]);
  });

  it('quando lo spazio torna e la select e\' di nuovo piena, i pezzi tornano anche se il testo resta troncato', () => {
    const s = buildDeclared({ width: 300, textW: 520, declared: 400 });
    fitHeader(s.header);
    s.width = 2000;
    expect(fitHeader(s.header)).toEqual([]);
    expect(s.header.getAttribute('data-drop')).toBe('');
  });
});

// --- (2) useHeaderFit ritorna refit() e ascolta document.fonts -----------------

describe('useHeaderFit — refit() e document.fonts (rev.)', () => {
  let root: Root | null = null;
  let box: HTMLElement | null = null;
  let fonts: EventTarget & { addEventListener: ReturnType<typeof vi.fn>; removeEventListener: ReturnType<typeof vi.fn> };
  let hadFonts: PropertyDescriptor | undefined;
  let refit: unknown;

  beforeEach(() => {
    observers = [];
    originalRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const et = new EventTarget();
    const add = vi.fn(et.addEventListener.bind(et));
    const remove = vi.fn(et.removeEventListener.bind(et));
    fonts = Object.assign(et, { addEventListener: add, removeEventListener: remove }) as typeof fonts;
    hadFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    refit = undefined;
  });
  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    box?.remove();
    box = null;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalRO;
    if (hadFonts) Object.defineProperty(document, 'fonts', hadFonts);
    else delete (document as unknown as { fonts?: unknown }).fonts;
  });

  function Probe2({ target, deps, onRefit }: {
    target: React.RefObject<HTMLElement | null>; deps: unknown[]; onRefit: (r: unknown) => void;
  }) {
    const r = useHeaderFit(target, deps);
    React.useEffect(() => { onRefit(r); });
    return null;
  }
  const keepRefit = (r: unknown) => { refit = r; };

  async function settle() {
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  }

  async function mount(target: React.RefObject<HTMLElement | null>, deps: unknown[]) {
    box = document.createElement('div');
    document.body.appendChild(box);
    root = createRoot(box);
    act(() => root!.render(React.createElement(Probe2, { target, deps, onRefit: keepRefit })));
    await settle();
  }

  it('ritorna una funzione', async () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    await mount({ current: s.header }, ['a']);
    expect(typeof refit).toBe('function');
  });

  it('refit() rifa\' il calcolo a mano, senza resize ne\' cambio di deps', async () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    await mount({ current: s.header }, ['a']);
    expect(s.header.getAttribute('data-drop')).toBe('');
    s.width = widthFittingAfter(2);
    act(() => { (refit as () => void)(); });
    await settle();
    expect(s.header.getAttribute('data-drop')).toBe('release logoaz');
  });

  it('refit() riporta i pezzi quando lo spazio torna', async () => {
    const s = buildHeader({ width: 100, textW: 200 });
    await mount({ current: s.header }, ['a']);
    s.width = 1000;
    act(() => { (refit as () => void)(); });
    await settle();
    expect(s.header.getAttribute('data-drop')).toBe('');
  });

  it('refit() con la ref vuota non fallisce', async () => {
    await mount({ current: null }, ['a']);
    expect(() => act(() => { (refit as () => void)(); })).not.toThrow();
  });

  it('ascolta loadingdone su document.fonts', async () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    await mount({ current: s.header }, ['a']);
    expect(fonts.addEventListener.mock.calls.some(([t]) => t === 'loadingdone')).toBe(true);
  });

  it('all\'evento loadingdone di document.fonts rifa\' il calcolo', async () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    await mount({ current: s.header }, ['a']);
    s.width = widthFittingAfter(3);
    act(() => { fonts.dispatchEvent(new Event('loadingdone')); });
    await settle();
    expect(s.header.getAttribute('data-drop')).toBe('release logoaz labels');
  });

  it('all\'unmount toglie il listener di loadingdone (lo stesso che aveva aggiunto)', async () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    await mount({ current: s.header }, ['a']);
    const added = fonts.addEventListener.mock.calls.filter(([t]) => t === 'loadingdone').map(([, l]) => l);
    expect(added.length).toBeGreaterThan(0);
    act(() => root!.unmount());
    root = null;
    const removed = fonts.removeEventListener.mock.calls.filter(([t]) => t === 'loadingdone').map(([, l]) => l);
    for (const l of added) expect(removed).toContain(l);
  });

  it('dopo l\'unmount un loadingdone non tocca piu\' la testata', async () => {
    const s = buildHeader({ width: 1000, textW: 200 });
    await mount({ current: s.header }, ['a']);
    act(() => root!.unmount());
    root = null;
    s.width = 100;
    fonts.dispatchEvent(new Event('loadingdone'));
    await new Promise((r) => setTimeout(r, 60));
    expect(s.header.getAttribute('data-drop')).toBe('');
  });

  it('senza document.fonts (browser vecchi, jsdom) l\'hook non fallisce', async () => {
    delete (document as unknown as { fonts?: unknown }).fonts;
    const s = buildHeader({ width: widthFittingAfter(1), textW: 200 });
    await mount({ current: s.header }, ['a']);
    expect(s.header.getAttribute('data-drop')).toBe('release');
  });
});

// --- (3) HeaderContextSelect.onDropdownClose -----------------------------------

describe('HeaderContextSelect — onDropdownClose (rev.)', () => {
  const AZ = [
    { value: '44', text: '44 - C.N.A. SERVIZI MODENA SRL' },
    { value: '45', text: '45 - C.N.A. SERVIZI REGGIO EMILIA' },
  ];
  let root: Root | null = null;
  let box: HTMLElement | null = null;

  beforeAll(() => {
    window.matchMedia ??= ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });
  beforeEach(() => {
    originalRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  });
  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    box?.remove();
    box = null;
    document.body.innerHTML = '';
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalRO;
  });

  const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms));

  function render(p: { onDropdownClose?: () => void; disabled?: boolean; onChange?: (v: string) => void }) {
    const el = React.createElement(HeaderContextSelect, {
      value: '44', options: AZ, onChange: p.onChange ?? (() => {}), 'aria-label': 'Azienda di accesso',
      onDropdownClose: p.onDropdownClose, disabled: p.disabled,
    });
    if (!root) {
      box = document.createElement('div');
      document.body.appendChild(box);
      root = createRoot(box);
    }
    act(() => { root!.render(el); });
  }

  const input = () => box!.querySelector<HTMLInputElement>('.ant-select input')!;
  const isOpen = () => !!box!.querySelector('.ant-select-open');

  const KEYCODE: Record<string, number> = { Escape: 27, Enter: 13, ArrowDown: 40 };
  async function key(k: string) {
    await act(async () => {
      const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'keyCode', { get: () => KEYCODE[k] });
      Object.defineProperty(ev, 'which', { get: () => KEYCODE[k] });
      input().dispatchEvent(ev);
      await wait();
    });
  }
  async function focus() { await act(async () => { input().focus(); await wait(10); }); }
  async function blur() { await act(async () => { input().blur(); await wait(10); }); }
  async function open() {
    await focus();
    await key('ArrowDown');
    expect(isOpen(), 'premessa: tendina aperta').toBe(true);
  }

  it('non viene chiamata al montaggio', async () => {
    const cb = vi.fn();
    render({ onDropdownClose: cb });
    await act(async () => { await wait(); });
    expect(cb).not.toHaveBeenCalled();
  });

  it('non viene chiamata quando la tendina resta chiusa (fuoco, blur, nuovo render)', async () => {
    const cb = vi.fn();
    render({ onDropdownClose: cb });
    await focus();
    await blur();
    render({ onDropdownClose: cb });
    render({ onDropdownClose: vi.fn() });
    render({ onDropdownClose: cb });
    await act(async () => { await wait(); });
    expect(cb).not.toHaveBeenCalled();
    expect(isOpen()).toBe(false);
  });

  it('non viene chiamata all\'apertura', async () => {
    const cb = vi.fn();
    render({ onDropdownClose: cb });
    await open();
    expect(cb).not.toHaveBeenCalled();
  });

  it('viene chiamata una volta quando la tendina passa da aperta a chiusa (Esc)', async () => {
    const cb = vi.fn();
    render({ onDropdownClose: cb });
    await open();
    await key('Escape');
    expect(isOpen()).toBe(false);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('viene chiamata quando la tendina si chiude scegliendo una voce', async () => {
    const cb = vi.fn();
    const onChange = vi.fn();
    render({ onDropdownClose: cb, onChange });
    await open();
    const opt = [...document.querySelectorAll<HTMLElement>('.ant-select-item-option')].find((o) => o.textContent?.includes('45 -'));
    expect(opt, 'voce 45').toBeTruthy();
    await act(async () => {
      opt!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      opt!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      opt!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await wait();
    });
    expect(isOpen()).toBe(false);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('viene chiamata a ogni ciclo apri/chiudi, una volta per chiusura', async () => {
    const cb = vi.fn();
    render({ onDropdownClose: cb });
    await open();
    await key('Escape');
    await key('ArrowDown');
    expect(isOpen()).toBe(true);
    await key('Escape');
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('viene chiamata se la tendina aperta si chiude perche\' la select diventa disabled', async () => {
    const cb = vi.fn();
    render({ onDropdownClose: cb });
    await open();
    render({ onDropdownClose: cb, disabled: true });
    await act(async () => { await wait(); });
    expect(isOpen()).toBe(false);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('senza onDropdownClose aprire e chiudere non fallisce', async () => {
    render({});
    await open();
    await key('Escape');
    expect(isOpen()).toBe(false);
  });
});
