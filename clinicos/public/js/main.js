import { api, whenSetupRequired, whenSignedOut } from './api.js';
import { forgetDirectory, openWalkIn } from './components/appointment-forms.js';
import { openTwoFactor, twoFactorSetup } from './components/sign-in.js';
import { h, icon, replace } from './dom.js';
import { plural, setCurrency } from './format.js';
import { clearLock, isLocked, lockScreen, markActive, watchIdle } from './lock.js';
import { go, match, route, startRouter } from './router.js';
import { can, clinic, live, me, state } from './state.js';
import { busy, empty, field, input, openForm, openMenu, planAdvice, report, toast } from './ui.js';
import { analyticsView } from './views/analytics.js';
import { billingView, invoiceView } from './views/billing.js';
import { inventoryView } from './views/inventory.js';
import { forgotView, joinView, loginView, requiredSetupView, signupView, verifyView } from './views/login.js';
import { patientView } from './views/patient.js';
import { patientsView } from './views/patients.js';
import { settingsView } from './views/settings.js';
import { todayView } from './views/today.js';
import { visitView } from './views/visit.js';
import { welcomeView } from './views/welcome.js';

const app = document.getElementById('app');
const NAV = [
  { path: '/today', label: 'Today', icon: 'today', key: 't', permission: 'queue:read' },
  { path: '/patients', label: 'Patients', icon: 'patients', key: 'p', permission: 'patients:read' },
  { path: '/billing', label: 'Billing', icon: 'billing', key: 'b', permission: 'billing:read' },
  { path: '/inventory', label: 'Inventory', icon: 'inventory', key: 'i', permission: 'inventory:manage' },
  { path: '/analytics', label: 'Performance', icon: 'analytics', key: 'a', permission: 'analytics:read' },
  { path: '/settings', label: 'Settings', icon: 'settings', key: 's', permission: 'clinic:manage' },
];
/** A phone has room for this many at the foot of the screen. The rest open from its menu. */
const TABS = 4;
const phone = matchMedia('(max-width: 680px)');
const guarded = (permission, view) => Object.assign(view, { permission });
route('/today', guarded('queue:read', todayView));
route('/patients', guarded('patients:read', patientsView));
route('/patients/:id', guarded('patients:read', patientView));
route('/visits/:id', guarded('clinical:read', visitView));
route('/billing', guarded('billing:read', billingView));
route('/billing/:id', guarded('billing:read', invoiceView));
route('/inventory', guarded('inventory:manage', inventoryView));
route('/analytics', guarded('analytics:read', analyticsView));

route('/welcome', guarded('clinic:manage', welcomeView));
route('/settings', guarded('clinic:manage', settingsView));
route('/settings/:tab', guarded('clinic:manage', settingsView));

const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } } };
let screen = null;
let navigation = 0;
let main;

