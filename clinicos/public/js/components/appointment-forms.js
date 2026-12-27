import { api } from '../api.js';
import { h, replace } from '../dom.js';
import { clock, longDate, money } from '../format.js';
import { me } from '../state.js';
import { field, input, openForm, select, toast } from '../ui.js';
import { patientPicker } from './patient-fields.js';
import { slotPicker } from './slot-picker.js';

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
  const { doctor, service } = doctorAndService(data, preset, () => when.refresh());
  const when = slotPicker({ today, date: preset.date, time: preset.time, query: () => ({ doctor_id: doctor.value, service_id: service.value }) });
  openForm({
    title: 'New appointment', submit: 'Book appointment', wide: true,
    body: h('div', { class: 'stack' }, picker.el, h('div', { class: 'form-grid' },
      field('Doctor', doctor), field('Service', service), field('Date', when.date), field('Reason for visit', input('reason', { maxlength: 300 }), { optional: true }), when.times)),
    async onSubmit(form) {
      const slot = when.value();
      if (!slot) return false;
      try {
        const created = await api.post('/appointments', { ...picker.values(), doctor_id: doctor.value, service_id: service.value, ...slot, reason: form.elements.reason.value });
        toast(`${created.patient_name} is booked for ${longDate(created.appt_date)} at ${clock(created.start_time)}.`);
        preset.onDone?.(created);
      } catch (error) {
        if (error.status === 409) when.refresh();
        throw error;
      }
      return true;
    },
  });
  when.refresh();
}

/** Gives an appointment another time, and if wanted another doctor. The service stays the same. */
export async function openMove(id, onDate, { onDone } = {}) {
  const [{ doctors, services }, { today, appointments }] = await Promise.all([loadDirectory(), api.get('/appointments', { date: onDate })]);
  const a = appointments.find((x) => x.id === id);
  if (!a) throw new Error('This appointment has already been moved.');
  const only = services.find((s) => s.id === a.service_id)?.doctor_id;
  const able = doctors.filter((d) => !only || d.id === only);
  const doctor = select('doctor_id', able.map((d) => [d.id, d.full_name]), { value: able.some((d) => d.id === a.doctor_id) ? a.doctor_id : able[0]?.id });
  const when = slotPicker({ today, date: a.appt_date, query: () => ({ doctor_id: doctor.value, service_id: a.service_id, moving: a.id }) });
  doctor.addEventListener('change', () => when.refresh());
  openForm({
    title: 'Move appointment', submit: 'Move appointment', wide: true,
    body: h('div', { class: 'stack' },
      h('p', null, h('strong', null, a.patient_name), `, ${a.service_name}. ${a.status === 'no_show' ? 'Missed on' : 'Now'} ${longDate(a.appt_date)} at ${clock(a.start_time)} with ${a.doctor_name}.`),
      h('div', { class: 'form-grid' }, field('Doctor', doctor), field('New date', when.date), when.times)),
    async onSubmit() {
      const slot = when.value();
      if (!slot) return false;
      try {
        const moved = await api.post(`/appointments/${a.id}/move`, { doctor_id: doctor.value, ...slot });
        toast(`${moved.patient_name} is moved to ${longDate(moved.appt_date)} at ${clock(moved.start_time)}.`);
        onDone?.(moved);
      } catch (error) {
        if (error.status === 409) when.refresh();
        throw error;
      }
      return true;
    },
  });
  when.refresh();
}
