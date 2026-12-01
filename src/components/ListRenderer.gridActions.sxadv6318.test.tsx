// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from 'antd';
import type { UITree, UIRow, GridActions } from '../types/ui';
import { ELTYPE_CONTENT } from '../types/ui';

// SXADV-6318 — la banda sopra una griglia incorporata (Nuovo / Esporta in Excel /
// Stampa / Cerca / titolo). In Bilancio, sulla griglia «Struttura di bilancio», il
// server smette di mandare xlsCommand e printCommand (attributo dell'item che
// incorpora la griglia, gridExportActions="false"). Contratto del client:
//   - «Esporta in Excel» c'e' solo se gridActions.xlsCommand c'e'; «Stampa» solo se
//     c'e' printCommand; al clic mandano quel comando con { navpath: gridActions.path };
//   - togliere i pulsanti non fa sparire il titolo della griglia: con un title la
//     banda resta anche senza Nuovo/XLS/Stampa (e senza cerca/zoom/una-riga);
//   - senza titolo e senza nient'altro, nessuna banda vuota.
//
// Come si prova: DOM vero (jsdom) e antd vero, clic veri; AG Grid e' un segnaposto.
// In coda, un controllo statico sulle viste XML di entrasp (punto 3 del contratto):
// gridExportActions="false" solo sulla struttura di bilancio di stampeBilancioDetail.
//
// Cosa NON si prova: l'aspetto a schermo e il giro col server (quello e' CORE,
// GridExportActionsHarness).

vi.mock('ag-grid-react', () => ({ AgGridReact: () => <div data-testid="griglia" /> }));

const { default: ListRenderer } = await import('./ListRenderer');

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  class FakeRO { observe() {} unobserve() {} disconnect() {} }
  (globalThis as Record<string, unknown>).ResizeObserver = FakeRO;
  if (!window.matchMedia) {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {},
      addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});

const PATH = 'S1-0.4,S1-7';

const row = (pos: number, text = `Voce ${pos}`): UIRow => ({
  id: `r${pos}`,
  props: { path: `${PATH}.${pos}` },
  cells: [{ elementType: ELTYPE_CONTENT, colspan: 1, text, control: { name: `descrizione.S1-7.${pos}`, id: 'descrizione', type: 'text', editable: false, value: text } }],
} as unknown as UIRow);

/** Griglia incorporata; nRighe=1 cosi' il campo Cerca non compare (serve >= 2 record). */
function griglia(gridActions: GridActions | undefined, nRighe = 1): UITree {
  return {
    pageType: 1,
    viewName: 'bilancioRigheList',
    path: PATH,
    headers: [{ text: 'Descrizione', colspan: 1 }],
    rows: Array.from({ length: nRighe }, (_, i) => row(i)),
    ...(gridActions ? { gridActions } : {}),
  } as unknown as UITree;
}

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function monta(ui: UITree) {
  const onAction = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(<App><ListRenderer ui={ui} onAction={onAction} embedded /></App>);
  });
  return { onAction };
}

const bottone = (etichetta: string): HTMLButtonElement | null =>
  host!.querySelector<HTMLButtonElement>(`button[aria-label="${etichetta}"]`);
const banda = () => host!.querySelector<HTMLElement>('.grid-actions');
const clic = (el: Element) => act(() => {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
});