/* ---------- shell ---------- */
function toggleSidebar() {
  const collapsed = app.dataset.sidebar !== 'collapsed';
  app.dataset.sidebar = collapsed ? 'collapsed' : 'open';
  store.set('clinicos.sidebar', app.dataset.sidebar);
}
function toggleTheme() {
  const dark = document.documentElement.dataset.theme !== 'dark';
  if (dark) document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
  store.set('clinicos.theme', dark ? 'dark' : 'light');
}
function showShortcuts() {
  const rows = [['W', 'Walk-in check-in'], ['N', 'New appointment (on Today)'], ['J / K', 'Next / previous in the queue'], ['Enter', 'Do the highlighted action'], ['/', 'Search'],
    ...NAV.filter((n) => can(n.permission)).map((n) => [`G then ${n.key.toUpperCase()}`, `Go to ${n.label}`]), ['L', 'Lock the screen'], ['[', 'Collapse the sidebar'], ['?', 'Show this list']];
  const dialog = h('dialog', { 'aria-labelledby': 'keys-title' }, h('header', { class: 'dialog-head' }, h('h2', { id: 'keys-title' }, 'Keyboard shortcuts'), h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': 'Close', onClick: () => dialog.close() }, icon('close'))),
    h('div', { class: 'dialog-body' }, h('dl', { class: 'keys' }, rows.map(([k, what]) => [h('dt', null, h('kbd', null, k)), h('dd', null, what)]))));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
async function copyBookingLink() {
  const link = `${location.origin}/book/${clinic().slug}`;
  try { await navigator.clipboard.writeText(link); toast('Booking link copied.'); } catch { toast(`Your booking link is ${link}`); }
}
function changePassword() {
  openForm({
    title: 'Change password', submit: 'Change password',
    body: h('div', { class: 'stack' }, field('Current password', input('current', { type: 'password', autocomplete: 'current-password', autofocus: true })),
      field('New password', input('password', { type: 'password', autocomplete: 'new-password' }), { hint: 'At least 10 characters.' })),
    async onSubmit(form) {
      await api.post('/auth/password', { current: form.elements.current.value, password: form.elements.password.value });
      toast('Password changed. Other devices are signed out.');
    },
  });
}
/** Ends the session on the server but keeps this screen's unsaved work under the lock. */
function lock(reason) {
  if (!state.session || isLocked()) return;
  live.pause();
  document.querySelector('.menu')?.hidePopover();
  lockScreen({
    reason,
    onUnlock: (session) => {
      const same = session.clinic.slug === clinic().slug && !session.setup_required && session.permissions.join() === state.session.permissions.join();
      if (!same) { enter(session); return; }
      state.session = session;
      markActive();
      live.resume();
    },
    onSwitch: () => showLogin(),
  });
}
function lockNow(reason = 'Your work is kept as you left it.') {
  if (!state.session || isLocked()) return;
  lock(reason);
  api.post('/auth/logout').catch(report);
}
async function signOut() {
  try { await api.post('/auth/logout'); } catch (error) { report(error); return; }
  showLogin();
}
/** Said early enough to act on, and to the person who can. An ended plan affects everyone's work. */
function planBanner() {
  const { ended, late, name, id, days_left: left } = state.session.plan;
  const owner = me().role === 'owner';
  const what = id === 'trial' ? 'trial' : `${name} plan`;
  const say = ended ? [`Your ${what} has ended. `, 'Records stay open, but new patients and online booking are closed.']
    : owner && late ? [`Payment for your ${what} is due. `, 'It keeps working for a few more days.']
      : owner && left !== null && left <= 5 ? [`Your ${what} ends ${left <= 1 ? 'within a day' : `in ${plural(left, 'day')}`}. `, 'Choose a plan to carry on without a break.'] : null;
  return say && h('div', { class: 'banner', role: 'status' }, h('p', null, h('strong', null, say[0]), say[1], !owner && ' Ask your clinic’s owner to renew it.'), owner && h('a', { class: 'btn', href: '/settings/plan' }, 'See plans'));
}
function drawShell() {
  app.dataset.sidebar = store.get('clinicos.sidebar') ?? (innerWidth < 1200 ? 'collapsed' : 'open');
  main = h('main', { id: 'main', tabindex: -1 });
  const unconfirmed = state.session.mail_on && me().role === 'owner' && !me().email_verified;
  const resend = h('button', { class: 'btn', type: 'button', onClick: () => busy(resend, async () => {
    try { await api.post('/auth/verify-email/resend'); toast(`Sent to ${me().email}.`); } catch (error) { report(error); }
  }) }, 'Send it again');
  const banner = unconfirmed && h('div', { class: 'banner', role: 'status' }, h('p', null, h('strong', null, 'Confirm your email. '), `Open the link we sent to ${me().email}. Until then, your clinic cannot email patients or staff.`), resend);
  const demo = state.session.public_demo && h('div', { class: 'banner' }, h('p', null, h('strong', null, 'Shared demo. '), 'Anyone can see what you enter. Do not use real patient details.'));
  const nav = NAV.filter((n) => can(n.permission));
  const accountMenu = () => [
    ...(phone.matches ? [...nav.slice(TABS).map((n) => ({ label: n.label, onSelect: () => go(n.path) })), { label: 'Copy booking link', onSelect: copyBookingLink }] : [{ label: 'Keyboard shortcuts', onSelect: showShortcuts }]),
    { label: 'Switch light or dark', onSelect: toggleTheme }, { label: 'Change password', onSelect: changePassword },
    { label: me().two_factor ? 'Turn off two-factor sign-in' : 'Set up two-factor sign-in', onSelect: () => openTwoFactor(me().two_factor, () => dispatchEvent(new Event('session-changed'))) },
    { label: 'Lock screen', onSelect: () => lockNow() }, { label: 'Sign out', onSelect: signOut }];
  const role = { owner: 'Owner', doctor: me().specialty, receptionist: 'Reception' }[me().role];
  replace(app, h('a', { class: 'skip', href: '#main', onClick: (e) => { e.preventDefault(); main.focus(); } }, 'Skip to content'),
    h('aside', { class: 'sidebar' },
      h('div', { class: 'brand' }, h('span', { class: 'ticket', data: { status: 'in_consultation' }, 'aria-hidden': 'true' }, icon('plus')), h('span', { class: 'label' }, clinic().name)),
      h('nav', { 'aria-label': 'Main' }, nav.map((n, i) => h('a', { href: n.path, title: n.label, class: i < TABS ? null : 'in-menu', data: { nav: n.path } }, icon(n.icon), h('span', { class: 'label' }, n.label)))),
      h('div', { class: 'side-foot' },
        h('button', { type: 'button', title: 'Copy booking link', onClick: copyBookingLink }, icon('link'), h('span', { class: 'label' }, 'Copy booking link')),
        h('button', { type: 'button', class: 'collapse', title: 'Collapse sidebar (shortcut: [)', onClick: toggleSidebar }, icon('sidebar'), h('span', { class: 'label' }, 'Collapse sidebar')),
        h('button', { type: 'button', class: 'account', title: me().full_name, 'aria-haspopup': 'menu', onClick: (e) => openMenu(e.currentTarget, accountMenu()) },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, me().full_name.replace(/^Dr\. /, '').split(' ').map((p) => p[0]).slice(0, 2).join('')),
        h('span', { class: 'label' }, h('strong', null, me().full_name), h('span', { class: 'small muted' }, role)), h('span', { class: 'menu-label' }, 'Menu')))), h('div', { class: 'content' }, banner, demo, h('div', { data: { plan: '' } }, planBanner()), main));
}

/* ---------- navigation ---------- */
let slow;
function loaded() {
  clearTimeout(slow);
  app.classList.remove('is-loading');
  main?.removeAttribute('aria-busy');
}
async function render() {
  if (state.session?.setup_required) return;
  if (!state.session) { showLogin(); return; }
  const found = match(location.pathname);
  if (!found) { go('/today', { replaceState: true }); return; }
  screen?.destroy?.();
  screen = null;
  const mine = ++navigation;
  for (const link of app.querySelectorAll('[data-nav]')) {
    const on = location.pathname === link.dataset.nav || location.pathname.startsWith(`${link.dataset.nav}/`);
    if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
  // On a phone, pages kept in the menu light up the menu instead.
  app.querySelector('.account').classList.toggle('is-here', Boolean(app.querySelector('.in-menu[aria-current]')));
  // Only a wait long enough to notice is worth showing.
  clearTimeout(slow);
  slow = setTimeout(() => { app.classList.add('is-loading'); main.setAttribute('aria-busy', 'true'); }, 250);
  // Each screen draws into its own element, so a slow one cannot overwrite the next.
  const root = h('div', { class: 'view' });
  try {
    if (!can(found.view.permission)) throw Object.assign(new Error('Your role does not have access to this page.'), { status: 403 });
    const opened = await found.view(root, found.params);
    if (mine !== navigation) { opened?.destroy?.(); return; }
    screen = opened;
    document.title = `${opened.title} | ${clinic().name}`;
  } catch (error) {
    if (mine !== navigation || error.status === 401) return;
    if (error.status === undefined) console.error(error); // a fault of ours, whose words mean nothing to the reader
    if (error.code === 'plan_limit') {
      replace(root, h('div', { class: 'panel' }, empty(error.message, 'Anything you entered before is kept, and comes back with the plan.', h('p', null, planAdvice()))));
    } else replace(root, h('div', { class: 'panel' }, empty(error.status === 404 ? 'This page does not exist' : 'This page could not be opened', error.status === undefined ? 'Something went wrong. Reload the page and try again.' : error.message, h('a', { class: 'btn', href: '/today' }, 'Go to Today'))));
  }
  loaded();
  main.replaceChildren(root);
  scrollTo(0, 0);
  // Focus and scroll positions only take once the screen is on the page.
  screen?.shown?.();
}
function showLogin() {
  clearLock();
  live.stop();
  forgetDirectory();
  screen?.destroy?.();
  screen = null;
  navigation += 1;
  loaded();
  state.session = null;
  delete app.dataset.sidebar;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  document.title = 'Sign in | ClinicOS';
  const signedOut = { '/signup': signupView, '/join': joinView, '/forgot': forgotView, '/verify': verifyView }[location.pathname] ?? loginView;
  signedOut(app, enter);
}
function enter(session) {
  live.stop();
  state.session = session;
  setCurrency(session.clinic.currency);
  markActive();
  if (session.setup_required) {
    delete app.dataset.sidebar;
    requiredSetupView(app, { setup: twoFactorSetup(() => api.get('/auth/me').then(enter, report)), onSignOut: signOut });
    return;
  }
  drawShell();
  live.start();
  live.on(['settings'], forgetDirectory);
  // A payment confirmed while someone is working: their screen follows, without losing what they are doing.
  live.on(['settings'], async () => {
    try {
      const { plan } = await api.get('/auth/me');
      if (JSON.stringify(plan) === JSON.stringify(state.session?.plan)) return;
      state.session.plan = plan;
      app.querySelector('[data-plan]')?.replaceChildren(...[planBanner()].filter(Boolean));
    } catch { /* the next change tries again */ }
  });
  render();
}

/* ---------- keyboard ---------- */
let leader = 0;
addEventListener('keydown', (event) => {
  if (!state.session || state.session.setup_required || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
  if (event.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open], .menu')) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const run = (fn) => { event.preventDefault(); fn(); };
  if (Date.now() - leader < 1200) {
    leader = 0;
    const target = NAV.find((n) => n.key === key && can(n.permission));
    if (target) run(() => go(target.path));
    return;
  }
  if (key === 'g') leader = Date.now();
  else if (screen?.keys?.[key]) run(screen.keys[key]);
  else if (key === '/') run(() => go('/patients'));
  else if (key === 'w') run(() => openWalkIn().catch(report));
  else if (key === 'l') run(() => lockNow());
  else if (key === '[') run(toggleSidebar);
  else if (key === '?') run(showShortcuts);
});

// Covers rather than clears, so an expired session never costs anyone their notes.
whenSignedOut(() => lock('Your session ended. Your work is kept as you left it.'));
whenSetupRequired(() => {
  if (!state.session || state.session.setup_required) return;
  state.session.setup_required = true;
  screen?.destroy?.();
  screen = null;
  navigation += 1;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  enter(state.session);
});
watchIdle(() => { if (state.session && !state.session.setup_required) lockNow('Nobody used this screen for 15 minutes. Your work is kept as you left it.'); });
/** After editing yourself or the clinic: names, permissions and currency may differ. */
addEventListener('session-changed', async () => {
  try {
    state.session = await api.get('/auth/me');
    setCurrency(state.session.clinic.currency);
    drawShell();
    render();
  } catch (error) { report(error); }
});
startRouter(render);
// A join link is for whoever opens it, even on a computer where someone is signed in.
if (['/join', '/verify'].includes(location.pathname)) showLogin();
else api.get('/auth/session').then((session) => (session.user ? enter(session) : showLogin()), (error) => { showLogin(); report(error); });
