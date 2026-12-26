import { h, icon } from './dom.js';
import { signInForm } from './components/sign-in.js';
import { me } from './state.js';

const IDLE_MS = 15 * 60_000;
const KEY = 'clinicos.active';
let overlay = null;
let last = Date.now();

export const isLocked = () => Boolean(overlay);

/**
 * Covers the screen until the same person signs in again. What is underneath
 * stays as it was, so notes in progress survive. Reloading leads to sign-in.
 */
export function lockScreen({ reason, onUnlock, onSwitch }) {
  if (overlay) return;
  const person = me();
  const form = signInForm({ email: person.email, onSession: (session) => { close(); onUnlock(session); } });
  overlay = h('dialog', { class: 'lock', closedby: 'none', 'aria-labelledby': 'lock-title' }, h('div', { class: 'login-panel' },
    h('div', { class: 'brand' }, h('span', { class: 'ticket', data: { status: 'in_consultation' }, 'aria-hidden': 'true' }, icon('plus')), 'ClinicOS'),
    h('div', null, h('h1', { id: 'lock-title' }, `Locked for ${person.full_name}`), h('p', { class: 'muted' }, reason)), form.el,
    h('button', { class: 'btn btn-quiet', type: 'button', onClick: () => { close(); onSwitch(); } }, 'Not you? Sign in as someone else (unsaved work is lost)')));
  const close = () => { overlay?.remove(); overlay = null; document.documentElement.classList.remove('is-locked'); last = Date.now(); };
  overlay.addEventListener('cancel', (event) => event.preventDefault());
  overlay.addEventListener('keydown', (event) => { if (event.key === 'Escape') event.preventDefault(); });
  // Browsers without closedby may still close it on a second Escape: put it straight back.
  overlay.addEventListener('close', () => { if (overlay) overlay.showModal(); });
  document.documentElement.classList.add('is-locked');
  document.body.append(overlay);
  overlay.showModal();
  form.focus();
}
export function clearLock() {
  const current = overlay;
  overlay = null;
  current?.remove();
  document.documentElement.classList.remove('is-locked');
}

/** Calls onIdle after 15 minutes without input in any tab of this browser. */
export function watchIdle(onIdle) {
  const shared = () => { try { return Number(localStorage.getItem(KEY)) || 0; } catch { return 0; } };
  const active = () => {
    const now = Date.now();
    if (now - last < 5000) return;
    // Waking a sleeping computer fires input before the timer: check before counting it.
    if (now - Math.max(last, shared()) >= IDLE_MS) { onIdle(); return; }
    last = now;
    try { localStorage.setItem(KEY, String(now)); } catch { /* this tab still tracks itself */ }
  };
  for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) addEventListener(type, active, { passive: true, capture: true });
  setInterval(() => { if (Date.now() - Math.max(last, shared()) >= IDLE_MS) onIdle(); }, 5000);
}
export const markActive = () => { last = Date.now(); try { localStorage.setItem(KEY, String(last)); } catch { /* fine */ } };
