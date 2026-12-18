// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { UIControl } from '../types/ui';
import { withPostDecorations } from './decorations';

// SXADV-6353 — campo "lookup" con reload valorizzato col mouse: dopo la
// risposta il fuoco finisce su <body>. Causa principale da esprimere: le icone
// intorno al controllo dipendono dal VALORE (link "Apri dettaglio" solo con un
// valore, "+" solo a campo vuoto). Contratto:
//   la STRUTTURA che withPostDecorations mette intorno al controllo non dipende
//   dal valore: quando il valore passa da vuoto a pieno (o viceversa) e
//   un'icona compare o sparisce, React NON rimonta il controllo — lo stesso
//   nodo DOM resta nel documento e, se aveva il fuoco, lo conserva.
// Le regole di visibilita' delle icone (SXADV-6141) restano quelle di oggi:
// qui si ricontrollano accanto a ogni passaggio, perche' una correzione che
// stabilizza la struttura mostrando sempre le icone non e' una correzione.
//
// Cosa NON si prova qui: il rimontaggio dovuto a chi sta SOPRA (pannello di
// riga, ControlRenderer, chiave cambiata dalla risposta del server).

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const NAV = { command: 'NavigateView', navpath: 'S1-0.2,S1-4', controlName: 'dataElement' };
const ADD = { command: 'NavigateAdd', navpath: 'S1-0.2,S1-3', controlName: 'dataElement' };

const roots: Root[] = [];

function mount(over: Partial<UIControl>) {
  const onAction = vi.fn();
  const base = { name: 'dataElement.S1-2', type: 'combo', editable: true } as UIControl;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  const draw = (o: Partial<UIControl>) =>
    act(() => {
      root.render(<>{withPostDecorations(<input data-testid="campo" />, { ...base, ...o } as UIControl, 2, onAction)}</>);
    });
  draw(over);
  return {
    host,
    draw,
    input: () => host.querySelector<HTMLInputElement>('[data-testid="campo"]'),
    add: () => host.querySelector<HTMLElement>('.add-icon'),
    nav: () => host.querySelector<HTMLElement>('.nav-icon'),
  };
}

/** Monta col primo valore, mette il fuoco sul campo, ridisegna col secondo:
 *  il campo deve essere lo stesso nodo, ancora nel documento e col fuoco. */
function passaggio(over: Partial<UIControl>, from: unknown, to: unknown) {
  const m = mount({ ...over, value: from });
  const before = m.input()!;
  expect(before).not.toBeNull();
  act(() => { before.focus(); });
  expect(document.activeElement).toBe(before);
  m.draw({ ...over, value: to });
  const after = m.input();
  return { m, before, after };
}

function expectSameFocusedNode(r: ReturnType<typeof passaggio>) {
  expect(r.after, 'il controllo e\' stato rimontato: nodo DOM nuovo').toBe(r.before);
  expect(r.before.isConnected, 'il nodo di prima non e\' piu\' nel documento').toBe(true);
  expect(document.activeElement, 'il fuoco non e\' piu\' sul campo').toBe(r.before);
}

afterEach(() => {
  roots.splice(0).forEach((r) => act(() => r.unmount()));
  document.body.innerHTML = '';
});

