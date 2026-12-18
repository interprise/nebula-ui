// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ImpersonateModal from './ImpersonateModal';

// SXADV-6307 — "Impersona un utente": il server ora risponde con gli errori della
// Session (prima sempre {}). Contratto:
//  A. risposta con errors[] = la finestra resta aperta, onSuccess NON chiamato, e
//     sotto lo username compare il PRIMO messaggio non vuoto del server (es. il
//     lavoro in corso nella Sessione 1, JOB_IN_CORSO), non "Utente non trovato";
//  B. errors[] senza alcun messaggio (assenti, vuoti, solo spazi) = "Utente non trovato";
//  C. risposta senza errori ({} o errors: []) = finestra chiusa (onClose) e onSuccess chiamato;
//  D. la chiamata e' postAction2('Impersonate', { username }) con lo username ripulito.

const server = {
  chiamate: [] as Array<{ action: string; params: Record<string, string> }>,
  risposta: {} as unknown,
};

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  postAction2: async (action: string, params: Record<string, string>) => {
    server.chiamate.push({ action, params: { ...(params || {}) } });
    return server.risposta;
  },
}));

let root: Root | null = null;
let box: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  box?.remove();
  box = null;
  document.body.innerHTML = '';
  server.chiamate = [];
  server.risposta = {};
  vi.restoreAllMocks();
});

const attendi = (ms = 50) => new Promise((r) => setTimeout(r, ms));

const MSG_JOB = "C'e' un'elaborazione in corso nella Sessione 1: riprova quando e' terminata.";

async function monta() {
  const onClose = vi.fn();
  const onSuccess = vi.fn();
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  await act(async () => {
    root!.render(<ImpersonateModal open onClose={onClose} onSuccess={onSuccess} />);
  });
  await act(async () => { await attendi(); });
  return { onClose, onSuccess };
}

function campo(): HTMLInputElement {
  const el = document.querySelector('input[placeholder="Username"]') as HTMLInputElement | null;
  if (!el) throw new Error('campo Username non trovato');
  return el;
}

async function scrivi(testo: string) {
  const el = campo();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, testo);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function impersona() {
  const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('Impersona'));
  if (!btn) throw new Error('pulsante Impersona non trovato');
  await act(async () => { btn.click(); });
  for (let i = 0; i < 6; i++) await act(async () => { await attendi(30); });
}

function erroreDelCampo(): string {
  const n = document.querySelector('.ant-form-item-explain-error');
  return n?.textContent ?? '';
}

describe('SXADV-6307 ImpersonateModal — errori del server', () => {
  it('A. errore con messaggio: mostrato sotto lo username, finestra aperta, niente onSuccess', async () => {
    server.risposta = { errors: [{ type: 'ERROR', mnemonic: 'JOB_IN_CORSO', message: MSG_JOB }] };
    const { onClose, onSuccess } = await monta();
    await scrivi('  mario  ');
    await impersona();
    expect(server.chiamate).toEqual([{ action: 'Impersonate', params: { username: 'mario' } }]);
    expect(erroreDelCampo()).toBe(MSG_JOB);
    expect(erroreDelCampo()).not.toContain('Utente non trovato');
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('input[placeholder="Username"]')).not.toBeNull();
  });

  it('A2. il primo messaggio NON VUOTO vince (vuoti e spazi saltati)', async () => {
    server.risposta = {
      errors: [
        { type: 'ERROR', mnemonic: 'X' },
        { type: 'ERROR', mnemonic: 'Y', message: '' },
        { type: 'ERROR', mnemonic: 'Z', message: '   ' },
        { type: 'ERROR', mnemonic: 'IMPERSONATE_CHI', message: 'Utente PIPPO sconosciuto' },
        { type: 'ERROR', mnemonic: 'ALTRO', message: 'secondo messaggio' },
      ],
    };
    const { onSuccess } = await monta();
    await scrivi('pippo');
    await impersona();
    expect(erroreDelCampo()).toBe('Utente PIPPO sconosciuto');
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('B. errori senza messaggio: "Utente non trovato"', async () => {
    server.risposta = { errors: [{ type: 'ERROR', mnemonic: 'IMPERSONATE_CHI' }, { message: '  ' }] };
    const { onClose, onSuccess } = await monta();
    await scrivi('pippo');
    await impersona();
    expect(erroreDelCampo()).toBe('Utente non trovato');
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('C. risposta {} : chiude e chiama onSuccess', async () => {
    server.risposta = {};
    const { onClose, onSuccess } = await monta();
    await scrivi('mario');
    await impersona();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(erroreDelCampo()).toBe('');
  });

  it('C2. risposta con errors: [] : successo', async () => {
    server.risposta = { errors: [] };
    const { onClose, onSuccess } = await monta();
    await scrivi('mario');
    await impersona();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
