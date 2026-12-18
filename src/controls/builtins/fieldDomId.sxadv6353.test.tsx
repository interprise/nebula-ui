// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { UIControl } from '../../types/ui';
import type { ControlComponent } from '../types';

// SXADV-6353 (collaudo) — campo "lookup" (combo con ricerca, reload) valorizzato
// scegliendo col MOUSE una voce della tendina: dopo la risposta del server il
// fuoco resta su <body> e il primo TAB va su "Esci" invece che al campo dopo.
// Stesso difetto di SXADV-5680 sui campi data (scelta dal calendario).
//
// Causa da esprimere: nella resa a due fasi il server NON manda `control.id`,
// solo `control.name` ("dataElement.S1-2", unico nella maschera). Senza un id
// DOM sul campo il ripristino del fuoco non ha un bersaglio.
//
// Contratto provato:
//  1. ogni controllo di campo modificabile mette sul proprio elemento
//     focalizzabile un id DOM = control.id se c'e', altrimenti control.name;
//     mai un id vuoto;
//  2. un campo con reload che cambia valore (scelta dalla tendina della combo,
//     scelta dal calendario) arma il ripristino: con il fuoco su <body> o in un
//     popup antd, consumePendingFocus() -> { restoreId: <id DOM del campo> };
//  3. restoreFocus(restoreId) ritrova il campo anche se rimontato;
//  4. (SXADV-5740.0) fuoco gia' posato su un altro campo con id -> resta li';
//  5. un campo senza reload non arma niente.
//
// (@testing-library/react non e' installato: montaggio con react-dom/client +
// act, come gli altri test jsdom del repo.)

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Il lookup remoto: le voci le prepara il caso.
const server = vi.hoisted(() => ({ rows: [] as { value: string; text: string }[] }));
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/api')>()),
  fetchComboOptions: async () => server.rows,
}));

const { default: ComboControl } = await import('./ComboControl');
const { default: BooleanControl } = await import('./BooleanControl');
const { DateControl } = await import('./DateControl');
const { default: TextControl } = await import('./TextControl');
const { default: TextAreaControl } = await import('./TextAreaControl');
const { NumberControl } = await import('./NumberControl');
const { consumePendingFocus, discardPendingFocus, restoreFocus } = await import('../../services/focusRestore');

