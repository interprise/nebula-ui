import { describe, it, expect } from 'vitest';
import type { UICell, UIControl, UIRow, UITree } from '../types/ui';
import { extractFormValues, applyPendingValues } from './pendingEdits';
import { negationFieldName } from '../controls/helpers';

// SXADV-6321 — Estrazioni Dati: "Nuovo" nella scheda Elementi inclusi crea il
// rigo 16; il Post successivo rimanda `listaItem` (MultiSelect) con le 15
// chiavi della risposta precedente e il server, che in DETTAGLIO applica la
// MultiSelect a ogni Post (MultiSelectUIControl.postData, ramo non-QUERY:
// sostituisce la collezione con le chiavi spedite), cancella il rigo 16.
//
// Contratto (legacy + CORE): in una pagina di dettaglio una MultiSelect NON
// toccata non parte. Per CORE un parametro ASSENTE = "nessun valore", non tocca
// niente. In RICERCA invece il valore va rimandato con ExecuteQuery
// (SXADV-5465/5983).
//
// Chi prova non e' chi implementa: queste prove esprimono il CONTRATTO, non il
// codice che lo realizza. pageType: 0=QUERY, 1=LIST, 2=DETAIL.

// ─────────────────────────────────────────────────────────── costruttori
const VS = 'S1-0';
const IN = 'S1-1';
const w = (n: string, vs = VS) => `${n}.${vs}`;

const SERVER_ITEMS = [
  { value: '1', text: 'Uno' },
  { value: '2', text: 'Due' },
  { value: '3', text: 'Tre' },
];

function ctl(name: string, extra: Partial<UIControl> = {}, vs = VS): UIControl {
  return { type: 'text', name: w(name, vs), id: name, editable: true, ...extra } as UIControl;
}

/** MultiSelect come la manda il server: chiavi separate da virgola + pastiglie. */
function ms(name: string, extra: Partial<UIControl> = {}, vs = VS): UIControl {
  return ctl(name, {
    type: 'multiselect',
    controlName: name,
    value: '1,2,3',
    selectedItems: SERVER_ITEMS,
    ...extra,
  } as Partial<UIControl>, vs);
}

function row(id: string, ...controls: UIControl[]): UIRow {
  return {
    id,
    cells: controls.flatMap((c) => [
      { elementType: 0, prompt: `${c.id}:` },
      { elementType: 1, control: c },
    ]),
  } as UIRow;
}

function rowOf(id: string, ...cells: UICell[]): UIRow {
  return { id, cells } as UIRow;
}

/** Cella contenitore senza controllo (content="this"): solo righe. */
function box(rows: UIRow[]): UICell {
  return { elementType: 2, rows } as UICell;
}

/** Vista incorporata/di dettaglio con le righe in `control.rows`. */
function withRows(type: string, id: string, rows: UIRow[]): UIControl {
  return { type, id, editable: false, rows } as unknown as UIControl;
}

function tab(id: string, rows: UIRow[]): UIControl {
  return { type: 'tab', id, editable: false, contentRows: rows } as UIControl;
}

function detail(...rows: UIRow[]): UITree {
  return { rows, pageType: 2, viewName: 'estrazioneDatiDetail', path: VS } as UITree;
}

function query(...rows: UIRow[]): UITree {
  return { rows, pageType: 0, viewName: 'estrazioneDatiQuery', path: VS } as UITree;
}

function allControls(ui: UITree): UIControl[] {
  const out: UIControl[] = [];
  const walk = (rows: UIRow[] | undefined) => {
    for (const r of rows ?? []) {
      for (const c of r.cells) {
        if (c.control) {
          out.push(c.control);
          walk(c.control.contentRows);
          if (Array.isArray(c.control.rows)) walk(c.control.rows as unknown as UIRow[]);
        }
        walk(c.rows);
      }
    }
  };
  walk(ui.rows);
  return out;
}

function find(ui: UITree, name: string): UIControl {
  const c = allControls(ui).find((x) => (x.name || x.id) === name);
  if (!c) throw new Error(`controllo ${name} non trovato`);
  return c;
}

const LISTA = w('listaItem');

