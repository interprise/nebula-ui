// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterAll, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { UIControl } from '../../types/ui';

// SXADV-6314 bis — collaudo della tester. Stessa impalcatura di
// HtmlAreaControl.sxadv6314.test.tsx (useFeedback e reduceImage finti). Contratto:
//  1. (6314.1) un clic su un'immagine la seleziona (NodeSelection); l'elemento piu'
//     esterno del nodo nell'editor porta la classe ProseMirror-selectednode, e il CSS
//     del controllo la evidenzia con un contorno ben visibile. Canc/Backspace con
//     l'immagine selezionata la toglie dal valore.
//  2. (6314.2) in un editor modificabile ogni immagine ha quattro maniglie d'angolo
//     [data-resize-handle=top-left|top-right|bottom-left|bottom-right]. Al rilascio
//     l'<img> emessa ha width/height interi, proporzioni conservate (scarto <= 1 px)
//     con ogni maniglia e senza Shift, larghezza fra 40 e 600, nessun attributo fuori
//     da src/alt/title/width/height (il valore si riapre nell'editor), src invariato.
//  3. sola lettura: nessuna maniglia, e un trascinamento non cambia il valore.
//  4. un valore con immagine montato e non toccato non emette nulla.
//
// jsdom non ha layout: offsetWidth/offsetHeight valgono sempre 0. La
// ResizableNodeView di @tiptap/core li legge all'inizio e alla fine del
// trascinamento, quindi qui le <img> li ricavano come farebbe il browser: dallo
// style in linea (scritto dalla node view durante il trascinamento) o, se manca,
// dagli attributi width/height, arrotondati all'intero come offsetWidth.
// Il clic: ProseMirror traduce il punto del clic in una posizione con
// posAtCoords, che senza geometria non trova nulla; per la prova del clic
// posAtCoords e' sostituito con la posizione dell'immagine.

const fb = vi.hoisted(() => ({
  error: vi.fn(), warning: vi.fn(), info: vi.fn(), failure: vi.fn(), confirm: vi.fn(), showServerMessages: vi.fn(),
}));
vi.mock('../../hooks/feedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/feedback')>()),
  useFeedback: () => fb,
}));

const PNG_HOIST = vi.hoisted(() => ({
  src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
}));
vi.mock('./htmlImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./htmlImage')>();
  return { ...actual, reduceImage: async () => ({ src: PNG_HOIST.src, width: 1, height: 1 }) };
});

const { default: HtmlAreaControl } = await import('./HtmlAreaControl');

const NAME = 'tplBody.S1-0';
const PNG = PNG_HOIST.src;
const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
type Corner = (typeof CORNERS)[number];

let root: Root | null = null;
let box: HTMLElement | null = null;

const savedOffset: Record<string, PropertyDescriptor | undefined> = {};

/** offsetWidth/offsetHeight "da browser" per le <img>: style in linea, poi attributo. */
function layoutDim(el: HTMLElement, css: 'width' | 'height'): number {
  const fromStyle = parseFloat(el.style[css]);
  if (Number.isFinite(fromStyle)) return Math.round(fromStyle);
  const fromAttr = parseFloat(el.getAttribute(css) ?? '');
  return Number.isFinite(fromAttr) ? Math.round(fromAttr) : 0;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const rect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() {} });
  (Range.prototype as unknown as { getBoundingClientRect: unknown }).getBoundingClientRect ??= rect;
  (Range.prototype as unknown as { getClientRects: unknown }).getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  (document as unknown as { elementFromPoint: unknown }).elementFromPoint ??= () => null;
  for (const [prop, css] of [['offsetWidth', 'width'], ['offsetHeight', 'height']] as const) {
    savedOffset[prop] = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, prop);
    Object.defineProperty(HTMLImageElement.prototype, prop, {
      configurable: true,
      get(this: HTMLElement) { return layoutDim(this, css); },
    });
  }
});

afterAll(() => {
  for (const prop of ['offsetWidth', 'offsetHeight']) {
    const d = savedOffset[prop];
    if (d) Object.defineProperty(HTMLImageElement.prototype, prop, d);
    else delete (HTMLImageElement.prototype as unknown as Record<string, unknown>)[prop];
  }
});

