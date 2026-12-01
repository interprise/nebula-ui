// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { UIControl } from '../../types/ui';

// SXADV-6314, contratto rivisto (01/12/2026). Stessa impalcatura di
// HtmlAreaControl.sxadv6314.test.tsx (useFeedback e reduceImage finti). Provato qui:
//  2. il limite MAX_FIELD_BYTES vale per il VALORE: un incolla che lo supera e lo
//     fa crescere torna all'ultimo valore entro il limite, con un messaggio
//     italiano via useFeedback; nessun onChange oltre il limite. Un valore gia'
//     oltre il limite che arriva dal server si puo' accorciare.
//  3. incolla: i file degli appunti si usano solo se text/plain e' vuoto.
//  4. trascinamento: l'immagine cade nel punto del rilascio (posAtCoords della
//     vista), non dove era il cursore.
//  5. data:image/bmp va al sorgente.
//  7. alt = nome del file senza estensione; vuoto per il generico "image".
//
// jsdom non ha ClipboardEvent/DragEvent/DataTransfer: si mandano Event generici con
// clipboardData/dataTransfer finti. jsdom non ha geometria, quindi la posizione del
// rilascio non si calcola davvero: per quella prova posAtCoords della vista TipTap
// e' sostituito con una posizione nota.

const fb = vi.hoisted(() => ({
  error: vi.fn(), warning: vi.fn(), info: vi.fn(), failure: vi.fn(), confirm: vi.fn(), showServerMessages: vi.fn(),
}));
vi.mock('../../hooks/feedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/feedback')>()),
  useFeedback: () => fb,
}));

const fake = vi.hoisted(() => ({ src: '', width: 10, height: 10, calls: 0, reject: null as string | null }));
vi.mock('./htmlImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./htmlImage')>();
  return {
    ...actual,
    reduceImage: async () => {
      fake.calls++;
      if (fake.reject) throw new Error(fake.reject);
      return { src: fake.src, width: fake.width, height: fake.height };
    },
  };
});

const { default: HtmlAreaControl } = await import('./HtmlAreaControl');
const { MAX_FIELD_BYTES } = await import('./htmlImage');

const NAME = 'tplBody.S1-0';
const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

let root: Root | null = null;
let box: HTMLElement | null = null;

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
});

