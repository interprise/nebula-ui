import { describe, it, expect } from 'vitest';
import { regoleGlobali, stileVincente, valore, type Nodo } from './cascataCss.sxadv6326';

// SXADV-6326 — nel Documentale la colonna di sinistra mostrava sempre una barra di
// scorrimento: il contenitore dell'albero (.cdms-tree-container) era alto
// calc(100vh - 100px) senza tenere conto di banda, logo e casetta che gli stanno
// sopra (misurato: parte a 170px, alto 800, su una finestra di 900).
//
// Questi test leggono il foglio: dicono cosa dichiara, non come appare a schermo.
// La struttura della colonna (Shell) e' provata in Shell.documentaleAltezza.sxadv6326.

const vh = /\d[dsl]?vh\b/; // 100vh, 100dvh...

/** Regole il cui soggetto e' il contenitore dell'albero NELLA COLONNA, non nel riquadro. */
const regoleContenitoreInColonna = regoleGlobali.filter((r) => {
  const soggetto = r.selettore.split(' ').pop()!;
  return soggetto.includes('.cdms-tree-container') && !soggetto.includes('.cdms-tree-riquadro');
});

describe('SXADV-6326: contenitore dell\'albero nella colonna espansa', () => {
  it('nessuna regola gli da\' un\'altezza calcolata dal viewport', () => {
    const colpevoli = regoleContenitoreInColonna
      .filter((r) => ['height', 'min-height'].some((p) => vh.test(r.dichiarazioni.get(p)?.v ?? '')))
      .map((r) => `${r.selettore} { height: ${r.dichiarazioni.get('height')?.v}; min-height: ${r.dichiarazioni.get('min-height')?.v} }`);
    expect(colpevoli, 'altezza legata al viewport, che ignora cio\' che sta sopra l\'albero').toEqual([]);
  });

  it('nessuna regola gli da\' un\'altezza fissa in pixel', () => {
    const colpevoli = regoleContenitoreInColonna
      .filter((r) => /^\d+(\.\d+)?px$/.test(r.dichiarazioni.get('height')?.v ?? ''))
      .map((r) => r.selettore);
    expect(colpevoli).toEqual([]);
  });

  it("il contenuto dell'albero scorre dentro di se': flex che cresce e overflow auto/scroll", () => {
    const contenitore: Nodo = { tag: 'div', classi: ['cdms-tree-container'] };
    const contenuto: Nodo = { tag: 'div', classi: ['cdms-tree-content'] };
    const sc = stileVincente([contenitore]);
    expect(valore(sc, 'display'), 'il contenitore e\' una colonna flessibile').toMatch(/flex/);
    expect(valore(sc, 'flex-direction')).toBe('column');
    const s = stileVincente([contenitore, contenuto]);
    expect(Number(valore(s, 'flex-grow') ?? '0')).toBeGreaterThanOrEqual(1);
    expect(valore(s, 'overflow-y')).toMatch(/^(auto|scroll)$/);
  });
});

describe('SXADV-6326: col menu compresso il riquadro non cambia', () => {
  // Il Popover di antd sta in un portale, fuori dalla colonna: nessun antenato.
  const riquadro: Nodo = { tag: 'div', classi: ['cdms-tree-container', 'cdms-tree-riquadro'] };
  const s = stileVincente([riquadro]);

  it('largo 280px', () => {
    expect(valore(s, 'width')).toBe('280px');
  });

  it('alto al piu\' calc(100vh - 120px)', () => {
    expect((valore(s, 'max-height') ?? '').replace(/\s+/g, ' ')).toBe('calc(100vh - 120px)');
  });

  it('altezza data dal contenuto (auto o non dichiarata)', () => {
    expect(valore(s, 'height') ?? 'auto').toBe('auto');
  });

  it('resta una colonna con il contenuto che scorre dentro', () => {
    expect(valore(s, 'display')).toMatch(/flex/);
    expect(valore(s, 'flex-direction')).toBe('column');
    const c = stileVincente([riquadro, { tag: 'div', classi: ['cdms-tree-content'] }]);
    expect(valore(c, 'overflow-y')).toMatch(/^(auto|scroll)$/);
  });
});

// Il risolutore stesso: se sbaglia, i test sopra dicono il falso.
describe('cascataCss (supporto ai test): cio\' che promette', async () => {
  const { leggiRegole, stileVincente: sv, valore: val } = await import('./cascataCss.sxadv6326');
  const a: Nodo = { tag: 'div', classi: ['a'] };
  const b: Nodo = { tag: 'div', classi: ['b'] };
  const c: Nodo = { tag: 'div', classi: ['c'] };

  it('combinatore figlio: colpisce il figlio diretto, non il nipote', () => {
    const r = leggiRegole('.a > .c { flex-shrink: 0 }');
    expect(val(sv([a, c], r), 'flex-shrink')).toBe('0');
    expect(val(sv([a, b, c], r), 'flex-shrink')).toBeUndefined();
  });

  it('selettore universale come ultimo composto', () => {
    const r = leggiRegole('.a > * { flex-shrink: 0 } .a > .c { flex: 1 1 0 }');
    expect(val(sv([a, b], r), 'flex-shrink')).toBe('0');
    expect(val(sv([a, c], r), 'flex-shrink'), 'la shorthand piu\' specifica vince sulla longhand').toBe('1');
  });

  it('!important vince su specificita\' e style in linea', () => {
    const r = leggiRegole('.c { height: 10px !important } .b .c { height: 20px }');
    expect(val(sv([b, c], r), 'height')).toBe('10px');
    expect(val(sv([{ ...c, style: { height: 30 } }], r), 'height')).toBe('10px');
  });

  it('una regola illeggibile che potrebbe colpire fa errore, non silenzio', () => {
    const r = leggiRegole('.a:not(.x) > .c { flex-shrink: 0 } .z:hover { height: 1px }');
    expect(() => val(sv([a, c], r), 'flex-shrink')).toThrow(/non so leggere/);
    expect(val(sv([a, c], r), 'height'), 'una regola che non puo\' colpire non disturba').toBeUndefined();
  });
});