beforeEach(() => {
  for (const f of Object.values(fb)) f.mockReset();
});

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  box?.remove();
  box = null;
  document.body.innerHTML = '';
});

const flush = async () => {
  await act(async () => { for (let k = 0; k < 8; k++) await new Promise((r) => setTimeout(r, 0)); });
};

async function monta(value: string, extra: Partial<UIControl> = {}) {
  act(() => { root?.unmount(); });
  box?.remove();
  const onChange = vi.fn();
  const onAction = vi.fn();
  const control = {
    type: 'HtmlArea', name: NAME, id: 'tplBody', controlName: 'tplBody', navpath: 'S1-0',
    editable: true, value, ...extra,
  } as UIControl;
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  await act(async () => {
    root!.render(<HtmlAreaControl control={control} onAction={onAction} onChange={onChange as never} />);
  });
  await flush();
  const rerender = async (more: Partial<UIControl>) => {
    await act(async () => {
      root!.render(<HtmlAreaControl control={{ ...control, ...more } as UIControl} onAction={onAction} onChange={onChange as never} />);
    });
    await flush();
  };
  return { onChange, onAction, el: box, rerender };
}

const editorOf = (el: HTMLElement) => el.querySelector<HTMLElement>('.ProseMirror, [contenteditable]');
/** Le immagini vere dell'editor: ProseMirror aggiunge <img class="ProseMirror-separator"> di servizio. */
const imgsOf = (ed: HTMLElement) => Array.from(ed.querySelectorAll('img')).filter((i) => !i.classList.contains('ProseMirror-separator'));
const handlesOf = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('[data-resize-handle]'));

type PMNode = { type: { name: string }; isAtom?: boolean };
type TT = {
  state: {
    doc: { descendants: (f: (n: PMNode, pos: number) => void) => void };
    selection: { from: number; to: number; node?: PMNode };
  };
  commands: Record<string, (...a: unknown[]) => boolean>;
  view: { posAtCoords: (c: { left: number; top: number }) => { pos: number; inside: number } | null };
};
/** L'istanza TipTap montata (TipTap la appende al nodo .ProseMirror come `editor`). */
const tiptap = (ed: HTMLElement) => (ed as unknown as { editor?: TT }).editor ?? null;

function imagePositions(tt: TT): number[] {
  const out: number[] = [];
  tt.state.doc.descendants((n, pos) => { if (n.type.name === 'image') out.push(pos); });
  return out;
}

/** Gli attributi della prima <img> di un valore HTML. */
function imgAttrs(html: string, index = 0): Record<string, string> | null {
  const t = document.createElement('template');
  t.innerHTML = html;
  const img = t.content.querySelectorAll('img')[index];
  if (!img) return null;
  return Object.fromEntries(Array.from(img.attributes).map((a) => [a.name, a.value]));
}

const lastValue = (onChange: ReturnType<typeof vi.fn>) => {
  const last = onChange.mock.calls.at(-1);
  return last ? String(last[1]) : null;
};

/** Trascina una maniglia: mousedown sulla maniglia, mousemove/mouseup sul document. */
async function trascina(handle: HTMLElement, dx: number, dy: number, opts: { steps?: number } = {}) {
  const x0 = 500;
  const y0 = 400;
  const steps = opts.steps ?? 3;
  await act(async () => {
    handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: x0, clientY: y0, button: 0 }));
  });
  for (let k = 1; k <= steps; k++) {
    await act(async () => {
      document.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true, cancelable: true, clientX: x0 + (dx * k) / steps, clientY: y0 + (dy * k) / steps,
      }));
    });
  }
  await act(async () => {
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: x0 + dx, clientY: y0 + dy, button: 0 }));
  });
  await flush();
}

const handle = (el: HTMLElement, corner: Corner, index = 0) =>
  el.querySelectorAll<HTMLElement>(`[data-resize-handle="${corner}"]`)[index] ?? null;

/** Il verso "verso l'esterno" di ogni angolo. */
const OUT: Record<Corner, [number, number]> = {
  'top-left': [-1, -1], 'top-right': [1, -1], 'bottom-left': [-1, 1], 'bottom-right': [1, 1],
};

const ALLOWED = new Set(['src', 'alt', 'title', 'width', 'height']);

