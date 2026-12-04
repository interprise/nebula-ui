import * as React from 'react';
import { useState, useCallback, useEffect } from 'react';
import { ConfigProvider, App as AntApp } from 'antd';
import * as Antd from 'antd';
import * as AntdIcons from '@ant-design/icons';
import * as AgGrid from 'ag-grid-community';
import * as AgGridReact from 'ag-grid-react';
import itIT from 'antd/locale/it_IT';
import LoginForm from './components/LoginForm';
import Shell from './components/Shell';
import { UiModeProvider } from './hooks/UiModeProvider';
import { DensityContext, DENSITY_FONT_SIZE, useDensityStore } from './hooks/density';
import type { LoginInfo, MenuItem, SessionPanel } from './types/ui';
import * as api from './services/api';

// Register CORE framework controls synchronously. The application-specific
// plugin is loaded dynamically after GetConfig from the URL the server
// provides, so another app on the framework can ship its own plugin bundle
// without touching entrasp-ui source.
import { registerBuiltinControls } from './controls/builtins';
import { registerControl, registerControls, registerCellRenderable } from './controls/registry';
import { loadControlPlugin } from './controls/loadPlugin';
import type { HostAPI } from './controls/hostApi';
import { SidContext } from './components/ViewRenderer';
import { useFeedback } from './hooks/feedback';
import { serverHtml, HTML_POLICY } from './services/serverHtml';
import { syncAgentWidget } from './services/agentWidget';
registerBuiltinControls();

const DEFAULT_CONTROLS_PLUGIN_URL = '/entrasp/app-plugins/entrasp-controls.js';

// SSO landing parameters. When CNAAuthenticator (or another custom Authenticator
// configured for the app) bounces the user to an external IdP — Sixtema's Piero
// via tkt, OIDC via code/state/scope, or Nebula FE via nebfe — the IdP
// redirects back to /entrasp/app/ with these query params. The SPA forwards
// them on the first JSONMenu POST so the server-side Authenticator can validate
// them and establish the session, then strips them from the URL bar.
const SSO_PARAM_NAMES = ['tkt', 'code', 'scope', 'state', 'nebfe', 'token'] as const;

const initialSsoParams: Record<string, string> = (() => {
  if (typeof window === 'undefined') return {};
  const search = new URLSearchParams(window.location.search);
  const out: Record<string, string> = {};
  let found = false;
  for (const k of SSO_PARAM_NAMES) {
    const v = search.get(k);
    if (v) { out[k] = v; found = true; }
  }
  if (found) {
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  }
  return out;
})();

const hostApi: HostAPI = {
  React,
  antd: Antd,
  icons: AntdIcons,
  agGrid: AgGrid,
  agGridReact: AgGridReact,
  registry: { registerControl, registerControls, registerCellRenderable },
  // Servizi che il plugin non puo' rifarsi da solo (endpoint dei download e
  // degli upload, sid della scheda corrente). SXADV-5869.
  services: {
    triggerDownload: api.triggerDownload,
    uploadFile: api.uploadFile,
    useSid: () => React.useContext(SidContext),
    useFeedback,
    serverHtml: (html, policy) => serverHtml(html, HTML_POLICY[policy]),
  },
};

