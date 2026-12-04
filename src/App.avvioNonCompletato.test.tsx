// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Avvio dell'applicazione non completato — contratto lato client.
//
// Scritto da chi NON implementa: prova quello che il server promette e quello che
// fa il client legacy ExtJS, non come e' fatta App.tsx. Quando l'applicazione sul
// server non ha finito di partire, OGNI richiesta, compresa la prima GetConfig,
// risponde
//   {"initFailed":true,"errors":[{"type":"ERROR","message":"Avvio dell'applicazione
//    non completato: ...  Correggere la causa e riavviare il servizio."}]}
// Il legacy mostra il messaggio in un riquadro e non apre ne' il login ne' il menu.
// App deve fare lo stesso: pannello col titolo "Avvio dell'applicazione non
// completato" e il testo integrale del server; niente form di login, niente
// JSONMenu/login, niente redirect. Una GetConfig normale non cambia comportamento.
//
// DOM vero (jsdom), antd vero, LoginForm vera. Sostituiti: `services/api` (il
// server), il caricatore del plugin dei controlli, il widget dell'agente e la
// Shell (dopo il login: qui interessa solo SE si arriva al menu, non come appare).
// Ogni fetch che sfuggisse al mock di api e' registrata e risponde in errore.

const server = vi.hoisted(() => ({
  config: {} as unknown,
  calls: [] as string[],
  fetches: [] as string[],
}));

vi.mock('./services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./services/api')>();
  const menu = {
    loginfo: { login: 'u', profile: 'p' },
    menu: [],
  };
  return {
    ...actual,
    getConfig: vi.fn(async () => {
      server.calls.push('getConfig');
      return server.config;
    }),
    login: vi.fn(async () => {
      server.calls.push('login');
      return menu;
    }),
    reloadMenu: vi.fn(async () => {
      server.calls.push('reloadMenu');
      return menu;
    }),
    executeMenuItem: vi.fn(async () => {
      server.calls.push('executeMenuItem');
      return {};
    }),
    logout: vi.fn(async () => {
      server.calls.push('logout');
      return {};
    }),
    postAction: vi.fn(async (action: string) => {
      server.calls.push('postAction:' + action);
      return {};
    }),
    postAction2: vi.fn(async (action: string) => {
      server.calls.push('postAction2:' + action);
      return {};
    }),
  };
});

vi.mock('./controls/loadPlugin', () => ({
  loadControlPlugin: vi.fn(async () => {}),
}));

vi.mock('./services/agentWidget', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./services/agentWidget')>()),
  syncAgentWidget: vi.fn(),
}));

vi.mock('./components/Shell', () => ({
  default: () => <div data-testid="shell-stub">SHELL</div>,
}));

import App from './App';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
if (!window.matchMedia) {
  const noop = () => {};
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, onchange: null,
    addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const TITOLO = "Avvio dell'applicazione non completato";
const MSG =
  "Avvio dell'applicazione non completato: java.lang.ClassNotFoundException: x.Y. " +
  'Correggere la causa e riavviare il servizio.';

let container: HTMLDivElement;
let root: Root;
let consoleError: ReturnType<typeof vi.spyOn>;
let hrefAtStart: string;

async function flush(rounds = 10) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function mount(config: unknown) {
  server.config = config;
  await act(async () => {
    root.render(<App />);
  });
  await flush();
}

function text(): string {
  return container.textContent ?? '';
}

function hasLoginForm(): boolean {
  return (
    container.querySelector('input[type="password"]') !== null ||
    container.querySelector('input[placeholder="Username"]') !== null
  );
}

function menuOrLoginCalled(): string[] {
  return server.calls.filter(
    (c) => c === 'login' || c === 'reloadMenu' || c === 'executeMenuItem' || c === 'postAction2:JSONMenu',
  );
}

function navigationAttempts(): string[] {
  // jsdom non naviga: un'assegnazione a location.href produce un errore
  // "Not implemented: navigation" sulla console virtuale.
  return consoleError.mock.calls
    .map((a: unknown[]) => a.map((x: unknown) => String((x as { message?: string })?.message ?? x)).join(' '))
    .filter((s: string) => /navigation/i.test(s));
}

beforeEach(() => {
  server.calls = [];
  server.fetches = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      server.fetches.push(String(url));
      throw new Error('fetch non previsto nel test: ' + String(url));
    }),
  );
  consoleError = vi.spyOn(console, 'error');
  hrefAtStart = window.location.href;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  consoleError.mockRestore();
  vi.unstubAllGlobals();
});