/** Le verifiche comuni sull'<img> emessa dopo un ridimensionamento. */
function checkEmitted(html: string, src: string, ratio: number) {
  const a = imgAttrs(html);
  expect(a, `nessuna <img> nel valore emesso: ${html.slice(0, 200)}`).not.toBeNull();
  const extra = Object.keys(a!).filter((k) => !ALLOWED.has(k));
  expect(extra, `attributi estranei sull'<img> emessa: ${JSON.stringify(a!)}`).toEqual([]);
  expect(a!.src, 'src cambiato').toBe(src);
  expect(a!.width, 'width assente').toBeDefined();
  expect(a!.height, 'height assente').toBeDefined();
  expect(a!.width, `width non intero: ${a!.width}`).toMatch(/^\d+$/);
  expect(a!.height, `height non intero: ${a!.height}`).toMatch(/^\d+$/);
  const w = Number(a!.width);
  const h = Number(a!.height);
  expect(Math.abs(h - w / ratio), `proporzioni perse: ${w}x${h}, attese ${ratio}:1`).toBeLessThanOrEqual(1);
  return { w, h };
}

const val = (w: number, h: number, src = PNG, extra = '') =>
  `<p>prima <img src="${src}" alt="logo" width="${w}" height="${h}"${extra}> dopo</p>`;

// ------------------------------------------------------------------ 1

describe('1. selezione visibile dell\'immagine (SXADV-6314.1)', () => {
  async function clicca(el: HTMLElement) {
    const ed = editorOf(el)!;
    const tt = tiptap(ed);
    expect(tt, 'istanza TipTap non trovata').not.toBeNull();
    const at = imagePositions(tt!)[0];
    expect(at, 'nodo image non trovato nel documento').toBeDefined();
    // jsdom non ha geometria: il punto del clic e' l'immagine
    tt!.view.posAtCoords = () => ({ pos: at, inside: at });
    const img = imgsOf(ed)[0];
    expect(img, 'nessuna <img> nell\'editor').toBeDefined();
    const o = { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 0, detail: 1 };
    await act(async () => {
      img.dispatchEvent(new MouseEvent('mousedown', o));
      img.dispatchEvent(new MouseEvent('mouseup', o));
      img.dispatchEvent(new MouseEvent('click', o));
    });
    await flush();
    return { ed, tt: tt!, at, img };
  }

  it('un clic sull\'immagine la seleziona come nodo (NodeSelection)', async () => {
    const { el } = await monta(val(300, 150));
    const { tt, at } = await clicca(el);
    const sel = tt.state.selection;
    expect(sel.node?.type.name, `selezione non sul nodo image: from=${sel.from} to=${sel.to}`).toBe('image');
    expect(sel.from).toBe(at);
  });

  it('il nodo selezionato porta ProseMirror-selectednode sul suo elemento piu\' esterno', async () => {
    const { el } = await monta(val(300, 150));
    const { ed, img } = await clicca(el);
    const marked = Array.from(ed.querySelectorAll('.ProseMirror-selectednode'));
    expect(marked.length, `nessun elemento con ProseMirror-selectednode: ${ed.innerHTML.slice(0, 300)}`).toBe(1);
    const outer = marked[0] as HTMLElement;
    expect(outer.contains(img), 'la classe e\' su un elemento che non contiene l\'immagine').toBe(true);
    // il piu' esterno del nodo: il genitore e' il paragrafo che contiene l'immagine in linea
    expect(outer.parentElement?.tagName, `la classe non e' sull'elemento piu' esterno del nodo: ${outer.outerHTML.slice(0, 200)}`).toBe('P');
  });

  it('selezione programmatica (setNodeSelection): stessa classe sull\'elemento piu\' esterno', async () => {
    // Prova di riserva, indipendente dalla simulazione del clic.
    const { el } = await monta(val(300, 150));
    const ed = editorOf(el)!;
    const tt = tiptap(ed)!;
    await act(async () => { tt.commands.setNodeSelection(imagePositions(tt)[0]); });
    await flush();
    const marked = ed.querySelector<HTMLElement>('.ProseMirror-selectednode');
    expect(marked, 'nessun ProseMirror-selectednode dopo setNodeSelection').not.toBeNull();
    expect(marked!.contains(imgsOf(ed)[0])).toBe(true);
    expect(marked!.parentElement?.tagName).toBe('P');
  });

  it('HtmlAreaControl.css evidenzia .ProseMirror-selectednode con un contorno di almeno 2px', () => {
    // ?raw sui .css rende '' sotto vitest (css disattivati): si legge dal disco
    const css = readFileSync(resolve(process.cwd(), 'src/controls/builtins/HtmlAreaControl.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = Array.from(css.matchAll(/([^{}]+)\{([^}]*)\}/g))
      .filter((m) => m[1].includes('ProseMirror-selectednode'));
    expect(rules.length, 'nessuna regola per .ProseMirror-selectednode in HtmlAreaControl.css').toBeGreaterThan(0);
    const visible = rules.some((m) => {
      const body = m[2];
      const decl = /(?:^|;|\s)(outline|box-shadow|border)\s*:\s*([^;]+)/gi;
      for (const d of body.matchAll(decl)) {
        if (/\bnone\b/i.test(d[2])) continue;
        const px = Array.from(d[2].matchAll(/(\d+(?:\.\d+)?)px/g)).map((x) => Number(x[1]));
        if (px.some((n) => n >= 2)) return true;
      }
      return false;
    });
    expect(visible, `regole trovate senza contorno >= 2px: ${rules.map((m) => m[0].trim()).join(' | ')}`).toBe(true);
  });

  for (const key of ['Backspace', 'Delete'] as const) {
    it(`${key} con l'immagine selezionata la toglie dal valore, il testo resta`, async () => {
      const { el, onChange } = await monta(val(300, 150));
      const { ed, tt } = await clicca(el);
      if (tt.state.selection.node?.type.name !== 'image') {
        // il clic non ha selezionato: si seleziona a mano per provare comunque il tasto
        await act(async () => { tt.commands.setNodeSelection(imagePositions(tt)[0]); });
      }
      await act(async () => {
        ed.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, keyCode: key === 'Backspace' ? 8 : 46, bubbles: true, cancelable: true }));
      });
      await flush();
      expect(imgsOf(editorOf(el)!)).toEqual([]);
      const v = lastValue(onChange);
      expect(v, 'nessun onChange dopo aver tolto l\'immagine').not.toBeNull();
      expect(v!).not.toMatch(/<img\b/i);
      expect(v!).toContain('prima');
      expect(v!).toContain('dopo');
    });
  }
});