// ═══════════════════════════════════════ 1. dettaglio: MultiSelect non parte
describe('SXADV-6321.1: in dettaglio una MultiSelect non toccata non entra nei formValues', () => {
  it('al primo livello: la chiave della MultiSelect e\' assente', () => {
    const ui = detail(row('r0', ms('listaItem')));
    expect(extractFormValues(ui)).not.toHaveProperty(LISTA);
  });

  it('accanto agli altri campi: questi restano, solo la MultiSelect manca', () => {
    const ui = detail(row('r0',
      ctl('descrizione', { value: 'Estrazione clienti' }),
      ms('listaItem'),
      ctl('attiva', { type: 'checkbox', value: true }),
    ));
    expect(extractFormValues(ui)).toEqual({
      [w('descrizione')]: 'Estrazione clienti',
      [w('attiva')]: 'true',
    });
  });

  it('il caso del ticket: 15 chiavi del server non ripartono col Post dopo "Nuovo"', () => {
    const quindici = Array.from({ length: 15 }, (_, i) => String(i + 1)).join(',');
    const ui = detail(row('r0', ms('listaItem', { value: quindici, selectedItems: [] } as Partial<UIControl>)));
    expect(extractFormValues(ui)[LISTA]).toBeUndefined();
  });

  it('valore vuoto del server: assente anche lui (non un "" che svuoterebbe la collezione)', () => {
    const ui = detail(row('r0', ms('listaItem', { value: '', selectedItems: [] } as Partial<UIControl>)));
    expect(extractFormValues(ui)).not.toHaveProperty(LISTA);
  });

  it('valore null del server: assente', () => {
    const ui = detail(row('r0', ms('listaItem', { value: null } as Partial<UIControl>)));
    expect(extractFormValues(ui)).not.toHaveProperty(LISTA);
  });

  it('controllo con solo id (niente name): assente anche sotto l\'id', () => {
    const c = { type: 'multiselect', id: 'soloId', editable: true, value: '1,2', selectedItems: SERVER_ITEMS } as unknown as UIControl;
    const ui = detail(row('r0', c));
    expect(extractFormValues(ui)).not.toHaveProperty('soloId');
    expect(extractFormValues(ui)).toEqual({});
  });

  it('non manda nemmeno "$$DUMMY" ne\' altri segnaposto sotto quel nome', () => {
    const ui = detail(row('r0', ms('listaItem')));
    const fv = extractFormValues(ui);
    expect(Object.keys(fv).filter((k) => k.startsWith('listaItem'))).toEqual([]);
  });

  it('MultiSelect non modificabile: assente (come ogni controllo in sola lettura)', () => {
    const ui = detail(row('r0', ms('listaItem', { editable: false })));
    expect(extractFormValues(ui)).toEqual({});
  });
});

// ═══════════════════════════ 2. dettaglio: dentro viste incorporate e tab
describe('SXADV-6321.2: in dettaglio, MultiSelect dentro viste incorporate e tab', () => {
  it('dentro un tab (contentRows)', () => {
    const ui = detail(row('r0', tab('tabs', [row('t0', ms('listaItem', {}, IN), ctl('note', { value: 'n' }, IN))])));
    const fv = extractFormValues(ui);
    expect(fv).not.toHaveProperty(w('listaItem', IN));
    expect(fv).toEqual({ [w('note', IN)]: 'n' });
  });

  it('dentro una embeddedView con contentRows', () => {
    const emb = { type: 'embeddedView', id: 'emb', editable: false, contentRows: [row('e0', ms('listaItem', {}, IN))] } as UIControl;
    expect(extractFormValues(detail(row('r0', emb)))).not.toHaveProperty(w('listaItem', IN));
  });

  it('dentro una detailView con le righe in control.rows', () => {
    const dv = withRows('detailView', 'dv', [row('d0', ms('listaItem', {}, IN), ctl('codice', { value: 'C1' }, IN))]);
    const fv = extractFormValues(detail(row('r0', dv)));
    expect(fv).not.toHaveProperty(w('listaItem', IN));
    expect(fv).toEqual({ [w('codice', IN)]: 'C1' });
  });

  it('dentro una embeddedView con le righe in control.rows', () => {
    const ev = withRows('embeddedView', 'ev', [row('d0', ms('listaItem', {}, IN))]);
    expect(extractFormValues(detail(row('r0', ev)))).not.toHaveProperty(w('listaItem', IN));
  });

  it('dentro una cella contenitore (content="this", cell.rows)', () => {
    const ui = detail(rowOf('r0', box([row('b0', ms('listaItem'), ctl('descr', { value: 'd' }))])));
    const fv = extractFormValues(ui);
    expect(fv).not.toHaveProperty(LISTA);
    expect(fv).toEqual({ [w('descr')]: 'd' });
  });

  it('annidata: tab -> vista incorporata -> MultiSelect', () => {
    const ev = { type: 'embeddedView', id: 'ev', editable: false, contentRows: [row('c', ms('listaItem', {}, IN))] } as UIControl;
    const ui = detail(row('r0', tab('tabs', [row('t0', ev)])));
    expect(extractFormValues(ui)).toEqual({});
  });
});

