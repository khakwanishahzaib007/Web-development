/** What every screen needs to know about the signed-in person. */
export const state = { session: null };
export const can = (permission) => state.session.permissions.includes(permission);
export const me = () => state.session.user;
export const clinic = () => state.session.clinic;

/** One live connection per tab, shared by every screen. */
const listeners = new Set();
let source;
export const live = {
  start() {
    source?.close();
    source = new EventSource('/api/events');
    const notify = (topic) => { for (const fn of listeners) fn(topic); };
    source.addEventListener('change', (event) => notify(JSON.parse(event.data).topic));
    // After a dropped connection, anything may have changed.
    let opened = false;
    source.addEventListener('open', () => { if (opened) notify('all'); opened = true; });
  },
  /** Closes the connection but keeps screens subscribed, for while the app is locked. */
  pause() { source?.close(); source = undefined; },
  /** Reconnects and brings every open screen up to date. */
  resume() { this.start(); for (const fn of listeners) fn('all'); },
  stop() { source?.close(); source = undefined; listeners.clear(); },
  /** Runs fn when one of the topics changes. Returns the unsubscribe function. */
  on(topics, fn) {
    const listener = (topic) => { if (topic === 'all' || topics.includes(topic)) fn(); };
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
