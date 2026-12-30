import { api } from '../api.js';
import { h, replace } from '../dom.js';
import { busy, clearErrors, field, input, notice, report, showErrors, textarea, toast } from '../ui.js';

export async function remindersTab(body) {
  const data = await api.get('/admin/reminders');
  const save = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save reminders');
  const boxes = data.templates.map((t) => {
    const box = textarea(`templates.${t.name}`, { value: t.text, rows: 3, maxlength: 600 });
    const reset = h('button', { class: 'btn btn-quiet text-btn', type: 'button', onClick: () => { box.value = t.standard; offer(); box.focus(); } }, 'Use our wording');
    const offer = () => { reset.hidden = box.value === t.standard; };
    box.addEventListener('input', offer);
    offer();
    return { name: t.name, box, el: h('div', { class: 'template' }, field(t.label, box), reset) };
  });
  const form = h('form', { class: 'panel pad stack narrow-form', novalidate: true, onSubmit: (event) => {
    event.preventDefault();
    clearErrors(form);
    busy(save, async () => {
      try {
        await api.put('/admin/reminders', { country_code: form.elements.country_code.value, templates: Object.fromEntries(boxes.map((b) => [b.name, b.box.value])) });
        toast('Reminders saved.');
      } catch (error) { showErrors(form, error); }
    });
  } }, notice(), h('h2', null, 'WhatsApp and SMS reminders'),
  h('p', { class: 'small muted' }, 'These fill in the message when someone presses Send reminder. Nothing is sent automatically: your staff send it from the clinic’s own WhatsApp or phone.'),
  field('Country code', input('country_code', { inputmode: 'numeric', value: data.country_code, placeholder: '92' }), { hint: 'Added to phone numbers saved without one, so WhatsApp can open them.' }),
  h('p', { class: 'small' }, 'You can use ', data.variables.map((v, i) => [i ? ', ' : '', h('code', { class: 'field-code' }, `{${v}}`)]), '. The amount is only available in the balance message, and the time only for appointments.'),
  boxes.map((b) => b.el), save);
  replace(body, form);
}