beforeEach(() => {
  for (const f of Object.values(fb)) f.mockReset();
  fake.src = GIF;
  fake.width = 1;
  fake.height = 1;
  fake.calls = 0;
  fake.reject = null;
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
  return { onChange, onAction, el: box };
}

/** Le immagini vere dell'editor: ProseMirror aggiunge <img class="ProseMirror-separator"> di servizio. */
const imgsOf = (ed: HTMLElement) => Array.from(ed.querySelectorAll('img')).filter((i) => !i.classList.contains('ProseMirror-separator'));

const editorOf = (el: HTMLElement) => el.querySelector<HTMLElement>('.ProseMirror, [contenteditable="true"]');
const byTitle = (el: HTMLElement, t: string) =>
  Array.from(el.querySelectorAll<HTMLElement>('[title]')).find((b) => b.getAttribute('title')!.startsWith(t)) ?? null;

async function click(b: HTMLElement) {
  await act(async () => {
    b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await flush();
}

/** L'ultimo valore del campo: dall'ultimo onChange, o dal sorgente se onChange tace. */
async function valoreAttuale(el: HTMLElement, onChange: ReturnType<typeof vi.fn>): Promise<string> {
  const last = onChange.mock.calls.at(-1);
  if (last) return String(last[1]);
  const b = byTitle(el, 'Sorgente HTML');
  if (!b) return '';
  await click(b);
  return el.querySelector('textarea')?.value ?? '';
}

/** Sceglie un file nell'<input type=file> come farebbe il selettore del browser. */
async function scegliFile(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, 'files', { configurable: true, value: [file] as unknown as FileList });
  await act(async () => {
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
}

const pngFile = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'foto.png', { type: 'image/png' });

const srcs = (html: string) => Array.from(html.matchAll(/<img\b[^>]*?\bsrc\s*=\s*"([^"]*)"/gi)).map((m) => m[1]);

// ---------------------------------------------------------------- appoggi

type TT = {
  state: { doc: { descendants: (f: (n: { type: { name: string } }, pos: number) => void) => void; content: { size: number } } };
  commands: Record<string, (...a: unknown[]) => boolean>;
  view: { posAtCoords: (c: { left: number; top: number }) => { pos: number; inside: number } | null };
};
/** L'istanza TipTap montata (TipTap la appende al nodo .ProseMirror come `editor`). */
const tiptap = (ed: HTMLElement) => (ed as unknown as { editor?: TT }).editor ?? null;

const bigDataUrl = (frac: number, ch = 'A') => 'data:image/png;base64,' + ch.repeat(Math.floor(MAX_FIELD_BYTES * frac / 4) * 4);

function clipboard(o: { text?: string; html?: string; files?: File[] }) {
  const files = o.files ?? [];
  const types = [...(o.text !== undefined ? ['text/plain'] : []), ...(o.html !== undefined ? ['text/html'] : []), ...(files.length ? ['Files'] : [])];
  return {
    types,
    files: Object.assign([...files], { item: (i: number) => files[i] ?? null }),
    items: Object.assign(files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f, getAsString: () => {} })), {}),
    getData: (t: string) => (t === 'text/plain' || t === 'Text' ? o.text ?? '' : t === 'text/html' ? o.html ?? '' : ''),
    setData() {}, clearData() {},
    dropEffect: 'copy', effectAllowed: 'all',
  };
}

async function incolla(ed: HTMLElement, o: { text?: string; html?: string; files?: File[] }) {
  const ev = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'clipboardData', { value: clipboard(o) });
  await act(async () => { ed.dispatchEvent(ev); });
  await flush();
}

const avvisi = () => [...fb.error.mock.calls, ...fb.warning.mock.calls, ...fb.info.mock.calls].map((c) => String(c[0]));
const ITALIANO = /immagin|grand|dimension|limite|spazio|troppo/i;

function oltreIlLimite(onChange: ReturnType<typeof vi.fn>) {
  return onChange.mock.calls.map((c) => String(c[1]).length).filter((n) => n > MAX_FIELD_BYTES);
}

// ---------------------------------------------------------------- 1

describe('1. MAX_FIELD_BYTES rivisto (SXADV-6314)', () => {
  it('vale 850 KiB', () => expect(MAX_FIELD_BYTES).toBe(850 * 1024));
});

// ---------------------------------------------------------------- 2

