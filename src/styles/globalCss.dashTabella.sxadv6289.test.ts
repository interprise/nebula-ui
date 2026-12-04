import { describe, it, expect } from 'vitest';
import { globalCss, leggiRegole, type Regola } from './cascataCss.sxadv6326';

// SXADV-6289 .4a .4b — le righe della tabella di un widget della Home (TabellaWidget,
// dentro .dash-widget-tabella) come le liste standard:
//   .4a  a strisce: una riga si' e una no #DFE8FF (il .ag-row.oddRow delle liste), le
//        altre bianche (#ffffff, o nessuno sfondo: il riquadro e' bianco);
//   .4b  passaggio del mouse su una riga apribile: rgba(33,150,243,0.3), il
//        selectedRowBackgroundColor del tema Alpine che le liste usano per hover e
//        selezione; le evidenze delle variazioni (riga nuova, cella cambiata) vincono
//        sulla striscia;
//   ritorno: la riga scelta (classe `riga-scelta` sulla <tr>) ha lo stesso azzurro.
//
// Decisione della prova (chiesta dal mandato): la riga NUOVA vince anche sul passaggio
// del mouse, come oggi (`tr.riga-apribile:not(.riga-nuova):hover`). L'evidenza della
// riga nuova e' un'informazione che sparirebbe proprio sotto il puntatore di chi la
// sta guardando; che la riga si apra lo dicono gia' la manina e il title. La combinazione
// riga-scelta + riga-nuova e la cella cambiata sotto il mouse non si provano: il
// mandato non le fissa.
//
// Questi test leggono il foglio: dicono cosa DICHIARA, non come appare a schermo.
// Il risolutore comune (cascataCss.sxadv6326) non sa leggere :hover, :nth-child e
// :where, che qui sono il punto: le regole si leggono con quello (leggiRegole), ma i
// selettori si valutano con un motore ridotto di questo file. Limiti dichiarati:
//  - combinatori discendente e figlio; `+` e `~` rendono la regola "dubbia";
//  - pseudo-classi: :hover (sulla riga e su tutti i suoi antenati, come nel browser),
//    :nth-child(even|odd|2n|2n+1), :first-child, :last-child, :not(x), :where(x)
//    (specificita' 0), :is(x); :focus*, :active, :checked, :disabled non valgono;
//    ogni altra rende la regola "dubbia": se dichiara uno sfondo il test LANCIA;
//  - attributi e #id non combaciano con nessun elemento qui (non ne hanno), cosi'
//    restano fuori anche le regole del tema scuro ([data-theme='dark']);
//  - le @media contano come attive; `background` e `background-color` concorrono fra
//    loro per specificita' e ordine; var() si risolve sui :root di tokens.css e global.css
//    (tema chiaro), coi valori di ripiego.

const fsModule = 'node:fs';
const { readFileSync } = await import(/* @vite-ignore */ fsModule);
const tokensCss: string = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

const regole: Regola[] = leggiRegole(globalCss);

// ─────────────────────────────────────────────── variabili del tema chiaro
const variabili = new Map<string, string>();
for (const css of [tokensCss, globalCss]) {
  const pulito = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of pulito.matchAll(/(?:^|[}\s;])\s*:root\s*\{([^{}]*)\}/g)) {
    for (const d of m[1].split(';')) {
      const i = d.indexOf(':');
      if (i > 0 && d.slice(0, i).trim().startsWith('--')) variabili.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
  }
}

function risolvi(v: string, giri = 0): string {
  if (giri > 20) throw new Error(`var() circolare: ${v}`);
  const m = /var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/.exec(v);
  if (!m) return v;
  const val = variabili.get(m[1]) ?? m[2];
  if (val === undefined) throw new Error(`variabile non definita nel tema chiaro: ${m[1]}`);
  return risolvi(v.replace(m[0], val.trim()), giri + 1);
}

const NOMI: Record<string, string> = { white: '#ffffff', black: '#000000' };
/** Colore in forma confrontabile: hex a 6 cifre minuscolo, rgba senza spazi. */
function normalizza(c: string | undefined): string | undefined {
  if (c === undefined) return undefined;
  let x = c.trim().toLowerCase();
  if (NOMI[x]) x = NOMI[x];
  const h3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(x);
  if (h3) x = `#${h3[1]}${h3[1]}${h3[2]}${h3[2]}${h3[3]}${h3[3]}`;
  x = x.replace(/\s+/g, '');
  const rgba = /^rgba?\(([^)]*)\)$/.exec(x);
  if (rgba) {
    const p = rgba[1].split(',').map((n) => String(Number(n)));
    x = p.length === 4 && p[3] !== '1' ? `rgba(${p.join(',')})` : `rgb(${p.slice(0, 3).join(',')})`;
  }
  if (x === 'rgb(255,255,255)') x = '#ffffff';
  return x;
}

