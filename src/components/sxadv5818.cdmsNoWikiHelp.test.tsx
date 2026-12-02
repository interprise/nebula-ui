// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { prerender } from 'react-dom/static';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
import type { LoginInfo } from '../types/ui';

// (@testing-library/react non e' installato nel progetto: il montaggio in DOM usa
// react-dom/client + act, come gli altri test jsdom del repo.)
//
// SXADV-5818.2 (decisione del responsabile e della tester): nel Documentale la
// barra laterale delle funzioni NON offre piu' il pulsante «Aiuto» che apriva in
// una nuova finestra loginInfo.wikiUrl (vecchia wiki di documentazione, sito
// dismesso: la documentazione oggi sta nel database, aiuti per campo). Vale
// qualunque cosa mandi il server: anche con wikiUrl valorizzato.
// Il pulsante «Aiuto» del gestionale (widget Freshworks, loginInfo.assistenza)
// e' un'altra funzione e resta.
//
// Montaggio come in sxadv5955.appBarOrder.test.tsx: Shell resa davvero, la
// modalita' documentale ottenuta intercettando il solo stato iniziale 'menu',
// Tooltip sostituito da un contenitore che ne espone il titolo.

const mode = vi.hoisted(() => ({ startInCdms: false }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const useState = ((init: unknown) =>
    actual.useState(mode.startInCdms && init === 'menu' ? 'cdms' : init)) as typeof actual.useState;
  return { ...actual, default: { ...actual, useState }, useState };
});

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const Tooltip = ({ title, children }: { title?: React.ReactNode; children?: React.ReactNode }) =>
    React.createElement('span', { 'data-tooltip': typeof title === 'string' ? title : '' }, children);
  return { ...actual, Tooltip };
});

vi.mock('./BannerCard', () => ({ default: () => null }));
vi.mock('./CdmsTree', () => ({ default: () => null }));

// Nessuna richiesta reale al server durante il montaggio in jsdom: le sole
// funzioni asincrone (le chiamate HTTP) rispondono vuoto; quelle sincrone
// (sottoscrizioni, stato locale) restano vere.
vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>();
  const stub = async () => ({});
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(actual)) {
    out[k] = typeof v === 'function' && v.constructor.name === 'AsyncFunction' ? stub : v;
  }
  return out;
});

// jsdom non ha ResizeObserver: la Shell lo usa per misurare, qui basta che esista.
if (!('ResizeObserver' in globalThis)) {
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const { default: Shell } = await import('./Shell');

const WIKI = 'https://wiki.example/';

// Il login come lo manda il server: wikiUrl puo' ancora arrivare (run property
// wiki.url.<runMode>) anche se il client non lo considera piu'; per questo il
// letterale e' asserito e non annotato (il tipo LoginInfo puo' non avere wikiUrl).
const fullLogin = {
  login: '44AMM',
  profile: 'AMM',
  customerKey: '44',
  cdms: true,
  cdmsAdmin: true,
  wikiUrl: WIKI,
  emailSent: true,
  agendaList: true,
  avvisi: true,
  areaDocumenti: true,
  notifications: true,
  assistenza: true,
  banners: [{ text: 'banner' }],
} as LoginInfo;

const shell = (loginInfo: LoginInfo) => (
  <Shell menuItems={[]} loginInfo={loginInfo} onLogout={() => {}} onReloadMenu={() => {}} />
);

/** Markup della sola app bar, resa lato server. */
async function appBarHtml(loginInfo: LoginInfo): Promise<string> {
  const { prelude } = await prerender(shell(loginInfo));
  const html = await new Response(prelude).text();
  const start = html.indexOf('class="app-bar"');
  expect(start, 'la app bar non e\' stata resa').toBeGreaterThanOrEqual(0);
  const end = html.indexOf('class="sidebar"', start);
  return html.slice(start, end < 0 ? undefined : end);
}

/** Tooltip dei pulsanti della app bar, nell'ordine del markup. */
async function appBarTooltips(loginInfo: LoginInfo): Promise<string[]> {
  const bar = await appBarHtml(loginInfo);
  return [...bar.matchAll(/data-tooltip="([^"]*)"/g)].map((m) => m[1].replace(/&#x27;/g, "'"));
}

const short = (t: string) => (t.startsWith('Schermo intero') ? 'Schermo intero' : t);

let openSpy: { mock: { calls: unknown[][] }; mockRestore: () => void };
let mounted: { root: Root; el: HTMLElement } | null = null;

/** Monta la Shell in jsdom e restituisce la app bar. */
async function mountAppBar(loginInfo: LoginInfo): Promise<HTMLElement> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted = { root, el };
  await act(async () => { root.render(shell(loginInfo)); });
  const appBar = el.querySelector('.app-bar') as HTMLElement | null;
  expect(appBar, 'la app bar non e\' stata resa').not.toBeNull();
  return appBar!;
}

async function click(b: Element) {
  await act(async () => { (b as HTMLElement).click(); });
}

beforeEach(() => {
  mode.startInCdms = false;
  openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
});

afterEach(() => {
  if (mounted) {
    const m = mounted;
    act(() => m.root.unmount());
    m.el.remove();
    mounted = null;
  }
  openSpy.mockRestore();
});

