// SUPPORTO AI TEST (non e' codice dell'app; nato per SXADV-6326). Una cascata CSS
// ridotta: dice quale valore DICHIARATO vince su un elemento dati classi, style in
// linea e catena degli antenati. Non calcola layout. Limiti dichiarati:
//  - selettori leggibili: composti di tag o `*` e classi, combinatori discendente
//    (spazio) e figlio (`>`); `+` e `~` non sono supportati;
//  - specificita' per conteggio (classi 10, tag 1), a parita' vince l'ultima;
//    `!important` vince sul normale, in linea compreso; le @media contano come attive;
//  - una regola che NON so leggere (pseudo-classi, attributi, id, `+`, `~`) e che,
//    ignorando le parti illeggibili, potrebbe colpire l'elemento, rende "dubbia" ogni
//    proprieta' che dichiara: `valore()` su una proprieta' dubbia LANCIA un errore,
//    invece di rispondere in silenzio. Gli pseudo-elementi (::before...) non colpiscono
//    l'elemento e si ignorano;
//  - shorthand espanse in longhand: flex, overflow, flex-flow.

// Non `./global.css?raw`: vitest svuota ogni .css. Si legge dal disco.
const fsModule = 'node:fs';
const { readFileSync } = await import(/* @vite-ignore */ fsModule);
export const globalCss: string = readFileSync(new URL('./global.css', import.meta.url), 'utf8');

interface Dichiarazione {
  v: string;
  importante: boolean;
}

export interface Regola {
  selettore: string;
  dichiarazioni: Map<string, Dichiarazione>;
  ordine: number;
}

/** Shorthand -> longhand, per le proprieta' che servono ai test. */
function espandi(prop: string, v: string): [string, string][] {
  if (prop === 'overflow') {
    const p = v.split(/\s+/);
    return [['overflow', v], ['overflow-x', p[0]], ['overflow-y', p[1] ?? p[0]]];
  }
  if (prop === 'flex') {
    if (v === 'none') return [['flex', v], ['flex-grow', '0'], ['flex-shrink', '0'], ['flex-basis', 'auto']];
    if (v === 'auto') return [['flex', v], ['flex-grow', '1'], ['flex-shrink', '1'], ['flex-basis', 'auto']];
    if (v === 'initial') return [['flex', v], ['flex-grow', '0'], ['flex-shrink', '1'], ['flex-basis', 'auto']];
    const p = v.split(/\s+/);
    const num = (x?: string) => x !== undefined && /^[\d.]+$/.test(x);
    const grow = num(p[0]) ? p[0] : '1';
    const shrink = num(p[0]) && num(p[1]) ? p[1] : '1';
    const basis = num(p[0]) ? ((num(p[1]) ? p[2] : p[1]) ?? '0%') : p[0];
    return [['flex', v], ['flex-grow', grow], ['flex-shrink', shrink], ['flex-basis', basis]];
  }
  if (prop === 'flex-flow') {
    const p = v.split(/\s+/);
    const out: [string, string][] = [['flex-flow', v]];
    const dir = p.find((x) => /^(row|column)/.test(x));
    const wrap = p.find((x) => /wrap/.test(x));
    if (dir) out.push(['flex-direction', dir]);
    if (wrap) out.push(['flex-wrap', wrap]);
    return out;
  }
  return [[prop, v]];
}

export function leggiRegole(css: string): Regola[] {
  const senzaCommenti = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const regole: Regola[] = [];
  let ordine = 0;
  for (const m of senzaCommenti.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const dichiarazioni = new Map<string, Dichiarazione>();
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i <= 0) continue;
      const grezzo = d.slice(i + 1).trim();
      const importante = /!\s*important\s*$/i.test(grezzo);
      const v = grezzo.replace(/!\s*important\s*$/i, '').trim();
      for (const [p, x] of espandi(d.slice(0, i).trim().toLowerCase(), v)) dichiarazioni.set(p, { v: x, importante });
    }
    for (const s of m[1].split(',')) {
      const selettore = s.trim().replace(/\s*>\s*/g, ' > ').replace(/\s+/g, ' ');
      // @-regole e passi di @keyframes (0%, from, to) non sono selettori di elementi.
      if (selettore === '' || selettore.startsWith('@') || /^([\d.]+%|from|to)$/.test(selettore)) continue;
      regole.push({ selettore, dichiarazioni, ordine: ordine++ });
    }
  }
  return regole;
}

export const regoleGlobali = leggiRegole(globalCss);

/** Un elemento come lo vede la cascata: tag, classi, style in linea (chiavi React). */
export interface Nodo {
  tag?: string;
  classi: string[];
  style?: Record<string, unknown>;
}

interface Composto {
  tag?: string; // undefined = qualunque (anche `*`)
  classi: string[];
}
interface Passo {
  composto: Composto;
  combinatore: ' ' | '>' | null; // legame col passo successivo (verso sinistra)
}

/**
 * Selettore -> passi da destra a sinistra. `null` se illeggibile; con `tollerante`
 * le parti illeggibili (pseudo-classi, attributi, id, fratelli) si danno per soddisfatte.
 */
