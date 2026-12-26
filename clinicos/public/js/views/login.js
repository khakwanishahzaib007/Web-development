import { api } from '../api.js';
import { afterPassword, sessionForm, signInForm } from '../components/sign-in.js';
import { h, icon, replace } from '../dom.js';
import { currencies, timezones } from '../locale.js';
import { field, input, select } from '../ui.js';

const ROLE = { owner: 'Owner', doctor: 'Doctor', receptionist: 'Reception' };
const brand = () => h('div', { class: 'brand' }, h('span', { class: 'ticket', data: { status: 'in_consultation' }, 'aria-hidden': 'true' }, icon('plus')), 'ClinicOS');
const frame = (root, title, ...content) => replace(root, h('main', { class: 'login' }, h('div', { class: 'login-panel' }, brand(), h('h1', null, title), content)));

export async function loginView(root, onSignedIn) {
  const form = signInForm({ onSession: onSignedIn });
  const extra = h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Forgotten your password? Ask your clinic’s owner for a reset link.'));
  frame(root, 'Sign in to your clinic', form.el, extra);
  form.focus();
  const { signups_open, demo } = await api.get('/auth/options').catch(() => ({}));
  if (signups_open) extra.append(h('p', null, 'New here? ', h('a', { href: '/signup' }, 'Register your clinic')));
  if (demo) {
    extra.append(h('section', { class: 'demo' }, h('h2', null, 'Try the demo clinic'), h('ul', null, demo.accounts.map((a) => h('li', null, h('button', { type: 'button', class: 'demo-account', onClick: () => {
      const fields = form.el.querySelector('form');
      if (!fields.elements.email) return; // already at the code step
      fields.elements.email.value = a.email; fields.elements.password.value = demo.password; fields.requestSubmit();
    } }, h('strong', null, a.full_name), h('span', { class: 'muted' }, ROLE[a.role]))))), h('p', { class: 'small' }, h('a', { href: demo.booking_path, target: '_blank' }, 'Open the patient booking page'))));
  }
}

const slugify = (name) => name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

export function signupView(root, onSignedIn) {
  const name = input('clinic_name', { autocomplete: 'organization' });
  const slug = input('slug', { spellcheck: 'false' });
  const preview = h('span');
  const showPreview = () => { preview.textContent = `${location.host}/book/${slug.value || 'your-clinic'}`; };
  let ownSlug = false; // follows the clinic's name until it is edited by hand
  name.addEventListener('input', () => { if (!ownSlug) slug.value = slugify(name.value); showPreview(); });
  slug.addEventListener('input', () => { ownSlug = slug.value !== ''; showPreview(); });
  const specialty = field('Specialty', input('specialty', { placeholder: 'Dentistry' }), { optional: true });
  specialty.hidden = true;
  const practises = h('input', { type: 'checkbox', name: 'practises', onChange: () => { specialty.hidden = !practises.checked; } });
  const zones = timezones();
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  showPreview();
  const form = sessionForm('Create clinic', async (f) => {
    const session = await api.post('/auth/signup', {
      ...Object.fromEntries(['clinic_name', 'slug', 'timezone', 'currency', 'full_name', 'email', 'password'].map((n) => [n, f[n].value])),
      practises: practises.checked, specialty: practises.checked ? f.specialty.value : null,
    });
    return session;
  }, (session) => { history.replaceState(null, '', '/today'); onSignedIn(session); },
  h('h2', null, 'Your clinic'), field('Clinic name', name), field('Booking address', slug, { hint: preview }),
  h('div', { class: 'form-grid' }, field('Time zone', select('timezone', zones, { value: zones.some(([z]) => z === here) ? here : 'UTC' })), field('Currency', select('currency', currencies(), { value: 'USD' }))),
  h('h2', null, 'You, the owner'), field('Full name', input('full_name', { autocomplete: 'name' })), field('Email', input('email', { type: 'email', autocomplete: 'username' })),
  field('Password', input('password', { type: 'password', autocomplete: 'new-password' }), { hint: 'At least 10 characters.' }),
  h('label', { class: 'check' }, practises, h('span', null, 'I see patients myself')), specialty);
  frame(root, 'Register your clinic', form, h('p', null, 'Already registered? ', h('a', { href: '/today' }, 'Sign in')));
  document.title = 'Register your clinic | ClinicOS';
  name.focus();
}

/** Opened from an invitation or a password reset link. */
export async function joinView(root, onSignedIn) {
  const token = location.hash.slice(1);
  try {
    const link = await api.post('/auth/link/check', { token });
    const slot = h('div');
    const done = (session) => { history.replaceState(null, '', '/today'); onSignedIn(session); };
    const form = sessionForm(link.joining ? 'Join clinic' : 'Save password', (f) => api.post('/auth/link', { token, password: f.password.value }),
      (result) => afterPassword(slot, result, done, () => location.assign('/today')),
      field('Email', input('email', { type: 'email', value: link.email, readonly: true, autocomplete: 'username' })),
      field('Password', input('password', { type: 'password', autocomplete: 'new-password' }), { hint: 'At least 10 characters.' }));
    frame(root, link.joining ? `Join ${link.clinic_name}` : 'Choose a new password', h('p', null, link.joining ? `Welcome, ${link.full_name}. Choose a password to finish setting up your account.` : `For ${link.full_name} at ${link.clinic_name}.`), slot);
    slot.append(form);
    form.elements.password.focus();
  } catch (error) {
    frame(root, 'This link does not work', h('p', null, error.message), h('p', null, h('a', { href: '/today' }, 'Go to sign in')));
  }
  document.title = 'Set your password | ClinicOS';
}

/** Shown when the clinic requires two-factor and this person has not set it up. */
export function requiredSetupView(root, { setup, onSignOut }) {
  frame(root, 'Set up two-factor sign-in', h('p', null, 'Your clinic requires this before you can continue.'), setup,
    h('button', { class: 'btn btn-quiet', type: 'button', onClick: onSignOut }, 'Sign out'));
  document.title = 'Set up two-factor sign-in | ClinicOS';
  root.querySelector('[name=password]').focus();
}
