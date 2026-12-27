import { api } from '../api.js';
import { h, replace } from '../dom.js';
import { clinic, me } from '../state.js';
import { busy, clearErrors, empty, field, input, notice, pill, report, select, showErrors, toast } from '../ui.js';

const KIND = { confirmation: 'Booking confirmation', moved: 'New time', reminder: 'Reminder', cancellation: 'Cancellation', invitation: 'Invitation', password_reset: 'Password reset', verification: 'Email confirmation', test: 'Test' };
const STATUS = { sent: ['paid', 'Sent'], queued: ['partial', 'Waiting'], failed: ['pending', 'Failed'], skipped: ['completed', 'Not needed'] };

export async function emailTab(body) {
  const data = await api.get('/admin/email');
  const s = data.settings;
  const when = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: clinic().timezone });
  const check = (name, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked: s[name] }), h('span', null, label));
  const state = data.demo && data.mode === 'off' ? 'The demo clinic does not send email, because its people have made-up addresses.'
    : data.mode === 'off' ? 'Email is not set up on this server, so nothing is sent. Whoever runs it needs to add a mail server.'
      : !data.confirmed ? 'Nothing goes to patients or staff until an owner confirms their own email address.'
        : data.mode === 'file' ? 'Development mode: messages are saved on the server instead of being sent.' : null;
  const log = h('div');
  const drawLog = (messages) => replace(log, messages.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, ['When', 'Message', 'To', 'Status'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, messages.map((m) => h('tr', null, h('td', { class: 'num nowrap' }, when(m.sent_at ?? m.created_at)), h('td', null, KIND[m.kind]),
      h('td', null, m.patient_id ? h('a', { href: `/patients/${m.patient_id}` }, m.patient_name) : m.user_name, h('p', { class: 'small muted' }, m.recipient)),
      h('td', null, pill(...STATUS[m.status]), m.last_error && m.status !== 'sent' && h('p', { class: 'small muted' }, m.status === 'queued' ? `${m.last_error}. Next try ${when(m.next_attempt_at)}.` : m.last_error))))))) : empty('No messages yet', 'Confirmations, reminders and invitations are listed here.'));
  const refresh = async () => drawLog((await api.get('/admin/email')).messages);

  const save = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save');
  const form = h('form', { class: 'panel pad stack narrow-form', novalidate: true, onSubmit: (event) => {
    event.preventDefault();
    clearErrors(form);
    busy(save, async () => {
      const f = form.elements;
      try {
        await api.put('/admin/email', { email: f.email.value, email_confirmations: f.email_confirmations.checked, email_reminders: f.email_reminders.checked, reminder_hours: Number(f.reminder_hours.value) });
        toast('Email settings saved.');
      } catch (error) { showErrors(form, error); }
    });
  } }, notice(), h('h2', null, 'Messages to patients'),
  h('p', { class: 'small muted' }, 'They name the clinic, doctor, date and time. The service and reason are left out, because email is not private.'),
  h('div', null, check('email_confirmations', 'Confirm bookings by email'), check('email_reminders', 'Send reminders before appointments')),
  h('div', { class: 'form-grid' }, field('Remind patients', select('reminder_hours', [[2, '2 hours before'], [24, '1 day before'], [48, '2 days before'], [72, '3 days before']], { value: s.reminder_hours })),
    field('Replies go to', input('email', { type: 'email', value: s.email, placeholder: 'reception@example.com' }), { optional: true })),
  h('div', { class: 'actions' }, save, h('button', { class: 'btn', type: 'button', disabled: data.mode === 'off' || !data.confirmed, onClick: (e) => busy(e.currentTarget, async () => {
    try { await api.post('/admin/email/test'); toast(`Test message on its way to ${me().email}.`); setTimeout(() => refresh().catch(report), 1500); } catch (error) { report(error); }
  }) }, 'Send me a test')));
  drawLog(data.messages);
  replace(body, h('div', { class: 'stack' }, state && h('p', { class: 'info' }, state), form,
    h('section', { class: 'panel', 'aria-labelledby': 'sent-title' }, h('h2', { id: 'sent-title', class: 'panel-title' }, 'Recent messages'), log)));
}