// ------------------------------------------------------------------ 2

describe('2. ridimensionamento a trascinamento (SXADV-6314.2)', () => {
  it('in un editor modificabile ogni immagine ha le quattro maniglie d\'angolo', async () => {
    const { el } = await monta(`<p>a <img src="${PNG}" width="300" height="150"> b <img src="${GIF}" width="100" height="100"> c</p>`);
    const ed = editorOf(el)!;
    expect(imgsOf(ed).length).toBe(2);
    const dirs = handlesOf(el).map((h) => h.dataset.resizeHandle).sort();
    expect(dirs, `maniglie trovate: ${JSON.stringify(dirs)}`).toEqual([...CORNERS, ...CORNERS].sort());
    // le maniglie stanno dentro l'editor, accanto alla propria immagine
    for (const h of handlesOf(el)) expect(ed.contains(h)).toBe(true);
  });

  for (const corner of CORNERS) {
    it(`maniglia ${corner}: allargando lungo la diagonale l'<img> emessa e' 350x175, intera, stesso src`, async () => {
      const { el, onChange } = await monta(val(300, 150));
      const h = handle(el, corner);
      expect(h, `maniglia ${corner} assente`).not.toBeNull();
      const [sx, sy] = OUT[corner];
      await trascina(h!, sx * 50, sy * 25);
      const v = lastValue(onChange);
      expect(v, 'nessun onChange al rilascio').not.toBeNull();
      const { w } = checkEmitted(v!, PNG, 2);
      expect(Math.abs(w - 350), `larghezza ${w}, attesa 350`).toBeLessThanOrEqual(1);
    });

    it(`maniglia ${corner}: restringendo lungo la diagonale l'<img> emessa e' 250x125`, async () => {
      const { el, onChange } = await monta(val(300, 150));
      const h = handle(el, corner);
      expect(h, `maniglia ${corner} assente`).not.toBeNull();
      const [sx, sy] = OUT[corner];
      await trascina(h!, -sx * 50, -sy * 25);
      const v = lastValue(onChange);
      expect(v, 'nessun onChange al rilascio').not.toBeNull();
      const { w } = checkEmitted(v!, PNG, 2);
      expect(Math.abs(w - 250), `larghezza ${w}, attesa 250`).toBeLessThanOrEqual(1);
    });

    it(`maniglia ${corner}: trascinando solo in orizzontale le proporzioni restano (senza Shift)`, async () => {
      const { el, onChange } = await monta(val(200, 150));
      const h = handle(el, corner);
      expect(h).not.toBeNull();
      await trascina(h!, OUT[corner][0] * 61, 0);
      const v = lastValue(onChange);
      expect(v, 'nessun onChange al rilascio').not.toBeNull();
      const { w } = checkEmitted(v!, PNG, 4 / 3);
      expect(w, 'la larghezza non e\' cambiata').not.toBe(200);
    });

    it(`maniglia ${corner}: trascinando solo in verticale le proporzioni restano (senza Shift)`, async () => {
      const { el, onChange } = await monta(val(200, 150));
      const h = handle(el, corner);
      expect(h).not.toBeNull();
      await trascina(h!, 0, OUT[corner][1] * 37);
      const v = lastValue(onChange);
      // un trascinamento solo verticale puo' anche non cambiare nulla; se cambia, proporzionato
      if (v !== null) checkEmitted(v, PNG, 4 / 3);
    });
  }

  it('larghezze con decimali (200x150 -> 251 di larghezza): width e height emessi interi', async () => {
    const { el, onChange } = await monta(val(200, 150));
    await trascina(handle(el, 'bottom-right')!, 51, 0);
    const v = lastValue(onChange);
    expect(v).not.toBeNull();
    checkEmitted(v!, PNG, 4 / 3);
  });

  it('immagine con proporzioni 3:7 (verticale): proporzioni conservate', async () => {
    const { el, onChange } = await monta(val(120, 280));
    await trascina(handle(el, 'bottom-right')!, 33, 77);
    const v = lastValue(onChange);
    expect(v).not.toBeNull();
    checkEmitted(v!, PNG, 3 / 7);
  });

  it('con Shift premuto il risultato e\' lo stesso: proporzioni conservate', async () => {
    const { el, onChange } = await monta(val(300, 150));
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true })); });
    await trascina(handle(el, 'bottom-right')!, 40, 90);
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', bubbles: true })); });
    const v = lastValue(onChange);
    expect(v).not.toBeNull();
    checkEmitted(v!, PNG, 2);
  });

  for (const corner of CORNERS) {
    it(`maniglia ${corner}: oltre il massimo si ferma a 600 px di larghezza (proporzioni conservate)`, async () => {
      const { el, onChange } = await monta(val(500, 250));
      const [sx, sy] = OUT[corner];
      await trascina(handle(el, corner)!, sx * 1000, sy * 500);
      const v = lastValue(onChange);
      expect(v).not.toBeNull();
      const { w } = checkEmitted(v!, PNG, 2);
      expect(w).toBe(600);
    });

    it(`maniglia ${corner}: sotto il minimo si ferma a 40 px di larghezza (proporzioni conservate)`, async () => {
      const { el, onChange } = await monta(val(300, 150));
      const [sx, sy] = OUT[corner];
      await trascina(handle(el, corner)!, -sx * 1000, -sy * 500);
      const v = lastValue(onChange);
      expect(v).not.toBeNull();
      const { w } = checkEmitted(v!, PNG, 2);
      expect(w).toBe(40);
    });
  }

  it('immagine gia\' a 600 px: tirarla oltre non la allarga', async () => {
    const { el, onChange } = await monta(val(600, 300));
    await trascina(handle(el, 'bottom-right')!, 200, 100);
    const v = lastValue(onChange);
    if (v !== null) {
      const { w } = checkEmitted(v, PNG, 2);
      expect(w).toBeLessThanOrEqual(600);
    }
  });

  it('durante il trascinamento l\'immagine nell\'editor non supera i 600 px (style in linea)', async () => {
    const { el } = await monta(val(500, 250));
    const h = handle(el, 'bottom-right')!;
    const img = imgsOf(editorOf(el)!)[0];
    await act(async () => {
      h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 0, clientY: 0, button: 0 }));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: 900, clientY: 450 }));
    });
    expect(layoutDim(img, 'width'), `durante il trascinamento: style.width=${img.style.width}`).toBeLessThanOrEqual(600);
    await act(async () => {
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: 900, clientY: 450 }));
    });
    await flush();
  });

  it('il valore emesso si riapre nell\'editor (non nel sorgente) con le nuove misure', async () => {
    const first = await monta(val(300, 150));
    await trascina(handle(first.el, 'bottom-right')!, 50, 25);
    const v = lastValue(first.onChange);
    expect(v).not.toBeNull();
    const { w, h } = checkEmitted(v!, PNG, 2);
    const again = await monta(v!);
    expect(again.el.querySelector('textarea'), `il valore emesso si riapre come sorgente: ${v!.slice(0, 200)}`).toBeNull();
    const ed = editorOf(again.el);
    expect(ed).not.toBeNull();
    const img = imgsOf(ed!)[0];
    expect(img.getAttribute('src')).toBe(PNG);
    // le misure arrivano all'immagine nell'editor (attributo o style della node view)
    expect(layoutDim(img, 'width')).toBe(w);
    expect(layoutDim(img, 'height')).toBe(h);
    for (const c of again.onChange.mock.calls) expect(String(c[1]), 'il valore riaperto e\' stato riscritto').toBe(v!);
  });

  it('due immagini: si ridimensiona solo quella della maniglia, l\'altra resta com\'era', async () => {
    const { el, onChange } = await monta(
      `<p>a <img src="${PNG}" alt="uno" width="300" height="150"> b <img src="${GIF}" alt="due" width="100" height="100"> c</p>`,
    );
    // la maniglia della seconda immagine
    const second = imgsOf(editorOf(el)!)[1];
    const wrapper = second.closest('[data-resize-wrapper]') ?? second.parentElement!;
    const h = wrapper.querySelector<HTMLElement>('[data-resize-handle="bottom-right"]');
    expect(h, 'maniglia della seconda immagine assente').not.toBeNull();
    await trascina(h!, 20, 20);
    const v = lastValue(onChange);
    expect(v).not.toBeNull();
    const a0 = imgAttrs(v!, 0)!;
    const a1 = imgAttrs(v!, 1)!;
    expect(a0).toEqual({ src: PNG, alt: 'uno', width: '300', height: '150' });
    expect(a1.src).toBe(GIF);
    expect(a1.alt).toBe('due');
    expect(Number(a1.width)).toBe(120);
    expect(Number(a1.height)).toBe(120);
    expect(Object.keys(a1).filter((k) => !ALLOWED.has(k))).toEqual([]);
  });

  it('il testo attorno all\'immagine resta uguale dopo il ridimensionamento', async () => {
    const { el, onChange } = await monta(val(300, 150));
    await trascina(handle(el, 'bottom-right')!, 50, 25);
    const v = lastValue(onChange);
    expect(v).not.toBeNull();
    expect(v!).toMatch(/^<p>prima <img\b[^>]*> dopo<\/p>$/);
  });
});

