// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { UIControl } from '../../types/ui';

// Remediation 08/12 — HtmlArea React allineato al contratto dell'editor legacy
// (htmleditor/README.md, lo stesso TipTap che sostituisce CKEditor):
//  A. aprire non e' modificare: senza una modifica vera onChange non arriva, ne'
//     per normalizzazione dell'editor, ne' per fuoco/blur, ne' per un cambio di
//     abilitazione, ne' per lo stesso valore rimandato dal server. Una modifica
//     poi annullata restituisce il valore iniziale carattere per carattere.
//  B. cio' che l'editor perderebbe (tag e attributi che lo schema non conosce)
//     va in sorgente: <textarea> col valore identico.
//  C. testo a capo senza tag: dal secondo spazio consecutivo in poi &nbsp;.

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
  /** Nuovo oggetto control (come un nuovo JSON del server), stesse callback. */
  const rerender = async (more: Partial<UIControl>) => {
    await act(async () => {
      root!.render(<HtmlAreaControl control={{ ...control, ...more } as UIControl} onAction={onAction} onChange={onChange as never} />);
    });
    await flush();
  };
  return { onChange, onAction, el: box, rerender };
}

const editorOf = (el: HTMLElement) => el.querySelector<HTMLElement>('.ProseMirror');

type TT = {
  commands: Record<string, (...a: unknown[]) => boolean>;
  getHTML: () => string;
  state: { doc: { content: { size: number } } };
};
/** L'istanza TipTap montata (TipTap la appende al nodo .ProseMirror come `editor`). */
const tiptap = (ed: HTMLElement) => (ed as unknown as { editor?: TT }).editor ?? null;

async function focusEditor(ed: HTMLElement) {
  await act(async () => {
    const tt = tiptap(ed);
    if (tt) tt.commands.focus('end');
    ed.focus();
    ed.dispatchEvent(new FocusEvent('focus'));
    ed.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  });
  await flush();
}