/** Il colore di una dichiarazione `background` (shorthand) o `background-color`. */
function coloreDi(v: string): string {
  const r = risolvi(v).trim();
  // shorthand con piu' parti: il colore e' la parte che sembra un colore
  const parti = r.match(/rgba?\([^)]*\)|hsla?\([^)]*\)|color-mix\((?:[^()]|\([^()]*\))*\)|#[0-9a-f]{3,8}\b|\b[a-z]+\b/gi) ?? [r];
  const colore = parti.find((p) => /^(rgb|hsl|color-mix|#)/i.test(p) || /^(transparent|white|black|none)$/i.test(p));
  return colore ?? r;
}

// ─────────────────────────────────────────────── motore ridotto dei selettori
interface El {
  tag: string;
  classi: string[];
  /** posizione fra i fratelli, da 1 */
  indice: number;
  ultimo?: boolean;
  hover?: boolean;
}

class Dubbio extends Error {}

/** Divide sui combinatori fuori dalle parentesi. */
function passi(sel: string): { comp: string; comb: ' ' | '>' }[] {
  const out: { comp: string; comb: ' ' | '>' }[] = [];
  let buf = '';
  let prof = 0;
  let comb: ' ' | '>' = ' ';
  const chiudi = () => {
    if (buf.trim()) out.push({ comp: buf.trim(), comb });
    buf = '';
  };
  for (const ch of sel.trim()) {
    if (ch === '(') prof++;
    if (ch === ')') prof--;
    if (prof === 0 && (ch === ' ' || ch === '>' || ch === '+' || ch === '~')) {
      if (ch === '+' || ch === '~') throw new Dubbio(`combinatore ${ch}`);
      if (buf.trim()) {
        chiudi();
        comb = ' ';
      }
      if (ch === '>') comb = '>';
      continue;
    }
    buf += ch;
  }
  chiudi();
  // il combinatore di ogni passo e' quello che lo LEGA al precedente
  return out;
}

/** Combacia il composto con l'elemento? Restituisce la specificita' o null. */
function composto(c: string, el: El): number | null {
  let s = c;
  let spec = 0;
  let ok = true;
  const tag = /^(\*|[a-zA-Z][\w-]*)/.exec(s)?.[0];
  if (tag) {
    s = s.slice(tag.length);
    if (tag !== '*') {
      spec += 1;
      if (tag.toLowerCase() !== el.tag) ok = false;
    }
  }
  while (s.length) {
    let m: RegExpExecArray | null;
    if ((m = /^\.([\w-]+)/.exec(s))) {
      spec += 10;
      if (!el.classi.includes(m[1])) ok = false;
    } else if ((m = /^::?[\w-]+\((?:[^()]|\([^()]*\))*\)/.exec(s)) || (m = /^::?[\w-]+/.exec(s))) {
      const t = m[0];
      if (t.startsWith('::')) return null; // pseudo-elemento: non e' l'elemento
      const nome = /^:([\w-]+)/.exec(t)![1];
      const arg = /\((.*)\)$/.exec(t)?.[1]?.trim();
      const nth = (a: string) => {
        if (a === 'even' || a === '2n') return el.indice % 2 === 0;
        if (a === 'odd' || a === '2n+1') return el.indice % 2 === 1;
        throw new Dubbio(`:nth-child(${a})`);
      };
      const lista = (a: string) => a.split(',').map((x) => x.trim());
      switch (nome) {
        case 'hover': spec += 10; if (!el.hover) ok = false; break;
        case 'nth-child': spec += 10; if (!nth(arg!)) ok = false; break;
        case 'first-child': spec += 10; if (el.indice !== 1) ok = false; break;
        case 'last-child': spec += 10; if (!el.ultimo) ok = false; break;
        case 'focus': case 'focus-visible': case 'focus-within': case 'active':
        case 'checked': case 'disabled': case 'visited':
          spec += 10; ok = false; break;
        case 'not': {
          const r = lista(arg!).map((x) => composto(x, el));
          spec += Math.max(...lista(arg!).map((x) => specDi(x)));
          if (r.some((x) => x !== null)) ok = false;
          break;
        }
        case 'where': case 'is': {
          const r = lista(arg!).map((x) => composto(x, el));
          if (nome === 'is') spec += Math.max(...lista(arg!).map((x) => specDi(x)));
          if (r.every((x) => x === null)) ok = false;
          break;
        }
        default: throw new Dubbio(`pseudo-classe :${nome}`);
      }
    } else if ((m = /^\[[^\]]*\]/.exec(s)) || (m = /^#[\w-]+/.exec(s))) {
      spec += m[0].startsWith('#') ? 100 : 10;
      ok = false;
    } else {
      throw new Dubbio(`non so leggere "${s}"`);
    }
    s = s.slice(m[0].length);
  }
  return ok ? spec : null;
}

/** Specificita' di un composto, a prescindere dal combaciare. */
function specDi(c: string): number {
  let s = c;
  let spec = 0;
  if (/^[a-zA-Z]/.test(s)) spec += 1;
  s = s.replace(/^(\*|[a-zA-Z][\w-]*)/, '');
  // classi, attributi e id fuori dalle parentesi delle pseudo-classi
  const fuori = s.replace(/\((?:[^()]|\([^()]*\))*\)/g, '');
  spec += (fuori.match(/\.[\w-]+|\[[^\]]*\]/g) ?? []).length * 10;
  spec += (fuori.match(/#[\w-]+/g) ?? []).length * 100;
  const pseudo = s.match(/:(?!:)[\w-]+(\((?:[^()]|\([^()]*\))*\))?/g) ?? [];
  for (const p of pseudo) {
    if (/^:where/.test(p)) continue;
    if (/^:(not|is)\(/.test(p)) spec += Math.max(...(/\((.*)\)$/.exec(p)![1].split(',').map((x) => specDi(x.trim()))));
    else spec += 10;
  }
  return spec;
}

/** La regola colpisce l'ultimo elemento della catena? Specificita' o null. */
function colpisce(sel: string, catena: El[]): number | null {
  const ps = passi(sel);
  const prova = (k: number, j: number): boolean => {
    if (j < 0) return false;
    if (composto(ps[k].comp, catena[j]) === null) return false;
    if (k === 0) return true;
    if (ps[k].comb === '>') return prova(k - 1, j - 1);
    for (let a = j - 1; a >= 0; a--) if (prova(k - 1, a)) return true;
    return false;
  };
  if (!prova(ps.length - 1, catena.length - 1)) return null;
  return ps.reduce((s, p) => s + specDi(p.comp), 0);
}

const SFONDO = ['background', 'background-color'];

/** Lo sfondo dichiarato che vince sull'ultimo elemento della catena (normalizzato). */
function sfondo(catena: El[]): string | undefined {
  let vince: { v: string; peso: number; ordine: number } | undefined;
  for (const r of regole) {
    const decl = SFONDO.map((p, i) => ({ p, i, d: r.dichiarazioni.get(p) })).filter((x) => x.d);
    if (decl.length === 0) continue;
    let spec: number | null;
    try {
      spec = colpisce(r.selettore, catena);
    } catch (e) {
      if (e instanceof Dubbio) {
        // potrebbe colpire? Proviamo togliendo le parti illeggibili.
        const tollerante = r.selettore.replace(/:[\w-]+\((?:[^()]|\([^()]*\))*\)|:[\w-]+|\s*[+~]\s*/g, ' ').trim();
        let forse = false;
        try { forse = colpisce(tollerante, catena) !== null; } catch { forse = true; }
        if (forse) throw new Error(`regola che non so leggere e che potrebbe dare lo sfondo: ${r.selettore} (${e.message})`, { cause: e });
        continue;
      }
      throw e;
    }
    if (spec === null) continue;
    for (const { i, d } of decl) {
      const peso = (d!.importante ? 1e7 : 0) + spec;
      const ordine = r.ordine * 10 + i;
      if (!vince || peso > vince.peso || (peso === vince.peso && ordine > vince.ordine)) {
        vince = { v: d!.v, peso, ordine };
      }
    }
  }
  return vince ? normalizza(coloreDi(vince.v)) : undefined;
}

const TRASPARENTE = new Set([undefined, 'transparent', 'none', 'inherit', 'initial', 'unset', 'rgba(0,0,0,0)']);

interface Riga {
  /** posizione nel tbody, da 1 */
  n: number;
  classi?: string[];
  hover?: boolean;
  /** classi della cella */
  cella?: string[];
}

/** Quello che si vede in una cella (non la prima) della riga: lo sfondo della td o, se trasparente, della tr. */
function vistoInCella({ n, classi = ['riga-apribile'], hover = false, cella = [] }: Riga): string {
  const base: El[] = [
    { tag: 'div', classi: ['dash-cella'], indice: 1, hover },
    { tag: 'article', classi: ['dash-widget'], indice: 1, hover },
    { tag: 'div', classi: ['dash-widget-tabella'], indice: 3, hover },
    { tag: 'table', classi: [], indice: 1, ultimo: true, hover },
    { tag: 'tbody', classi: [], indice: 2, ultimo: true, hover },
    { tag: 'tr', classi, indice: n, ultimo: false, hover },
  ];
  const td: El = { tag: 'td', classi: cella, indice: 2, ultimo: false, hover };
  const sTd = sfondo([...base, td]);
  if (!TRASPARENTE.has(sTd)) return sTd!;
  const sTr = sfondo(base);
  if (!TRASPARENTE.has(sTr)) return sTr!;
  return 'bianco (nessuno sfondo)';
}

const BIANCO = new Set(['#ffffff', 'bianco (nessuno sfondo)']);
const AZZURRO_STRISCIA = '#dfe8ff';
const AZZURRO_LISTE = 'rgba(33,150,243,0.3)';
const DIFF_NUOVA = normalizza(coloreDi('var(--app-diff-new)'));
const DIFF_CAMBIATA = normalizza(coloreDi('var(--app-diff-changed)'));

// ─────────────────────────────────────────────────────────────── i test
describe('SXADV-6289.4a: righe a strisce come le liste', () => {
  for (const classi of [[], ['riga-apribile']]) {
    const nome = classi.length ? 'righe apribili' : 'righe non apribili';
    it(`${nome}: una riga si' e una no #DFE8FF, le altre bianche`, () => {
      const prima = vistoInCella({ n: 1, classi });
      const seconda = vistoInCella({ n: 2, classi });
      const terza = vistoInCella({ n: 3, classi });
      const quarta = vistoInCella({ n: 4, classi });
      expect([prima, seconda].filter((x) => x === AZZURRO_STRISCIA), `una delle due e' azzurra: ${prima} / ${seconda}`).toHaveLength(1);
      expect([prima, seconda].filter((x) => BIANCO.has(x)), `l'altra e' bianca: ${prima} / ${seconda}`).toHaveLength(1);
      expect(terza, 'la striscia si ripete: la terza come la prima').toBe(prima);
      expect(quarta, 'la quarta come la seconda').toBe(seconda);
    });
  }
});

describe('SXADV-6289.4b: passaggio del mouse = azzurro delle liste', () => {
  it.each([1, 2])('riga apribile n. %i sotto il mouse: rgba(33,150,243,0.3)', (n) => {
    expect(vistoInCella({ n, hover: true })).toBe(AZZURRO_LISTE);
  });
});

describe('SXADV-6289.4b: le evidenze delle variazioni vincono sulla striscia', () => {
  it('i colori delle variazioni sono definiti nel tema chiaro', () => {
    expect(DIFF_NUOVA).toBeTruthy();
    expect(DIFF_CAMBIATA).toBeTruthy();
  });

  it.each([1, 2])('riga nuova n. %i: il colore della riga nuova, non la striscia', (n) => {
    expect(vistoInCella({ n, classi: ['riga-nuova', 'riga-apribile'] })).toBe(DIFF_NUOVA);
  });

  it.each([1, 2])('cella cambiata nella riga n. %i: il colore della cella cambiata', (n) => {
    expect(vistoInCella({ n, cella: ['cella-cambiata'] })).toBe(DIFF_CAMBIATA);
  });

  // Decisione della prova, motivata in testa: la riga nuova resta riconoscibile sotto il mouse.
  it.each([1, 2])('riga nuova n. %i sotto il mouse: resta il colore della riga nuova', (n) => {
    expect(vistoInCella({ n, classi: ['riga-nuova', 'riga-apribile'], hover: true })).toBe(DIFF_NUOVA);
  });
});

describe('SXADV-6289.4b ritorno: la riga scelta (classe riga-scelta) ha l\'azzurro delle liste', () => {
  it.each([1, 2])('riga scelta n. %i: rgba(33,150,243,0.3), qualunque sia la striscia', (n) => {
    expect(vistoInCella({ n, classi: ['riga-apribile', 'riga-scelta'] })).toBe(AZZURRO_LISTE);
  });

  it.each([1, 2])('riga scelta n. %i sotto il mouse: lo stesso azzurro', (n) => {
    expect(vistoInCella({ n, classi: ['riga-apribile', 'riga-scelta'], hover: true })).toBe(AZZURRO_LISTE);
  });
});

// Controllo del motore: le regole di oggi si leggono come le leggerebbe il browser.
describe('controllo del motore ridotto', () => {
  it(':where non pesa, :not e :hover si', () => {
    expect(specDi('tr:where(:nth-child(even))')).toBe(1);
    expect(specDi('tr.riga-apribile:not(.riga-nuova):hover')).toBe(31);
  });
  it('una riga pari colpisce :nth-child(even), una dispari no', () => {
    const tr = (indice: number): El => ({ tag: 'tr', classi: [], indice });
    expect(composto('tr:where(:nth-child(even))', tr(2))).not.toBeNull();
    expect(composto('tr:where(:nth-child(even))', tr(1))).toBeNull();
  });
});