// ═════════════════════════════════ 3. ricerca: la MultiSelect continua a partire
describe('SXADV-6321.3: in ricerca la MultiSelect resta nei formValues (SXADV-5465/5983)', () => {
  it('al primo livello, col suo valore', () => {
    const ui = query(row('r0', ms('listaItem')));
    expect(extractFormValues(ui)).toEqual({ [LISTA]: '1,2,3' });
  });

  it('col flag di negazione attivo', () => {
    const ui = query(row('r0', ms('listaItem', { negation: true, negationValue: true })));
    expect(extractFormValues(ui)).toEqual({
      [LISTA]: '1,2,3',
      [negationFieldName(LISTA)]: '1',
    });
  });

  it('flag di negazione spento: solo il valore', () => {
    const ui = query(row('r0', ms('listaItem', { negation: true, negationValue: false })));
    expect(extractFormValues(ui)).toEqual({ [LISTA]: '1,2,3' });
  });

  it('dentro un tab di una pagina di ricerca', () => {
    const ui = query(row('r0', tab('tabs', [row('t0', ms('listaItem', {}, IN))])));
    expect(extractFormValues(ui)).toEqual({ [w('listaItem', IN)]: '1,2,3' });
  });

  it('dentro una cella contenitore di una pagina di ricerca', () => {
    const ui = query(rowOf('r0', box([row('b0', ms('listaItem'))])));
    expect(extractFormValues(ui)).toEqual({ [LISTA]: '1,2,3' });
  });
});

// ═══════════════════════════ 4. dettaglio: gli altri tipi non cambiano
describe('SXADV-6321.4: in dettaglio gli altri tipi di controllo partono come prima', () => {
  it('testo, numero, data, combo/lookup, casella, stato workflow', () => {
    const ui = detail(row('r0',
      ctl('descrizione', { type: 'text', value: 'Fattura' }),
      ctl('importo', { type: 'number', value: 1220.5 }),
      ctl('data', { type: 'date', value: '01/02/2026' }),
      ctl('cliente', { type: 'combo', remote: true, value: 'C01', displayText: 'ROSSI' } as Partial<UIControl>),
      ctl('tipo', { type: 'lookup', value: 'T1' }),
      ctl('elenco', { type: 'list', value: 'L1' }),
      ctl('attivo', { type: 'checkbox', value: true }),
      ctl('stato', { type: 'workflowStatus', value: 'C' }),
      ms('listaItem'),
    ));
    expect(extractFormValues(ui)).toEqual({
      [w('descrizione')]: 'Fattura',
      [w('importo')]: '1220.5',
      [w('data')]: '01/02/2026',
      [w('cliente')]: 'C01',
      [w('tipo')]: 'T1',
      [w('elenco')]: 'L1',
      [w('attivo')]: 'true',
      [w('stato')]: 'C',
    });
  });

  it('gli altri tipi dentro un tab di dettaglio restano', () => {
    const ui = detail(row('r0', tab('tabs', [row('t0',
      ctl('note', { value: 'x' }, IN),
      ctl('flag', { type: 'checkbox', value: false }, IN),
      ms('listaItem', {}, IN),
    )])));
    expect(extractFormValues(ui)).toEqual({
      [w('note', IN)]: 'x',
      [w('flag', IN)]: 'false',
    });
  });
});

