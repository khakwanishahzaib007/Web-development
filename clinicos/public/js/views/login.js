import { api } from '../api.js';
import { h, icon } from '../dom.js';
import { busy, clearErrors, field, input, notice, showErrors } from '../ui.js';

const ROLE = { owner: 'Owner', doctor: 'Doctor', receptionist: 'Reception' };

export async function loginView(root, onSignedIn) {
  const button = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Sign in');
  const email = input('email', { type: 'email', autocomplete: 'username' });
  const password = input('password', { type: 'password', autocomplete: 'current-password' });
  const signIn = () => busy(button, async () => {
    clearErrors(form);
    try { onSignedIn(await api.post('/auth/login', { email: email.value, password: password.value })); } catch (error) { showErrors(form, error); }
  });
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: (e) => { e.preventDefault(); signIn(); } },
    notice(), field('Email', email), field('Password', password), button);
  const demo = h('section', { class: 'demo', hidden: true });
  root.replaceChildren(h('main', { class: 'login' }, h('div', { class: 'login-panel' },
    h('div', { class: 'brand' }, h('span', { class: 'ticket', data: { status: 'in_consultation' } }, icon('plus')), 'ClinicOS'),
    h('h1', null, 'Sign in to your clinic'), form, demo)));
  email.focus();
  const { accounts, password: demoPassword, booking_path } = await api.get('/auth/demo').catch(() => ({ accounts: [] }));
  if (!accounts.length) return;
  demo.append(h('h2', null, 'Try the demo clinic'), h('ul', null, accounts.map((a) => h('li', null, h('button', { type: 'button', class: 'demo-account', onClick: () => {
    email.value = a.email; password.value = demoPassword; signIn();
  } }, h('strong', null, a.full_name), h('span', { class: 'muted' }, ROLE[a.role]))))), h('p', { class: 'small' }, h('a', { href: booking_path, target: '_blank' }, 'Open the patient booking page')));
  demo.hidden = false;
}
