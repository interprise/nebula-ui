// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { UIControl } from '../../types/ui';

// SXADV-5948 — il controllo HtmlArea (TipTap) diventa anche l'editor del Corpo
// Messaggio dei Template Email con Tipo Contenuto = HTML. Contratto:
//  2. la barra non offre piu' "Paragrafo" e "Citazione"; restano "Barrato",
//     "Grassetto", "Titolo 1", "Elenco puntato". Una citazione gia' salvata
//     resta una citazione nell'editor.
//  3. un valore di solo testo (senza tag) non si fonde su una riga: le righe
//     restano blocchi o a capo distinti.
//  4. con direttive FreeMarker (<#, </#, <@, </@, [#, [/#) niente rich-text
//     (che le distruggerebbe): una <textarea> col valore identico, e quel che
//     si digita arriva verbatim a onChange.
//  5. valore vuoto -> editor rich-text.
//
// DOM vero (jsdom), il controllo montato con createRoot come gli altri test
// jsdom del progetto (ListSearchBox.sxadv6244).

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
  // ProseMirror in jsdom chiede geometrie che jsdom non ha.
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

/** Righe "visive" dell'editor: un a capo a ogni confine di blocco e a ogni <br>. */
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

describe('HtmlArea: barra degli strumenti (SXADV-5948)', () => {
  it('non offre piu\' "Paragrafo" ne\' "Citazione"', async () => {
    const { el } = await monta('<p>ciao</p>');
    expect(el.querySelector('[title="Paragrafo"]')).toBeNull();
    expect(el.querySelector('[title="Citazione"]')).toBeNull();
  });

  it('offre ancora "Barrato", "Grassetto", "Titolo 1", "Elenco puntato"', async () => {
    const { el } = await monta('<p>ciao</p>');
    for (const t of ['Barrato', 'Grassetto', 'Titolo 1', 'Elenco puntato']) {
      expect(el.querySelector(`[title="${t}"]`), `manca il pulsante "${t}"`).not.toBeNull();
    }
  });

  it('una citazione gia\' salvata resta una citazione nell\'editor', async () => {
    const { el } = await monta('<blockquote><p>x</p></blockquote>');
    const ed = editorOf(el);
    expect(ed).not.toBeNull();
    const bq = ed!.querySelector('blockquote');
    expect(bq, `citazione persa: ${ed!.innerHTML}`).not.toBeNull();
    expect(bq!.textContent).toBe('x');
  });
});

describe('HtmlArea: testo semplice senza tag (SXADV-5948)', () => {
  it('le righe non si fondono: "Gentile utente," e "Riga A" in blocchi/righe distinti', async () => {
    const { el } = await monta('Gentile utente,\n\nRiga A\nRiga B');
    const ed = editorOf(el);
    expect(ed, 'senza direttive ci si aspetta l\'editor rich-text').not.toBeNull();
    const lines = visualLines(ed!);
    expect(lines).toContain('Gentile utente,');
    expect(lines).toContain('Riga A');
    expect(lines).toContain('Riga B');
  });

  it('l\'esempio del tester resta su piu\' righe', async () => {
    const { el } = await monta('TEST ELENA con ALLEGATO PDF GENERICO\nRigo 2\nRigo 3\n\nSi conferma [    ]  Si [    ]  No');
    const lines = visualLines(editorOf(el)!);
    expect(lines.slice(0, 3)).toEqual(['TEST ELENA con ALLEGATO PDF GENERICO', 'Rigo 2', 'Rigo 3']);
    expect(lines.length).toBe(4);
  });
});

describe('HtmlArea: direttive FreeMarker -> area di testo semplice (SXADV-5948)', () => {
  const CASI: Array<[string, string]> = [
    ['<#if>', '<p>Gentile ${p1.nome},</p>\n<#if p1.vip>Cliente VIP</#if>\n<p>Saluti</p>'],
    ['</#', 'testo</#if> e basta'],
    ['<@ macro', 'Ciao <@firma utente=p1/>\nfine'],
    ['</@', '<@blocco>dentro</@blocco>'],
    ['<#list>', '<ul><#list righe as r><li>${r.descr} &amp; co</li></#list></ul>'],
    ['[#if] alternativa', '[#if x]si[/#if]\n\n  rientro   e  spazi  '],
    ['[/# da solo', 'chiusura [/#list] isolata'],
  ];

  for (const [nome, valore] of CASI) {
    it(`${nome}: textarea col valore identico carattere per carattere, niente rich-text`, async () => {
      const { el } = await monta(valore);
      const ta = el.querySelector('textarea');
      expect(ta, `nessuna textarea per ${JSON.stringify(valore)}`).not.toBeNull();
      expect(ta!.value).toBe(valore);
      expect(editorOf(el), 'l\'editor rich-text non deve esserci con le direttive').toBeNull();
    });
  }

  it('quel che si digita arriva verbatim a onChange', async () => {
    const { el, onChange } = await monta('<#if a>x</#if>');
    const ta = el.querySelector('textarea');
    expect(ta).not.toBeNull();
    const typed = '<#if a>x</#if>\n<p>Caro ${p1.nome} &amp; <b>amici</b></p>\n[#list l as i]${i}[/#list]  ';
    typeInto(ta!, typed);
    act(() => { ta!.dispatchEvent(new FocusEvent('blur')); ta!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(onChange).toHaveBeenCalled();
    const last = onChange.mock.calls.at(-1)!;
    expect(last[0]).toBe(NAME);
    expect(last[1]).toBe(typed);
  });

  it('montare la textarea non manda modifiche (il valore non viene riscritto)', async () => {
    const { onChange } = await monta('<#if a>x</#if>');
    for (const c of onChange.mock.calls) expect(c[1]).toBe('<#if a>x</#if>');
  });
});

describe('HtmlArea: valore vuoto (SXADV-5948)', () => {
  it('niente direttive -> editor rich-text, nessuna textarea', async () => {
    const { el } = await monta('');
    expect(editorOf(el)).not.toBeNull();
    expect(el.querySelector('textarea')).toBeNull();
  });

  it('HTML senza direttive -> editor rich-text, nessuna textarea', async () => {
    const { el } = await monta('<p>Gentile ${p1.nome}, a &lt; b</p>');
    expect(editorOf(el)).not.toBeNull();
    expect(el.querySelector('textarea')).toBeNull();
  });
});