describe('2. il limite vale per il valore, non solo per il pulsante (SXADV-6314)', () => {
  it('incolla di HTML con un\'immagine data: che supera il limite: torna al valore di prima e avvisa', async () => {
    const big = bigDataUrl(0.6);
    const { el, onChange } = await monta(`<p>testo <img src="${big}" alt="a"> fine</p>`);
    const ed = editorOf(el);
    expect(ed, 'editor rich-text assente').not.toBeNull();
    await incolla(ed!, { html: `<p><img src="${bigDataUrl(0.5, 'B')}" alt="b"></p>`, text: '' });
    expect(imgsOf(editorOf(el)!).length, 'l\'immagine incollata oltre il limite e\' rimasta').toBe(1);
    expect(oltreIlLimite(onChange), 'onChange oltre MAX_FIELD_BYTES').toEqual([]);
    expect(avvisi().length, 'nessun messaggio all\'utente').toBeGreaterThan(0);
    expect(avvisi().join(' ')).toMatch(ITALIANO);
  });

  it('incolla della stessa immagine copiata dall\'editor: stessa regola', async () => {
    const big = bigDataUrl(0.6);
    const { el, onChange } = await monta(`<p>testo <img src="${big}" alt="a"> fine</p>`);
    const ed = editorOf(el);
    expect(ed).not.toBeNull();
    await incolla(ed!, { html: `<img src="${big}" alt="a">`, text: '' });
    expect(imgsOf(editorOf(el)!).length).toBe(1);
    expect(oltreIlLimite(onChange)).toEqual([]);
    expect(avvisi().join(' ')).toMatch(ITALIANO);
  });

  it('dopo il rifiuto il valore e\' quello di prima (testo e immagine)', async () => {
    const big = bigDataUrl(0.6);
    const { el, onChange } = await monta(`<p>testo <img src="${big}" alt="a"> fine</p>`);
    const ed = editorOf(el)!;
    expect(ed).not.toBeNull();
    await incolla(ed, { html: `<p>altro <img src="${bigDataUrl(0.5, 'C')}"></p>`, text: 'altro' });
    const v = await valoreAttuale(el, onChange);
    expect(srcs(v)).toEqual([big]);
    expect(v).toContain('testo');
    expect(v).toContain('fine');
    expect(v).not.toContain('CCCC');
  });

  it('modifica non da incolla (comando dell\'editor) oltre il limite: stessa regola', async () => {
    const big = bigDataUrl(0.6);
    const { el, onChange } = await monta(`<p>testo <img src="${big}" alt="a"> fine</p>`);
    const ed = editorOf(el)!;
    const tt = tiptap(ed);
    expect(tt, 'istanza TipTap non trovata sul nodo .ProseMirror').not.toBeNull();
    await act(async () => { tt!.commands.insertContent(`<img src="${bigDataUrl(0.5, 'D')}">`); });
    await flush();
    expect(imgsOf(editorOf(el)!).length).toBe(1);
    expect(oltreIlLimite(onChange)).toEqual([]);
    expect(avvisi().join(' ')).toMatch(ITALIANO);
  });

  it('un incolla piccolo entro il limite passa (controllo della prova)', async () => {
    const { el, onChange } = await monta('<p>ciao</p>');
    const ed = editorOf(el)!;
    await incolla(ed, { html: `<p>x <img src="${GIF}" alt="g"> y</p>`, text: '' });
    expect(imgsOf(editorOf(el)!).map((i) => i.getAttribute('src'))).toContain(GIF);
    const v = await valoreAttuale(el, onChange);
    expect(srcs(v)).toContain(GIF);
    expect(avvisi()).toEqual([]);
  });

  it('un valore dal server gia\' oltre il limite si apre intero e si puo\' accorciare togliendo l\'immagine', async () => {
    const big = bigDataUrl(1.1);
    const { el, onChange } = await monta(`<p>ciao <img src="${big}" alt="a"> fine</p>`);
    const ed = editorOf(el);
    expect(ed, 'editor rich-text assente per un valore oltre il limite').not.toBeNull();
    // il valore deve esserci tutto: un editor vuoto, al primo tasto, manderebbe al server un campo svuotato
    expect(ed!.textContent, `valore del server perso nell'editor: ${ed!.innerHTML.slice(0, 160)}`).toContain('ciao');
    expect(ed!.textContent).toContain('fine');
    expect(imgsOf(ed!).length, 'immagine del server persa nell\'editor').toBe(1);
    for (const c of onChange.mock.calls) expect(String(c[1]), 'onChange al montaggio ha riscritto il valore del server').toContain('ciao');
    const tt = tiptap(ed!)!;
    expect(tt).not.toBeNull();
    let at = -1;
    const nomi: string[] = [];
    tt.state.doc.descendants((n, pos) => {
      nomi.push(n.type.name);
      if (/image|img/i.test(n.type.name) && at < 0) at = pos;
    });
    expect(editorOf(el)!.innerHTML.length, `editor: ${editorOf(el)!.innerHTML.slice(0, 200)} nodi: ${nomi}`).toBeGreaterThan(0);
    expect(at, `nodo immagine non trovato fra ${nomi.join(',')}; editor: ${editorOf(el)!.innerHTML.slice(0, 160)}`).toBeGreaterThanOrEqual(0);
    await act(async () => { tt.commands.deleteRange({ from: at, to: at + 1 }); });
    await flush();
    expect(imgsOf(editorOf(el)!)).toEqual([]);
    const last = onChange.mock.calls.at(-1);
    expect(last, 'onChange mai chiamato dopo aver tolto l\'immagine').toBeDefined();
    expect(String(last![1])).not.toContain('AAAA');
    expect(String(last![1])).toContain('ciao');
  });
});

