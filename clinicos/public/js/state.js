import { api } from './api.js';

/** What every screen needs to know about the signed-in person. */
export const state = { session: null };
export const can = (permission) => state.session.permissions.includes(permission);
export const me = () => state.session.user;
export const clinic = () => state.session.clinic;

/** One live connection per tab, shared by every screen. */
const listeners = new Set();
let source;
let poll;
export const live = {
  start() {
    this.pause();
    const notify = (topic) => { for (const fn of listeners) fn(topic); };
    const every = state.session.poll_seconds;
    if (every) {
      let seen;
      const check = async () => {
        if (document.hidden && seen !== undefined) return;
        try {
          const { version } = await api.get('/changes');
          if (seen !== undefined && version !== seen) notify('all');
          seen = version;
        } catch { /* the next check tries again */ }
      };
      check(); // the starting point, before anyone else can change something
      poll = setInterval(check, every * 1000);
      return;
    }
    source = new EventSource('/api/events');
    source.addEventListener('change', (event) => notify(JSON.parse(event.data).topic));
    // After a dropped connection, anything may have changed.
    let opened = false;
    source.addEventListener('open', () => { if (opened) notify('all'); opened = true; });
  },
  /** Closes the connection but keeps screens subscribed, for while the app is locked. */
  pause() { source?.close(); source = undefined; clearInterval(poll); },
  /** Reconnects and brings every open screen up to date. */
  resume() { this.start(); for (const fn of listeners) fn('all'); },
  stop() { this.pause(); listeners.clear(); },
  /** Runs fn when one of the topics changes. Returns the unsubscribe function. */
  on(topics, fn) {
    const listener = (topic) => { if (topic === 'all' || topics.includes(topic)) fn(); };
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
