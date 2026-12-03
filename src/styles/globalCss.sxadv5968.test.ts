import { describe, it, expect } from 'vitest';

// SXADV-5968 - nelle griglie AG Grid con colonne bloccate, sotto le colonne bloccate
// compare nella barra orizzontale un elemento «<   >»: e' la striscia
// `.ag-horizontal-left-spacer` (e, a destra, `.ag-horizontal-right-spacer`). Il foglio
// di AG Grid (ag-grid.css, lo stesso che la Theming API inietta a runtime) le da'
// `overflow-x: scroll` e lo toglie solo con `.ag-scroller-corner`: su Windows con barre
// classiche ne esce una barra vuota con le frecce, che non scorre niente.
//
// L'app la oscura dal proprio global.css: la striscia resta (tiene allineate le colonne
// bloccate) ma senza barra propria; la barra vera, `.ag-body-horizontal-scroll-viewport`,
// resta di AG Grid. Questi test leggono il foglio: dicono cosa dichiara, non come appare.

// Non `./global.css?raw`: vitest svuota ogni .css, query comprese. Si legge dal disco; il
// nome del modulo sta in una variabile perche' il tsconfig dell'app non ha i tipi di Node.
const fsModule = 'node:fs';
const { readFileSync } = await import(/* @vite-ignore */ fsModule);
const globalCss: string = readFileSync(new URL('./global.css', import.meta.url), 'utf8');

interface Rule {
  selector: string;
  decls: Map<string, string>;
}

function parseRules(css: string): Rule[] {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  for (const m of noComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = new Map<string, string>();
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i > 0) decls.set(d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).trim());
    }
    for (const selector of splitTopLevel(m[1], ',')) {
      rules.push({ selector: selector.trim().replace(/\s+/g, ' '), decls });
    }
  }
  return rules;
}

