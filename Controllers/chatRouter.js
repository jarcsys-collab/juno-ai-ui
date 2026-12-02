// Router: hash-based routes for the Home page
//   #/            -> new chat
//   #/chat/<id>   -> saved chat with that id
// Hash routes need no server rewrites and keep the page's relative ../../ asset paths working.
window.ChatRouter = {
  routes: [],

  // Register a route; ":name" segments become params, e.g. on('/chat/:id', ({ id }) => ...)
  on(pattern, handler) {
    const keys = [];
    const source = pattern.replace(/\/:(\w+)/g, (_, key) => {
      keys.push(key);
      return '/([^/]+)';
    });
    this.routes.push({ regex: new RegExp(`^${source}/?$`), keys, handler });
    return this;
  },

  start() {
    window.addEventListener('hashchange', () => this.resolve());
    this.resolve();
  },

  currentPath() {
    const path = window.location.hash.replace(/^#/, '');
    return path.startsWith('/') ? path : '/';
  },

  resolve() {
    const path = this.currentPath();
    for (const route of this.routes) {
      const match = path.match(route.regex);
      if (!match) continue;
      const params = {};
      route.keys.forEach((key, index) => {
        params[key] = decodeURIComponent(match[index + 1]);
      });
      route.handler(params, path);
      return;
    }
    // Unknown route: fall back to a new chat
    if (path !== '/') this.replace('/', { resolve: true });
  },

  // Adds a history entry and runs the matching route (via hashchange)
  navigate(path) {
    if (path === this.currentPath()) return;
    window.location.hash = path;
  },

  // Swaps the URL without a history entry; only runs the route when asked
  replace(path, { resolve = false } = {}) {
    window.history.replaceState(window.history.state, '', this.href(path));
    if (resolve) this.resolve();
  },

  href(path) {
    const url = new URL(window.location.href);
    url.hash = path;
    return url.toString();
  },

  chatPath(chatId) {
    return `/chat/${encodeURIComponent(chatId)}`;
  }
};