function analizza(selettore: string, tollerante: boolean): Passo[] | null {
  if (/::/.test(selettore)) return null; // pseudo-elemento: non e' l'elemento
  let s = selettore;
  if (tollerante) {
    s = s.replace(/:not\([^)]*\)|:[\w-]+\([^)]*\)|:[\w-]+|\[[^\]]*\]|#[\w-]+/g, '');
    s = s.replace(/\s*[+~]\s*/g, ' ');
  }
  const composti: { c: Composto; comb: ' ' | '>' }[] = [];
  let comb: ' ' | '>' = ' ';
  for (const t of s.trim().split(/\s+/).filter(Boolean)) {
    if (t === '>') { comb = '>'; continue; }
    if (t === '+' || t === '~') return null;
    const tag = t.match(/^(\*|[a-zA-Z][\w-]*)/)?.[0];
    const resto = t.replace(/^(\*|[a-zA-Z][\w-]*)/, '');
    const classi = [...resto.matchAll(/\.([\w-]+)/g)].map((x) => x[1]);
    if (resto.replace(/\.[\w-]+/g, '') !== '' && !tollerante) return null;
    if (!tag && classi.length === 0 && !tollerante) return null;
    composti.push({ c: { tag: tag === '*' ? undefined : tag, classi }, comb });
    comb = ' ';
  }
  if (composti.length === 0) return null;
  const passi: Passo[] = [];
  for (let k = composti.length - 1; k >= 0; k--) {
    passi.push({ composto: composti[k].c, combinatore: k > 0 ? composti[k].comb : null });
  }
  return passi;
}

function combacia(c: Composto, n: Nodo): boolean {
  if (c.tag && c.tag !== n.tag) return false;
  return c.classi.every((k) => n.classi.includes(k));
}

/** I passi [k..] combaciano con catena[j] e i suoi antenati? */
function combaciaDa(passi: Passo[], k: number, catena: Nodo[], j: number): boolean {
  if (j < 0 || !combacia(passi[k].composto, catena[j])) return false;
  if (k === passi.length - 1) return true;
  if (passi[k].combinatore === '>') return combaciaDa(passi, k + 1, catena, j - 1);
  for (let a = j - 1; a >= 0; a--) if (combaciaDa(passi, k + 1, catena, a)) return true;
  return false;
}

const specificita = (passi: Passo[]) => passi.reduce((s, p) => s + p.composto.classi.length * 10 + (p.composto.tag ? 1 : 0), 0);

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());

export class Stile extends Map<string, string> {
  /** proprieta' -> selettori illeggibili che potrebbero dichiararla su questo elemento */
  dubbi = new Map<string, string[]>();
}

/** Le dichiarazioni (kebab-case, longhand comprese) che vincono sull'ultimo nodo della catena. */
export function stileVincente(catena: Nodo[], regole: Regola[] = regoleGlobali): Stile {
  type V = { v: string; peso: number; ordine: number };
  const vincenti = new Map<string, V>();
  const out = new Stile();
  // !important (1e7) > in linea (1e6) > specificita'; a parita' l'ultima.
  const proponi = (p: string, d: Dichiarazione, base: number, ordine: number) => {
    const peso = (d.importante ? 1e7 : 0) + base;
    const prima = vincenti.get(p);
    if (!prima || peso > prima.peso || (peso === prima.peso && ordine > prima.ordine)) vincenti.set(p, { v: d.v, peso, ordine });
  };
  for (const r of regole) {
    const passi = analizza(r.selettore, false);
    if (passi) {
      if (combaciaDa(passi, 0, catena, catena.length - 1)) {
        for (const [p, d] of r.dichiarazioni) proponi(p, d, specificita(passi), r.ordine);
      }
      continue;
    }
    const forse = analizza(r.selettore, true);
    if (forse && combaciaDa(forse, 0, catena, catena.length - 1)) {
      for (const p of r.dichiarazioni.keys()) out.dubbi.set(p, [...(out.dubbi.get(p) ?? []), r.selettore]);
    }
  }
  const inLinea = catena[catena.length - 1].style ?? {};
  const senzaUnita = ['flex', 'flexGrow', 'flexShrink', 'zIndex', 'opacity', 'lineHeight', 'order'];
  for (const [k, v] of Object.entries(inLinea)) {
    if (v === undefined || v === null || v === '') continue;
    const s = typeof v === 'number' && v !== 0 && !senzaUnita.includes(k) ? `${v}px` : String(v);
    for (const [p, x] of espandi(kebab(k), s)) proponi(p, { v: x, importante: false }, 1e6, Infinity);
  }
  for (const [p, x] of vincenti) out.set(p, x.v);
  return out;
}

const fonti: Record<string, string[]> = {
  'overflow-y': ['overflow'],
  'overflow-x': ['overflow'],
  'flex-grow': ['flex'],
  'flex-shrink': ['flex'],
  'flex-basis': ['flex'],
  'flex-direction': ['flex-flow'],
};

/** Il valore vincente di una proprieta'. Lancia se una regola illeggibile potrebbe deciderlo. */
export function valore(stile: Map<string, string>, prop: string): string | undefined {
  if (stile instanceof Stile) {
    const dubbi = [prop, ...(fonti[prop] ?? [])].flatMap((p) => stile.dubbi.get(p) ?? []);
    if (dubbi.length) {
      throw new Error(`cascataCss: "${prop}" potrebbe venire da regole che non so leggere: ${dubbi.join(' | ')}`);
    }
  }
  return stile.get(prop);
}