/** Divide sulle virgole fuori dalle parentesi (`:is(.a, .b)` resta intero). */
function splitTopLevel(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

type Spec = [number, number, number];

function cmpSpec(a: Spec, b: Spec): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/**
 * Specificita' (id, classi/attributi/pseudo-classi, elementi/pseudo-elementi).
 * :where() vale zero; :is()/:not()/:has() valgono il loro argomento piu' specifico.
 */
function specificity(selector: string): Spec {
  let s = selector;
  const spec: Spec = [0, 0, 0];
  // Pseudo-classi funzionali, dall'interno verso l'esterno.
  const fn = /:(where|is|not|has|matches)\(([^()]*)\)/;
  let m: RegExpExecArray | null;
  while ((m = fn.exec(s))) {
    if (m[1] !== 'where') {
      const best = splitTopLevel(m[2], ',')
        .map((a) => specificity(a.trim()))
        .reduce<Spec>((x, y) => (cmpSpec(x, y) >= 0 ? x : y), [0, 0, 0]);
      spec[0] += best[0];
      spec[1] += best[1];
      spec[2] += best[2];
    }
    s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length);
  }
  s = s.replace(/\[[^\]]*\]/g, () => {
    spec[1]++;
    return ' ';
  });
  s = s.replace(/::[\w-]+(\([^)]*\))?/g, () => {
    spec[2]++;
    return ' ';
  });
  spec[0] += (s.match(/#[\w-]+/g) ?? []).length;
  spec[1] += (s.match(/\.[\w-]+|:[\w-]+(\([^)]*\))?/g) ?? []).length;
  const stripped = s.replace(/#[\w-]+|\.[\w-]+|:[\w-]+(\([^)]*\))?/g, ' ');
  spec[2] += (stripped.match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
  return spec;
}

/** L'ultimo componente composto del selettore: l'elemento che la regola colpisce. */
function subject(selector: string): string {
  const noParens = selector.replace(/\([^()]*\)/g, (p) => p.replace(/[\s>+~]/g, '_'));
  const parts = noParens.split(/\s*[\s>+~]\s*/).filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

/** La regola colpisce la striscia stessa (non un suo figlio, non un suo pseudo-elemento). */
function targetsSpacerItself(selector: string, cls: string): boolean {
  const subj = subject(selector);
  return new RegExp(`\\.${cls}(?![\\w-])`).test(subj) && !subj.includes('::');
}

const SPACERS = ['ag-horizontal-left-spacer', 'ag-horizontal-right-spacer'] as const;

/**
 * Toglie i blocchi @media/@supports (con il loro contenuto): una regola dell'app che
 * vale solo sotto una condizione non conta come la regola che vince sempre.
 */
function stripConditionalBlocks(css: string): string {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let out = '';
  let i = 0;
  const re = /@(media|supports)\b[^{]*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(noComments))) {
    out += noComments.slice(i, m.index);
    let depth = 1;
    let j = m.index + m[0].length;
    while (j < noComments.length && depth > 0) {
      if (noComments[j] === '{') depth++;
      else if (noComments[j] === '}') depth--;
      j++;
    }
    i = j;
    re.lastIndex = j;
  }
  return out + noComments.slice(i);
}

// La regola di AG Grid da battere si ricava dal suo foglio (lo stesso CSS che la Theming
// API inietta), non si scrive a mano: la piu' specifica che mette overflow-x: scroll sulla
// striscia, escluse quelle con .ag-scroller-corner (che la spengono). Se un aggiornamento
// di AG Grid la rendesse piu' specifica, la correzione dell'app deve tenere il passo.
const agGridCss: string = readFileSync(
  new URL('../../node_modules/ag-grid-community/styles/ag-grid.css', import.meta.url),
  'utf8',
);
const agRules = parseRules(agGridCss);

function setsScroll(r: Rule): boolean {
  const ox = r.decls.get('overflow-x');
  const o = r.decls.get('overflow');
  return (
    (ox !== undefined && bare(ox) === 'scroll') ||
    (o !== undefined && bare(o).split(/\s+/)[0] === 'scroll')
  );
}

function agScrollRules(cls: string): Rule[] {
  return agRules.filter(
    (r) =>
      targetsSpacerItself(r.selector, cls) &&
      !r.selector.includes('.ag-scroller-corner') &&
      setsScroll(r),
  );
}

function agSpacerSpec(cls: string): Spec {
  return agScrollRules(cls)
    .map((r) => specificity(r.selector))
    .reduce<Spec>((x, y) => (cmpSpec(x, y) >= 0 ? x : y), [0, 0, 0]);
}

/** Qualche regola di AG Grid su questa striscia dichiara lo scroll con !important. */
function agScrollImportant(cls: string): boolean {
  return agScrollRules(cls).some((r) =>
    ['overflow-x', 'overflow'].some((p) => r.decls.has(p) && isImportant(r.decls.get(p) as string)),
  );
}

const rules = parseRules(globalCss);
/** Le regole dell'app che valgono sempre, fuori da @media/@supports. */
const unconditionalRules = parseRules(stripConditionalBlocks(globalCss));

function spacerRules(cls: string): Rule[] {
  return rules.filter((r) => targetsSpacerItself(r.selector, cls));
}

function isImportant(v: string): boolean {
  return /!\s*important\s*$/i.test(v);
}

function bare(v: string): string {
  return v.replace(/!\s*important\s*$/i, '').trim().toLowerCase();
}

/** La dichiarazione toglie la barra orizzontale della striscia. */
function hidingDecls(r: Rule): string[] {
  const out: string[] = [];
  const ox = r.decls.get('overflow-x');
  if (ox !== undefined && ['hidden', 'clip'].includes(bare(ox))) out.push(ox);
  const o = r.decls.get('overflow');
  // `overflow: hidden` oppure `overflow: hidden auto` (il primo valore e' l'asse x).
  if (o !== undefined && ['hidden', 'clip'].includes(bare(o).split(/\s+/)[0])) out.push(o);
  const sw = r.decls.get('scrollbar-width');
  if (sw !== undefined && bare(sw) === 'none') out.push(sw);
  return out;
}

/** La regola toglie la barra e vince sulla regola di AG Grid qualunque sia l'ordine. */
function hidesAndWins(r: Rule, cls: string): boolean {
  const decls = hidingDecls(r);
  if (decls.length === 0) return false;
  const moreSpecific = cmpSpec(specificity(r.selector), agSpacerSpec(cls)) > 0;
  const important = decls.some(isImportant);
  // Contro un !important di AG Grid serve !important E specificita' maggiore.
  if (agScrollImportant(cls)) return important && moreSpecific;
  return important || moreSpecific;
}

describe('SXADV-5968: le strisce sotto le colonne bloccate non hanno barra propria', () => {
  for (const cls of SPACERS) {
    it(`esiste una regola che toglie la barra orizzontale a .${cls}`, () => {
      const hiding = spacerRules(cls).filter((r) => hidingDecls(r).length > 0);
      expect(
        hiding.map((r) => r.selector),
        `nessuna regola di global.css mette overflow-x: hidden (o equivalente) su .${cls}`,
      ).not.toEqual([]);
    });

    it(`la regola su .${cls} vince su quella di AG Grid anche se iniettata dopo`, () => {
      // La specificita' da battere e' quella della regola di AG Grid ricavata dal suo
      // foglio. L'ordine di iniezione della Theming API rispetto a global.css non e'
      // garantito: serve specificita' strettamente maggiore oppure !important. Contano
      // solo le regole fuori da @media/@supports, che valgono sempre.
      const hiding = unconditionalRules.filter(
        (r) => targetsSpacerItself(r.selector, cls) && hidingDecls(r).length > 0,
      );
      expect(hiding.length, `nessuna regola incondizionata che nasconda la barra di .${cls}`).toBeGreaterThan(0);
      const winners = hiding.filter((r) => hidesAndWins(r, cls));
      expect(
        winners.map((r) => r.selector),
        `regole trovate ma nessuna batte AG Grid (${agSpacerSpec(cls).join(',')}${
          agScrollImportant(cls) ? ' !important' : ''
        }): ${hiding
          .map((r) => `${r.selector} (${specificity(r.selector).join(',')})`)
          .join('; ')}`,
      ).not.toEqual([]);
    });

    it(`la regola non cambia l'ingombro di .${cls} (altezza, larghezza, display)`, () => {
      // La striscia occupa lo spazio che tiene allineate le colonne bloccate: si toglie
      // solo la barra. visibility non conta, display:none si'.
      const layoutProps = ['height', 'width', 'min-width', 'max-width', 'min-height', 'max-height', 'display', 'flex', 'flex-basis'];
      for (const r of spacerRules(cls)) {
        for (const p of layoutProps) {
          expect(r.decls.has(p), `${r.selector} dichiara ${p}: ${r.decls.get(p)}`).toBe(false);
        }
      }
    });
  }
});

describe('SXADV-5968: la barra orizzontale vera resta di AG Grid', () => {
  it('nessuna regola tocca l\'overflow di .ag-body-horizontal-scroll-viewport o .ag-body-horizontal-scroll', () => {
    const overflowProps = ['overflow', 'overflow-x', 'overflow-y', 'scrollbar-width', 'scrollbar-gutter'];
    const offending = rules.filter((r) => {
      const subj = subject(r.selector);
      const hitsReal = /\.ag-body-horizontal-scroll(-viewport)?(?![\w-])/.test(subj);
      if (!hitsReal) return false;
      // Anche i suoi pseudo-elementi (::-webkit-scrollbar) sono la barra vera.
      if (subj.includes('::')) return true;
      return overflowProps.some((p) => r.decls.has(p));
    });
    expect(offending.map((r) => r.selector)).toEqual([]);
  });

  it('la regola delle strisce non colpisce anche la barra vera (selettore troppo largo)', () => {
    // Un selettore come `.ag-root-wrapper [class*="horizontal"]` o `.ag-body-horizontal-scroll *`
    // prenderebbe anche il viewport della barra vera.
    const broad = rules.filter(
      (r) =>
        hidingDecls(r).length > 0 &&
        (/\[class[*^~|]?=["']?[^\]]*(horizontal|scroll)/.test(r.selector) ||
          /\.ag-body-horizontal-scroll[\w-]*\s*[>\s]\s*\*/.test(r.selector)),
    );
    expect(broad.map((r) => r.selector)).toEqual([]);
  });
});

// Controllo del metodo: il calcolo della specificita' deve dare i valori attesi,
// altrimenti i test sopra passerebbero o cadrebbero per il motivo sbagliato.
describe('SXADV-5968: calcolo della specificita\' usato dai test', () => {
  it.each<[string, Spec]>([
    ['.ag-horizontal-left-spacer', [0, 1, 0]],
    ['.ag-root-wrapper .ag-horizontal-left-spacer', [0, 2, 0]],
    ['.ag-horizontal-left-spacer.ag-horizontal-left-spacer', [0, 2, 0]],
    [':where(.ag-root-wrapper) .ag-horizontal-left-spacer', [0, 1, 0]],
    [':is(.a, #b) .x', [1, 1, 0]],
    ['div.ag-horizontal-left-spacer', [0, 1, 1]],
    ['.ag-horizontal-left-spacer::-webkit-scrollbar', [0, 1, 1]],
  ])('%s -> %j', (sel, expected) => {
    expect(specificity(sel)).toEqual(expected);
  });

  it.each(SPACERS)('nel foglio di AG Grid si trova la regola che da\' lo scroll a .%s', (cls) => {
    // Senza, la specificita' da battere varrebbe 0,0,0 e il confronto passerebbe a vuoto.
    expect(agScrollRules(cls).length).toBeGreaterThan(0);
    expect(cmpSpec(agSpacerSpec(cls), [0, 1, 0])).toBeGreaterThanOrEqual(0);
  });

  it('una regola dentro @media non conta come regola incondizionata', () => {
    const css = '.a{x:1}\n@media (min-width: 1px) { .b .c{overflow-x:hidden} }\n.d{y:2}';
    expect(parseRules(stripConditionalBlocks(css)).map((r) => r.selector)).toEqual(['.a', '.d']);
  });

  it('il soggetto di una regola su un figlio non e\' la striscia', () => {
    expect(targetsSpacerItself('.ag-horizontal-left-spacer > div', 'ag-horizontal-left-spacer')).toBe(false);
    expect(targetsSpacerItself('.ag-horizontal-left-spacer::-webkit-scrollbar', 'ag-horizontal-left-spacer')).toBe(false);
    expect(targetsSpacerItself('.ag-theme-x .ag-horizontal-left-spacer', 'ag-horizontal-left-spacer')).toBe(true);
    expect(targetsSpacerItself('.ag-horizontal-left-spacer-x', 'ag-horizontal-left-spacer')).toBe(false);
  });
});
