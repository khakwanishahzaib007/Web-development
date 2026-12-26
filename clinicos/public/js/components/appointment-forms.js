import { api } from '../api.js';
import { h, replace } from '../dom.js';
import { addDays, clock, longDate, money } from '../format.js';
import { me } from '../state.js';
import { field, input, openForm, select, toast, uid } from '../ui.js';
import { patientPicker } from './patient-fields.js';

let directory;
/** Doctors and services change rarely, so one fetch per sign-in is enough. */
export const loadDirectory = () => (directory ??= api.get('/directory').catch((error) => { directory = undefined; throw error; }));
export const forgetDirectory = () => { directory = undefined; };

function doctorAndService({ doctors, services }, preset = {}, onChange = () => {}) {
  const mine = doctors.some((d) => d.id === me().id) ? me().id : doctors[0]?.id;
  const doctor = select('doctor_id', doctors.map((d) => [d.id, `${d.full_name}, ${d.specialty}`]), { value: preset.doctorId ?? mine });
  const service = select('service_id', []);
  let serviceChosen = false;
  const fill = () => {
    const offered = services.filter((s) => !s.doctor_id || s.doctor_id === doctor.value);
    const keep = service.value;
    replace(service, offered.map((s) => h('option', { value: s.id }, `${s.name}, ${s.duration_min} min, ${money(s.price_cents)}`)));
    if (serviceChosen && offered.some((s) => s.id === keep)) service.value = keep;
  };
  doctor.addEventListener('change', () => { fill(); onChange(); });
  service.addEventListener('change', () => { serviceChosen = true; onChange(); });
  fill();
  return { doctor, service };
}

export async function openWalkIn(preset) {
  const picker = patientPicker(preset?.patient);
  const { doctor, service } = doctorAndService(await loadDirectory());
  openForm({
    title: 'Walk-in check-in', submit: 'Check in',
    body: h('div', { class: 'stack' }, picker.el, h('div', { class: 'form-grid' }, field('Doctor', doctor), field('Service', service),
      field('Reason for visit', input('reason', { maxlength: 300 }), { optional: true, span: true }))),
    async onSubmit(form) {
      const created = await api.post('/appointments/walk-in', { ...picker.values(), doctor_id: doctor.value, service_id: service.value, reason: form.elements.reason.value });
      toast(`${created.patient_name} is checked in with token ${created.token}.`);
      preset?.onDone?.(created);
    },
  });
}

export async function openNewAppointment(preset = {}) {
  const data = await loadDirectory();
  const { today } = await api.get('/appointments', { date: preset.date });
  const picker = patientPicker(preset.patient);
  const date = input('date', { type: 'date', value: preset.date && preset.date >= today ? preset.date : today, min: today, max: addDays(today, 365) });
  const group = uid('slot');
  // One shared error slot: the radios change, the field does not.
  const times = h('div', { class: 'slots', role: 'radiogroup', 'aria-label': 'Time' });
  const timeError = h('p', { class: 'field-error', role: 'alert', hidden: true });
  let chosen = preset.time;
  let request = 0;
  let searchAhead = preset.time ? 0 : 7; // on opening, skip days that are already full or over
  const { doctor, service } = doctorAndService(data, preset, () => refresh());

  async function refresh() {
    const own = ++request;
    if (!date.value || !service.value) return;
    let slots;
    try { ({ slots } = await api.get('/slots', { doctor_id: doctor.value, service_id: service.value, date: date.value })); } catch (error) {
      if (own === request) replace(times, h('p', { class: 'field-error span-all' }, error.message));
      return;
    }
    if (own !== request) return;
    if (!slots.length && searchAhead > 0) {
      searchAhead -= 1;
      date.value = addDays(date.value, 1);
      refresh();
      return;
    }
    searchAhead = 0;
    if (!slots.includes(chosen)) chosen = undefined;
    replace(times, slots.length ? slots.map((t) => h('label', { class: 'choice' },
      h('input', { type: 'radio', name: group, value: t, checked: t === chosen, onChange: () => { chosen = t; timeError.hidden = true; } }), h('span', { class: 'num' }, clock(t))))
      : h('p', { class: 'muted span-all' }, `No free times with this doctor on ${longDate(date.value)}. Try another day.`));
  }
  date.addEventListener('change', () => { searchAhead = 0; refresh(); });
  openForm({
    title: 'New appointment', submit: 'Book appointment', wide: true,
    body: h('div', { class: 'stack' }, picker.el, h('div', { class: 'form-grid' },
      field('Doctor', doctor), field('Service', service), field('Date', date), field('Reason for visit', input('reason', { maxlength: 300 }), { optional: true }),
      h('div', { class: 'field span-2' }, h('span', { class: 'legend' }, 'Time'), times, timeError))),
    async onSubmit(form) {
      if (!chosen) { timeError.textContent = 'Choose a time.'; timeError.hidden = false; return false; }
      try {
        const created = await api.post('/appointments', {
          ...picker.values(), doctor_id: doctor.value, service_id: service.value, date: date.value, time: chosen, reason: form.elements.reason.value,
        });
        toast(`${created.patient_name} is booked for ${longDate(created.appt_date)} at ${clock(created.start_time)}.`);
        preset.onDone?.(created);
      } catch (error) {
        if (error.status === 409) refresh();
        throw error;
      }
      return true;
    },
  });
  refresh();
}
