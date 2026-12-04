import { describe, it, expect } from 'vitest';
import { splitTotalsLine, SUM_PREFIX, AVG_PREFIX } from './listTotals';

// SXADV-6340 — Somma e Media copiabili: splitTotalsLine separa il simbolo (Σ / ⌀)
// dal valore, cosi' il valore si seleziona e si copia senza il simbolo davanti.
//
//   splitTotalsLine(line) -> { prefix, value }
//     - "<simbolo> <resto>"  -> prefix = simbolo, value = resto dopo QUELL'UNO spazio,
//       inalterato (niente trim, niente riformattazione);
//     - "<simbolo>" da solo  -> prefix = simbolo, value = '';
//     - altrimenti           -> prefix = '', value = la riga intera;
//     - un simbolo non all'inizio non e' un prefisso.

describe('splitTotalsLine — casi del contratto', () => {
  it('i simboli sono quelli attesi', () => {
    expect(SUM_PREFIX).toBe('Σ');
    expect(AVG_PREFIX).toBe('⌀');
  });

  it('somma: separa Σ dal valore', () => {
    expect(splitTotalsLine('Σ 29.636,78 €')).toEqual({ prefix: 'Σ', value: '29.636,78 €' });
  });

  it('media: separa ⌀ dal valore', () => {
    expect(splitTotalsLine('⌀ 956,03 €')).toEqual({ prefix: '⌀', value: '956,03 €' });
  });

  it('valore negativo e senza valuta restano come sono', () => {
    expect(splitTotalsLine('Σ -1.234,50')).toEqual({ prefix: 'Σ', value: '-1.234,50' });
    expect(splitTotalsLine('⌀ 0')).toEqual({ prefix: '⌀', value: '0' });
  });

  it('il valore non viene riformattato (punti, virgole, spazi interni, NBSP)', () => {
    expect(splitTotalsLine('Σ 1.234,00 €')).toEqual({ prefix: 'Σ', value: '1.234,00 €' });
    expect(splitTotalsLine('Σ 12  pz')).toEqual({ prefix: 'Σ', value: '12  pz' });
  });

  it('toglie un solo spazio: gli spazi successivi restano nel valore', () => {
    expect(splitTotalsLine('Σ  5')).toEqual({ prefix: 'Σ', value: ' 5' });
  });

  it('gli spazi in coda restano nel valore (niente trim)', () => {
    expect(splitTotalsLine('⌀ 7 ')).toEqual({ prefix: '⌀', value: '7 ' });
  });

  it('solo il simbolo (somma assente) -> prefix = simbolo, value vuoto', () => {
    expect(splitTotalsLine('Σ')).toEqual({ prefix: 'Σ', value: '' });
    expect(splitTotalsLine('⌀')).toEqual({ prefix: '⌀', value: '' });
  });

  it('simbolo seguito da un solo spazio -> value vuoto', () => {
    expect(splitTotalsLine('Σ ')).toEqual({ prefix: 'Σ', value: '' });
  });

  it('testi senza simbolo restano interi nel valore', () => {
    expect(splitTotalsLine('valute diverse')).toEqual({ prefix: '', value: 'valute diverse' });
    expect(splitTotalsLine('unità diverse')).toEqual({ prefix: '', value: 'unità diverse' });
    expect(splitTotalsLine('—')).toEqual({ prefix: '', value: '—' });
    expect(splitTotalsLine('Totale')).toEqual({ prefix: '', value: 'Totale' });
    expect(splitTotalsLine('')).toEqual({ prefix: '', value: '' });
  });

  it('un simbolo non all\'inizio non conta come prefisso', () => {
    expect(splitTotalsLine(' Σ 5')).toEqual({ prefix: '', value: ' Σ 5' });
    expect(splitTotalsLine('x Σ 5')).toEqual({ prefix: '', value: 'x Σ 5' });
    expect(splitTotalsLine('5 ⌀')).toEqual({ prefix: '', value: '5 ⌀' });
  });

  it('simbolo attaccato al testo (senza spazio) non e\' un prefisso', () => {
    expect(splitTotalsLine('Σ5')).toEqual({ prefix: '', value: 'Σ5' });
    expect(splitTotalsLine('⌀abc')).toEqual({ prefix: '', value: '⌀abc' });
  });

  it('simbolo seguito da tab o a capo: non e\' «uno spazio», nessun prefisso', () => {
    expect(splitTotalsLine('Σ\t5')).toEqual({ prefix: '', value: 'Σ\t5' });
  });

  it('due simboli: solo il primo e\' prefisso', () => {
    expect(splitTotalsLine('Σ ⌀ 3')).toEqual({ prefix: 'Σ', value: '⌀ 3' });
  });

  it('altri simboli simili non sono prefissi', () => {
    expect(splitTotalsLine('∑ 5')).toEqual({ prefix: '', value: '∑ 5' }); // U+2211, non U+03A3
    expect(splitTotalsLine('Ø 5')).toEqual({ prefix: '', value: 'Ø 5' });
  });
});

// Proprieta' (fast-check non e' installato: generatore semplice, seme fisso).
describe('splitTotalsLine — proprietà', () => {
  const ALPHABET = ['Σ', '⌀', ' ', ' ', ' ', '1', '2', '9', '.', ',', '-', '€', 'a', 'z', '—', '\t', '∑'];

  function mulberry32(seed: number) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function genLines(n: number, seed = 6340): string[] {
    const rnd = mulberry32(seed);
    const out: string[] = ['', 'Σ', '⌀', 'Σ ', '⌀ ', 'Σ  ', ' Σ'];
    for (let i = 0; i < n; i++) {
      const len = Math.floor(rnd() * 10);
      let s = '';
      // meta' delle volte si parte con simbolo + spazio, per coprire il ramo col prefisso
      if (rnd() < 0.5) s = (rnd() < 0.5 ? 'Σ' : '⌀') + (rnd() < 0.8 ? ' ' : '');
      for (let k = 0; k < len; k++) s += ALPHABET[Math.floor(rnd() * ALPHABET.length)];
      out.push(s);
    }
    return out;
  }

  const lines = genLines(3000);

  it('prefix e\' vuoto oppure uno dei due simboli', () => {
    for (const line of lines) {
      const { prefix } = splitTotalsLine(line);
      expect(['', SUM_PREFIX, AVG_PREFIX], JSON.stringify(line)).toContain(prefix);
    }
  });

  it('ricostruzione: prefix + (" " + value) ridà la riga; senza prefix value === riga', () => {
    for (const line of lines) {
      const { prefix, value } = splitTotalsLine(line);
      if (prefix !== '') {
        const rebuilt = prefix + (value === '' && line === prefix ? '' : ' ' + value);
        expect(rebuilt, JSON.stringify(line)).toBe(line);
      } else {
        expect(value, JSON.stringify(line)).toBe(line);
      }
    }
  });

  it('prefix non vuoto <=> la riga comincia col simbolo seguito da spazio, o e\' solo il simbolo', () => {
    for (const line of lines) {
      const { prefix } = splitTotalsLine(line);
      const expected = [SUM_PREFIX, AVG_PREFIX].find((p) => line === p || line.startsWith(p + ' ')) ?? '';
      expect(prefix, JSON.stringify(line)).toBe(expected);
    }
  });

  it('e\' deterministica (stessa riga, stesso risultato)', () => {
    for (const line of lines.slice(0, 300)) {
      expect(splitTotalsLine(line)).toEqual(splitTotalsLine(line));
    }
  });
});