describe('GetConfig risponde initFailed: avvio non completato', () => {
  const failed = { initFailed: true, errors: [{ type: 'ERROR', message: MSG }] };

  it('mostra il pannello col titolo "Avvio dell\'applicazione non completato" e il messaggio integrale del server', async () => {
    await mount(failed);
    expect(text()).toContain(TITOLO);
    expect(text()).toContain(MSG);
  });

  it('non mostra il form di login (niente username ne\' password)', async () => {
    await mount(failed);
    expect(hasLoginForm()).toBe(false);
  });

  it('non chiama ne\' il login ne\' il menu (JSONMenu) e non apre la Shell', async () => {
    await mount(failed);
    expect(server.calls).toContain('getConfig');
    expect(menuOrLoginCalled()).toEqual([]);
    expect(container.querySelector('[data-testid="shell-stub"]')).toBeNull();
  });

  it('non fa redirect, nemmeno se la risposta porta anche un campo redirect', async () => {
    await mount({ ...failed, redirect: 'https://idp.example.invalid/login' });
    expect(navigationAttempts()).toEqual([]);
    expect(window.location.href).toBe(hrefAtStart);
    expect(text()).toContain(MSG);
  });

  it('non fa redirect, nemmeno se la risposta dice anche loggedIn:true (niente menu)', async () => {
    await mount({ ...failed, loggedIn: true });
    expect(menuOrLoginCalled()).toEqual([]);
    expect(text()).toContain(MSG);
    expect(container.querySelector('[data-testid="shell-stub"]')).toBeNull();
  });

  it('con piu\' errori li mostra tutti', async () => {
    const m2 = 'Secondo errore: connessione al database rifiutata.';
    const m3 = 'Terzo errore: configurazione mancante.';
    await mount({
      initFailed: true,
      errors: [
        { type: 'ERROR', message: MSG },
        { type: 'ERROR', message: m2 },
        { type: 'WARNING', message: m3 },
      ],
    });
    expect(text()).toContain(TITOLO);
    expect(text()).toContain(MSG);
    expect(text()).toContain(m2);
    expect(text()).toContain(m3);
    expect(hasLoginForm()).toBe(false);
  });

  it('con errors vuoto mostra comunque il pannello e un testo di ripiego non vuoto', async () => {
    await mount({ initFailed: true, errors: [] });
    expect(text()).toContain(TITOLO);
    // oltre al titolo deve esserci qualcosa da leggere
    expect(text().replace(TITOLO, '').trim().length).toBeGreaterThan(0);
    expect(hasLoginForm()).toBe(false);
    expect(menuOrLoginCalled()).toEqual([]);
  });

  it('senza errors mostra comunque il pannello e un testo di ripiego non vuoto', async () => {
    await mount({ initFailed: true });
    expect(text()).toContain(TITOLO);
    expect(text().replace(TITOLO, '').trim().length).toBeGreaterThan(0);
    expect(hasLoginForm()).toBe(false);
    expect(menuOrLoginCalled()).toEqual([]);
  });

  it('nessuna richiesta di rete sfugge al mock di api', async () => {
    await mount(failed);
    expect(server.fetches).toEqual([]);
  });
});

describe('GetConfig normale: comportamento invariato', () => {
  it('risposta vuota {} → form di login, nessun pannello di avvio fallito', async () => {
    await mount({});
    expect(hasLoginForm()).toBe(true);
    expect(text()).not.toContain(TITOLO);
    expect(menuOrLoginCalled()).toEqual([]);
  });

  it('{loginTitle:"X"} → form di login col titolo, nessun pannello di avvio fallito', async () => {
    await mount({ loginTitle: 'Titolo di prova XYZ' });
    expect(hasLoginForm()).toBe(true);
    expect(text()).toContain('Titolo di prova XYZ');
    expect(text()).not.toContain(TITOLO);
  });

  it('loggedIn:true senza initFailed → carica il menu, nessun pannello di avvio fallito', async () => {
    await mount({ loggedIn: true });
    expect(server.calls).toContain('reloadMenu');
    expect(text()).not.toContain(TITOLO);
    expect(hasLoginForm()).toBe(false);
  });

  it('initFailed:false esplicito → trattato come normale (form di login)', async () => {
    await mount({ initFailed: false });
    expect(hasLoginForm()).toBe(true);
    expect(text()).not.toContain(TITOLO);
  });

  it('initFailed:false con errors → nessun pannello di avvio fallito', async () => {
    await mount({ initFailed: false, errors: [{ type: 'ERROR', message: 'Messaggio qualsiasi' }] });
    expect(text()).not.toContain(TITOLO);
  });

  it('initFailed:false e loggedIn:true → carica il menu come sempre', async () => {
    await mount({ initFailed: false, loggedIn: true });
    expect(server.calls).toContain('reloadMenu');
    expect(text()).not.toContain(TITOLO);
  });
});
