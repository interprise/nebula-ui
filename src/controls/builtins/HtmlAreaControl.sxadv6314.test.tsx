// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { UIControl } from '../../types/ui';

// SXADV-6314 — immagini nell'editor HTML (TipTap). Contratto provato qui:
//  a) un <img src="data:image/(png|jpeg|gif|webp);base64,..."> con soli attributi
//     fra src/alt/title/width/height, dentro un paragrafo, apre l'editor
//     rich-text (prima ogni <img> mandava alla textarea del sorgente) e
//     sopravvive al giro: modificando il testo altrove l'immagine resta con lo
//     stesso src (e gli attributi che aveva).
//  b) un <img> con altri attributi (style, align, border, class, usemap, onerror)
//     o con un data URL svg resta nella textarea, valore identico: niente tolto
//     in silenzio. Tabelle/font/center vanno al sorgente come prima (altre prove).
//  c) la barra ha "Inserisci immagine", che apre un <input type="file"
//     accept="image/*">; il file scelto entra come <img> con data URL nel testo.
//     Se il valore del campo supererebbe MAX_FIELD_BYTES non si inserisce nulla
//     e l'utente riceve un messaggio italiano dal meccanismo dei messaggi
//     dell'app (useFeedback).
//
// reduceImage (canvas, che jsdom non ha) e' sostituita da un finto che rende un
// data URL noto: qui si prova il controllo, non la riduzione (htmlImage.sxadv6314).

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
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const SVG = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"/>')}`;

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

/** Simula la digitazione: cambia un nodo di testo e ProseMirror lo rilegge. */
async function scrivi(ed: HTMLElement, testo: string) {
  const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
  const t = walker.nextNode() as Text | null;
  if (!t) throw new Error(`nessun testo nell'editor: ${ed.innerHTML}`);
  await act(async () => {
    t.data = t.data + testo;
    ed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: testo }));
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