const App: React.FC = () => {
  const [loggedIn, setLoggedIn] = useState(false);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [showLogin, setShowLogin] = useState(true);
  const [loginError, setLoginError] = useState<string>();
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginTitle, setLoginTitle] = useState<string>();
  const [loginInfo, setLoginInfo] = useState<LoginInfo | null>(null);
  /* Avvio dell'applicazione non completato (CORE: GetConfig risponde
     `{initFailed:true, errors:[...]}` quando Application.init() e' fallito).
     Al posto di login e menu si mostra il messaggio del server con la causa:
     senza, la maschera di login tornava a ogni tentativo con l'errore solo
     dopo l'invio delle credenziali. Come il legacy, che mostra il messaggio e
     non apre ne' login ne' menu. */
  const [startupError, setStartupError] = useState<string>();
  // Densita' tipografica scelta dall'utente (SXADV-5745). Sta qui e non piu' in
  // basso perche' il corpo del carattere e' un token del tema antd: va noto
  // prima che il ConfigProvider costruisca il tema, non dopo. La preferenza e'
  // di quel login, non del browser, quindi lo store vuole sapere chi e'
  // collegato: `loginfo.login` (SXADV-5745.E).
  const density = useDensityStore(loginInfo?.login);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  // Sessioni gia' vive sul server quando la pagina si carica. Dopo un F5 le
  // Session sopravvivono (stanno nell'HttpSession) e il JSONMenu le elenca:
  // la Shell ci ricostruisce le schede invece di ripartire dalla Home
  // (SXADV-5658).
  const [sessionPanels, setSessionPanels] = useState<SessionPanel[]>([]);
  // Tetto alle sessioni contemporanee (run property `session.limit`, 0 =
  // nessun limite): oltre, la Shell non lascia aprire altre schede.
  const [sessionLimit, setSessionLimit] = useState(0);

  const loadMenu = useCallback(async (extra: Record<string, string> = {}) => {
    try {
      const resp = await api.reloadMenu(extra);
      if (resp.redirect) {
        window.location.href = resp.redirect;
        return;
      }
      // Senza identita' la Shell non si puo' montare (vedi la guardia nel
      // render): si riapre la maschera, che e' l'unica cosa sensata da
      // mostrare a chi non risulta collegato.
      if (resp.loginfo) setLoginInfo(resp.loginfo);
      else setShowLogin(true);
      if (resp.children) setMenuItems(resp.children);
      if (resp.panels) setSessionPanels(resp.panels);
      if (resp.sessionLimit != null) setSessionLimit(resp.sessionLimit);
      setLoggedIn(true);
    } catch {
      // Auto-login failed, show login form
      setShowLogin(true);
    }
  }, []);

  useEffect(() => {
    // The control plugin loads exactly once per page load, so anything that
    // skips this call leaves the app without the entrasp custom controls for
    // the rest of the session: ControlRenderer then falls back to a text input
    // and an object-valued control (ruoli, contatti, …) renders as
    // "[object Object]" with nothing in the console to explain it. Load it
    // outside the GetConfig promise chain so a failing/500 GetConfig — which
    // happens while the server is restarting — can no longer take the controls
    // down with it. `controlsPluginUrl` only ever overrides the default path,
    // so the default is a safe standalone fallback.
    const loadPlugin = (url: string) =>
      // Cache-bust the dynamically imported plugin bundle. It is imported once
      // at startup, so without this the browser pins the previously cached
      // module and a freshly deployed plugin (new controls/fixes) is never
      // picked up until a manual hard-refresh.
      loadControlPlugin(url + (url.includes('?') ? '&' : '?') + 'v=' + Date.now(), hostApi);
    const configPromise = api.getConfig();
    const pluginLoaded = configPromise
      .then((resp) => (resp as Record<string, unknown>).controlsPluginUrl as string | undefined)
      .catch(() => undefined)
      .then((url) => loadPlugin(url || DEFAULT_CONTROLS_PLUGIN_URL));
    configPromise.then(async (resp) => {
      const raw = resp as Record<string, unknown>;
      if (raw.initFailed === true) {
        const errs = (raw.errors as { message?: string }[] | undefined) ?? [];
        const msg = errs.map((e) => e.message).filter(Boolean).join('\n');
        setStartupError(msg || "Avvio dell'applicazione non completato.");
        setShowLogin(false);
        setConfigLoaded(true);
        return;
      }
      if (raw.loginTitle) setLoginTitle(raw.loginTitle as string);
      await pluginLoaded;
      // If the server returned an SSO redirect URL and we're not in the
      // middle of consuming an SSO callback, bounce to the IdP directly.
      // When initialSsoParams is non-empty the IdP just sent us back —
      // those params must be validated via JSONMenu, not redirected away.
      if (raw.redirect && Object.keys(initialSsoParams).length === 0) {
        window.location.href = raw.redirect as string;
        return;
      }
      if (raw.loggedIn === true || raw.authenticatorName) {
        // Skip login form — already authenticated or SSO authenticator
        setShowLogin(false);
        loadMenu(initialSsoParams);
      } else {
        setShowLogin(true);
      }
      setConfigLoaded(true);
    }).catch(() => {
      setShowLogin(true);
      setConfigLoaded(true);
    });
  }, [loadMenu]);

  const handleLogin = useCallback(async (username: string, password: string) => {
    setLoginLoading(true);
    setLoginError(undefined);
    try {
      const resp = await api.login(username, password);
      if (resp.redirect) {
        window.location.href = resp.redirect;
        return;
      }
      if ((resp as Record<string, unknown>).notLoggedIn) {
        setLoginError((resp as Record<string, unknown>).msg as string || 'Login fallita. Verificare username e password.');
        return;
      }
      if (resp.errors && resp.errors.length > 0) {
        setLoginError(resp.errors.map((e) => e.message).join('\n'));
        return;
      }
      /* Il collegamento puo' fallire anche SENZA `notLoggedIn` e senza errori:
         CORE risponde `{changePassword:true}` quando la password e' scaduta
         (`ChangePasswordException`) e `{loginDisabled:true}` per un'utenza
         sospesa. In entrambi i casi non c'e' `loginfo`, ma il codice tirava
         dritto fino a `setLoggedIn(true)` e la Shell si schiantava sul
         `loginInfo!` nullo: schermata bianca al posto del motivo.

         Sono percorsi del solo StandardAuthenticator, quindi si vedono solo
         dove non c'e' l'SSO — in sviluppo (vedi la sezione sul collegamento nel
         CLAUDE.md di ui-new). Costano comunque il tempo di capire se si e'
         trovato un difetto o un incidente del banco di prova. */
      const raw = resp as Record<string, unknown>;
      if (raw.changePassword === true) {
        setLoginError("La password e' scaduta: va cambiata prima di poter accedere.");
        return;
      }
      if (raw.loginDisabled === true) {
        setLoginError("Utenza non abilitata all'accesso.");
        return;
      }
      if (resp.loginfo) {
        setLoginInfo(resp.loginfo);
      }
      if (resp.children) {
        setMenuItems(resp.children);
      }
      if (resp.panels) setSessionPanels(resp.panels);
      if (resp.sessionLimit != null) setSessionLimit(resp.sessionLimit);
      setLoggedIn(true);
    } catch (e) {
      setLoginError(`Errore di connessione: ${e}`);
    } finally {
      setLoginLoading(false);
    }
  }, []);

  const handleReloadMenu = useCallback(async () => {
    try {
      const resp = await api.reloadMenu();
      if (resp.loginfo) setLoginInfo(resp.loginfo);
      if (resp.children) setMenuItems(resp.children);
    } catch (e) {
      console.error('Menu reload failed:', e);
    }
  }, []);

  const handleLogout = useCallback(async () => {
    let redirect: string | undefined;
    try {
      const resp = await api.logout();
      redirect = resp?.redirect;
    } catch {
      // ignore
    }
    setLoggedIn(false);
    setLoginInfo(null);
    setMenuItems([]);
    /* Dopo un auto-login (F5 con la sessione ancora viva) `showLogin` e' false,
       perche' la maschera era stata saltata. Senza rimetterlo a true l'uscita
       lasciava la pagina bianca: niente Shell, e nemmeno la maschera. Con l'SSO
       non si nota, perche' il `logout` dell'autenticatore torna sempre un
       redirect e si naviga via prima; senza SSO non c'e' redirect e la pagina
       resta li'. */
    setShowLogin(true);
    // For PIS (Piero) logout the server returns the OIDC end_session URL; navigating
    // there is what actually clears the OP session. Without this, the user stays
    // signed in at the IdP and the next page load silently re-authenticates.
    if (redirect) {
      window.location.href = redirect;
    }
  }, []);

  // Ping ogni 150 s, come il client legacy (ui.js `ping`), e mai mentre un
  // comando e' in lavorazione: il Ping gira sulla Session S1, e un job lanciato
  // da li' lavora senza il lock della Session e sulla sua stessa connessione
  // JDBC. Il Ping dice solo se ci sono banner nuovi, senza leggere dal DB; i
  // banner li scarica GetBanners, di nuovo solo a client libero. Prima il Ping li leggeva ogni volta, e la lettura degli allegati si
  // mescolava con quella del job: sul Bilancio 810 colonna B a zero e totali
  // doppi (SXADV-5795). Occupato o fallito: si riprova fra 60 s.
  useEffect(() => {
    if (!loggedIn) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let bannersPending = false;
    const applyBanners = (banners: unknown[]) => {
      setLoginInfo((prev) => prev ? { ...prev, banners: banners as LoginInfo['banners'] } : prev);
    };
    const schedule = (ms: number) => {
      if (!stopped) timer = setTimeout(() => { void tick(); }, ms);
    };
    async function tick() {
      if (api.isServerBusy()) {
        schedule(bannersPending ? 10000 : 60000);
        return;
      }
      try {
        if (bannersPending) {
          const resp = await api.postAction2('GetBanners');
          const banners = (resp as unknown as { banners?: unknown[] }).banners;
          if (banners !== undefined) applyBanners(banners);
          bannersPending = false;
          schedule(150000);
          return;
        }
        const resp = await api.postAction2('Ping');
        const r = resp as unknown as { banners?: unknown[]; newBanners?: boolean };
        if (r.banners !== undefined) {
          // CORE precedente a newBanners (il bundle si rilascia prima che
          // core_ver.txt lo raggiunga): i banner arrivano ancora col Ping.
          applyBanners(r.banners);
        } else if (r.newBanners) {
          bannersPending = true;
          schedule(0);
          return;
        }
        schedule(150000);
      } catch {
        schedule(60000);
      }
    }
    schedule(150000);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [loggedIn]);

  // Freshworks Widget: load only when assistenza is enabled, after login
  useEffect(() => {
    if (!loginInfo?.assistenza) return;
    // Init stub (queues calls until script loads)
    const win = window as unknown as Record<string, unknown>;
    if (typeof win.FreshworksWidget !== 'function') {
      win.fwSettings = { widget_id: 77000003077 };
      const n = function(...args: unknown[]) { (n as unknown as { q: unknown[][] }).q.push(args); };
      (n as unknown as { q: unknown[][] }).q = [];
      win.FreshworksWidget = n;
    }
    // Load script
    if (!document.getElementById('freshworks-script')) {
      const s = document.createElement('script');
      s.id = 'freshworks-script';
      s.src = 'https://euc-widget.freshworks.com/widgets/77000003077.js';
      s.async = true;
      document.body.appendChild(s);
    }
    const fw = win.FreshworksWidget as (...args: unknown[]) => void;
    // Hide default launcher — we use our own app bar button
    fw('hide', 'launcher');
    // Pre-fill ticket form with user info
    const info = loginInfo as unknown as Record<string, unknown>;
    fw('identify', 'ticketForm', {
      name: loginInfo.login,
      email: info.email || '',
      custom_fields: {
        cf_categoria: info.brand || '',
        cf_sottocategoria: '',
      },
    });
  }, [loginInfo]);

  // Widget dell'agente AI (SXADV-5775): come il legacy, se loginfo.bot.
  useEffect(() => {
    syncAgentWidget(loginInfo);
  }, [loginInfo]);

  if (!configLoaded) {
    return null; // Wait for GetConfig before rendering anything
  }

  return (
    /* `fontSize` copre i componenti antd che non passano dal CSS della
       layout-table — modali, tendine, menu, toolbar — che altrimenti
       resterebbero al default di 14px mentre il form scende a 12 o 13.
       Le altezze dei controlli NON vengono toccate qui: dentro il form le
       impone il CSS a token, e la chrome applicativa e' gia' tarata a parte
       (SXADV-5742). */
    <ConfigProvider
      locale={itIT}
      theme={{ token: {
        fontFamily: "'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        fontSize: DENSITY_FONT_SIZE[density.density],
      } }}
    >
      <AntApp>
        <DensityContext.Provider value={density}>
          {/* Registro tasti + stato delle modalità UI (immersiva, zoom griglia).
              Sopra tutto: gli acceleratori della toolbar si registrano da dentro
              la Shell. Vedi hooks/uiMode.tsx. */}
          <UiModeProvider>
            {/* `loginInfo` e' obbligatorio per la Shell, che ci legge dentro
                senza guardie: montarla senza equivale a un errore in fase di
                render. Se manca si resta sulla maschera — un caso non previsto
                deve degradare in qualcosa di leggibile, non nel vuoto. */}
            {startupError ? (
              <Antd.Result
                status="error"
                title="Avvio dell'applicazione non completato"
                subTitle={<span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{startupError}</span>}
              />
            ) : !loggedIn || !loginInfo ? (
              showLogin ? (
                <LoginForm onLogin={handleLogin} error={loginError} loading={loginLoading} title={loginTitle} />
              ) : null /* Auto-login in progress */
            ) : (
              <Shell
                menuItems={menuItems}
                initialPanels={sessionPanels}
                sessionLimit={sessionLimit}
                loginInfo={loginInfo}
                onLogout={handleLogout}
                onReloadMenu={handleReloadMenu}
              />
            )}
          </UiModeProvider>
        </DensityContext.Provider>
      </AntApp>
    </ConfigProvider>
  );
};

export default App;