describe('SXADV-6318: Esporta in Excel e Stampa seguono gridActions', () => {
  it('con xlsCommand e printCommand ci sono entrambi i pulsanti', () => {
    monta(griglia({ path: PATH, xlsCommand: 'XLS', printCommand: 'DynamicReport', title: 'Periodi:' }));
    expect(bottone('Esporta in Excel')).not.toBeNull();
    expect(bottone('Stampa')).not.toBeNull();
  });

  it('senza xlsCommand non c\'e\' «Esporta in Excel», ma «Stampa» resta', () => {
    monta(griglia({ path: PATH, printCommand: 'DynamicReport', title: 'Periodi:' }));
    expect(bottone('Esporta in Excel')).toBeNull();
    expect(bottone('Stampa')).not.toBeNull();
  });

  it('senza printCommand non c\'e\' «Stampa», ma «Esporta in Excel» resta', () => {
    monta(griglia({ path: PATH, xlsCommand: 'XLS', title: 'Periodi:' }));
    expect(bottone('Stampa')).toBeNull();
    expect(bottone('Esporta in Excel')).not.toBeNull();
  });

  it('il clic su «Esporta in Excel» manda XLS con navpath = gridActions.path', () => {
    const { onAction } = monta(griglia({ path: PATH, xlsCommand: 'XLS', printCommand: 'DynamicReport' }));
    clic(bottone('Esporta in Excel')!);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith('XLS', { navpath: PATH });
  });

  it('il clic su «Stampa» manda DynamicReport con navpath = gridActions.path', () => {
    const { onAction } = monta(griglia({ path: PATH, xlsCommand: 'XLS', printCommand: 'DynamicReport' }));
    clic(bottone('Stampa')!);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith('DynamicReport', { navpath: PATH });
  });

  it('il comando mandato e\' quello che dice il server, non un nome fisso', () => {
    const { onAction } = monta(griglia({ path: PATH, xlsCommand: 'AltroXls', printCommand: 'AltraStampa' }));
    clic(bottone('Esporta in Excel')!);
    clic(bottone('Stampa')!);
    expect(onAction.mock.calls).toEqual([
      ['AltroXls', { navpath: PATH }],
      ['AltraStampa', { navpath: PATH }],
    ]);
  });
});

describe('SXADV-6318: il titolo della griglia resta senza pulsanti', () => {
  it('Bilancio: solo path e title (niente Nuovo/XLS/Stampa, niente Cerca) -> la banda col titolo c\'e\'', () => {
    monta(griglia({ path: PATH, title: 'Bilancio:' }));
    const b = banda();
    expect(b, `manca la banda grid-actions: ${host!.innerHTML}`).not.toBeNull();
    expect(b!.textContent).toContain('Bilancio:');
    expect(bottone('Esporta in Excel')).toBeNull();
    expect(bottone('Stampa')).toBeNull();
    expect(host!.textContent).not.toContain('Nuovo');
  });

  it('Bilancio con molti record: titolo e Cerca nella banda, senza XLS e Stampa', () => {
    monta(griglia({ path: PATH, title: 'Bilancio:' }, 3));
    const b = banda();
    expect(b).not.toBeNull();
    expect(b!.textContent).toContain('Bilancio:');
    expect(b!.querySelector('input[placeholder="Cerca"]')).not.toBeNull();
    expect(bottone('Esporta in Excel')).toBeNull();
    expect(bottone('Stampa')).toBeNull();
  });

  it('con Nuovo ma senza XLS/Stampa: Nuovo e titolo ci sono entrambi', () => {
    monta(griglia({ path: PATH, addCommand: 'Add', title: 'Bilancio:' }));
    const b = banda();
    expect(b).not.toBeNull();
    expect(b!.textContent).toContain('Nuovo');
    expect(b!.textContent).toContain('Bilancio:');
    expect(bottone('Esporta in Excel')).toBeNull();
    expect(bottone('Stampa')).toBeNull();
  });

  it('togliere XLS e Stampa non cambia il titolo mostrato (stesso testo, una volta sola)', () => {
    monta(griglia({ path: PATH, xlsCommand: 'XLS', printCommand: 'DynamicReport', title: 'Bilancio:' }));
    const conPulsanti = (host!.textContent!.match(/Bilancio:/g) ?? []).length;
    act(() => root?.unmount());
    host?.remove();
    monta(griglia({ path: PATH, title: 'Bilancio:' }));
    const senza = (host!.textContent!.match(/Bilancio:/g) ?? []).length;
    expect(conPulsanti).toBe(1);
    expect(senza).toBe(1);
  });

  it('senza titolo e senza nient\'altro: nessuna banda vuota', () => {
    monta(griglia({ path: PATH }));
    const b = banda();
    expect(b, `banda grid-actions inattesa: ${b?.outerHTML}`).toBeNull();
  });

  it('senza gridActions affatto: nessuna banda vuota', () => {
    monta(griglia(undefined));
    const b = banda();
    expect(b, `banda grid-actions inattesa: ${b?.outerHTML}`).toBeNull();
  });
});

// Quali viste di entrasp portano l'attributo lo prova l'harness CORE
// (GridExportActionsHarness, sulla vista vera del Bilancio): e' una regola di
// dominio, non del client.
