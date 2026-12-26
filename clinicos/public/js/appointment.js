import { api } from './api.js';
import { h, replace } from './dom.js';
import { clock, longDate } from './format.js';
import { busy, clearErrors, notice, showErrors } from './ui.js';

const root = document.getElementById('book');
const token = location.hash.slice(1);

async function draw() {
  const a = await api.post('/manage', { token });
  const cancelled = a.status === 'cancelled';
  const act = (label, className, path, done) => {
    const button = h('button', { class: `btn ${className}`, type: 'button', onClick: () => busy(button, async () => {
      clearErrors(box);
      try { await api.post(path, { token }); await done(); } catch (error) { showErrors(box, error); }
    }) }, label);
    return button;
  };
  const phone = a.clinic.phone && h('p', { class: 'muted' }, 'Questions? Call ', h('a', { href: `tel:${a.clinic.phone.replace(/[^\d+]/g, '')}` }, a.clinic.phone), '.');
  const again = h('a', { class: 'btn btn-primary', href: `/book/${a.clinic.slug}` }, 'Book another time');
  const reminders = h('p', { class: 'small muted' }, a.reminders
    ? act('Stop email reminders from this clinic', 'btn-link', '/manage/stop-reminders', draw) : 'You will not get email reminders from this clinic.');
  /** Asks once more before giving the time away. */
  const actions = h('div', { class: 'stack-actions' });
  const offer = () => replace(actions, h('button', { class: 'btn btn-danger', type: 'button', onClick: confirm }, 'Cancel appointment'));
  const confirm = () => {
    replace(actions, h('p', null, h('strong', null, 'Cancel this appointment? The time will be offered to someone else.')),
      act('Yes, cancel it', 'btn-danger', '/manage/cancel', draw), h('button', { class: 'btn', type: 'button', onClick: offer }, 'Keep it'));
    actions.querySelector('button').focus();
  };
  if (a.can_cancel) offer(); else if (cancelled) replace(actions, again);
  const heading = h('h1', { tabindex: -1 }, cancelled ? 'This appointment is cancelled' : a.can_cancel ? 'Your appointment' : 'This appointment has passed or started');
  const box = h('section', { class: 'done' }, h('div', { class: `stub${cancelled ? ' stub-off' : ''}` }, h('span', null, longDate(a.date)), h('strong', { class: 'num' }, clock(a.time))), heading,
    h('p', null, `With ${a.doctor_name} at ${a.clinic.name}.`), a.clinic.address && !cancelled && h('p', { class: 'muted' }, a.clinic.address), notice(), actions, phone, !cancelled && a.can_cancel && reminders);
  replace(root, box);
  heading.focus();
  document.title = `Your appointment | ${a.clinic.name}`;
}
draw().catch((error) => replace(root, h('section', { class: 'done' }, h('h1', null, 'We could not open this appointment'), h('p', { class: 'muted' }, error.message))));
