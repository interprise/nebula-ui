// @vitest-environment jsdom
import React, { act } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { TotalsText } from './TotalsText';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// (@testing-library/react non e' installato nel progetto: il montaggio in DOM usa
// react-dom/client + act, come gli altri test jsdom del repo.)
//
// SXADV-6340 (collaudo di Elena) — Somma e Media in fondo alle liste devono essere
// copia-incollabili. TotalsText rende il testo dei totali:
//   - radice: span.list-totals-cell, title = title ?? text;
//   - una riga per ogni riga di text ('\n'), nell'ordine;
//   - per riga: span.list-totals-prefix (simbolo, user-select none) se c'e' il
//     prefisso, poi span.list-totals-value (valore, user-select text);
//   - selezionando il valore si ottiene SOLO il valore (niente «Σ » davanti);
//   - clic su un valore con selezione vuota -> il valore diventa la selezione;
//     con una selezione gia' fatta dall'utente il clic non la cambia;
//   - il clic non arriva ai genitori (la riga della griglia non reagisce);
//   - align 'right' -> testo a destra, default sinistra;
//   - text vuoto -> nulla.

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  window.getSelection()?.removeAllRanges();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.getSelection()?.removeAllRanges();
});

function mount(el: React.ReactElement) {
  act(() => root.render(el));
}

const cell = () => host.querySelector<HTMLElement>('span.list-totals-cell');
const values = () => Array.from(host.querySelectorAll<HTMLElement>('.list-totals-value'));
const prefixes = () => Array.from(host.querySelectorAll<HTMLElement>('.list-totals-prefix'));

function click(el: HTMLElement) {
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  });
}

/** text-align efficace: il primo antenato (dal nodo alla radice del componente) che lo dichiara. */
function effectiveTextAlign(el: HTMLElement): string {
  let n: HTMLElement | null = el;
  while (n && n !== host) {
    if (n.style.textAlign) return n.style.textAlign;
    n = n.parentElement;
  }
  return '';
}

