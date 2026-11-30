// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { UIControl } from '../../types/ui';

// SXADV-5948 (seconda tornata) — HtmlArea serve il Corpo Messaggio dei Template
// Email (FreeMarker) e il testo Home Page dei Banner. Contratto provato qui:
//  A. contenuti che l'editor rich-text non sa rappresentare (tabelle, immagini,
//     <font>, <center>, documento con html/head/body/style) -> textarea col
//     valore identico, niente rich-text. Un <div> (banner del vecchio editor)
//     resta al rich-text.
//  B. la barra ha un pulsante "Sorgente HTML...": premuto, al posto dell'editor
//     una textarea con l'HTML attuale dell'editor; quel che vi si digita arriva
//     verbatim a onChange(name, valore).
//  C. testo senza tag: entita' gia' scritte restano entita', <Mario> non e' un
//     tag, gli spazi ripetuti restano.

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

function visualLines(el: HTMLElement): string[] {
  const BLOCKS = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'UL', 'OL']);
  let out = '';
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) { out += n.textContent ?? ''; return; }
    if (n.nodeType !== Node.ELEMENT_NODE) return;
    const tag = (n as Element).tagName;
    if (tag === 'BR') { out += '\n'; return; }
    const block = BLOCKS.has(tag);
    if (block) out += '\n';
    n.childNodes.forEach(walk);
    if (block) out += '\n';
  };
  walk(el);
  return out.split('\n').map((s) => s.trim()).filter(Boolean);
}

function typeInto(ta: HTMLTextAreaElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(ta, text);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function blur(ta: HTMLElement) {
  act(() => { ta.dispatchEvent(new FocusEvent('blur')); ta.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
}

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

describe('A. contenuti che l\'editor non rappresenta -> textarea (SXADV-5948)', () => {
  const CASI: Array<[string, string]> = [
    ['tabella', '<p>Dettaglio:</p><table><tr><td>Codice</td><td>Descrizione</td></tr></table>'],
    ['solo <tr>/<td>', '<tr><td>a</td></tr>'],
    ['<td> con attributi', '<p>x</p><td class="c">1</td>'],
    ['immagine', '<p>Logo <img src="https://example.invalid/logo.png" alt="logo"></p>'],
    ['<img/> autochiuso', '<img src="x.png"/>'],
    ['<font>', '<p><font color="red">rosso</font></p>'],
    ['<center>', '<center>Titolo</center>'],
    ['documento intero', '<html><head><style>p { color: red }</style></head><body><p>corpo</p></body></html>'],
    ['solo <style>', '<style>.a{}</style><p>x</p>'],
    ['maiuscole', '<P>x</P><TABLE><TR><TD>1</TD></TR></TABLE>'],
  ];
  for (const [nome, valore] of CASI) {
    it(`${nome}: textarea col valore identico, niente editor rich-text`, async () => {
      const { el, onChange } = await monta(valore);
      const ta = el.querySelector('textarea');
      expect(ta, `nessuna textarea per ${JSON.stringify(valore)}`).not.toBeNull();
      expect(ta!.value).toBe(valore);
      expect(editorOf(el), 'l\'editor rich-text distruggerebbe il contenuto').toBeNull();
      for (const c of onChange.mock.calls) expect(c[1]).toBe(valore);
    });
  }

  it('un <div> (banner del vecchio editor) resta all\'editor rich-text', async () => {
    const { el } = await monta('<div>Benvenuti</div><div><b>Novita\'</b> del mese</div>');
    expect(el.querySelector('textarea')).toBeNull();
    const ed = editorOf(el);
    expect(ed).not.toBeNull();
    expect(ed!.textContent).toContain('Benvenuti');
    expect(ed!.textContent).toContain('del mese');
  });

  // Correzione dopo la revisione del 30/11: l'editor fa del <div> un paragrafo e
  // ne perde lo stile (TextAlign vale solo su <p> e titoli), quindi un <div> con
  // stile va al sorgente; il <div> senza stile resta all'editor (caso sopra).
  it('un <div> con uno stile che l\'editor perderebbe va al sorgente', async () => {
    const v = '<div style="text-align:center">Saldi</div>';
    const { el } = await monta(v);
    expect(el.querySelector('textarea')?.value).toBe(v);
    expect(editorOf(el)).toBeNull();
  });

  it('nella textarea si digita e arriva verbatim a onChange', async () => {
    const v = '<table><tr><td>a</td></tr></table>';
    const { el, onChange } = await monta(v);
    const ta = el.querySelector('textarea')!;
    const typed = '<table><tr><td>a &amp; b</td><td>  c  </td></tr></table>\n<img src="y.png">';
    typeInto(ta, typed);
    blur(ta);
    expect(onChange).toHaveBeenCalled();
    const last = onChange.mock.calls.at(-1)!;
    expect(last[0]).toBe(NAME);
    expect(last[1]).toBe(typed);
  });
});

describe('B. pulsante "Sorgente HTML" (SXADV-5948)', () => {
  it('la barra dell\'editor ha un pulsante con title che comincia con "Sorgente HTML"', async () => {
    const { el } = await monta('<p>ciao</p>');
    expect(sourceButton(el)).not.toBeNull();
  });

  it('premuto: l\'editor sparisce e una textarea mostra l\'HTML attuale', async () => {
    const { el } = await monta('<p>Gentile <strong>cliente</strong></p><p>riga due</p>');
    const b = sourceButton(el);
    expect(b).not.toBeNull();
    await click(b!);
    const ta = el.querySelector('textarea');
    expect(ta, 'nessuna textarea dopo "Sorgente HTML"').not.toBeNull();
    expect(editorOf(el), 'l\'editor rich-text deve lasciare il posto alla textarea').toBeNull();
    const v = ta!.value;
    expect(v).toMatch(/<p>Gentile <strong>cliente<\/strong><\/p>/);
    expect(v).toMatch(/<p>riga due<\/p>/);
  });

  it('quel che si digita nella textarea del sorgente arriva verbatim a onChange', async () => {
    const { el, onChange } = await monta('<p>ciao</p>');
    await click(sourceButton(el)!);
    const ta = el.querySelector('textarea');
    expect(ta).not.toBeNull();
    const typed = '<table><tr><td>Codice</td></tr></table>\n<#if (a > 0)>x</#if>  ';
    typeInto(ta!, typed);
    blur(ta!);
    const last = onChange.mock.calls.at(-1);
    expect(last, 'onChange mai chiamato').toBeDefined();
    expect(last![0]).toBe(NAME);
    expect(last![1]).toBe(typed);
  });

  it('il testo digitato nell\'editor prima di premere compare nel sorgente', async () => {
    const { el } = await monta('<p>ciao</p>');
    const ed = editorOf(el)!;
    // Simula la digitazione: si cambia il DOM dell'editor e ProseMirror lo
    // rilegge (DOMObserver, MutationObserver); si aggiunge anche un evento input.
    const p = ed.querySelector('p')!;
    await act(async () => {
      (p.firstChild as Text).data = 'ciao mondo digitato';
      ed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ' mondo digitato' }));
    });
    await flush();
    await click(sourceButton(el)!);
    const ta = el.querySelector('textarea');
    expect(ta).not.toBeNull();
    expect(ta!.value).toContain('ciao mondo digitato');
  });
});

