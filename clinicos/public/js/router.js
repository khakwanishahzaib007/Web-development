const routes = [];
let guard = null;
let onChange = () => {};
let here = '';

export const route = (pattern, view) => {
  const names = [];
  const regex = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; })}$`);
  routes.push({ regex, names, view, pattern });
};
export function match(path) {
  for (const r of routes) {
    const m = r.regex.exec(path);
    if (m) return { ...r, params: Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}
/** Lets a screen with unsaved work ask before it is left. Cleared on every navigation. */
export const setGuard = (fn) => { guard = fn; };

export function go(path, { replaceState = false, force = false } = {}) {
  if (!force && guard && !guard()) return;
  guard = null;
  history[replaceState ? 'replaceState' : 'pushState'](null, '', path);
  here = location.href;
  onChange();
}
export function startRouter(handler) {
  onChange = handler;
  here = location.href;
  addEventListener('popstate', () => {
    if (guard && !guard()) { history.pushState(null, '', here); return; }
    guard = null;
    here = location.href;
    onChange();
  });
  addEventListener('beforeunload', (event) => { if (guard?.dirty?.()) event.preventDefault(); });
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="/"]');
    if (!link || link.target || link.hasAttribute('download') || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    go(link.getAttribute('href'));
  });
}
