import { describe, it, expect } from 'vitest';
import { stileVincente, valore, type Nodo } from './cascataCss.sxadv6326';

// SXADV-6353 — perche' il controllo non si rimonti quando le icone compaiono o
// spariscono col valore, withPostDecorations lo tiene sempre in un involucro.
// Senza icone l'involucro e' <span class="post-decorations-none">, che NON deve
// fare da riquadro: `display: contents`, cosi' il controllo s'impagina come se
// fosse da solo nella cella. E le regole sui figli del riquadro vero
// (`.post-decorations > *`) non devono colpire il controllo dentro la variante -none.
//
// Questi test leggono il foglio (jsdom non carica il CSS): dicono cosa dichiara,
// non come appare a schermo.

const none: Nodo = { tag: 'span', classi: ['post-decorations-none'] };
const spanQualunque: Nodo = { tag: 'span', classi: [] };
const input: Nodo = { tag: 'input', classi: ['ant-input'] };
const tabella: Nodo = { tag: 'table', classi: ['layout-table'] };
const cella = (...extra: string[]): Nodo => ({ tag: 'td', classi: ['content-cell', ...extra] });

describe('SXADV-6353: .post-decorations-none non fa riquadro', () => {
  it('da sola: display contents', () => {
    expect(valore(stileVincente([none]), 'display')).toBe('contents');
  });

  it.each([
    ['cella normale', [tabella, cella()]],
    ['cella cell-free-right', [tabella, cella('cell-free-right')]],
  ])('dentro una %s della maschera: display contents', (_n, sopra) => {
    expect(valore(stileVincente([...sopra, none]), 'display')).toBe('contents');
  });

  it.each([
    ['cella normale', [tabella, cella()]],
    ['cella cell-free-right', [tabella, cella('cell-free-right')]],
  ])('in una %s il controllo dentro -none ha lo stile che avrebbe dentro uno span qualunque (le regole di .post-decorations > * non lo colpiscono)', (_n, sopra) => {
    const props = ['flex-shrink', 'flex-grow', 'flex-basis', 'min-width', 'max-width', 'width', 'margin-left', 'margin-right', 'vertical-align', 'display'];
    const dentroNone = stileVincente([...sopra, none, input]);
    const dentroSpan = stileVincente([...sopra, spanQualunque, input]);
    for (const p of props) {
      expect(valore(dentroNone, p), `proprieta' ${p}`).toBe(valore(dentroSpan, p));
    }
  });

  it('controllo di coerenza: il riquadro vero (.post-decorations) NON e\' display contents', () => {
    expect(valore(stileVincente([{ tag: 'span', classi: ['post-decorations'] }]), 'display')).not.toBe('contents');
  });
});