// ------------------------------------------------------------------ 3

describe('3. sola lettura (SXADV-6314 bis)', () => {
  it('controllo non modificabile: nessuna maniglia', async () => {
    const { el } = await monta(val(300, 150), { editable: false });
    const ed = editorOf(el);
    expect(ed, 'editor assente in sola lettura').not.toBeNull();
    expect(imgsOf(ed!).length).toBe(1);
    expect(handlesOf(el)).toEqual([]);
  });

  it('controllo disabled: nessuna maniglia', async () => {
    const { el } = await monta(val(300, 150), { disabled: true } as Partial<UIControl>);
    expect(handlesOf(el)).toEqual([]);
  });

  it('da modificabile a sola lettura (stesso valore): le maniglie spariscono', async () => {
    const { el, rerender } = await monta(val(300, 150));
    expect(handlesOf(el).length).toBe(4);
    await rerender({ editable: false });
    expect(handlesOf(el), 'maniglie rimaste in sola lettura').toEqual([]);
  });

  it('da sola lettura a modificabile (stesso valore): le quattro maniglie compaiono e funzionano', async () => {
    const { el, onChange, rerender } = await monta(val(300, 150), { editable: false });
    expect(handlesOf(el)).toEqual([]);
    await rerender({ editable: true });
    expect(handlesOf(el).map((h) => h.dataset.resizeHandle).sort(), 'maniglie assenti tornando modificabile').toEqual([...CORNERS].sort());
    await trascina(handle(el, 'bottom-right')!, 50, 25);
    const v = lastValue(onChange);
    expect(v).not.toBeNull();
    const { w } = checkEmitted(v!, PNG, 2);
    expect(w).toBe(350);
  });

  it('in sola lettura mousedown/mousemove/mouseup sull\'immagine non cambiano il valore', async () => {
    const { el, onChange } = await monta(val(300, 150), { editable: false });
    const img = imgsOf(editorOf(el)!)[0];
    const targets = [img, img.closest('[data-resize-wrapper]'), img.closest('[data-resize-container]')]
      .filter((x): x is HTMLElement => !!x);
    for (const t of targets) {
      await act(async () => {
        t.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 0 }));
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }));
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }));
      });
    }
    await flush();
    for (const c of onChange.mock.calls) expect(String(c[1]), 'in sola lettura il valore e\' cambiato').toBe(val(300, 150));
    const after = imgsOf(editorOf(el)!)[0];
    expect(layoutDim(after, 'width')).toBe(300);
    expect(layoutDim(after, 'height')).toBe(150);
  });
});