describe('SXADV-5818.2: nel Documentale niente pulsante Aiuto verso la wiki', () => {
  it('modalita\' documentale con wikiUrl e cdmsAdmin: la barra non ha nessun pulsante «Aiuto»', async () => {
    mode.startInCdms = true;
    const t = (await appBarTooltips(fullLogin)).map(short);
    // le funzioni del documentale ci sono (la barra e' davvero quella del documentale)
    expect(t).toContain('Gestionale');
    expect(t).toContain('Gestione Profili');
    expect(t).toContain('Gestione Utenti');
    expect(t).toContain('Aggiungi Albero');
    expect(t).toContain('Cestino');
    expect(t).not.toContain('Aiuto');
  });

  it('modalita\' documentale: nessun pulsante della barra si chiama «Aiuto» (aria-label) ne\' porta l\'icona della wiki', async () => {
    mode.startInCdms = true;
    const bar = await appBarHtml(fullLogin);
    expect(bar).not.toMatch(/aria-label="Aiuto"/);
    // ReadOutlined, l'icona del vecchio pulsante wiki
    expect(bar).not.toMatch(/aria-label="read"/);
    expect(bar).not.toContain('wiki.example');
  });

  it('modalita\' documentale: le funzioni restano tutte e nello stesso ordine (Gestionale, Gestione Profili, Gestione Utenti, Aggiungi Albero, Cestino) e la barra finisce col Cestino', async () => {
    mode.startInCdms = true;
    const t = (await appBarTooltips(fullLogin)).map(short);
    const i = t.indexOf('Gestionale');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(t.slice(i)).toEqual(['Gestionale', 'Gestione Profili', 'Gestione Utenti', 'Aggiungi Albero', 'Cestino']);
  });

  it('modalita\' documentale, montata nel DOM: premendo ogni pulsante della barra non si apre mai la wiki (window.open mai chiamata verso wikiUrl)', async () => {
    mode.startInCdms = true;
    const appBar = await mountAppBar(fullLogin);
    // Esci e Cambio Password aprono flussi di sessione, Schermo intero cambia la
    // resa, Gestionale esce dal documentale (e ridisegnerebbe la barra sotto i
    // clic successivi): fuori dal perimetro.
    const fuori = (l: string) => l === 'Esci' || l === 'Cambio Password' || l === 'Gestionale' || l.startsWith('Schermo intero');
    const etichette = [...appBar.querySelectorAll('button')]
      .map((b) => b.getAttribute('aria-label') ?? '')
      .filter((l) => !fuori(l));
    expect(etichette.length).toBeGreaterThan(0);
    let premuti = 0;
    for (const [i, l] of etichette.entries()) {
      // si ricerca il pulsante a ogni giro: un clic precedente puo' aver ridisegnato la barra
      const b = [...mounted!.el.querySelectorAll('.app-bar button')].filter((x) => (x.getAttribute('aria-label') ?? '') === l)[
        etichette.slice(0, i).filter((y) => y === l).length
      ];
      if (!b) continue;
      premuti++;
      try { await click(b); } catch { /* un gestore che fallisce non e' oggetto di questa prova */ }
    }
    // ogni pulsante della barra e' stato davvero premuto: la prova non passa a vuoto
    expect(premuti).toBe(etichette.length);
    const versoWiki = openSpy.mock.calls.filter((c) => String(c[0] ?? '').includes('wiki.example'));
    expect(versoWiki).toEqual([]);
  });

  it('modalita\' documentale anche senza cdmsAdmin: con wikiUrl nessun «Aiuto», resta il Cestino', async () => {
    mode.startInCdms = true;
    const t = (await appBarTooltips({ ...fullLogin, cdmsAdmin: false })).map(short);
    expect(t).not.toContain('Aiuto');
    expect(t).toContain('Cestino');
    expect(t).not.toContain('Gestione Utenti');
  });
});

describe('SXADV-5818.2: il pulsante «Aiuto» del gestionale (Freshworks) resta', () => {
  it('modalita\' gestionale con assistenza: il pulsante «Aiuto» c\'e\', fra Area Documenti e Avvisi', async () => {
    const t = (await appBarTooltips(fullLogin)).map(short);
    expect(t).toContain('Aiuto');
    expect(t.slice(t.indexOf('Area Documenti'), t.indexOf('Area Documenti') + 3)).toEqual(['Area Documenti', 'Aiuto', 'Avvisi']);
  });

  it('modalita\' gestionale: l\'Aiuto apre il widget Freshworks e non la wiki', async () => {
    const fw = vi.fn();
    (window as unknown as Record<string, unknown>).FreshworksWidget = fw;
    try {
      const appBar = await mountAppBar(fullLogin);
      const aiuto = appBar.querySelector('button[aria-label="Aiuto"]');
      expect(aiuto, 'pulsante Aiuto del gestionale assente').not.toBeNull();
      await click(aiuto!);
      expect(fw).toHaveBeenCalledWith('open');
      expect(openSpy.mock.calls.filter((c) => String(c[0] ?? '').includes('wiki.example'))).toEqual([]);
    } finally {
      delete (window as unknown as Record<string, unknown>).FreshworksWidget;
    }
  });

  it('modalita\' gestionale senza assistenza: niente «Aiuto» (anche con wikiUrl valorizzato)', async () => {
    const t = (await appBarTooltips({ ...fullLogin, assistenza: false })).map(short);
    expect(t).not.toContain('Aiuto');
  });
});
