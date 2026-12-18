// Controller: Microsoft sign-in (JARC work email) for Juno, with MSAL Browser (authorization code flow with PKCE).
//
//   Public settings     juno-config.json: tenant ID, Juno's app registration (client ID), the API scope and the chat
//                       webhook. No secret exists anywhere in the browser.
//   Signing in          Views/Login (LoginController). Top-level: Microsoft's page by redirect. Inside OneJarc's frame
//                       (Microsoft's pages refuse frames): a silent sign-in, or a pop-up that returns to blank.html.
//   Opened from OneJarc ?sso=1 (and &login_hint=<email>): sign-in starts by itself, once per tab, without the picker.
//   Chat                every request carries a Microsoft access token for Juno's API (getAccessToken); the n8n
//                       webhook checks it (n8n/verify-entra-token.js in the OneJarc repo). That check is what protects
//                       Juno: the page checks below only decide which screen to show.
//   Local testing       "disableSignIn": true in juno-config.json turns sign-in off, but only when the page runs on this
//                       computer (localhost): no sign-in screen and no token on chat requests. Ignored everywhere else.
//   Storage             sessionStorage only (MSAL's cache and the signed-in name): it ends with the tab.
(function () {
  const script = document.currentScript;
  // The site's root (…/Controllers/authController.js → …/), wherever Juno is hosted.
  const base = new URL('../', script && script.src ? script.src : window.location.href).href;
  const SIGNED_IN = 'juno-signed-in';             // { name, username } of the signed-in account: display only
  const AUTO_TRIED = 'juno-auto-sign-in-tried';   // this tab already made its automatic attempt
  const HINT = 'juno-login-hint';                 // the email OneJarc suggested
  const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const LOGIN_HINT = /^[^\s@]{1,64}@[^\s@]{1,189}$/;
  const framed = (() => { try { return window.self !== window.top; } catch { return true; } })();
  const onLoginPage = /\/Views\/Login\/(index\.html)?$/.test(window.location.pathname);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

  const session = {
    get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { sessionStorage.setItem(key, value); return true; } catch { return false; } },
    remove(key) { try { sessionStorage.removeItem(key); } catch { /* storage blocked */ } }
  };
  const signedIn = () => { try { return JSON.parse(session.get(SIGNED_IN) || 'null'); } catch { return null; } };

  let configPromise = null;
  let appPromise = null;

  window.AuthController = {
    framed,
    base,
    loginUrl: new URL('Views/Login/index.html', base).href,
    homeUrl: new URL('Views/Home/index.html', base).href,
    blankUrl: new URL('blank.html', base).href,
    LOGIN_HINT,

    // juno-config.json, checked. Throws when it can't be read; isConfigured says whether the IDs are filled in.
    config() {
      configPromise = configPromise || fetch(new URL('juno-config.json', base), { cache: 'no-store', credentials: 'omit' })
        .then((response) => {
          if (!response.ok) throw new Error(`juno-config.json couldn't be loaded (HTTP ${response.status}).`);
          return response.json();
        })
        .then((raw) => {
          const tenantId = String(raw.tenantId || '').trim().toLowerCase();
          const clientId = String(raw.clientId || '').trim().toLowerCase();
          return {
            tenantId,
            clientId,
            apiScope: String(raw.apiScope || '').trim() || `api://${clientId}/access_as_user`,
            disableSignIn: local && raw.disableSignIn === true, // never true on a deployed site, whatever the file says
            chatWebhookUrl: String(raw.chatWebhookUrl || '').trim(),
            chatWebhookTestUrl: String(raw.chatWebhookTestUrl || '').trim() // n8n's test webhook; used only by the dev toggle (homeController.js)
          };
        });
      return configPromise;
    },
    isConfigured(config) {
      return GUID.test(config.tenantId) && GUID.test(config.clientId) && /^https:\/\//.test(config.chatWebhookUrl);
    },

    // MSAL, set up once per page: JARC's tenant only, redirects come back to the Login page.
    app() {
      appPromise = appPromise || this.config().then(async (config) => {
        if (!this.isConfigured(config)) throw new Error('Juno sign-in is not configured.');
        if (!window.msal) throw new Error("Microsoft sign-in library didn't load.");
        const app = new window.msal.PublicClientApplication({
          auth: {
            clientId: config.clientId,
            authority: `https://login.microsoftonline.com/${config.tenantId}`,
            redirectUri: this.loginUrl,
            navigateToLoginRequestUrl: false
          },
          cache: { cacheLocation: 'sessionStorage' },
          system: { loggerOptions: { piiLoggingEnabled: false, loggerCallback: () => {} } }
        });
        await app.initialize();
        return app;
      });
      return appPromise;
    },

    // The signed-in Microsoft account of JARC's tenant, if MSAL has one.
    account(app, config) {
      return app.getAllAccounts().find((a) => String(a.tenantId || '').toLowerCase() === config.tenantId) || null;
    },

    // An access token for Juno's API (the chat). Throws { code: 'SIGN_IN_REQUIRED' } when Microsoft needs the person.
    // '' when sign-in is switched off for local testing: the chat request then goes out without a token.
    async getAccessToken() {
      let app, config;
      try { config = await this.config(); } catch (error) { throw this.signInRequired(error); }
      if (config.disableSignIn) return '';
      try { app = await this.app(); } catch (error) { throw this.signInRequired(error); }
      const account = this.account(app, config);
      if (!account) throw this.signInRequired();
      try {
        const result = await app.acquireTokenSilent({ scopes: [config.apiScope], account });
        if (!result || !result.accessToken) throw new Error('No access token.');
        return result.accessToken;
      } catch (error) {
        throw this.signInRequired(error);
      }
    },
    signInRequired(cause) {
      const error = new Error('Your sign-in has ended. Please sign in again.');
      error.code = 'SIGN_IN_REQUIRED';
      error.cause = cause;
      return error;
    },

    // Display only: which screen to show and the name in the sidebar. Never a security check.
    isLoggedIn() { return Boolean(signedIn()); },
    getUsername() { const who = signedIn(); return who ? (who.name || who.username || '') : ''; },
    remember(account) {
      session.set(SIGNED_IN, JSON.stringify({ name: account.name || '', username: account.username || '' }));
      session.remove(AUTO_TRIED); // a later open from OneJarc may start again
    },

    // From OneJarc: ?sso=1 starts sign-in by itself, at most once per tab until a sign-in succeeds (no loop if Microsoft
    // needs the person or they cancel). Returns true when this page may make that attempt.
    takeAutoAttempt() {
      if (session.get(AUTO_TRIED) === '1') return false;
      return session.set(AUTO_TRIED, '1'); // no session storage: can't promise one attempt, so none
    },
    rememberHint(hint) { if (LOGIN_HINT.test(hint)) session.set(HINT, hint); },
    loginHint() { const hint = session.get(HINT) || ''; return LOGIN_HINT.test(hint) ? hint : ''; },

    // Back to the sign-in screen (keeps ?sso=… so an open from OneJarc still signs in by itself).
    goToLogin(query = window.location.search) { window.location.replace(this.loginUrl + (query || '')); },

    // Forgets this tab's sign-in: MSAL's cached account and tokens, and the name. Microsoft itself stays signed in.
    async forget() {
      try {
        const app = await this.app();
        if (typeof app.clearCache === 'function') await app.clearCache();
      } catch { /* not set up or already cleared */ }
      try {
        for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
          const key = sessionStorage.key(i);
          if (key && key.startsWith('msal.')) sessionStorage.removeItem(key);
        }
      } catch { /* storage blocked */ }
      session.remove(SIGNED_IN);
    },

    // The chat's token could no longer be renewed: start over on the sign-in screen (its button signs in again).
    async signInAgain() {
      await this.forget();
      this.goToLogin('');
    },

    // Signs out of Juno only. OneJarc and other apps stay signed in.
    async logout() {
      await this.forget();
      window.location.href = `${this.loginUrl}?signed_out=1`;
    },

    protect() {
      if (onLoginPage || this.isLoggedIn()) return;
      if (!local) return this.goToLogin();
      // On this computer the config file may switch sign-in off: the page stays hidden until the file has been read.
      document.documentElement.style.visibility = 'hidden';
      this.config().then((config) => config.disableSignIn, () => false).then((off) => {
        if (off) document.documentElement.style.visibility = '';
        else this.goToLogin();
      });
    }
  };

  window.AuthController.protect();
})();