// ═════════════════════════════════════════════ 5. applyPendingValues
describe('SXADV-6321.5: applyPendingValues con la MultiSelect di dettaglio', () => {
  it('scelta cambiata dall\'utente: il controllo ridisegnato mostra le chiavi dell\'utente', () => {
    const ui = detail(row('r0', ms('listaItem')));
    const fv = { ...extractFormValues(ui), [LISTA]: '1,3' };
    const out = applyPendingValues(ui, fv);
    expect(find(out, LISTA).value).toBe('1,3');
  });

  it('scelta cambiata con le didascalie: le pastiglie dell\'utente', () => {
    const ui = detail(row('r0', ms('listaItem')));
    const scelte = [{ value: '1', text: 'Uno' }, { value: '3', text: 'Tre' }];
    const out = applyPendingValues(ui, { ...extractFormValues(ui), [LISTA]: '1,3' }, { [LISTA]: scelte } as never);
    expect(find(out, LISTA).value).toBe('1,3');
    expect(find(out, LISTA).selectedItems).toEqual(scelte);
  });

  it('formValues senza la chiave: il controllo resta col valore e le pastiglie del server', () => {
    const ui = detail(row('r0', ms('listaItem'), ctl('descr', { value: 'd' })));
    const out = applyPendingValues(ui, extractFormValues(ui));
    const c = find(out, LISTA);
    expect(c.value).toBe('1,2,3');
    expect(c.selectedItems).toEqual(SERVER_ITEMS);
  });

  it('formValues senza la chiave e nient\'altro in sospeso: stesso albero', () => {
    const ui = detail(row('r0', ms('listaItem'), ctl('descr', { value: 'd' })));
    expect(applyPendingValues(ui, extractFormValues(ui))).toBe(ui);
  });

  it('formValues senza la chiave ma altro campo in sospeso: la MultiSelect e\' lo stesso oggetto', () => {
    const ui = detail(row('r0', ms('listaItem'), ctl('descr', { value: 'd' })));
    const before = find(ui, LISTA);
    const out = applyPendingValues(ui, { ...extractFormValues(ui), [w('descr')]: 'nuovo' });
    expect(find(out, w('descr')).value).toBe('nuovo');
    expect(find(out, LISTA)).toBe(before);
  });

  it('dentro un tab di dettaglio: la scelta dell\'utente torna nel controllo', () => {
    const ui = detail(row('r0', tab('tabs', [row('t0', ms('listaItem', {}, IN))])));
    const out = applyPendingValues(ui, { ...extractFormValues(ui), [w('listaItem', IN)]: '2' });
    expect(find(out, w('listaItem', IN)).value).toBe('2');
  });

  it('scelta svuotata dall\'utente: torna vuota, non il valore del server', () => {
    const ui = detail(row('r0', ms('listaItem')));
    const out = applyPendingValues(ui, { ...extractFormValues(ui), [LISTA]: '' });
    expect(find(out, LISTA).value).toBe('');
  });
});

// ═══════════════════════════ 6. ciclo base dal server + modifica utente
describe('SXADV-6321.6: la chiave della MultiSelect nasce solo dalla modifica dell\'utente', () => {
  it('prima della modifica non c\'e\', dopo c\'e\' e porta le chiavi dell\'utente', () => {
    const ui = detail(row('r0', ms('listaItem'), ctl('descr', { value: 'd' })));
    const base = extractFormValues(ui);
    expect(base).not.toHaveProperty(LISTA);

    const dopo = { ...base, [LISTA]: '1,2,3,16' };
    expect(dopo[LISTA]).toBe('1,2,3,16');
    expect(dopo[w('descr')]).toBe('d');
  });

  it('la modifica sopravvive a un applyPendingValues e resta nella scheda', () => {
    const ui = detail(row('r0', ms('listaItem')));
    const fv = { ...extractFormValues(ui), [LISTA]: '2,3' };
    const out = applyPendingValues(ui, fv);
    expect(find(out, LISTA).value).toBe('2,3');
    expect(fv[LISTA]).toBe('2,3');
  });

  it('risposta successiva del server (nuova base): la MultiSelect non rientra da sola', () => {
    // Dopo il Post il server ridisegna con la collezione aggiornata (16 righe):
    // la base ricostruita non deve riportarsi dietro la MultiSelect.
    const ui2 = detail(row('r0', ms('listaItem', { value: '1,2,3,16' })));
    expect(extractFormValues(ui2)).not.toHaveProperty(LISTA);
  });
});