// ------------------------------------------------------------------ 4

describe('4. nulla cambia per il resto (SXADV-6314 bis)', () => {
  for (const [nome, v] of [
    ['immagine con width/height', val(300, 150)],
    ['immagine senza misure', `<p>prima <img src="${PNG}" alt="logo"> dopo</p>`],
    ['immagine con title', `<p>x <img src="${GIF}" alt="g" title="t" width="10" height="10"> y</p>`],
  ] as const) {
    it(`${nome}: montata e non toccata, nessun onChange diverso e nessuna textarea`, async () => {
      const { el, onChange } = await monta(v);
      expect(el.querySelector('textarea')).toBeNull();
      expect(editorOf(el)).not.toBeNull();
      // onChange al montaggio e' ammesso solo col valore identico (come nelle prove 6314)
      for (const c of onChange.mock.calls) expect(String(c[1]), 'onChange al montaggio con un valore diverso').toBe(v);
    });
  }

  it('un mousedown/mouseup sulla maniglia senza movimento non cambia le misure', async () => {
    const { el, onChange } = await monta(val(300, 150));
    await trascina(handle(el, 'bottom-right')!, 0, 0, { steps: 0 });
    const v = lastValue(onChange);
    if (v !== null) {
      const a = imgAttrs(v)!;
      expect(a.width).toBe('300');
      expect(a.height).toBe('150');
      expect(Object.keys(a).filter((k) => !ALLOWED.has(k))).toEqual([]);
    }
  });

  it('Annulla (undo) dopo un ridimensionamento rimette le misure di prima', async () => {
    const { el, onChange } = await monta(val(300, 150));
    await trascina(handle(el, 'bottom-right')!, 50, 25);
    expect(imgAttrs(lastValue(onChange) ?? '')?.width).toBe('350');
    const tt = tiptap(editorOf(el)!)!;
    await act(async () => { tt.commands.undo(); });
    await flush();
    const v = lastValue(onChange);
    expect(imgAttrs(v!)).toEqual({ src: PNG, alt: 'logo', width: '300', height: '150' });
    const img = imgsOf(editorOf(el)!)[0];
    expect(layoutDim(img, 'width'), 'l\'immagine nell\'editor non e\' tornata a 300').toBe(300);
  });

  it('scrivere testo altrove non tocca width/height dell\'immagine', async () => {
    const { el, onChange } = await monta(val(300, 150));
    const tt = tiptap(editorOf(el)!)!;
    await act(async () => { tt.commands.insertContentAt(1, 'X'); });
    await flush();
    const v = lastValue(onChange);
    expect(v).not.toBeNull();
    expect(imgAttrs(v!)).toEqual({ src: PNG, alt: 'logo', width: '300', height: '150' });
  });
});