describe('a) immagine raster in data URL -> editor rich-text (SXADV-6314)', () => {
  const CASI: Array<[string, string, string]> = [
    ['png con alt dentro un paragrafo', `<p>Logo <img src="${PNG}" alt="x"> fine</p>`, PNG],
    ['gif, autochiuso', `<p>a <img src="${GIF}" alt="g"/> b</p>`, GIF],
    ['png con title, width e height', `<p>a <img src="${PNG}" alt="x" title="t" width="40" height="20"> b</p>`, PNG],
    ['attributi in ordine diverso, apici singoli', `<p>a <img alt='x' src='${PNG}'> b</p>`, PNG],
    ['jpeg', `<p>a <img src="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==" alt="j"> b</p>`, 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ=='],
    ['webp', `<p>a <img src="data:image/webp;base64,UklGRhoAAABXRUJQ" alt="w"> b</p>`, 'data:image/webp;base64,UklGRhoAAABXRUJQ'],
  ];
  for (const [nome, valore, src] of CASI) {
    it(`${nome}: apre l'editor rich-text con l'immagine`, async () => {
      const { el } = await monta(valore);
      expect(el.querySelector('textarea'), `textarea inattesa per ${valore.slice(0, 80)}`).toBeNull();
      const ed = editorOf(el);
      expect(ed, 'editor rich-text assente').not.toBeNull();
      const img = imgsOf(ed!)[0] ?? null;
      expect(img, `immagine persa nell'editor: ${ed!.innerHTML.slice(0, 200)}`).not.toBeNull();
      expect(img!.getAttribute('src')).toBe(src);
    });
  }

  it('il testo intorno all\'immagine resta', async () => {
    const { el } = await monta(`<p>Logo <img src="${PNG}" alt="x"> fine</p>`);
    const ed = editorOf(el);
    expect(ed).not.toBeNull();
    expect(ed!.textContent).toContain('Logo');
    expect(ed!.textContent).toContain('fine');
  });

  it('giro completo: modificando il testo l\'immagine resta con lo stesso src e alt', async () => {
    const { el, onChange } = await monta(`<p>Logo <img src="${PNG}" alt="x"> fine</p>`);
    const ed = editorOf(el);
    expect(ed, 'editor rich-text assente').not.toBeNull();
    await scrivi(ed!, ' modificato');
    const v = await valoreAttuale(el, onChange);
    expect(v).toContain('modificato');
    expect(srcs(v), `immagine persa nel valore: ${v.slice(0, 300)}`).toEqual([PNG]);
    expect(v).toMatch(/<img\b[^>]*\balt="x"/);
  });

  it('giro completo: width, height e title restano', async () => {
    const { el, onChange } = await monta(`<p>Logo <img src="${PNG}" alt="x" title="tt" width="40" height="20"> fine</p>`);
    const ed = editorOf(el);
    expect(ed, 'editor rich-text assente').not.toBeNull();
    await scrivi(ed!, ' modificato');
    const v = await valoreAttuale(el, onChange);
    const tag = v.match(/<img\b[^>]*>/i)?.[0] ?? '';
    expect(tag, `img assente: ${v.slice(0, 300)}`).not.toBe('');
    expect(tag).toMatch(/\bwidth="40"/);
    expect(tag).toMatch(/\bheight="20"/);
    expect(tag).toMatch(/\btitle="tt"/);
  });

  it('due immagini: restano entrambe, nell\'ordine', async () => {
    const { el, onChange } = await monta(`<p>uno <img src="${PNG}" alt="1"> due <img src="${GIF}" alt="2"> tre</p>`);
    const ed = editorOf(el);
    expect(ed, 'editor rich-text assente').not.toBeNull();
    await scrivi(ed!, ' x');
    const v = await valoreAttuale(el, onChange);
    expect(srcs(v)).toEqual([PNG, GIF]);
  });

  it('montato e non toccato: onChange non riscrive il valore perdendo l\'immagine', async () => {
    const valore = `<p>Logo <img src="${PNG}" alt="x"> fine</p>`;
    const { onChange } = await monta(valore);
    for (const c of onChange.mock.calls) expect(srcs(String(c[1]))).toEqual([PNG]);
  });
});

describe('b) immagini che l\'editor non sa tenere -> textarea, valore identico (SXADV-6314)', () => {
  const CASI: Array<[string, string]> = [
    ['style', `<p><img src="${PNG}" style="float:left"></p>`],
    ['align', `<p><img src="${PNG}" align="right"></p>`],
    ['border', `<p><img src="${PNG}" border="0"></p>`],
    ['class', `<p><img class="logo" src="${PNG}"></p>`],
    ['usemap', `<p><img src="${PNG}" usemap="#m"></p>`],
    ['onerror', `<p><img src="${PNG}" onerror="alert(1)"></p>`],
    ['data URL svg', `<p><img src="${SVG}" alt="s"></p>`],
    ['data URL svg in chiaro', '<p><img src="data:image/svg+xml,%3Csvg%2F%3E" alt="s"></p>'],
    ['immagine da URL esterno (come prima)', '<p>Logo <img src="https://example.invalid/logo.png" alt="logo"></p>'],
    ['STYLE maiuscolo', `<p><IMG SRC="${PNG}" STYLE="width:10px"></p>`],
  ];
  for (const [nome, valore] of CASI) {
    it(`${nome}: textarea col valore identico, niente editor rich-text`, async () => {
      const { el, onChange } = await monta(valore);
      const ta = el.querySelector('textarea');
      expect(ta, `nessuna textarea per ${valore.slice(0, 80)}`).not.toBeNull();
      expect(ta!.value).toBe(valore);
      expect(editorOf(el)).toBeNull();
      for (const c of onChange.mock.calls) expect(c[1]).toBe(valore);
    });
  }

  it('una tabella accanto a un\'immagine valida va comunque al sorgente', async () => {
    const v = `<p><img src="${PNG}" alt="x"></p><table><tr><td>1</td></tr></table>`;
    const { el } = await monta(v);
    expect(el.querySelector('textarea')?.value).toBe(v);
  });
});

describe('c) "Inserisci immagine" (SXADV-6314)', () => {
  it('la barra offre "Inserisci immagine"', async () => {
    const { el } = await monta('<p>ciao</p>');
    expect(byTitle(el, 'Inserisci immagine')).not.toBeNull();
  });

  it('esiste un <input type="file" accept="image/*"> per scegliere il file', async () => {
    const { el } = await monta('<p>ciao</p>');
    const b = byTitle(el, 'Inserisci immagine');
    expect(b).not.toBeNull();
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    try {
      await click(b!);
      const input = (el.querySelector('input[type="file"]') ?? document.querySelector('input[type="file"]')) as HTMLInputElement | null;
      expect(input, 'nessun input file').not.toBeNull();
      expect(input!.getAttribute('accept')).toBe('image/*');
    } finally {
      clickSpy.mockRestore();
    }
  });

  it('il file scelto entra come <img> con data URL nel testo e arriva a onChange', async () => {
    const { el, onChange } = await monta('<p>ciao</p>');
    const b = byTitle(el, 'Inserisci immagine')!;
    expect(b).not.toBeNull();
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    try {
      await click(b);
      const input = (el.querySelector('input[type="file"]') ?? document.querySelector('input[type="file"]')) as HTMLInputElement;
      expect(input).not.toBeNull();
      await scegliFile(input, pngFile());
    } finally {
      clickSpy.mockRestore();
    }
    expect(fake.calls, 'reduceImage non chiamata').toBeGreaterThan(0);
    const ed = editorOf(el);
    expect(ed).not.toBeNull();
    expect(imgsOf(ed!)[0]?.getAttribute('src'), `immagine non inserita: ${ed!.innerHTML}`).toBe(GIF);
    expect(ed!.textContent).toContain('ciao');
    const v = await valoreAttuale(el, onChange);
    expect(srcs(v)).toEqual([GIF]);
    expect(v).toContain('ciao');
    expect(fb.error).not.toHaveBeenCalled();
  });

  it('oltre MAX_FIELD_BYTES non inserisce nulla e avvisa in italiano', async () => {
    // Valore iniziale con un'immagine gia' grande: con la nuova il campo
    // supererebbe il limite.
    const big = 'data:image/png;base64,' + 'A'.repeat(Math.floor(MAX_FIELD_BYTES * 0.6));
    fake.src = 'data:image/png;base64,' + 'B'.repeat(Math.floor(MAX_FIELD_BYTES * 0.5));
    const iniziale = `<p>testo <img src="${big}" alt="a"> fine</p>`;
    const { el, onChange } = await monta(iniziale);
    const ed = editorOf(el);
    expect(ed, 'editor rich-text assente (immagine valida)').not.toBeNull();
    const b = byTitle(el, 'Inserisci immagine');
    expect(b).not.toBeNull();
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    try {
      await click(b!);
      const input = (el.querySelector('input[type="file"]') ?? document.querySelector('input[type="file"]')) as HTMLInputElement;
      expect(input).not.toBeNull();
      await scegliFile(input, pngFile());
    } finally {
      clickSpy.mockRestore();
    }
    expect(imgsOf(editorOf(el)!).length, 'immagine inserita oltre il limite').toBe(1);
    for (const c of onChange.mock.calls) {
      expect(String(c[1]).length, 'valore oltre MAX_FIELD_BYTES mandato a onChange').toBeLessThanOrEqual(MAX_FIELD_BYTES);
    }
    const avvisi = [...fb.error.mock.calls, ...fb.warning.mock.calls, ...fb.info.mock.calls].map((c) => String(c[0]));
    expect(avvisi.length, 'nessun messaggio all\'utente').toBeGreaterThan(0);
    expect(avvisi.join(' ')).toMatch(/immagin|grand|dimension|limite|spazio/i);
  });

  it('un file rifiutato da reduceImage arriva all\'utente col suo messaggio, niente inserito', async () => {
    const { el } = await monta('<p>ciao</p>');
    fake.reject = 'Il file scelto non è un\'immagine supportata.';
    const b = byTitle(el, 'Inserisci immagine');
    expect(b).not.toBeNull();
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    try {
      await click(b!);
      const input = (el.querySelector('input[type="file"]') ?? document.querySelector('input[type="file"]')) as HTMLInputElement;
      expect(input).not.toBeNull();
      await scegliFile(input, new File(['x'], 'a.txt', { type: 'text/plain' }));
    } finally {
      clickSpy.mockRestore();
    }
    expect(fake.calls, 'reduceImage non chiamata').toBeGreaterThan(0);
    expect(imgsOf(editorOf(el)!)).toEqual([]);
    const avvisi = [...fb.error.mock.calls, ...fb.warning.mock.calls, ...fb.info.mock.calls].map((c) => String(c[0]));
    expect(avvisi.join(' ')).toContain('non è un\'immagine supportata');
  });
});