// ═══════════════ 7. tipo della vista incorporata: viewType della detailView
// CORE manda pageType solo alla radice; una detailView porta il tipo della SUA
// vista in `viewType` ("query" | "list" | "detail", ViewType.toString(),
// LayoutManager.java:1509). Senza viewType eredita il tipo della radice.
function dvOf(viewType: string | undefined, rows: UIRow[], where: 'rows' | 'contentRows'): UIControl {
  const base: Record<string, unknown> = { type: 'detailView', id: 'dv', editable: false };
  if (viewType !== undefined) base.viewType = viewType;
  base[where] = rows;
  return base as unknown as UIControl;
}

for (const where of ['rows', 'contentRows'] as const) {
  describe(`SXADV-6321.7: viewType della detailView decide (righe in ${where})`, () => {
    it('(a) detailView viewType "query" in pagina di dettaglio: la MultiSelect compare col suo valore', () => {
      const ui = detail(row('r0', dvOf('query', [row('d0', ms('listaItem', {}, IN))], where)));
      expect(extractFormValues(ui)).toEqual({ [w('listaItem', IN)]: '1,2,3' });
    });

    it('(a) ... anche col flag di negazione', () => {
      const ui = detail(row('r0', dvOf('query', [row('d0', ms('listaItem', { negation: true, negationValue: true }, IN))], where)));
      expect(extractFormValues(ui)).toEqual({
        [w('listaItem', IN)]: '1,2,3',
        [negationFieldName(w('listaItem', IN))]: '1',
      });
    });

    it('(a) la MultiSelect della radice di dettaglio resta esclusa accanto a quella della vista query', () => {
      const ui = detail(row('r0', ms('listaItem'), dvOf('query', [row('d0', ms('filtro', {}, IN))], where)));
      expect(extractFormValues(ui)).toEqual({ [w('filtro', IN)]: '1,2,3' });
    });

    it('(b) detailView viewType "detail" in pagina di ricerca: la MultiSelect NON compare', () => {
      const ui = query(row('r0', dvOf('detail', [row('d0', ms('listaItem', {}, IN), ctl('note', { value: 'n' }, IN))], where)));
      expect(extractFormValues(ui)).toEqual({ [w('note', IN)]: 'n' });
    });

    it('(b) la MultiSelect della radice di ricerca resta accanto a quella esclusa della vista detail', () => {
      const ui = query(row('r0', ms('criterio'), dvOf('detail', [row('d0', ms('listaItem', {}, IN))], where)));
      expect(extractFormValues(ui)).toEqual({ [w('criterio')]: '1,2,3' });
    });

    it('(c) senza viewType in pagina di dettaglio: eredita detail, la MultiSelect non compare', () => {
      const ui = detail(row('r0', dvOf(undefined, [row('d0', ms('listaItem', {}, IN))], where)));
      expect(extractFormValues(ui)).toEqual({});
    });

    it('(c) senza viewType in pagina di ricerca: eredita query, la MultiSelect compare', () => {
      const ui = query(row('r0', dvOf(undefined, [row('d0', ms('listaItem', {}, IN))], where)));
      expect(extractFormValues(ui)).toEqual({ [w('listaItem', IN)]: '1,2,3' });
    });

    it('annidate: detail(radice) > query > detail: la piu\' interna decide (esclusa)', () => {
      const inner = dvOf('detail', [row('i0', ms('interna', {}, IN))], where);
      const mid = dvOf('query', [row('m0', ms('media', {}, IN), inner)], where);
      const ui = detail(row('r0', mid));
      expect(extractFormValues(ui)).toEqual({ [w('media', IN)]: '1,2,3' });
    });

    it('annidate: query(radice) > detail > senza viewType: eredita detail (esclusa)', () => {
      const inner = dvOf(undefined, [row('i0', ms('interna', {}, IN))], where);
      const mid = dvOf('detail', [row('m0', inner)], where);
      expect(extractFormValues(query(row('r0', mid)))).toEqual({});
    });
  });
}
