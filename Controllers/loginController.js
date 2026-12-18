// Controller: the sign-in screen. One button, "Sign in with Microsoft" (JARC work email); see authController.js.
//
//   Back from Microsoft (redirect) or already signed in in this tab → Home.
//   Opened from OneJarc (?sso=1, optional &login_hint) → sign-in starts by itself, once per tab:
//     top-level: Microsoft's page by redirect, no account picker (Microsoft already knows the person);
//     inside OneJarc's frame: a silent sign-in in a hidden frame; if the browser needs the person, the button stays.
//   The button: top-level, Microsoft's page by redirect; inside the frame, a pop-up. MSAL is loaded before the button is
//   enabled, so the click opens the pop-up straight away (browsers allow a pop-up only right after a click).
window.LoginController = {
  async init() {
    const auth = window.AuthController;
    const button = document.getElementById('login-microsoft');
    const error = document.getElementById('login-error');
    const status = document.getElementById('login-status');
    if (!auth || !button || !error || !status) return;
    const show = (message) => { error.textContent = message; error.style.display = message ? 'block' : 'none'; };
    const busy = (on, text = '') => { button.disabled = on; status.textContent = text; };

    // ?sso / ?login_hint / ?signed_out leave the address bar at once (never restored).
    const params = new URLSearchParams(window.location.search);
    const auto = params.get('sso') === '1' && params.get('signed_out') !== '1';
    auth.rememberHint((params.get('login_hint') || '').trim());
    if (params.has('sso') || params.has('login_hint') || params.has('signed_out')) window.history.replaceState(null, '', window.location.pathname);
    if (params.get('signed_out') === '1') status.textContent = 'You are signed out of Juno.';

    busy(true, 'Checking your sign-in…');
    let app, config;
    try {
      config = await auth.config();
      if (config.disableSignIn) return window.location.replace(auth.homeUrl); // local testing without sign-in
      if (!auth.isConfigured(config)) {
        busy(true, '');
        show("Juno's Microsoft sign-in isn't set up yet. An administrator needs to fill in juno-config.json.");
        return;
      }
      app = await auth.app();
    } catch {
      busy(true, '');
      show("Microsoft sign-in couldn't load. Check your connection, then reload the page.");
      return;
    }

    try {
      const result = await app.handleRedirectPromise();
      if (result && result.account) return this.finish(app, result.account);
    } catch {
      show("Microsoft sign-in didn't finish. Please try again.");
    }
    // Already signed in in this tab: go on only if a token for the chat can still be had without the person.
    const existing = auth.account(app, config);
    if (existing) {
      try {
        await app.acquireTokenSilent({ scopes: [config.apiScope], account: existing });
        return this.finish(app, existing);
      } catch { await auth.forget(); }
    }

    const loginHint = auth.loginHint();
    if (auto && auth.takeAutoAttempt()) {
      const request = { scopes: [config.apiScope], ...(loginHint ? { loginHint } : {}) };
      if (!auth.framed) { busy(true, 'Signing you in…'); await app.loginRedirect(request); return; }
      try {
        busy(true, 'Signing you in…');
        const result = await app.ssoSilent({ ...request, redirectUri: auth.blankUrl });
        if (result && result.account) return this.finish(app, result.account);
      } catch { /* the browser keeps Microsoft's cookie out of the hidden frame: the button takes over */ }
    }

    busy(false, params.get('signed_out') === '1' ? 'You are signed out of Juno.' : '');
    button.addEventListener('click', () => this.signIn(app, config, loginHint, { show, busy }));
  },

  // Called straight from the click: nothing is awaited before MSAL opens the pop-up or leaves for Microsoft.
  signIn(app, config, loginHint, { show, busy }) {
    const auth = window.AuthController;
    show('');
    const request = { scopes: [config.apiScope], ...(loginHint ? { loginHint } : { prompt: 'select_account' }) };
    if (!auth.framed) { busy(true, 'Opening Microsoft sign-in…'); app.loginRedirect(request); return; }
    busy(true, 'Finish signing in in the Microsoft window…');
    app.loginPopup({ ...request, redirectUri: auth.blankUrl })
      .then((result) => { if (result && result.account) this.finish(app, result.account); else busy(false); })
      .catch((e) => {
        busy(false);
        if (e && e.errorCode === 'user_cancelled') return;
        show("Microsoft sign-in didn't finish. If your browser blocked a pop-up, allow pop-ups for this site, then try again.");
      });
  },

  finish(app, account) {
    if (typeof app.setActiveAccount === 'function') app.setActiveAccount(account);
    window.AuthController.remember(account);
    window.location.replace(window.AuthController.homeUrl);
  }
};

document.addEventListener('DOMContentLoaded', () => LoginController.init());
