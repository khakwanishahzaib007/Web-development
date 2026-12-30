import { api } from '../api.js';
import { prescriptionBuilder, prescriptionList } from '../components/prescription-builder.js';
import { h, icon, replace } from '../dom.js';
import { age, mrn, shortDate } from '../format.js';
import { go, setGuard } from '../router.js';
import { me } from '../state.js';
import { busy, clearErrors, field, input, notice, showErrors, textarea, toast } from '../ui.js';
import { alerts } from './patient.js';

export async function visitView(root, { id }) {
  let { visit, patient } = await api.get(`/visits/${id}`);
  const { visits } = await api.get(`/patients/${patient.id}`);
  const earlier = visits.filter((v) => v.id !== visit.id && (v.notes || v.diagnosis)).slice(0, 3);
  const editable = visit.doctor_id === me().id;
  const inConsult = visit.appointment_status === 'in_consultation';

  const rx = prescriptionBuilder(visit.prescriptions, () => changed());
  const form = h('form', { class: 'visit-form', novalidate: true, onSubmit: (e) => { e.preventDefault(); save(e.submitter); } });
  const read = () => ({
    ...Object.fromEntries(['reason', 'diagnosis', 'notes', 'follow_up_on'].map((n) => [n, form.elements[n].value])), prescriptions: rx.values(),
  });
  let saved;
  const isDirty = () => editable && JSON.stringify(read()) !== saved;
  const state = h('p', { class: 'small muted', role: 'status' });
  const changed = () => { state.textContent = isDirty() ? 'Unsaved changes' : ''; };

  async function save(button) {
    clearErrors(form);
    await busy(button, async () => {
      try {
        const input_ = read();
        visit = await api.put(`/visits/${id}`, input_);
        saved = JSON.stringify(input_);
        changed();
        if (button?.value === 'complete') {
          await api.post(`/appointments/${visit.appointment_id}/status`, { status: 'completed' });
          toast(`${patient.full_name}’s visit is complete.`);
          go('/today');
        } else {
          state.textContent = 'All changes saved';
          toast('Visit saved.');
        }
      } catch (error) { showErrors(form, error); }
    });
  }
  replace(form, notice(),
    h('section', { class: 'panel pad stack' }, h('h2', null, 'Consultation notes'),
      field('Reason for visit', input('reason', { value: visit.reason, maxlength: 300 })),
      field('Diagnosis', input('diagnosis', { value: visit.diagnosis, maxlength: 300 })),
      field('Notes', textarea('notes', { value: visit.notes, rows: 9, placeholder: 'Findings, assessment and plan' })),
      h('div', { class: 'form-grid' }, field('Follow up on', input('follow_up_on', { type: 'date', value: visit.follow_up_on }), { optional: true }))),
    h('section', { class: 'panel pad stack' }, h('h2', null, 'Prescription'),
      patient.allergies.length > 0 && h('p', { class: 'alert-allergy' }, icon('alert'), h('span', null, h('strong', null, 'Allergic to '), patient.allergies.join(', '))),
      rx.el),
    editable && h('div', { class: 'save-bar' }, state, h('button', { class: 'btn', type: 'button', onClick: async (e) => {
      // Opened during the click, or the browser would block it as a pop-up once saving is done.
      const tab = window.open('about:blank', '_blank');
      if (isDirty()) await save(e.currentTarget);
      if (isDirty() || !tab) { tab?.close(); return; }
      tab.location.href = `/print/prescription/${id}`;
    } }, icon('print'), h('span', { class: 'label' }, 'Print prescription')),
    h('button', { class: `btn ${inConsult ? '' : 'btn-primary'}`, type: 'submit', value: 'save' }, 'Save'),
    inConsult && h('button', { class: 'btn btn-primary', type: 'submit', value: 'complete' }, 'Save and complete')));
  form.addEventListener('input', changed);
  // Enter in a one-line field should not submit a half-written note.
  form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); });
  if (!editable) form.querySelectorAll('input, textarea, button').forEach((el) => { el.disabled = true; });

  replace(root,
    h('header', { class: 'page-head' }, h('div', null, h('a', { class: 'back', href: `/patients/${patient.id}` }, icon('left'), 'Patient record'), h('h1', null, patient.full_name),
      h('p', { class: 'muted num' }, `${[mrn(patient.mrn), patient.dob && `${age(patient.dob)} years old`].filter(Boolean).join(', ')}. ${shortDate(visit.visit_date)} with ${visit.doctor_name}`))),
    h('div', { class: 'consult' }, form, h('aside', { class: 'stack' },
      h('section', { class: 'panel pad' }, h('h2', null, 'Allergies and flags'), alerts(patient)),
      h('section', { class: 'panel pad' }, h('h2', null, 'Earlier visits'), earlier.length ? h('ul', { class: 'earlier' }, earlier.map((v) => h('li', null,
        h('h3', null, v.diagnosis || v.reason), h('p', { class: 'small muted' }, `${shortDate(v.visit_date)}, ${v.doctor_name}`), v.notes && h('p', { class: 'small notes' }, v.notes),
        v.prescriptions.length > 0 && prescriptionList(v.prescriptions)))) : h('p', { class: 'muted' }, 'This is the first recorded visit.')))));
  saved = JSON.stringify(read());
  if (editable) {
    const guard = () => !isDirty() || window.confirm('Leave without saving your notes?');
    guard.dirty = isDirty;
    setGuard(guard);
  }
  return {
    title: `Visit: ${patient.full_name}`,
    shown: () => { if (editable && !visit.notes) form.elements[visit.reason ? 'diagnosis' : 'reason'].focus(); },
  };
}