describe('TotalsText — struttura', () => {
  it('la radice e\' uno span.list-totals-cell', () => {
    mount(<TotalsText text="Σ 29.636,78 €" />);
    const c = cell();
    expect(c).not.toBeNull();
    expect(c!.tagName).toBe('SPAN');
    expect(host.firstElementChild).toBe(c);
  });

  it('title = text quando title non e\' dato', () => {
    mount(<TotalsText text="Σ 29.636,78 €" />);
    expect(cell()!.getAttribute('title')).toBe('Σ 29.636,78 €');
  });

  it('title esplicito vince su text', () => {
    mount(<TotalsText text="—" title="colonna non numerica" />);
    expect(cell()!.getAttribute('title')).toBe('colonna non numerica');
  });

  it('somma: prefisso e valore in span separati', () => {
    mount(<TotalsText text="Σ 29.636,78 €" />);
    // lo spazio separatore puo' stare nel prefisso o fuori, mai nel valore
    expect(prefixes().map((p) => p.textContent!.trim())).toEqual(['Σ']);
    expect(values().map((v) => v.textContent)).toEqual(['29.636,78 €']);
  });

  it('il valore non contiene lo spazio fra simbolo e numero', () => {
    mount(<TotalsText text="⌀ 956,03 €" />);
    expect(values()[0].textContent).toBe('956,03 €');
    expect(prefixes()[0].textContent).not.toMatch(/956/);
  });

  it('due righe (somma e media): due valori, due prefissi, nell\'ordine', () => {
    mount(<TotalsText text={'Σ 1.234,00 €\n⌀ 617,00 €'} />);
    expect(prefixes().map((p) => p.textContent!.trim())).toEqual(['Σ', '⌀']);
    expect(values().map((v) => v.textContent)).toEqual(['1.234,00 €', '617,00 €']);
    // il prefisso di ogni riga precede il proprio valore nel documento
    const [p0, p1] = prefixes();
    const [v0, v1] = values();
    const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(p0, v0)).toBe(true);
    expect(before(v0, p1)).toBe(true);
    expect(before(p1, v1)).toBe(true);
  });

  it('due righe stanno su due righe visive distinte (non lo stesso blocco inline senza a capo)', () => {
    mount(<TotalsText text={'Σ 1.234,00 €\n⌀ 617,00 €'} />);
    const [v0, v1] = values();
    // tre forme accettate: un <br> fra le due; due contenitori di riga a blocco;
    // un a capo letterale fra le due con white-space che lo preserva (pre*).
    const r = document.createRange();
    r.setStartAfter(v0);
    r.setEndBefore(v1);
    const between = r.cloneContents();
    const hasBr = between.querySelector('br') !== null;
    const preservesNewline = (() => {
      if (!(between.textContent ?? '').includes('\n')) return false;
      let n: HTMLElement | null = r.commonAncestorContainer as HTMLElement;
      while (n && n !== host) {
        if (/^pre/.test(n.style.whiteSpace)) return true;
        n = n.parentElement;
      }
      return false;
    })();
    const line0 = v0.parentElement!;
    const line1 = v1.parentElement!;
    const blockish = (e: HTMLElement) => e.tagName === 'DIV' || /block|flex|grid/.test(e.style.display);
    const distinctBlocks = line0 !== line1 && line0 !== cell() && line1 !== cell() && blockish(line0) && blockish(line1);
    expect(hasBr || preservesNewline || distinctBlocks).toBe(true);
  });

  it('testo senza simbolo («valute diverse»): nessun prefisso, il valore e\' il testo intero', () => {
    mount(<TotalsText text="valute diverse" />);
    expect(prefixes()).toHaveLength(0);
    expect(values().map((v) => v.textContent)).toEqual(['valute diverse']);
  });

  it('«—»: nessun prefisso, valore «—»', () => {
    mount(<TotalsText text="—" />);
    expect(prefixes()).toHaveLength(0);
    expect(values().map((v) => v.textContent)).toEqual(['—']);
  });

  it('riga mista: «valute diverse» poi media', () => {
    mount(<TotalsText text={'valute diverse\n⌀ 3,00'} />);
    expect(prefixes().map((p) => p.textContent!.trim())).toEqual(['⌀']);
    expect(values().map((v) => v.textContent)).toEqual(['valute diverse', '3,00']);
  });

  it('il testo visibile della cella resta simbolo + valore', () => {
    mount(<TotalsText text="Σ 29.636,78 €" />);
    expect(cell()!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Σ 29.636,78 €');
  });

  it('text vuoto -> non rende nulla', () => {
    mount(<TotalsText text="" />);
    expect(host.innerHTML).toBe('');
  });
});

describe('TotalsText — selezionabilita\'', () => {
  it('il prefisso ha user-select none', () => {
    mount(<TotalsText text="Σ 29.636,78 €" />);
    expect(prefixes()[0].style.userSelect).toBe('none');
  });

  it('il valore ha user-select text', () => {
    mount(<TotalsText text={'Σ 1,00\n⌀ 2,00'} />);
    for (const v of values()) expect(v.style.userSelect).toBe('text');
  });

  it('anche il valore senza prefisso e\' selezionabile', () => {
    mount(<TotalsText text="valute diverse" />);
    expect(values()[0].style.userSelect).toBe('text');
  });

  it('selezionare il contenuto dello span valore dà solo il valore', () => {
    mount(<TotalsText text="Σ 29.636,78 €" />);
    const r = document.createRange();
    r.selectNodeContents(values()[0]);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    expect(sel.toString()).toBe('29.636,78 €');
  });
});