describe('C. testo senza tag (SXADV-5948)', () => {
  it('le entita\' gia\' scritte restano entita\': "Prezzo &euro; 10" si legge "Prezzo € 10"', async () => {
    const { el } = await monta('Prezzo &euro; 10\nriga');
    const ed = editorOf(el);
    expect(ed).not.toBeNull();
    const lines = visualLines(ed!);
    expect(lines).toContain('Prezzo € 10');
    expect(lines).toContain('riga');
    expect(ed!.textContent).not.toContain('&euro;');
  });

  it('entita\' numeriche e &amp; restano entita\'', async () => {
    const { el } = await monta('A &#8364; B &#x20AC; C &amp; D\nfine');
    const lines = visualLines(editorOf(el)!);
    expect(lines).toContain('A € B € C & D');
  });

  it('"<Mario>" come segnaposto non e\' un tag: si legge e resta sulla sua riga', async () => {
    const { el } = await monta('Gentile <Mario>,\nriga 2');
    const ed = editorOf(el);
    expect(ed, 'senza tag HTML veri ci si aspetta l\'editor rich-text').not.toBeNull();
    const lines = visualLines(ed!);
    expect(lines).toContain('Gentile <Mario>,');
    expect(lines).toContain('riga 2');
  });

  it('gli spazi ripetuti restano: [    ] ha quattro spazi (o NBSP)', async () => {
    const { el } = await monta('[    ]  Si\nx');
    const ed = editorOf(el);
    expect(ed).not.toBeNull();
    expect(ed!.textContent ?? '').toMatch(/\[[ \u00a0]{4}\]/);
    expect(visualLines(ed!)).toContain('x');
  });
});