// ---------------------------------------------------------------- 3

describe('3. incolla: file degli appunti solo senza testo (SXADV-6314)', () => {
  it('appunti con solo un file immagine (text/plain assente): l\'immagine entra', async () => {
    const { el } = await monta('<p>ciao</p>');
    await incolla(editorOf(el)!, { files: [pngFile()] });
    expect(fake.calls, 'reduceImage non chiamata').toBeGreaterThan(0);
    expect(imgsOf(editorOf(el)!).map((i) => i.getAttribute('src'))).toEqual([GIF]);
  });

  it('appunti con file immagine e text/plain vuoto: l\'immagine entra', async () => {
    const { el } = await monta('<p>ciao</p>');
    await incolla(editorOf(el)!, { text: '', files: [pngFile()] });
    expect(imgsOf(editorOf(el)!).map((i) => i.getAttribute('src'))).toEqual([GIF]);
  });

  it('da Excel/Word (testo + HTML + immagine della selezione): si incolla il testo, nessuna immagine', async () => {
    const { el, onChange } = await monta('<p>ciao</p>');
    const shot = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'image.png', { type: 'image/png' });
    await incolla(editorOf(el)!, { text: 'dalla cella', html: '<p>dalla cella</p>', files: [shot] });
    expect(fake.calls, 'reduceImage chiamata sui file degli appunti nonostante il testo').toBe(0);
    expect(imgsOf(editorOf(el)!)).toEqual([]);
    expect(editorOf(el)!.textContent).toContain('dalla cella');
    const v = await valoreAttuale(el, onChange);
    expect(v).toContain('dalla cella');
    expect(srcs(v)).toEqual([]);
  });

  it('testo semplice + file (senza HTML): si incolla il testo, nessuna immagine', async () => {
    const { el } = await monta('<p>ciao</p>');
    await incolla(editorOf(el)!, { text: 'solo testo', files: [pngFile()] });
    expect(fake.calls).toBe(0);
    expect(imgsOf(editorOf(el)!)).toEqual([]);
    expect(editorOf(el)!.textContent).toContain('solo testo');
  });
});

// ---------------------------------------------------------------- 4

describe('4. trascinamento: l\'immagine cade dove la si lascia (SXADV-6314)', () => {
  it('rilascio a meta\' testo con il cursore in fondo: l\'immagine sta nel punto del rilascio', async () => {
    const { el, onChange } = await monta('<p>uno due</p>');
    const ed = editorOf(el)!;
    const tt = tiptap(ed);
    expect(tt, 'istanza TipTap non trovata').not.toBeNull();
    // cursore in fondo al paragrafo ("uno due" = posizioni 1..8)
    await act(async () => { tt!.commands.setTextSelection(8); });
    // jsdom non ha geometria: le coordinate del rilascio si traducono in "dopo 'uno '"
    const seen: Array<{ left: number; top: number }> = [];
    tt!.view.posAtCoords = (c) => { seen.push(c); return { pos: 5, inside: -1 }; };
    const dt = clipboard({ files: [pngFile()] });
    // solo 'drop': dragover attiverebbe il dropcursor di ProseMirror, che in jsdom
    // (offsetParent null) lancia per conto suo.
    for (const type of ['drop']) {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'dataTransfer', { value: dt });
      Object.defineProperty(ev, 'clientX', { value: 40 });
      Object.defineProperty(ev, 'clientY', { value: 7 });
      await act(async () => { ed.dispatchEvent(ev); });
    }
    await flush();
    expect(fake.calls, 'reduceImage non chiamata sul file lasciato').toBeGreaterThan(0);
    expect(seen.some((c) => c.left === 40 && c.top === 7), 'posizione non chiesta per le coordinate del rilascio').toBe(true);
    const v = await valoreAttuale(el, onChange);
    expect(v, `immagine non nel punto del rilascio: ${v}`).toMatch(/uno <img\b[^>]*>due/);
  });
});