beforeAll(() => {
  if (!window.matchMedia) {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  // jsdom non ha il canvas: la misura dei caratteri ripiega da sola.
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  // jsdom non scorre: restoreFocus chiama scrollIntoView.
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  if (!('ResizeObserver' in window)) {
    (window as unknown as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
});

/* Montaggio ---------------------------------------------------------------- */

const roots: Root[] = [];

interface Mounted {
  host: HTMLElement;
  onAction: ReturnType<typeof vi.fn>;
  onChange: ReturnType<typeof vi.fn>;
  rerender: (c: Partial<UIControl>, key?: string) => void;
}

function mount(C: ControlComponent, control: Partial<UIControl>, container?: HTMLElement): Mounted {
  const host = document.createElement('div');
  (container ?? document.body).appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  const onAction = vi.fn();
  const onChange = vi.fn();
  const draw = (c: Partial<UIControl>, key?: string) =>
    act(() => {
      root.render(<C key={key} control={c as UIControl} pageType={2} onAction={onAction} onChange={onChange} />);
    });
  draw(control);
  return { host, onAction, onChange, rerender: draw };
}

/** Oltre l'attesa della ricerca del lookup (debounce). */
const searchSettles = () => act(async () => { await new Promise((r) => setTimeout(r, 500)); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const nextFrame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });

/** Scrive nell'input come la tastiera: setter nativo + evento input. */
function type(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    input.focus();
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function mouseDown(el: Element) {
  act(() => { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
}

function click(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

/** Il fuoco come lo lascia il browser dopo la scelta da un popup che sparisce. */
function strandFocusOnBody() {
  (document.activeElement as HTMLElement | null)?.blur?.();
  expect(document.activeElement).toBe(document.body);
}

function option(text: string): HTMLElement {
  const opts = Array.from(document.querySelectorAll<HTMLElement>('.ant-select-dropdown .ant-select-item-option'));
  const hit = opts.find((o) => o.textContent?.includes(text));
  if (!hit) throw new Error(`voce "${text}" non trovata nella tendina (${opts.map((o) => o.textContent).join(', ')})`);
  return hit;
}

const comboInput = (host: HTMLElement) => host.querySelector<HTMLInputElement>('.ant-select input')!;

/* Descrittori come li manda il server nella resa a due fasi (senza id) ------ */

const STATIC_OPTIONS = [{ value: 'A', text: 'Alfa' }, { value: 'B', text: 'Beta' }];

const lookupNoId = (over: Partial<UIControl> = {}): Partial<UIControl> => ({
  type: 'combo', name: 'dataElement.S1-2', controlName: 'dataElement', navpath: 'S1-2',
  editable: true, remote: true, reload: 'true', value: '', ...over,
});

const staticComboNoId = (over: Partial<UIControl> = {}): Partial<UIControl> => ({
  type: 'combo', name: 'tipo.S1-2', editable: true, reload: 'true', options: STATIC_OPTIONS, value: 'A', ...over,
});

const dateNoId = (over: Partial<UIControl> = {}): Partial<UIControl> => ({
  type: 'date', name: 'dataDoc.S1-2', editable: true, reload: 'true', value: '10/02/2026', ...over,
});

beforeEach(() => {
  server.rows = [{ value: 'C1', text: 'ROSSI SPA' }, { value: 'C2', text: 'ROSSINI SRL' }];
  discardPendingFocus();
});

afterEach(() => {
  roots.splice(0).forEach((r) => act(() => r.unmount()));
  document.body.innerHTML = '';
  discardPendingFocus();
});

/* 1. id DOM sul campo -------------------------------------------------------- */

describe('SXADV-6353.1: il campo porta un id DOM = control.id ?? control.name', () => {
  it('combo lookup senza id: getElementById(name) e\' l\'input di ricerca dentro .ant-select', () => {
    const m = mount(ComboControl, lookupNoId());
    const el = document.getElementById('dataElement.S1-2');
    expect(el).not.toBeNull();
    expect(el).toBe(comboInput(m.host));
    expect(el!.closest('.ant-select')).not.toBeNull();
  });

  it('combo statica senza id: getElementById(name) e\' l\'input della combo', () => {
    const m = mount(ComboControl, staticComboNoId());
    expect(document.getElementById('tipo.S1-2')).toBe(comboInput(m.host));
  });

  it('combo con id: vince l\'id, e il name non e\' usato come id', () => {
    const m = mount(ComboControl, lookupNoId({ id: 'dataElement' }));
    expect(document.getElementById('dataElement')).toBe(comboInput(m.host));
    expect(document.getElementById('dataElement.S1-2')).toBeNull();
  });

  it('casella di spunta (boolean) senza id: getElementById(name) e\' l\'input checkbox', () => {
    const m = mount(BooleanControl, { type: 'boolean', name: 'flag.S1-2', editable: true, reload: 'true', value: false });
    const el = document.getElementById('flag.S1-2');
    expect(el).not.toBeNull();
    expect(el).toBe(m.host.querySelector('input[type="checkbox"]'));
  });

  it('casella di spunta (checkbox) con id: vince l\'id', () => {
    const m = mount(BooleanControl, { type: 'checkbox', id: 'flag', name: 'flag.S1-2', editable: true, value: true });
    expect(document.getElementById('flag')).toBe(m.host.querySelector('input[type="checkbox"]'));
  });

  it('campo data senza id: getElementById(name) e\' l\'input del picker', () => {
    const m = mount(DateControl, dateNoId());
    const el = document.getElementById('dataDoc.S1-2');
    expect(el).not.toBeNull();
    expect(el).toBe(m.host.querySelector('.ant-picker input'));
  });

  it('campo data con id: vince l\'id', () => {
    const m = mount(DateControl, dateNoId({ id: 'dataDoc' }));
    expect(document.getElementById('dataDoc')).toBe(m.host.querySelector('.ant-picker input'));
  });

  it('testo senza id: getElementById(name) e\' l\'input', () => {
    const m = mount(TextControl, { type: 'text', name: 'descr.S1-2', editable: true, value: 'x' });
    expect(document.getElementById('descr.S1-2')).toBe(m.host.querySelector('input'));
  });

  it('area di testo senza id: getElementById(name) e\' la textarea', () => {
    const m = mount(TextAreaControl, { type: 'textarea', name: 'note.S1-2', editable: true, value: 'x' });
    expect(document.getElementById('note.S1-2')).toBe(m.host.querySelector('textarea'));
  });

  it('numero senza id: getElementById(name) e\' l\'input', () => {
    const m = mount(NumberControl, { type: 'number', name: 'qta.S1-2', editable: true, value: 3 });
    expect(document.getElementById('qta.S1-2')).toBe(m.host.querySelector('input'));
  });

  it('combo senza name e senza id: nessun id vuoto (id="") sull\'input', () => {
    const m = mount(ComboControl, { type: 'combo', editable: true, options: STATIC_OPTIONS, value: 'A' });
    const input = comboInput(m.host);
    expect(input).not.toBeNull();
    expect(input.getAttribute('id') ?? 'assente').not.toBe('');
    expect(m.host.querySelectorAll('[id=""]').length).toBe(0);
  });

  it('nella cella della maschera (td id="<name>.0.2.1") l\'id del campo e\' unico e non collide con la cella', () => {
    const table = document.createElement('table');
    const tr = table.insertRow();
    const td = tr.insertCell();
    td.id = 'dataElement.S1-2.0.2.1';
    document.body.appendChild(table);
    const m = mount(ComboControl, lookupNoId(), td);
    expect(document.querySelectorAll('[id="dataElement.S1-2"]').length).toBe(1);
    expect(document.getElementById('dataElement.S1-2')).toBe(comboInput(m.host));
    expect(document.getElementById('dataElement.S1-2.0.2.1')).toBe(td);
  });
});

/* 2 + 5. reload arma il ripristino con l'id DOM ----------------------------- */

describe('SXADV-6353.2: scelta col mouse in un campo con reload -> restoreId = id DOM del campo', () => {
  it('lookup remoto senza id: digito, scelgo col mouse, fuoco su <body> -> restoreId = control.name', async () => {
    const m = mount(ComboControl, lookupNoId());
    type(comboInput(m.host), 'ROSS');
    await searchSettles();
    await flush();
    click(option('ROSSI SPA'));
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    expect(m.onAction.mock.calls.at(-1)?.[0]).toBe('Post');
    strandFocusOnBody();
    expect(consumePendingFocus()).toEqual({ restoreId: 'dataElement.S1-2' });
  });

  it('lookup remoto senza id: fuoco ancora dentro .ant-select-dropdown -> restoreId = control.name', async () => {
    const m = mount(ComboControl, lookupNoId());
    type(comboInput(m.host), 'ROSS');
    await searchSettles();
    await flush();
    const opt = option('ROSSINI SRL');
    const dropdown = opt.closest('.ant-select-dropdown') as HTMLElement;
    click(opt);
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    // Il fuoco sul pannello che sta per sparire.
    const stray = document.createElement('button');
    dropdown.appendChild(stray);
    stray.focus();
    expect(consumePendingFocus()).toEqual({ restoreId: 'dataElement.S1-2' });
  });

  it('combo statica senza id: scelta dalla tendina, fuoco su <body> -> restoreId = control.name', async () => {
    const m = mount(ComboControl, staticComboNoId());
    mouseDown(m.host.querySelector('.combo-chevron')!);
    await flush();
    click(option('Beta'));
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    strandFocusOnBody();
    expect(consumePendingFocus()).toEqual({ restoreId: 'tipo.S1-2' });
  });

  it('combo con id: restoreId = control.id', async () => {
    const m = mount(ComboControl, staticComboNoId({ id: 'tipo' }));
    mouseDown(m.host.querySelector('.combo-chevron')!);
    await flush();
    click(option('Beta'));
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    strandFocusOnBody();
    expect(consumePendingFocus()).toEqual({ restoreId: 'tipo' });
  });

  it('data senza id: scelta di un giorno dal calendario, fuoco su <body> -> restoreId = control.name', async () => {
    const m = mount(DateControl, dateNoId());
    const input = m.host.querySelector<HTMLInputElement>('.ant-picker input')!;
    act(() => { input.focus(); });
    mouseDown(input);
    click(input);
    await flush();
    const cell = document.querySelector<HTMLElement>('.ant-picker-dropdown td[title="2026-02-15"] .ant-picker-cell-inner')
      ?? document.querySelector<HTMLElement>('.ant-picker-dropdown td[title="2026-02-15"]');
    expect(cell, 'il calendario non si e\' aperto').not.toBeNull();
    click(cell!);
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    strandFocusOnBody();
    expect(consumePendingFocus()).toEqual({ restoreId: 'dataDoc.S1-2' });
  });

  it('casella di spunta senza id: il clic la lascia col fuoco -> restoreId = control.name', async () => {
    const m = mount(BooleanControl, { type: 'boolean', name: 'flag.S1-2', editable: true, reload: 'true', value: false });
    const box = m.host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    act(() => { box.focus(); });
    click(box);
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    expect(consumePendingFocus()).toEqual({ restoreId: 'flag.S1-2' });
  });
});

describe('SXADV-6353.4: non regressione SXADV-5740.0 — il fuoco posato su un altro campo resta li\'', () => {
  it('altro campo con id esplicito: restoreId = id di quel campo, non della combo', async () => {
    const m = mount(ComboControl, staticComboNoId());
    mount(TextControl, { type: 'text', id: 'descr', name: 'descr.S1-2', editable: true, value: '' });
    mouseDown(m.host.querySelector('.combo-chevron')!);
    await flush();
    click(option('Beta'));
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    act(() => { document.getElementById('descr')!.focus(); });
    expect(consumePendingFocus()).toEqual({ restoreId: 'descr' });
  });

  it('altro campo senza id (solo name): restoreId = name di quel campo', async () => {
    const m = mount(DateControl, dateNoId());
    const other = mount(TextControl, { type: 'text', name: 'descr.S1-2', editable: true, value: '' });
    const input = m.host.querySelector<HTMLInputElement>('.ant-picker input')!;
    act(() => { input.focus(); });
    mouseDown(input);
    click(input);
    await flush();
    const cell = document.querySelector<HTMLElement>('.ant-picker-dropdown td[title="2026-02-15"]');
    expect(cell, 'il calendario non si e\' aperto').not.toBeNull();
    click(cell!);
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    act(() => { other.host.querySelector<HTMLInputElement>('input')!.focus(); });
    expect(consumePendingFocus()).toEqual({ restoreId: 'descr.S1-2' });
  });
});

describe('SXADV-6353.5: senza reload non si arma niente', () => {
  it('combo senza reload: scelta dalla tendina -> consumePendingFocus() null', async () => {
    const m = mount(ComboControl, staticComboNoId({ reload: undefined }));
    mouseDown(m.host.querySelector('.combo-chevron')!);
    await flush();
    click(option('Beta'));
    await flush();
    expect(m.onChange).toHaveBeenCalled();
    strandFocusOnBody();
    expect(consumePendingFocus()).toBeNull();
  });
});

/* 3. ripristino dopo il ridisegno ------------------------------------------- */

describe('SXADV-6353.3: restoreFocus ritrova il campo per id dopo il ridisegno', () => {
  it('combo senza id, rimontata: il fuoco torna sul NUOVO input della combo', async () => {
    const m = mount(ComboControl, lookupNoId({ value: 'C1', displayText: 'ROSSI SPA' }));
    const before = comboInput(m.host);
    // La risposta ridisegna la maschera: il nodo si rimonta.
    m.rerender(lookupNoId({ value: 'C1', displayText: 'ROSSI SPA' }), 'dopo-risposta');
    const after = comboInput(m.host);
    expect(after).not.toBe(before);
    strandFocusOnBody();
    restoreFocus('dataElement.S1-2');
    await nextFrame();
    expect(document.activeElement).toBe(after);
  });

  it('data senza id, rimontata: il fuoco torna sull\'input del picker', async () => {
    const m = mount(DateControl, dateNoId());
    m.rerender(dateNoId({ value: '15/02/2026' }), 'dopo-risposta');
    strandFocusOnBody();
    restoreFocus('dataDoc.S1-2');
    await nextFrame();
    expect(document.activeElement).toBe(m.host.querySelector('.ant-picker input'));
  });

  it('il giro intero: scelta col mouse -> consume -> ridisegno -> restoreFocus -> fuoco sulla combo', async () => {
    const m = mount(ComboControl, lookupNoId());
    type(comboInput(m.host), 'ROSS');
    await searchSettles();
    await flush();
    click(option('ROSSI SPA'));
    await flush();
    strandFocusOnBody();
    const pending = consumePendingFocus();
    m.rerender(lookupNoId({ value: 'C1', displayText: 'ROSSI SPA' }), 'dopo-risposta');
    restoreFocus(pending?.restoreId ?? null);
    await nextFrame();
    expect(document.activeElement).toBe(comboInput(m.host));
  });
});

/* 6. Il caso del ticket: la risposta ridisegna SENZA rimontare -------------- */

// Il pannello di riga "Elementi inclusi > Nuovo": campo "Elemento"
// (dataElement.S1-2), lookup remoto con reload, non obbligatorio, con il
// descrittore navigateView (icona "Apri dettaglio", visibile solo con un
// valore). Montato vuoto; scelta col mouse; la risposta del server lo
// ridisegna col valore scelto (stessa chiave: e' lo stesso campo). L'icona che
// compare non deve far rimontare il controllo: l'input deve essere lo STESSO
// nodo e avere il fuoco; se il fuoco e' finito su <body>, il ripristino armato
// dal reload deve riportarlo li'.

const NAV_ELEMENT = { command: 'NavigateView', navpath: 'S1-0.2,S1-4', controlName: 'dataElement' };

describe('SXADV-6353.6: lookup "Elemento" con navigateView — scelta col mouse, risposta, fuoco sul campo', () => {
  it('l\'input dopo la risposta e\' lo stesso nodo di prima, ancora nel documento', async () => {
    const m = mount(ComboControl, lookupNoId({ navigateView: NAV_ELEMENT }));
    const before = comboInput(m.host);
    type(before, 'ROSS');
    await searchSettles();
    await flush();
    click(option('ROSSI SPA'));
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    m.rerender(lookupNoId({ navigateView: NAV_ELEMENT, value: 'C1', displayText: 'ROSSI SPA' }));
    expect(m.host.querySelector('.nav-icon'), 'l\'icona "Apri dettaglio" deve comparire col valore').not.toBeNull();
    expect(comboInput(m.host), 'la combo e\' stata rimontata dalla risposta').toBe(before);
    expect(before.isConnected).toBe(true);
  });

  it('fuoco sull\'input della combo prima della risposta -> resta sull\'input dopo il ridisegno', async () => {
    const m = mount(ComboControl, lookupNoId({ navigateView: NAV_ELEMENT }));
    const before = comboInput(m.host);
    type(before, 'ROSS');
    await searchSettles();
    await flush();
    click(option('ROSSI SPA'));
    await flush();
    act(() => { before.focus(); });
    expect(document.activeElement).toBe(before);
    m.rerender(lookupNoId({ navigateView: NAV_ELEMENT, value: 'C1', displayText: 'ROSSI SPA' }));
    await nextFrame();
    expect(document.activeElement, 'il fuoco e\' caduto su <body> col ridisegno').toBe(comboInput(m.host));
    expect(document.activeElement).toBe(before);
  });

  it('il giro del browser: scelta, fuoco su <body>, consume, ridisegno, restoreFocus -> fuoco sullo stesso input', async () => {
    const m = mount(ComboControl, lookupNoId({ navigateView: NAV_ELEMENT }));
    const before = comboInput(m.host);
    type(before, 'ROSS');
    await searchSettles();
    await flush();
    click(option('ROSSI SPA'));
    await flush();
    expect(m.onAction.mock.calls.at(-1)?.[0]).toBe('Post');
    strandFocusOnBody();
    const pending = consumePendingFocus();
    expect(pending).toEqual({ restoreId: 'dataElement.S1-2' });
    m.rerender(lookupNoId({ navigateView: NAV_ELEMENT, value: 'C1', displayText: 'ROSSI SPA' }));
    restoreFocus(pending!.restoreId);
    await nextFrame();
    expect(document.activeElement).toBe(comboInput(m.host));
    expect(comboInput(m.host)).toBe(before);
  });

  it('a ritroso: pieno -> vuoto (il link sparisce), l\'input resta lo stesso nodo col fuoco', () => {
    const m = mount(ComboControl, lookupNoId({ navigateView: NAV_ELEMENT, value: 'C1', displayText: 'ROSSI SPA' }));
    const before = comboInput(m.host);
    expect(m.host.querySelector('.nav-icon')).not.toBeNull();
    act(() => { before.focus(); });
    m.rerender(lookupNoId({ navigateView: NAV_ELEMENT, value: '' }));
    expect(m.host.querySelector('.nav-icon')).toBeNull();
    expect(comboInput(m.host)).toBe(before);
    expect(document.activeElement).toBe(before);
  });
});

describe('SXADV-6353.6: data con navigateView — scelta dal calendario, risposta, stesso nodo', () => {
  it('vuota -> giorno scelto dal calendario -> ridisegno col valore: stesso input, fuoco ripristinabile', async () => {
    const m = mount(DateControl, dateNoId({ value: '', navigateView: NAV_ELEMENT }));
    const input = m.host.querySelector<HTMLInputElement>('.ant-picker input')!;
    act(() => { input.focus(); });
    mouseDown(input);
    click(input);
    await flush();
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-15`;
    const cell = document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${iso}"]`);
    expect(cell, 'il calendario non si e\' aperto').not.toBeNull();
    click(cell!);
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    strandFocusOnBody();
    const pending = consumePendingFocus();
    expect(pending).toEqual({ restoreId: 'dataDoc.S1-2' });
    const shown = `15/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
    m.rerender(dateNoId({ value: shown, navigateView: NAV_ELEMENT }));
    expect(m.host.querySelector('.nav-icon')).not.toBeNull();
    expect(m.host.querySelector('.ant-picker input'), 'il picker e\' stato rimontato').toBe(input);
    restoreFocus(pending!.restoreId);
    await nextFrame();
    expect(document.activeElement).toBe(input);
  });
});

/* 7. Il descrittore stesso dipende dal valore (rese del CORE) --------------- */

// Revisione: (a) ListUIControl.renderData manda navigateAdd per riga solo se
// il record e' nuovo o il campo e' vuoto -> la risposta col valore arriva
// SENZA navigateAdd; (b) resa FULL (control.id presente): navigateView solo
// con un valore -> la montatura da vuoto arriva SENZA navigateView. Anche cosi'
// la combo non si deve rimontare e il fuoco deve tornare/restare sul suo input.

const ADD_ELEMENT = { command: 'NavigateAdd', navpath: 'S1-0.2,S1-3', controlName: 'dataElement' };

async function chooseRossi(m: Mounted) {
  type(comboInput(m.host), 'ROSS');
  await searchSettles();
  await flush();
  click(option('ROSSI SPA'));
  await flush();
  expect(m.onAction.mock.calls.at(-1)?.[0]).toBe('Post');
}

describe('SXADV-6353.7: combo remota, descrittori che vanno e vengono col valore', () => {
  it('(a) vuota con navigateAdd -> risposta col valore SENZA navigateAdd: stesso input, fuoco ripristinato', async () => {
    const m = mount(ComboControl, lookupNoId({ navigateAdd: ADD_ELEMENT }));
    const before = comboInput(m.host);
    expect(m.host.querySelector('.add-icon')).not.toBeNull();
    await chooseRossi(m);
    strandFocusOnBody();
    const pending = consumePendingFocus();
    expect(pending).toEqual({ restoreId: 'dataElement.S1-2' });
    m.rerender(lookupNoId({ value: 'C1', displayText: 'ROSSI SPA' }));
    expect(m.host.querySelector('.add-icon')).toBeNull();
    expect(comboInput(m.host), 'la combo e\' stata rimontata dalla risposta').toBe(before);
    restoreFocus(pending!.restoreId);
    await nextFrame();
    expect(document.activeElement).toBe(before);
  });

  it('(a) a ritroso: piena senza navigateAdd -> vuota con navigateAdd, col fuoco: stesso input, fuoco conservato', () => {
    const m = mount(ComboControl, lookupNoId({ value: 'C1', displayText: 'ROSSI SPA' }));
    const before = comboInput(m.host);
    act(() => { before.focus(); });
    m.rerender(lookupNoId({ value: '', navigateAdd: ADD_ELEMENT }));
    expect(m.host.querySelector('.add-icon')).not.toBeNull();
    expect(comboInput(m.host)).toBe(before);
    expect(document.activeElement).toBe(before);
  });

  it('(b) resa FULL {id, vuota} senza navigateView -> {id, valore, navigateView}: stesso input, restoreId = id', async () => {
    const m = mount(ComboControl, lookupNoId({ id: 'dataElement' }));
    const before = comboInput(m.host);
    expect(m.host.querySelector('.nav-icon')).toBeNull();
    await chooseRossi(m);
    strandFocusOnBody();
    const pending = consumePendingFocus();
    expect(pending).toEqual({ restoreId: 'dataElement' });
    m.rerender(lookupNoId({ id: 'dataElement', value: 'C1', displayText: 'ROSSI SPA', navigateView: NAV_ELEMENT }));
    expect(m.host.querySelector('.nav-icon')).not.toBeNull();
    expect(comboInput(m.host), 'la combo e\' stata rimontata dalla risposta').toBe(before);
    restoreFocus(pending!.restoreId);
    await nextFrame();
    expect(document.activeElement).toBe(before);
  });

  it('(b) a ritroso: {id, valore, navigateView} -> {id, vuota} senza navigateView, col fuoco: stesso input, fuoco conservato', () => {
    const m = mount(ComboControl, lookupNoId({ id: 'dataElement', value: 'C1', displayText: 'ROSSI SPA', navigateView: NAV_ELEMENT }));
    const before = comboInput(m.host);
    act(() => { before.focus(); });
    m.rerender(lookupNoId({ id: 'dataElement', value: '' }));
    expect(m.host.querySelector('.nav-icon')).toBeNull();
    expect(comboInput(m.host)).toBe(before);
    expect(document.activeElement).toBe(before);
  });

  it('senza icone visibili la combo non prende il riquadro .post-decorations', () => {
    const m = mount(ComboControl, lookupNoId({ navigateView: NAV_ELEMENT }));
    expect(m.host.querySelector('.nav-icon')).toBeNull();
    expect(m.host.querySelector('.post-decorations')).toBeNull();
  });
});

/* 8. Commit all'uscita dal campo (useCommitReload): solo name, niente id ----- */

describe('SXADV-6353.8: testo/numero con reload, commit sul blur, controllo senza id', () => {
  const blur = (el: HTMLElement) => act(() => { el.blur(); });

  it('testo: scrivo, esco dal campo (fuoco su <body>) -> Post, restoreId = control.name', async () => {
    const m = mount(TextControl, { type: 'text', name: 'descr.S1-2', editable: true, reload: 'true', value: '' });
    const input = m.host.querySelector<HTMLInputElement>('input')!;
    type(input, 'abc');
    blur(input);
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    expect(m.onAction.mock.calls.at(-1)?.[0]).toBe('Post');
    expect(document.activeElement).toBe(document.body);
    expect(consumePendingFocus()).toEqual({ restoreId: 'descr.S1-2' });
  });

  it('numero: scrivo, esco dal campo (fuoco su <body>) -> Post, restoreId = control.name', async () => {
    const m = mount(NumberControl, { type: 'number', name: 'qta.S1-2', editable: true, reload: 'true', value: '' });
    const input = m.host.querySelector<HTMLInputElement>('input')!;
    type(input, '7');
    blur(input);
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
    expect(consumePendingFocus()).toEqual({ restoreId: 'qta.S1-2' });
  });

  it('testo: col TAB il fuoco e\' gia\' sul campo dopo (solo name) -> resta li\' (SXADV-5740.0)', async () => {
    const m = mount(TextControl, { type: 'text', name: 'descr.S1-2', editable: true, reload: 'true', value: '' });
    const next = mount(TextControl, { type: 'text', name: 'note.S1-2', editable: true, value: '' });
    const input = m.host.querySelector<HTMLInputElement>('input')!;
    type(input, 'abc');
    act(() => { next.host.querySelector<HTMLInputElement>('input')!.focus(); });
    await flush();
    expect(m.onAction).toHaveBeenCalled();
    expect(consumePendingFocus()).toEqual({ restoreId: 'note.S1-2' });
  });

  it('testo senza reload: uscita dal campo -> nessun ripristino armato', async () => {
    const m = mount(TextControl, { type: 'text', name: 'descr.S1-2', editable: true, value: '' });
    const input = m.host.querySelector<HTMLInputElement>('input')!;
    type(input, 'abc');
    blur(input);
    await flush();
    expect(m.onAction).not.toHaveBeenCalled();
    expect(consumePendingFocus()).toBeNull();
  });
});
