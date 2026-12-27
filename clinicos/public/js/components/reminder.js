import { api } from '../api.js';
import { h, icon, replace } from '../dom.js';
import { can } from '../state.js';
import { busy, field, report, select, textarea, toast, uid } from '../ui.js';

/** Opens the reminder dialog for an appointment, or for a patient in general. */
export async function openReminder({ appointment, patient, template }) {
  const draft = await api.get('/reminders/draft', { appointment, patient });
  const who = draft.patient;
  if (!draft.messages.length) { toast(`There is nothing to remind ${who.full_name} about.`); return; }
  const titleId = uid('dialog');
  let current = draft.messages.find((m) => m.template === template) ?? draft.messages[0];
  const kind = select('template', draft.messages.map((m) => [m.template, m.label]), { value: current.template });
  const body = textarea('body', { rows: 6, maxlength: 1000 });
  const whatsapp = h('a', { class: 'btn btn-primary', target: '_blank', rel: 'noopener noreferrer', onClick: (event) => {
    if (!body.value.trim()) { event.preventDefault(); body.focus(); return; }
    record('whatsapp'); // the link itself opens WhatsApp, so no pop-up blocker gets in the way
  } }, icon('message'), 'Send via WhatsApp');
  const copy = h('button', { class: 'btn', type: 'button', onClick: () => busy(copy, async () => {
    if (!body.value.trim()) { body.focus(); return; }
    try { await navigator.clipboard.writeText(body.value); } catch { body.select(); toast('Copying is blocked here. Select the text and copy it.', { error: true }); return; }
    toast('SMS text copied.');
    await record('sms');
  }) }, 'Copy SMS text');
  const after = h('div', { class: 'after-send', role: 'status', hidden: true });

  const update = () => { if (draft.whatsapp_number) whatsapp.href = `https://wa.me/${draft.whatsapp_number}?text=${encodeURIComponent(body.value)}`; };
  const show = () => { body.value = current.body; update(); };
  async function record(channel) {
    try {
      const { id } = await api.post('/reminders', { patient_id: who.id, appointment_id: current.appointment_id, channel, template: current.template, body: body.value });
      const sent = h('button', { class: 'btn', type: 'button', onClick: () => busy(sent, async () => {
        try { await api.post(`/reminders/${id}/sent`); replace(after, h('p', null, 'Marked as sent.')); } catch (error) { report(error); }
      }) }, 'Yes, mark as sent');
      replace(after, h('p', null, channel === 'whatsapp' ? 'WhatsApp opened with this message. Did you send it?' : 'The text is on your clipboard. Did you send it?'), sent);
      after.hidden = false;
    } catch (error) { report(error); }
  }
  kind.addEventListener('change', () => { current = draft.messages.find((m) => m.template === kind.value); show(); });
  body.addEventListener('input', update);
  const close = () => dialog.close();
  const dialog = h('dialog', { 'aria-labelledby': titleId },
    h('header', { class: 'dialog-head' }, h('h2', { id: titleId }, 'Send reminder'), h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': 'Close', onClick: close }, icon('close'))),
    h('div', { class: 'dialog-body' }, h('p', null, 'To ', h('strong', null, who.full_name), h('span', { class: 'muted num' }, `, ${who.phone}`)),
      field('Message type', kind), field('Message', body, { hint: 'You can change the wording for this patient before sending.' }),
      !draft.whatsapp_number && h('p', { class: 'notice' }, `This number has no country code, so WhatsApp cannot open it. ${can('clinic:manage') ? 'Add your country code in Settings, Reminders.' : 'Save it with one, such as +92, or ask the owner to add one in Settings.'}`), after),
    h('footer', { class: 'dialog-foot' }, copy, draft.whatsapp_number && whatsapp));
  dialog.addEventListener('close', () => dialog.remove());
  show();
  document.body.append(dialog);
  dialog.showModal();
  (draft.whatsapp_number ? whatsapp : copy).focus();
}
export const reminderBadge = () => h('span', { class: 'pill reminded', data: { status: 'in_consultation' } }, 'Reminder sent');