async function blurEditor(ed: HTMLElement) {
  await act(async () => {
    ed.blur();
    ed.dispatchEvent(new FocusEvent('blur'));
    ed.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  await flush();
}

/**
 * onAction non porta il valore: useCommitReload chiama onAction(command, {navpath, option1})
 * solo se il campo ha `reload` ed e' stato "sporcato" da un onChange. Il valore viaggia solo
 * con onChange. Quindi "nessuna richiesta col valore cambiato" = su un campo con reload, un
 * blur senza modifiche non manda nessuna richiesta (il Post del server rileggerebbe il valore
 * che il campo ha registrato).
 */
const RELOAD = { reload: 'true', command: 'Post' } as Partial<UIControl>;

// --------------------------------------------------------------------- A

/** Valori che l'editor normalizzerebbe (o che finiscono con un blocco non paragrafo). */
const NORMALIZZATI: Record<string, string> = {
  '<b> nudo (diventerebbe <strong>)': '<b>x</b>',
  '<b> e <i> in un paragrafo': '<p>Ciao <b>Mario</b>, <i>grazie</i>.</p>',
  'entita\' nuda caff&egrave;': 'caff&egrave;',
  'entita\' in paragrafo': '<p>Il prodotto &egrave; pronto &amp; spedito &#39;oggi&#39;&nbsp;!</p>',
  'testo a capo senza tag': 'riga uno\nriga due\n\nparagrafo',
  'testo a capo con spazi doppi': 'Gentile cliente,\n\nil documento  e\' pronto.\nCordiali saluti\n',
  'finisce con un elenco puntato': '<p>a</p><ul><li>uno</li></ul>',
  'finisce con un elenco numerato': '<p>Passi:</p><ol><li>uno</li><li>due</li></ol>',
  'finisce con un titolo': '<p>a</p><h1>T</h1>',
  'solo un titolo con <b>': '<h2>Avviso <b>importante</b></h2>',
  'finisce con <hr>': '<p>sopra</p><hr>',
  'finisce con una citazione': '<p>a</p><blockquote>citato</blockquote>',
  'finisce con un preformattato': '<p>a</p><pre>x  =  1</pre>',
  'spazi multipli in paragrafo': '<p>a    b</p>',
  'a capo fra i tag': '<p>Uno</p>\n<p>Due</p>\n',
  'div del banner legacy': '<div>Benvenuti</div><div><strong>Novita</strong> dal 1/1</div>',
  'banner colorato e centrato': '<p style="text-align:center;"><span style="color:#FF0000;">ROSSO</span></p>',
};

describe('A. aprire non e\' modificare: montare senza toccare', () => {
  for (const [nome, v] of Object.entries(NORMALIZZATI)) {
    it(`${nome}: nessun onChange`, async () => {
      const { el, onChange } = await monta(v);
      expect(editorOf(el), `il valore ${JSON.stringify(v)} dovrebbe aprire l'editor`).not.toBeNull();
      await flush();
      expect(onChange, `onChange chiamato con ${JSON.stringify(onChange.mock.calls.at(-1)?.[1])}`).not.toHaveBeenCalled();
    });
  }
});

describe('A. aprire non e\' modificare: fuoco e blur senza digitare', () => {
  for (const [nome, v] of Object.entries(NORMALIZZATI)) {
    it(`${nome}: fuoco -> nessun onChange`, async () => {
      const { el, onChange } = await monta(v);
      const ed = editorOf(el)!;
      await focusEditor(ed);
      expect(onChange, `onChange chiamato con ${JSON.stringify(onChange.mock.calls.at(-1)?.[1])}`).not.toHaveBeenCalled();
    });

    it(`${nome}: fuoco e blur -> nessun onChange`, async () => {
      const { el, onChange } = await monta(v);
      const ed = editorOf(el)!;
      await focusEditor(ed);
      await blurEditor(ed);
      expect(onChange, `onChange chiamato con ${JSON.stringify(onChange.mock.calls.at(-1)?.[1])}`).not.toHaveBeenCalled();
    });

    it(`${nome}: campo con reload, fuoco e blur senza modifiche -> nessuna richiesta al server`, async () => {
      const { el, onChange, onAction } = await monta(v, RELOAD);
      const ed = editorOf(el)!;
      await focusEditor(ed);
      await blurEditor(ed);
      expect(onAction, `richiesta ${JSON.stringify(onAction.mock.calls.at(-1))} dopo onChange ${JSON.stringify(onChange.mock.calls.at(-1)?.[1])}`).not.toHaveBeenCalled();
    });
  }
});

describe('A. aprire non e\' modificare: cambio di abilitazione', () => {
  for (const [nome, v] of Object.entries(NORMALIZZATI)) {
    it(`${nome}: da sola lettura (editable:false) a modificabile e ritorno -> nessun onChange`, async () => {
      const { onChange, rerender } = await monta(v, { editable: false });
      await rerender({ editable: true });
      await rerender({ editable: false });
      await rerender({ editable: true });
      expect(onChange, `onChange chiamato con ${JSON.stringify(onChange.mock.calls.at(-1)?.[1])}`).not.toHaveBeenCalled();
    });

    it(`${nome}: da modificabile a disabled e ritorno -> nessun onChange`, async () => {
      const { el, onChange, rerender } = await monta(v);
      await focusEditor(editorOf(el)!);
      await rerender({ disabled: true } as Partial<UIControl>);
      await rerender({ disabled: false } as Partial<UIControl>);
      expect(onChange, `onChange chiamato con ${JSON.stringify(onChange.mock.calls.at(-1)?.[1])}`).not.toHaveBeenCalled();
    });
  }
});

describe('A. aprire non e\' modificare: il server rimanda lo stesso valore', () => {
  for (const [nome, v] of Object.entries(NORMALIZZATI)) {
    it(`${nome}: re-render con lo stesso valore -> nessun onChange`, async () => {
      const { onChange, rerender } = await monta(v);
      await rerender({ value: v });
      await rerender({ value: v, hint: 'altro' } as Partial<UIControl>);
      expect(onChange, `onChange chiamato con ${JSON.stringify(onChange.mock.calls.at(-1)?.[1])}`).not.toHaveBeenCalled();
    });
  }
});

describe('A. una modifica vera arriva a onChange', () => {
  for (const [nome, v] of Object.entries(NORMALIZZATI)) {
    it(`${nome}: inserire un carattere -> onChange col nuovo valore`, async () => {
      const { el, onChange } = await monta(v);
      const ed = editorOf(el)!;
      const tt = tiptap(ed);
      expect(tt, 'istanza TipTap non raggiungibile').not.toBeNull();
      await act(async () => {
        tt!.commands.focus('end');
        tt!.commands.insertContent('XYZ');
      });
      await flush();
      await blurEditor(ed);
      expect(onChange).toHaveBeenCalled();
      const last = onChange.mock.calls.at(-1)!;
      expect(last[0]).toBe(NAME);
      expect(String(last[1])).toContain('XYZ');
      expect(last[1]).not.toBe(v);
    });
  }

  it('campo con reload: una modifica vera e il blur mandano la richiesta (Post)', async () => {
    const { el, onChange, onAction } = await monta('<b>x</b>', RELOAD);
    const ed = editorOf(el)!;
    const tt = tiptap(ed)!;
    await act(async () => {
      tt.commands.focus('end');
      tt.commands.insertContent('XYZ');
    });
    await flush();
    await blurEditor(ed);
    expect(String(onChange.mock.calls.at(-1)?.[1])).toContain('XYZ');
    expect(onAction).toHaveBeenCalled();
    expect(onAction.mock.calls.at(-1)![0]).toBe('Post');
  });

  it('Grassetto su una selezione -> onChange con <strong>', async () => {
    const { el, onChange } = await monta('<p>Ciao Mario</p>');
    const ed = editorOf(el)!;
    const tt = tiptap(ed)!;
    await act(async () => {
      tt.commands.setTextSelection({ from: 1, to: 5 });
      tt.commands.toggleBold();
    });
    await flush();
    await blurEditor(ed);
    expect(onChange).toHaveBeenCalled();
    expect(String(onChange.mock.calls.at(-1)![1])).toContain('<strong>Ciao</strong>');
  });
});

describe('A. modifica annullata = valore iniziale carattere per carattere (README, getData)', () => {
  for (const [nome, v] of Object.entries(NORMALIZZATI)) {
    it(`${nome}: inserire e poi undo -> l'ultimo valore emesso e' quello iniziale`, async () => {
      const { el, onChange } = await monta(v);
      const ed = editorOf(el)!;
      const tt = tiptap(ed)!;
      await act(async () => {
        tt.commands.focus('end');
        tt.commands.insertContent('XYZ');
      });
      await flush();
      await blurEditor(ed);
      // la modifica deve essere arrivata davvero, senza condizioni
      expect(onChange, 'l\'inserimento non ha emesso onChange').toHaveBeenCalled();
      expect(String(onChange.mock.calls.at(-1)![1])).toContain('XYZ');
      await act(async () => { tt.commands.undo(); });
      await flush();
      await blurEditor(ed);
      // Dopo l'annullamento l'ultimo valore emesso e' esattamente quello aperto.
      expect(onChange.mock.calls.at(-1)![1]).toBe(v);
    });
  }

  it('testo a capo: scrivere e cancellare a mano -> l\'ultimo valore emesso e\' quello iniziale', async () => {
    const v = 'Riga uno\nRiga due\n';
    const { el, onChange } = await monta(v);
    const ed = editorOf(el)!;
    const tt = tiptap(ed)!;
    const end = tt.state.doc.content.size - 1;
    await act(async () => { tt.commands.insertContentAt(end, 'X'); });
    await flush();
    await blurEditor(ed);
    expect(onChange, 'l\'inserimento non ha emesso onChange').toHaveBeenCalled();
    expect(String(onChange.mock.calls.at(-1)![1])).toContain('X');
    expect(onChange.mock.calls.at(-1)![1]).not.toBe(v);
    await act(async () => { tt.commands.deleteRange({ from: end, to: end + 1 }); });
    await flush();
    await blurEditor(ed);
    expect(onChange.mock.calls.at(-1)![1]).toBe(v);
  });
});

// --------------------------------------------------------------------- B

const SORGENTE: Record<string, string> = {
  'm<sup>2</sup>': '<p>Superficie 30 m<sup>2</sup></p>',
  'H<sub>2</sub>O': 'H<sub>2</sub>O',
  '<small>': '<p>nota <small>piccola</small></p>',
  '<cite>': '<p><cite>Opera</cite></p>',
  '<abbr title>': '<p><abbr title="Societa\' per azioni">S.p.A.</abbr></p>',
  '<dl><dt><dd>': '<dl><dt>Termine</dt><dd>Definizione</dd></dl>',
  '<ins>': '<p><ins>aggiunto</ins></p>',
  '<mark>': '<p><mark>evidenziato</mark></p>',
  '<big>': '<p><big>grande</big></p>',
  '<q>': '<p><q>citato</q></p>',
  '<kbd>': '<p>premi <kbd>F5</kbd></p>',
  '<section>': '<section><p>x</p></section>',
  '<p class>': '<p class="x">testo</p>',
  '<p id>': '<p id="a1">testo</p>',
  '<p dir>': '<p dir="rtl">testo</p>',
  '<p lang>': '<p lang="en">text</p>',
  '<div class> (banner con classe)': '<div class="a">Benvenuti</div>',
  '<span class> colorato': '<span class="evid" style="color:red">x</span>',
  '<li class>': '<ul><li class="x">a</li></ul>',
  '<b class>': '<p><b class="x">a</b></p>',
  '<br id>': 'a<br id="x">b',
  '<a name> (ancora)': '<p><a name="top">inizio</a></p>',
  'onclick su <a>': '<p><a href="https://www.example.com" onclick="x()">link</a></p>',
  'data-* su <p>': '<p data-id="1">x</p>',
  'attributo maiuscolo': '<P CLASS="x">y</P>',
};

describe('B. cio\' che l\'editor perderebbe va in sorgente, identico', () => {
  for (const [nome, v] of Object.entries(SORGENTE)) {
    it(`${nome}: textarea col valore identico, niente editor`, async () => {
      const { el, onChange } = await monta(v);
      const ta = el.querySelector('textarea');
      expect(ta, `nessuna textarea per ${JSON.stringify(v)}; editor: ${editorOf(el)?.innerHTML}`).not.toBeNull();
      expect(ta!.value).toBe(v);
      expect(editorOf(el), 'l\'editor rich-text non deve esserci').toBeNull();
      for (const c of onChange.mock.calls) expect(c[1]).toBe(v);
    });
  }
});

const EDITOR: Record<string, string> = {
  '<p>': '<p>ciao</p>',
  '<strong> <em> <u> <s>': '<p><strong>a</strong><em>b</em><u>c</u><s>d</s><b>e</b><i>f</i></p>',
  '<a href> (con target, rel, class, title)': '<p><a href="https://www.example.com/avviso" target="_blank" rel="noopener noreferrer" class="lnk" title="Avviso">leggi</a></p>',
  '<a href> mailto': '<p>Scrivi a <a href="mailto:info@example.com">info</a></p>',
  'titoli': '<h1>T</h1><h2>T2</h2>',
  'elenchi': '<ul><li><p>a</p></li></ul><ol><li>b</li></ol>',
  '<span style="color">': '<p><span style="color: #c00000">rosso</span></p>',
  '<p style="text-align:center">': '<p style="text-align: center">centrato</p>',
  '<br>': '<p>uno<br>due<br/>tre</p>',
  '<div> (banner legacy)': '<div>Benvenuti</div>',
  'segnaposto <Mario> con a capo': 'Gentile <Mario>,\nordine pronto',
  'citazione e codice': '<blockquote><p>citato</p></blockquote><pre><code>x = 1</code></pre>',
  '<hr>': '<p>sopra</p><hr><p>sotto</p>',
  'immagine incorporata png base64': '<p><img src="data:image/png;base64,iVBORw0KGgo=" alt="logo" width="600" height="200"></p>',
};

describe('B. cio\' che l\'editor sa tenere resta nell\'editor', () => {
  for (const [nome, v] of Object.entries(EDITOR)) {
    it(`${nome}: editor rich-text, nessuna textarea`, async () => {
      const { el } = await monta(v);
      expect(editorOf(el), `editor assente per ${JSON.stringify(v)}`).not.toBeNull();
      expect(el.querySelector('textarea')).toBeNull();
    });
  }

  it('segnaposto <Mario>: si vede come testo nell\'editor', async () => {
    const { el } = await monta('Gentile <Mario>,\nordine pronto');
    expect(editorOf(el)!.textContent).toContain('Gentile <Mario>,');
  });
});

// --------------------------------------------------------------------- C

describe('C. testo a capo senza tag: gli spazi ripetuti si conservano', () => {
  it('"a   b" mostrato come "a" + spazio + due spazi non separabili + "b"', async () => {
    const { el } = await monta('a   b\nseconda riga');
    const ed = editorOf(el);
    expect(ed).not.toBeNull();
    expect(ed!.textContent).toContain('a   b');
  });

  it('spazi doppi in mezzo a una frase e in un modulo [    ]', async () => {
    const { el } = await monta('Si conferma [    ]  Si\n\nfine');
    const ed = editorOf(el)!;
    expect(ed.textContent).toContain('[    ]  Si');
  });

  it('dopo una modifica il valore emesso conserva gli spazi come &nbsp;', async () => {
    const { el, onChange } = await monta('a   b\nseconda riga');
    const ed = editorOf(el)!;
    const tt = tiptap(ed)!;
    await act(async () => {
      tt.commands.focus('end');
      tt.commands.insertContent('X');
    });
    await flush();
    await blurEditor(ed);
    expect(onChange).toHaveBeenCalled();
    const sent = String(onChange.mock.calls.at(-1)![1]);
    expect(sent).toContain('a &nbsp;&nbsp;b');
  });

  it('senza a capo il testo resta com\'e\' (nessuna conversione degli spazi in vista)', async () => {
    // README: un valore senza a capo resta com'e' — non c'e' nulla da conservare,
    // ma aprirlo non deve comunque emettere nulla.
    const { onChange } = await monta('a   b');
    expect(onChange).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------- revisione (giro 2)

describe('A. un valore DIVERSO dal server e\' una nuova apertura', () => {
  const CASI: Array<[string, string]> = [
    ['<p>vecchio</p>', '<b>nuovo</b>'],
    ['caff&egrave;', '<b>nuovo</b>'],
    ['<b>x</b>', 'riga uno\nriga  due\n\nnuovo'],
  ];
  for (const [prima, dopo] of CASI) {
    it(`${JSON.stringify(prima)} -> ${JSON.stringify(dopo)}: l'editor mostra il nuovo valore, fuoco e blur -> nessun onChange`, async () => {
      const { el, onChange, rerender } = await monta(prima);
      await rerender({ value: dopo });
      const ed = editorOf(el)!;
      expect(ed.textContent).toContain('nuovo');
      await focusEditor(ed);
      await blurEditor(ed);
      expect(onChange, `onChange chiamato con ${JSON.stringify(onChange.mock.calls.at(-1)?.[1])}`).not.toHaveBeenCalled();
    });

    it(`${JSON.stringify(prima)} -> ${JSON.stringify(dopo)}: inserire e annullare -> l'ultimo valore emesso e' il NUOVO valore del server`, async () => {
      const { el, onChange, rerender } = await monta(prima);
      await rerender({ value: dopo });
      const ed = editorOf(el)!;
      const tt = tiptap(ed)!;
      await act(async () => {
        tt.commands.focus('end');
        tt.commands.insertContent('XYZ');
      });
      await flush();
      await blurEditor(ed);
      // la modifica deve essere arrivata davvero, senza condizioni
      expect(onChange, 'l\'inserimento non ha emesso onChange').toHaveBeenCalled();
      expect(String(onChange.mock.calls.at(-1)![1])).toContain('XYZ');
      await act(async () => { tt.commands.undo(); });
      await flush();
      await blurEditor(ed);
      expect(onChange.mock.calls.at(-1)![1]).toBe(dopo);
    });
  }
});

describe('A. pulsante "Sorgente HTML"', () => {
  const sorgenteBtn = (el: HTMLElement) => el.querySelector<HTMLElement>('[title="Sorgente HTML"]');
  const premi = async (b: HTMLElement) => {
    await act(async () => {
      b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
      b.click();
    });
    await flush();
  };

  for (const v of ['<b>x</b>', 'caff&egrave;', 'riga uno\nriga  due', '<p>a</p><ul><li>uno</li></ul>', '<div>Benvenuti</div>']) {
    it(`${JSON.stringify(v)}: premuto senza modifiche mostra il valore del server identico`, async () => {
      const { el, onChange } = await monta(v);
      const b = sorgenteBtn(el);
      expect(b, 'pulsante "Sorgente HTML" assente').not.toBeNull();
      await premi(b!);
      const ta = el.querySelector('textarea');
      expect(ta, 'dopo "Sorgente HTML" ci si aspetta la textarea').not.toBeNull();
      expect(ta!.value).toBe(v);
      for (const c of onChange.mock.calls) expect(c[1]).toBe(v);
    });
  }

  it('premuto dopo una modifica mostra l\'HTML modificato', async () => {
    const v = '<b>x</b>';
    const { el } = await monta(v);
    const tt = tiptap(editorOf(el)!)!;
    await act(async () => {
      tt.commands.focus('end');
      tt.commands.insertContent('XYZ');
    });
    await flush();
    await premi(sorgenteBtn(el)!);
    const ta = el.querySelector('textarea');
    expect(ta).not.toBeNull();
    expect(ta!.value).toContain('XYZ');
    expect(ta!.value).not.toBe(v);
  });
});

describe('B. l\'HTML scritto dall\'editor stesso si riapre nell\'editor', () => {
  const CASI: Record<string, string> = {
    '<ol start="3">': '<ol start="3"><li><p>a</p></li></ol>',
    '<ol type="a">': '<ol type="a"><li><p>a</p></li><li><p>b</p></li></ol>',
    '<pre><code class="language-js">': '<pre><code class="language-js">x</code></pre>',
    'link con target e rel': '<p><a target="_blank" rel="noopener noreferrer nofollow" href="https://www.example.com">x</a></p>',
  };
  for (const [nome, v] of Object.entries(CASI)) {
    it(`${nome}: editor rich-text, nessuna textarea`, async () => {
      const { el } = await monta(v);
      expect(editorOf(el), `editor assente per ${JSON.stringify(v)}`).not.toBeNull();
      expect(el.querySelector('textarea')).toBeNull();
    });
  }
});

describe('B. altro che l\'editor perderebbe -> sorgente', () => {
  const CASI: Record<string, string> = {
    'lingua sul code in linea': '<p><code class="language-js">x</code></p>',
    '<a> senza href (diventerebbe testo)': '<p><a title="t">x</a></p>',
    'commento HTML': '<p>a<!-- nota -->b</p>',
  };
  for (const [nome, v] of Object.entries(CASI)) {
    it(`${nome}: textarea col valore identico, niente editor`, async () => {
      const { el } = await monta(v);
      const ta = el.querySelector('textarea');
      expect(ta, `nessuna textarea per ${JSON.stringify(v)}; editor: ${editorOf(el)?.innerHTML}`).not.toBeNull();
      expect(ta!.value).toBe(v);
      expect(editorOf(el)).toBeNull();
    });
  }
});

describe('B. segnaposto scritti come testo restano nell\'editor, anche con a capo', () => {
  const CASI: Array<[string, string]> = [
    ['Gentile <Nome Cognome>,\nordine pronto', 'Gentile <Nome Cognome>,'],
    ['Gentile <VAR>,\nordine', 'Gentile <VAR>,'],
  ];
  for (const [v, visibile] of CASI) {
    it(`${JSON.stringify(v)}: editor rich-text col segnaposto visibile, nessuna textarea`, async () => {
      const { el, onChange } = await monta(v);
      const ed = editorOf(el);
      expect(ed, `editor assente per ${JSON.stringify(v)}`).not.toBeNull();
      expect(el.querySelector('textarea')).toBeNull();
      expect(ed!.textContent).toContain(visibile);
      expect(onChange).not.toHaveBeenCalled();
    });
  }
});

// ------------------------------------------------------- terzo giro (legacy allineato)

function typeInto(ta: HTMLTextAreaElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(ta, text);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/**
 * Una modifica qualunque in coda, in qualunque modalita' il controllo si sia aperto
 * (editor o sorgente), e il valore che arriva a onChange.
 */
async function modificaInCoda(el: HTMLElement, onChange: ReturnType<typeof vi.fn>, coda: string): Promise<string> {
  const ta = el.querySelector('textarea');
  if (ta) {
    typeInto(ta, ta.value + coda);
    act(() => { ta.dispatchEvent(new FocusEvent('blur')); ta.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    await flush();
  } else {
    const ed = editorOf(el)!;
    const tt = tiptap(ed)!;
    await act(async () => {
      tt.commands.focus('end');
      tt.commands.insertContent(coda);
    });
    await flush();
    await blurEditor(ed);
  }
  expect(onChange, 'la modifica non e\' arrivata a onChange').toHaveBeenCalled();
  return String(onChange.mock.calls.at(-1)![1]);
}

const inSorgente = (nome: string, v: string) =>
  it(`${nome}: textarea col valore identico, niente editor`, async () => {
    const { el, onChange } = await monta(v);
    const ta = el.querySelector('textarea');
    expect(ta, `nessuna textarea per ${JSON.stringify(v)}; editor: ${editorOf(el)?.innerHTML}`).not.toBeNull();
    expect(ta!.value).toBe(v);
    expect(editorOf(el), 'l\'editor rich-text non deve esserci').toBeNull();
    for (const c of onChange.mock.calls) expect(c[1]).toBe(v);
  });

const nellEditor = (nome: string, v: string) =>
  it(`${nome}: editor rich-text, nessuna textarea`, async () => {
    const { el } = await monta(v);
    expect(editorOf(el), `editor assente per ${JSON.stringify(v)}`).not.toBeNull();
    expect(el.querySelector('textarea')).toBeNull();
  });

describe('B3.1 commenti e dichiarazioni <!... -> sorgente', () => {
  const CASI: Record<string, string> = {
    'commento in coda': '<p>x</p><!-- nota interna -->',
    'commento condizionale Outlook': '<!--[if mso]><p>x</p><![endif]-->',
    'chiusura condizionale da sola': '<p>x</p><![endif]-->',
    'DOCTYPE': '<!DOCTYPE html><p>x</p>',
    'doctype minuscolo': '<!doctype html><p>x</p>',
    'CDATA': '<![CDATA[x]]>',
    'CDATA in un paragrafo': '<p><![CDATA[x < y]]></p>',
  };
  for (const [nome, v] of Object.entries(CASI)) inSorgente(nome, v);
});

describe('B3.2 interpolazione FreeMarker dentro un tag -> sorgente; nel testo resta all\'editor', () => {
  const SORG: Record<string, string> = {
    'colore da ${}': '<span style="color:${colore}">x</span>',
    'href da ${}': '<a href="${link}">l</a>',
    'allineamento da ${}': '<p style="text-align:${allinea}">x</p>',
    'colore da #{}': '<span style="color:#{colore}">x</span>',
    'title di un link con #{}': '<a href="https://x.it" title="#{t}">x</a>',
    'src di un\'immagine da ${}': '<img src="${logo}">',
  };
  for (const [nome, v] of Object.entries(SORG)) inSorgente(nome, v);

  const ED: Record<string, string> = {
    '${nome} nel testo di un paragrafo': '<p>Caro ${nome}</p>',
    '${} e #{} nel testo': '<p>Gentile ${cliente.nome}, totale #{totale}</p>',
    '${} senza tag': 'Gentile ${cliente.nome}',
    '${} dentro uno span colorato': '<span style="color:#ff0000">${cliente.nome}</span>',
  };
  for (const [nome, v] of Object.entries(ED)) nellEditor(nome, v);

  it('<p>Caro ${nome}</p>: l\'interpolazione si vede nell\'editor e aprire non emette', async () => {
    const { el, onChange } = await monta('<p>Caro ${nome}</p>');
    expect(editorOf(el)!.textContent).toContain('Caro ${nome}');
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('B3.3 elenco dei tag ammessi: ogni altro tag vero -> sorgente', () => {
  const VIETATI: Record<string, string> = {
    'label': '<label>Nome</label>',
    'nobr': '<p><nobr>non spezzare</nobr></p>',
    'noscript': '<noscript>x</noscript>',
    'script': '<p>x</p><script>alert(1)</script>',
    'canvas': '<canvas></canvas>',
    'button': '<button type="button">ok</button>',
    'select/option': '<select><option>a</option></select>',
    'main': '<main><p>x</p></main>',
    'o:p di Word/Outlook': '<p>a<o:p></o:p></p>',
    'sup': '<p>m<sup>2</sup></p>',
    'tag con trattino': '<x-campo>v</x-campo>',
    'tag autochiuso sconosciuto': '<p>a<foo/>b</p>',
    'solo una chiusura di tag sconosciuto': 'testo</Mario>',
    'segnaposto <Mario> in un paragrafo': '<p>Caro <Mario></p>',
    'segnaposto <Mario> senza a capo': 'Caro <Mario>',
    'segnaposto <Mario> senza a capo, con altro testo': 'Gentile <Mario>, ordine pronto',
  };
  for (const [nome, v] of Object.entries(VIETATI)) inSorgente(nome, v);

  const AMMESSI = ['p', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'span',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code', 'div'];
  for (const t of AMMESSI) {
    nellEditor(`<${t}> ammesso`, `<${t}>x</${t}>`);
    nellEditor(`<${t.toUpperCase()}> ammesso in maiuscolo`, `<${t.toUpperCase()}>x</${t.toUpperCase()}>`);
  }
  nellEditor('a con href, ul/ol/li', '<p><a href="https://www.example.com">x</a></p><ul><li>a</li></ul><ol><li>b</li></ol>');
  nellEditor('br in tre grafie', '<p>a<br>b<br/>c<BR />d</p>');
  nellEditor('hr in tre grafie', '<p>a</p><hr><hr/><hr />');

  const NON_TAG: Record<string, string> = {
    'minore seguito da cifra': '<p>a <3 b</p>',
    'minore e uguale': '<p>se a <= b</p>',
    'minore seguito da spazio': '<p>a < b</p>',
    'testo senza < con >': 'quantita > 3',
  };
  for (const [nome, v] of Object.entries(NON_TAG)) nellEditor(`${nome}: non e' un tag`, v);

  for (const v of ['<p>Caro <Mario></p>', 'Caro <Mario>', 'Gentile <Mario>, ordine pronto']) {
    it(`${JSON.stringify(v)}: dopo una modifica il segnaposto <Mario> c'e' ancora nel valore`, async () => {
      const { el, onChange } = await monta(v);
      const sent = await modificaInCoda(el, onChange, ' XYZ');
      expect(sent).toContain('XYZ');
      expect(sent, `segnaposto perso: ${JSON.stringify(sent)}`).toContain('<Mario>');
    });
  }

  // ECCEZIONE SXADV-5948: testo scritto a capo senza nessun tag vero -> si mostra come testo.
  for (const [v, visibile] of [
    ['Gentile <Nome Cognome>,\nordine pronto', 'Gentile <Nome Cognome>,'],
    ['Gentile <VAR>,\nordine', 'Gentile <VAR>,'],
    ['Gentile <Mario>,\nordine pronto', 'Gentile <Mario>,'],
  ] as Array<[string, string]>) {
    it(`${JSON.stringify(v)} (a capo, nessun tag vero): resta nell'editor e il segnaposto sopravvive a una modifica`, async () => {
      const { el, onChange } = await monta(v);
      const ed = editorOf(el);
      expect(ed, 'editor assente').not.toBeNull();
      expect(el.querySelector('textarea')).toBeNull();
      expect(ed!.textContent).toContain(visibile);
      const sent = await modificaInCoda(el, onChange, ' XYZ');
      // nell'HTML dell'editor il segnaposto e' testo: &lt;...&gt;
      const testo = new DOMParser().parseFromString(sent, 'text/html').body.textContent ?? '';
      expect(testo).toContain(visibile);
    });
  }

  it('testo a capo con un tag vero e un segnaposto -> sorgente (il segnaposto sparirebbe)', async () => {
    const v = 'Gentile <Mario>,\n<b>ordine</b> pronto';
    const { el } = await monta(v);
    const ta = el.querySelector('textarea');
    expect(ta, `nessuna textarea; editor: ${editorOf(el)?.innerHTML}`).not.toBeNull();
    expect(ta!.value).toBe(v);
  });
});

// ------------------------------------------------------- quarto giro

describe('A. modifica, nuovo valore dal server, poi "Sorgente HTML"', () => {
  const CASI: Array<[string, string]> = [
    ['<p>vecchio</p>', '<b>nuovo</b>'],
    ['caff&egrave;', 'nuovo caff&egrave;'],
    ['<b>x</b>', 'riga uno\nriga  due\n\nnuovo'],
  ];
  for (const [prima, dopo] of CASI) {
    it(`${JSON.stringify(prima)} modificato, poi il server manda ${JSON.stringify(dopo)}: la textarea mostra il nuovo valore identico`, async () => {
      const { el, onChange, rerender } = await monta(prima);
      const tt = tiptap(editorOf(el)!)!;
      await act(async () => {
        tt.commands.focus('end');
        tt.commands.insertContent('XYZ');
      });
      await flush();
      await blurEditor(editorOf(el)!);
      expect(String(onChange.mock.calls.at(-1)?.[1]), 'la modifica di prima non e\' arrivata').toContain('XYZ');
      await rerender({ value: dopo });
      const ed = editorOf(el);
      expect(ed, 'dopo il nuovo valore ci si aspetta ancora l\'editor').not.toBeNull();
      expect(ed!.textContent).toContain('nuovo');
      const b = el.querySelector<HTMLElement>('[title="Sorgente HTML"]');
      expect(b, 'pulsante "Sorgente HTML" assente').not.toBeNull();
      await act(async () => {
        b!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
        b!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
        b!.click();
      });
      await flush();
      const ta = el.querySelector('textarea');
      expect(ta, 'dopo "Sorgente HTML" ci si aspetta la textarea').not.toBeNull();
      expect(ta!.value).toBe(dopo);
    });
  }
});

describe('B. link che l\'estensione Link scarterebbe -> sorgente', () => {
  const SORG: Record<string, string> = {
    'href vuoto': '<p><a href="">vuoto</a></p>',
    'href file:': '<p><a href="file:///c:/x">f</a></p>',
    'href javascript:': '<p><a href="javascript:alert(1)">j</a></p>',
  };
  for (const [nome, v] of Object.entries(SORG)) inSorgente(nome, v);

  const ED: Record<string, string> = {
    'href relativo alla radice': '<p><a href="/percorso">p</a></p>',
    'href relativo': '<p><a href="pagina.html">p</a></p>',
    'href mailto': '<p><a href="mailto:a@b.it">m</a></p>',
    'href ancora': '<p><a href="#ancora">a</a></p>',
  };
  for (const [nome, v] of Object.entries(ED)) {
    it(`${nome}: editor rich-text, il link resta un link col suo href`, async () => {
      const { el, onChange } = await monta(v);
      const ed = editorOf(el);
      expect(ed, `editor assente per ${JSON.stringify(v)}`).not.toBeNull();
      expect(el.querySelector('textarea')).toBeNull();
      const href = /href="([^"]*)"/.exec(v)![1];
      const a = ed!.querySelector('a');
      expect(a, `link perso nell'editor: ${ed!.innerHTML}`).not.toBeNull();
      expect(a!.getAttribute('href')).toBe(href);
      expect(onChange).not.toHaveBeenCalled();
    });
  }
});