describe('TotalsText — clic sul valore', () => {
  it('con selezione vuota il clic seleziona il valore cliccato', () => {
    mount(<TotalsText text="Σ 29.636,78 €" />);
    click(values()[0]);
    expect(window.getSelection()!.toString()).toBe('29.636,78 €');
  });

  it('con un cursore collassato (selezione vuota ma presente) il clic seleziona il valore', () => {
    mount(<TotalsText text="⌀ 956,03 €" />);
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(values()[0].firstChild!, 0);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    expect(sel.isCollapsed).toBe(true);
    click(values()[0]);
    expect(window.getSelection()!.toString()).toBe('956,03 €');
  });

  it('su due righe il clic sulla seconda seleziona solo la media', () => {
    mount(<TotalsText text={'Σ 1.234,00 €\n⌀ 617,00 €'} />);
    click(values()[1]);
    expect(window.getSelection()!.toString()).toBe('617,00 €');
  });

  it('clic su un valore senza prefisso («valute diverse») lo seleziona', () => {
    mount(<TotalsText text="valute diverse" />);
    click(values()[0]);
    expect(window.getSelection()!.toString()).toBe('valute diverse');
  });

  it('una selezione non vuota gia\' fatta dall\'utente non viene cambiata dal clic', () => {
    mount(<TotalsText text="Σ 29.636,78 €" />);
    const v = values()[0];
    const r = document.createRange();
    r.setStart(v.firstChild!, 0);
    r.setEnd(v.firstChild!, 6); // «29.636»
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    expect(sel.toString()).toBe('29.636');
    click(v);
    expect(window.getSelection()!.toString()).toBe('29.636');
  });

  it('una selezione non vuota fuori dal componente non viene cambiata dal clic', () => {
    const outside = document.createElement('p');
    outside.textContent = 'testo altrove';
    document.body.appendChild(outside);
    try {
      mount(<TotalsText text="Σ 5,00" />);
      const r = document.createRange();
      r.selectNodeContents(outside);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
      click(values()[0]);
      expect(window.getSelection()!.toString()).toBe('testo altrove');
    } finally {
      outside.remove();
    }
  });
});

describe('TotalsText — il clic non arriva alla riga', () => {
  it('onClick React di un contenitore non scatta cliccando il valore', () => {
    const onRow = vi.fn();
    mount(
      <div onClick={onRow}>
        <TotalsText text="Σ 29.636,78 €" />
      </div>,
    );
    click(values()[0]);
    expect(onRow).not.toHaveBeenCalled();
  });

  it('onClick React di un contenitore non scatta cliccando il prefisso o la cella', () => {
    const onRow = vi.fn();
    mount(
      <div onClick={onRow}>
        <TotalsText text="Σ 29.636,78 €" />
      </div>,
    );
    click(prefixes()[0]);
    click(cell()!);
    expect(onRow).not.toHaveBeenCalled();
  });

  // Il caso «un listener DOM nativo su un antenato non riceve il clic» e' stato
  // RIFORMULATO, non tolto: il componente da solo non puo' fermare il rowClicked
  // nativo di AG Grid (React arriva dopo). La garanzia «la riga non si attiva» sta in
  // ListRenderer (righe dei totali escluse, .list-totals-cell in ROW_ACTIVATION_IGNORE)
  // ed e' provata in ListRenderer.totalsClick.sxadv6340.test.tsx.
});

describe('TotalsText — allineamento', () => {
  it('align right -> testo allineato a destra', () => {
    mount(<TotalsText text={'Σ 1.234,00 €\n⌀ 617,00 €'} align="right" />);
    for (const v of values()) expect(effectiveTextAlign(v)).toBe('right');
  });

  it('default: non allineato a destra (sinistra)', () => {
    mount(<TotalsText text="Σ 1.234,00 €" />);
    expect(['', 'left', 'start']).toContain(effectiveTextAlign(values()[0]));
  });

  it('align left esplicito -> sinistra', () => {
    mount(<TotalsText text="Σ 1.234,00 €" align="left" />);
    expect(['', 'left', 'start']).toContain(effectiveTextAlign(values()[0]));
  });
});
