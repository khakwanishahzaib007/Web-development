import { can } from '../auth.js';
import { badRequest, notFound } from '../lib/errors.js';
import { clock, longDate, money } from '../lib/format.js';
import { addDays, clinicNow } from '../lib/time.js';

export const VARIABLES = ['patient_name', 'doctor_name', 'date', 'time', 'clinic_name', 'amount_due'];
export const TEMPLATES = {
  appointment: { label: 'Appointment reminder', text: 'Hello {patient_name}, a reminder of your appointment with {doctor_name} at {clinic_name} on {date} at {time}. Reply here if you need to change it.' },
  follow_up: { label: 'Follow-up visit', text: 'Hello {patient_name}, {doctor_name} asked to see you again around {date}. Contact {clinic_name} to book a time.' },
  balance: { label: 'Pending balance', text: 'Hello {patient_name}, you have a balance of {amount_due} at {clinic_name}. Please contact us if you have any questions.' },
  missed: { label: 'Missed appointment', text: 'Hello {patient_name}, we missed you at your appointment with {doctor_name} on {date} at {time}. Contact {clinic_name} to book another time.' },
};
/** What each template can be filled with. A balance message has no date to give, for instance. */
const PROVIDES = {
  appointment: ['patient_name', 'doctor_name', 'date', 'time', 'clinic_name'], missed: ['patient_name', 'doctor_name', 'date', 'time', 'clinic_name'],
  follow_up: ['patient_name', 'doctor_name', 'date', 'clinic_name'], balance: ['patient_name', 'clinic_name', 'amount_due'],
};
const FIELD = /\{([^{}]*)\}/g;

/** Returns why a clinic's wording cannot be used, or null. */
export function templateProblem(name, text) {
  const unknown = [...text.matchAll(FIELD)].map((m) => m[1]).find((v) => !PROVIDES[name].includes(v));
  if (unknown === undefined) return null;
  return VARIABLES.includes(unknown) ? `{${unknown}} is not available in this message.` : `{${unknown}} is not a field we know.`;
}
export const wording = (stored) => {
  const own = stored ? JSON.parse(stored) : {};
  return Object.fromEntries(Object.entries(TEMPLATES).map(([name, t]) => [name, own[name] ?? t.text]));
};
const fill = (text, values) => text.replace(FIELD, (whole, name) => values[name] ?? whole);

/** Digits for a wa.me link, or null when a local number has no country code to go with it. */
export function whatsappNumber(phone, countryCode) {
  const text = phone.trim();
  let digits = text.replace(/\D/g, '');
  if (text.startsWith('+')) return digits;
  if (digits.startsWith('00')) return digits.slice(2);
  if (!countryCode) return null;
  // Already written with its country code, only without the plus.
  if (digits.startsWith(countryCode) && digits.length >= countryCode.length + 10) return digits;
  digits = digits.replace(/^0/, '');
  return countryCode + digits;
}

/**
 * The messages that make sense right now for one appointment, or for a patient
 * in general, each already filled in.
 */
export async function draftReminders(store, clinic, user, { appointmentId, patientId }) {
  const today = clinicNow(clinic.timezone).date;
  const focus = appointmentId ? await store.appointments.find(appointmentId) : null;
  if (appointmentId && !focus) throw notFound('Appointment');
  const patient = await store.patients.find(focus?.patient_id ?? patientId);
  if (!patient) throw notFound('Patient');

  const visits = await store.visits.forPatient(patient.id);
  const upcoming = focus ? (focus.status === 'scheduled' && focus.appt_date >= today ? focus : null) : (await store.appointments.upcomingFor(patient.id, today)).find((a) => a.status === 'scheduled');
  const missed = focus ? (focus.status === 'no_show' ? focus : null) : await store.appointments.lastMissed(patient.id, addDays(today, -30));
  const followUp = (focus && visits.find((v) => v.appointment_id === focus.id && v.follow_up_on)) || visits.find((v) => v.follow_up_on && v.follow_up_on >= addDays(today, -30));
  const balance = can(user, 'billing:read') ? await store.billing.balanceOf(patient.id) : 0;

  const base = { patient_name: patient.full_name, clinic_name: clinic.name };
  const about = (a) => ({ values: { ...base, doctor_name: a.doctor_name, date: longDate(a.appt_date), time: clock(a.start_time) }, appointment_id: a.id });
  const found = {
    appointment: upcoming && about(upcoming),
    missed: missed && about(missed),
    follow_up: followUp && { values: { ...base, doctor_name: followUp.doctor_name, date: longDate(followUp.follow_up_on) }, appointment_id: focus?.id ?? null },
    balance: balance > 0 && { values: { ...base, amount_due: money(balance, clinic.currency) }, appointment_id: focus?.id ?? null },
  };
  const texts = wording((await store.staff.branding()).reminder_template);
  const number = whatsappNumber(patient.phone, clinic.country_code);
  return {
    patient: { id: patient.id, full_name: patient.full_name, phone: patient.phone }, whatsapp_number: number,
    messages: Object.keys(TEMPLATES).filter((name) => found[name]).map((name) => ({
      template: name, label: TEMPLATES[name].label, body: fill(texts[name], found[name].values), appointment_id: found[name].appointment_id,
    })),
  };
}

export async function logReminder(store, { patientId, appointmentId, channel, template, body }) {
  if (!(await store.patients.find(patientId))) throw notFound('Patient');
  if (appointmentId) {
    const appointment = await store.appointments.find(appointmentId);
    if (!appointment) throw notFound('Appointment');
    if (appointment.patient_id !== patientId) throw badRequest('That appointment belongs to another patient.');
  }
  return store.reminders.log({ patient_id: patientId, appointment_id: appointmentId ?? null, channel, template_name: template, body });
}