describe('SXADV-6353: la struttura intorno al controllo non dipende dal valore', () => {
  describe('solo navigateView (icona "Apri dettaglio", il caso del ticket)', () => {
    it('vuoto -> pieno: stesso nodo, fuoco conservato, il link compare', () => {
      const r = passaggio({ navigateView: NAV }, '', 'C1');
      expectSameFocusedNode(r);
      expect(r.m.nav()).not.toBeNull();
    });

    it('pieno -> vuoto: stesso nodo, fuoco conservato, il link sparisce', () => {
      const r = passaggio({ navigateView: NAV }, 'C1', '');
      expectSameFocusedNode(r);
      expect(r.m.nav()).toBeNull();
    });

    it('null -> pieno: stesso nodo, fuoco conservato', () => {
      const r = passaggio({ navigateView: NAV }, null, 'C1');
      expectSameFocusedNode(r);
      expect(r.m.nav()).not.toBeNull();
    });
  });

  describe('solo navigateAdd senza withValue ("+" solo a campo vuoto)', () => {
    it('vuoto -> pieno: stesso nodo, fuoco conservato, il + sparisce', () => {
      const r = passaggio({ navigateAdd: ADD }, '', 'ROSSI');
      expectSameFocusedNode(r);
      expect(r.m.add()).toBeNull();
    });

    it('pieno -> vuoto: stesso nodo, fuoco conservato, il + compare', () => {
      const r = passaggio({ navigateAdd: ADD }, 'ROSSI', '');
      expectSameFocusedNode(r);
      expect(r.m.add()).not.toBeNull();
    });
  });

  describe('navigateView e navigateAdd senza withValue (le icone si scambiano)', () => {
    it('vuoto -> pieno: stesso nodo, fuoco conservato; + via, link dentro', () => {
      const r = passaggio({ navigateView: NAV, navigateAdd: ADD }, '', 'C1');
      expectSameFocusedNode(r);
      expect(r.m.nav()).not.toBeNull();
      expect(r.m.add()).toBeNull();
    });

    it('pieno -> vuoto: stesso nodo, fuoco conservato; link via, + dentro', () => {
      const r = passaggio({ navigateView: NAV, navigateAdd: ADD }, 'C1', '');
      expectSameFocusedNode(r);
      expect(r.m.nav()).toBeNull();
      expect(r.m.add()).not.toBeNull();
    });
  });

  describe('navigateView e navigateAdd con withValue (il + resta sempre)', () => {
    it('vuoto -> pieno: stesso nodo, fuoco conservato; + resta, link compare', () => {
      const r = passaggio({ navigateView: NAV, navigateAdd: { ...ADD, withValue: true } }, '', 'C1');
      expectSameFocusedNode(r);
      expect(r.m.nav()).not.toBeNull();
      expect(r.m.add()).not.toBeNull();
    });

    it('pieno -> vuoto: stesso nodo, fuoco conservato; + resta, link sparisce', () => {
      const r = passaggio({ navigateView: NAV, navigateAdd: { ...ADD, withValue: true } }, 'C1', '');
      expectSameFocusedNode(r);
      expect(r.m.nav()).toBeNull();
      expect(r.m.add()).not.toBeNull();
    });
  });

  describe('con tutte le altre decorazioni accese (obbligatorio, lente, aiuto, postPrompt)', () => {
    const tutte: Partial<UIControl> = {
      navigateView: NAV,
      navigateAdd: ADD,
      mandatory: true,
      navigateLookupCommand: 'NavigateLookup',
      lookupViewName: 'DataElementLookup',
      helpIcon: { viewName: 'DatiAnagrafiche', itemId: 'dataElement' },
      postPrompt: 'codice elemento',
    };

    it('vuoto -> pieno: stesso nodo, fuoco conservato', () => {
      expectSameFocusedNode(passaggio(tutte, '', 'C1'));
    });

    it('pieno -> vuoto: stesso nodo, fuoco conservato', () => {
      expectSameFocusedNode(passaggio(tutte, 'C1', ''));
    });
  });

  describe('solo obbligatorio (la stella)', () => {
    it('vuoto -> pieno: stesso nodo, fuoco conservato', () => {
      expectSameFocusedNode(passaggio({ mandatory: true }, '', 'x'));
    });

    it('pieno -> vuoto: stesso nodo, fuoco conservato', () => {
      expectSameFocusedNode(passaggio({ mandatory: true }, 'x', ''));
    });
  });

  describe('nessun descrittore: il valore che cambia non rimonta il controllo e non fa comparire icone ne\' riquadro', () => {
    it.each([
      ['vuoto -> pieno', '', 'C1'],
      ['pieno -> vuoto', 'C1', ''],
    ])('%s: stesso nodo, fuoco conservato, nessuna icona e nessun riquadro .post-decorations', (_n, from, to) => {
      const r = passaggio({}, from, to);
      expectSameFocusedNode(r);
      expect(r.m.host.querySelector('.post-decorations')).toBeNull();
      expect(r.m.nav()).toBeNull();
      expect(r.m.add()).toBeNull();
    });
  });

  // Revisione: nel CORE i descrittori stessi dipendono dal valore.
  //  (a) ListUIControl.renderData manda navigateAdd per riga solo se il record
  //      e' nuovo o il campo e' vuoto: la risposta col valore arriva SENZA.
  //  (b) resa FULL (control.id presente): navigateView solo se c'e' un valore:
  //      la risposta col campo vuoto arriva SENZA.
  // Anche cosi' il controllo non deve rimontarsi.
  describe('il descrittore compare/sparisce insieme al valore (rese del CORE)', () => {
    it('(a) {value:"", navigateAdd} -> {value:"AZ1"} senza navigateAdd: stesso nodo, fuoco conservato, niente +', () => {
      const m = mount({ value: '', navigateAdd: ADD });
      const before = m.input()!;
      act(() => { before.focus(); });
      expect(m.add()).not.toBeNull();
      m.draw({ value: 'AZ1' });
      expectSameFocusedNode({ m, before, after: m.input() });
      expect(m.add()).toBeNull();
    });

    it('(a) {value:"AZ1"} senza navigateAdd -> {value:"", navigateAdd}: stesso nodo, fuoco conservato, + compare', () => {
      const m = mount({ value: 'AZ1' });
      const before = m.input()!;
      act(() => { before.focus(); });
      m.draw({ value: '', navigateAdd: ADD });
      expectSameFocusedNode({ m, before, after: m.input() });
      expect(m.add()).not.toBeNull();
    });

    it('(b) {id, value:""} -> {id, value:"AZ1", navigateView}: stesso nodo, fuoco conservato, link compare', () => {
      const m = mount({ id: 'dataElement', value: '' });
      const before = m.input()!;
      act(() => { before.focus(); });
      m.draw({ id: 'dataElement', value: 'AZ1', navigateView: NAV });
      expectSameFocusedNode({ m, before, after: m.input() });
      expect(m.nav()).not.toBeNull();
    });

    it('(b) {id, value:"AZ1", navigateView} -> {id, value:""}: stesso nodo, fuoco conservato, link sparisce', () => {
      const m = mount({ id: 'dataElement', value: 'AZ1', navigateView: NAV });
      const before = m.input()!;
      act(() => { before.focus(); });
      expect(m.nav()).not.toBeNull();
      m.draw({ id: 'dataElement', value: '' });
      expectSameFocusedNode({ m, before, after: m.input() });
      expect(m.nav()).toBeNull();
    });

    it.each<[string, Partial<UIControl>]>([
      ['obbligatorio', { mandatory: true }],
      ['lente lookup', { navigateLookupCommand: 'NavigateLookup', lookupViewName: 'DataElementLookup' }],
      ['aiuto', { helpIcon: { viewName: 'DatiAnagrafiche', itemId: 'dataElement' } }],
      ['postPrompt', { postPrompt: 'codice elemento' }],
    ])('decorazione "%s" che compare e poi sparisce: stesso nodo, fuoco conservato', (_n, deco) => {
      const m = mount({ value: 'AZ1' });
      const before = m.input()!;
      act(() => { before.focus(); });
      m.draw({ value: 'AZ1', ...deco });
      expectSameFocusedNode({ m, before, after: m.input() });
      m.draw({ value: 'AZ1' });
      expectSameFocusedNode({ m, before, after: m.input() });
    });
  });

  // Impaginazione: senza nessuna icona visibile il controllo sta nella cella
  // come se fosse da solo, senza il riquadro .post-decorations.
  describe('senza icone visibili niente riquadro .post-decorations', () => {
    it.each<[string, Partial<UIControl>]>([
      ['nessun descrittore, vuoto', { value: '' }],
      ['nessun descrittore, pieno', { value: 'AZ1' }],
      ['navigateView a campo vuoto', { value: '', navigateView: NAV }],
      ['navigateAdd senza withValue con un valore', { value: 'AZ1', navigateAdd: ADD }],
      ['navigateView con valore null', { value: null, navigateView: NAV }],
    ])('%s', (_n, over) => {
      const m = mount(over);
      expect(m.nav()).toBeNull();
      expect(m.add()).toBeNull();
      expect(m.host.querySelector('.post-decorations')).toBeNull();
      expect(m.input()).not.toBeNull();
    });

    it('dopo il passaggio pieno -> vuoto con solo navigateView: il riquadro se ne va (e il nodo resta)', () => {
      const r = passaggio({ navigateView: NAV }, 'AZ1', '');
      expectSameFocusedNode(r);
      expect(r.m.host.querySelector('.post-decorations')).toBeNull();
    });

    it('dopo il passaggio vuoto -> pieno con solo navigateAdd: il riquadro se ne va (e il nodo resta)', () => {
      const r = passaggio({ navigateAdd: ADD }, '', 'AZ1');
      expectSameFocusedNode(r);
      expect(r.m.host.querySelector('.post-decorations')).toBeNull();
    });
  });

  describe('a valore invariato nulla cambia (controllo di coerenza)', () => {
    it('ridisegno con lo stesso valore e navigateView: stesso nodo', () => {
      expectSameFocusedNode(passaggio({ navigateView: NAV }, 'C1', 'C1'));
    });
  });
});