// ---------------------------------------------------------------- 5

describe('5. bmp non e\' piu\' ammesso nell\'editor (SXADV-6314)', () => {
  const BMP = 'data:image/bmp;base64,Qk06AAAAAAAAADYAAAAoAAAAAQAAAAEAAAABABgAAAAAAAQAAAATCwAAEwsAAAAAAAAAAAAAAP8A';
  for (const [nome, v] of [
    ['data:image/bmp', `<p>a <img src="${BMP}" alt="b"> c</p>`],
    ['data:image/x-ms-bmp', `<p>a <img src="${BMP.replace('image/bmp', 'image/x-ms-bmp')}" alt="b"> c</p>`],
  ] as const) {
    it(`${nome}: textarea col valore identico`, async () => {
      const { el, onChange } = await monta(v);
      const ta = el.querySelector('textarea');
      expect(ta, 'bmp aperto nell\'editor rich-text').not.toBeNull();
      expect(ta!.value).toBe(v);
      expect(editorOf(el)).toBeNull();
      for (const c of onChange.mock.calls) expect(c[1]).toBe(v);
    });
  }
});

// ---------------------------------------------------------------- 7

describe('7. alt dal nome del file (SXADV-6314)', () => {
  async function inserisci(nome: string): Promise<HTMLImageElement | null> {
    const { el } = await monta('<p>ciao</p>');
    const b = byTitle(el, 'Inserisci immagine');
    expect(b).not.toBeNull();
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    try {
      await click(b!);
      const input = (el.querySelector('input[type="file"]') ?? document.querySelector('input[type="file"]')) as HTMLInputElement;
      await scegliFile(input, new File([new Uint8Array([0x89, 0x50])], nome, { type: 'image/png' }));
    } finally {
      clickSpy.mockRestore();
    }
    return imgsOf(editorOf(el)!)[0] ?? null;
  }

  it('"logo aziendale.png" -> alt "logo aziendale"', async () => {
    expect((await inserisci('logo aziendale.png'))?.getAttribute('alt')).toBe('logo aziendale');
  });

  it('"scontrino.2024.jpeg" -> alt "scontrino.2024" (toglie solo l\'ultima estensione)', async () => {
    expect((await inserisci('scontrino.2024.jpeg'))?.getAttribute('alt')).toBe('scontrino.2024');
  });

  it('"senza-estensione" -> alt "senza-estensione"', async () => {
    expect((await inserisci('senza-estensione'))?.getAttribute('alt')).toBe('senza-estensione');
  });

  it('"image.png" (nome generico degli appunti) -> alt vuoto', async () => {
    const img = await inserisci('image.png');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('alt') ?? '').toBe('');
  });

  it('incollata dagli appunti come "image.png" -> alt vuoto', async () => {
    const { el } = await monta('<p>ciao</p>');
    await incolla(editorOf(el)!, { files: [new File([new Uint8Array([1])], 'image.png', { type: 'image/png' })] });
    const img = imgsOf(editorOf(el)!)[0];
    expect(img, 'immagine non incollata').toBeDefined();
    expect(img.getAttribute('alt') ?? '').toBe('');
  });
});
