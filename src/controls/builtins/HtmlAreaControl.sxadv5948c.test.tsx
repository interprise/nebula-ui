// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { UIControl } from '../../types/ui';

// SXADV-5948 (terza tornata) — stili in linea che l'editor rich-text non sa
// tenere. Contratto provato qui:
//  D. l'editor tiene solo color, background-color e text-align; un valore con
//     qualunque altro stile in linea, o con un attributo align, va in una
//     textarea col valore identico, senza editor rich-text. Con soli stili
//     tenuti, o senza stile, resta l'editor.
//  E. la textarea del sorgente (automatica o dal pulsante "Sorgente HTML") ha
//     almeno 12 righe se la vista non ne dichiara.

const { default: HtmlAreaControl } = await import('./HtmlAreaControl');

const NAME = 'tplBody.S1-0';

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

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  box?.remove();
  box = null;
  document.body.innerHTML = '';
});

const flush = async () => {
  await act(async () => { for (let k = 0; k < 5; k++) await new Promise((r) => setTimeout(r, 0)); });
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

const editorOf = (el: HTMLElement) => el.querySelector<HTMLElement>('.ProseMirror, [contenteditable="true"]');

const sourceButton = (el: HTMLElement) =>
  Array.from(el.querySelectorAll<HTMLElement>('[title]')).find((b) => b.getAttribute('title')!.startsWith('Sorgente HTML')) ?? null;

async function click(b: HTMLElement) {
  await act(async () => {
    b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await flush();
}

describe('D. stili in linea che l\'editor non tiene -> textarea (SXADV-5948)', () => {
  const SORGENTE: Array<[string, string]> = [
    ['margin', '<p style="margin:0">x</p>'],
    ['font-family e font-size', '<div style="font-family:Arial;font-size:14px">x</div>'],
    ['font-size accanto a color', '<span style="font-size:18px;color:red">x</span>'],
    ['attributo align', '<div align="center">x</div>'],
    ['attributo ALIGN maiuscolo, apici singoli', "<p ALIGN='right'>x</p>"],
    ['style senza virgolette', '<p style=margin:0>x</p>'],
    ['STYLE maiuscolo su piu\' righe', '<p STYLE="color:red;\n  margin-top:4px">x</p>'],
    ['virgolette dentro lo stile', '<p style="font-family:\'Times New Roman\'">x</p>'],
  ];
  for (const [nome, valore] of SORGENTE) {
    it(`${nome}: textarea col valore identico, niente editor rich-text`, async () => {
      const { el, onChange } = await monta(valore);
      const ta = el.querySelector('textarea');
      expect(ta, `nessuna textarea per ${JSON.stringify(valore)}`).not.toBeNull();
      expect(ta!.value).toBe(valore);
      expect(editorOf(el), 'l\'editor rich-text perderebbe lo stile').toBeNull();
      for (const c of onChange.mock.calls) expect(c[1]).toBe(valore);
    });
  }

  const EDITOR: Array<[string, string, string]> = [
    ['solo text-align', '<p style="text-align:center">x</p>', 'x'],
    ['color e background-color con spazi e ; finale', '<span style="color: rgb(1,2,3); background-color: #fff;">x</span>', 'x'],
    ['nessuno stile', '<p>niente stile</p>', 'niente stile'],
  ];
  for (const [nome, valore, testo] of EDITOR) {
    it(`${nome}: resta all'editor rich-text`, async () => {
      const { el } = await monta(valore);
      expect(el.querySelector('textarea'), `textarea inattesa per ${JSON.stringify(valore)}`).toBeNull();
      const ed = editorOf(el);
      expect(ed, `editor rich-text assente per ${JSON.stringify(valore)}`).not.toBeNull();
      expect(ed!.textContent).toContain(testo);
    });
  }
});

describe('D2. gli stili "tenuti" restano davvero nell\'editor (SXADV-5948)', () => {
  // Se un valore resta all'editor, gli stili che vi stanno non devono sparire:
  // o l'editor li conserva nel suo DOM, o il valore va in textarea.
  const CASI: Array<[string, string, RegExp]> = [
    ['text-align su <p>', '<p style="text-align:center">x</p>', /text-align:\s*center/],
    ['color su <span>', '<span style="color: rgb(1,2,3)">x</span>', /color:\s*rgb\(1,\s*2,\s*3\)/],
    ['background-color su <span>', '<span style="background-color: #fff;">x</span>', /background-color:\s*(#fff|rgb\(255,\s*255,\s*255\))/i],
    ['color su <p> (blocco)', '<p style="color:red">x</p>', /color:\s*red/],
    ['text-align su <li>', '<ul><li style="text-align:center">x</li></ul>', /text-align:\s*center/],
    ['text-align su <span>', '<p><span style="text-align:right">x</span></p>', /text-align:\s*right/],
  ];
  for (const [nome, valore, stile] of CASI) {
    it(`${nome}: lo stile resta nell'editor oppure il valore va in textarea`, async () => {
      const { el } = await monta(valore);
      const ta = el.querySelector('textarea');
      if (ta) { expect(ta.value).toBe(valore); return; }
      const ed = editorOf(el);
      expect(ed).not.toBeNull();
      expect(ed!.innerHTML, `stile perso dall'editor: ${ed!.innerHTML}`).toMatch(stile);
    });
  }
});

describe('E. la textarea del sorgente ha almeno 12 righe (SXADV-5948)', () => {
  it('automatica (valore con stile non tenuto), vista senza rows: almeno 12 righe', async () => {
    const { el } = await monta('<p style="margin:0">x</p>');
    const ta = el.querySelector('textarea');
    expect(ta).not.toBeNull();
    expect(ta!.rows).toBeGreaterThanOrEqual(12);
  });

  it('automatica (tabella), vista senza rows: almeno 12 righe', async () => {
    const { el } = await monta('<table><tr><td>a</td></tr></table>');
    const ta = el.querySelector('textarea');
    expect(ta).not.toBeNull();
    expect(ta!.rows).toBeGreaterThanOrEqual(12);
  });

  it('dal pulsante "Sorgente HTML", vista senza rows: almeno 12 righe', async () => {
    const { el } = await monta('<p>ciao</p>');
    const b = sourceButton(el);
    expect(b, 'pulsante "Sorgente HTML" assente').not.toBeNull();
    await click(b!);
    const ta = el.querySelector('textarea');
    expect(ta, 'nessuna textarea dopo "Sorgente HTML"').not.toBeNull();
    expect(ta!.rows).toBeGreaterThanOrEqual(12);
  });

  it('rows dichiarato dalla vista: lo rispetta come minimo', async () => {
    const { el } = await monta('<p style="margin:0">x</p>', { rows: 20 } as Partial<UIControl>);
    const ta = el.querySelector('textarea');
    expect(ta).not.toBeNull();
    expect(ta!.rows).toBeGreaterThanOrEqual(20);
  });
});
