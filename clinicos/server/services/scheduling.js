import { badRequest, conflict, notFound } from '../lib/errors.js';
import { clinicNow, toMinutes, toTime, weekday } from '../lib/time.js';

const SLOT_STEP = 15;

/** The queue's state machine. Anything not listed here is refused. */
export const TRANSITIONS = {
  scheduled: ['checked_in', 'no_show', 'cancelled'],
  checked_in: ['in_consultation', 'scheduled', 'cancelled'],
  in_consultation: ['completed', 'checked_in'],
  completed: ['in_consultation'],
  no_show: ['checked_in'],
  cancelled: [],
};
const LABEL = {
  scheduled: 'scheduled', checked_in: 'checked in', in_consultation: 'in consultation',
  completed: 'completed', no_show: 'marked as a no-show', cancelled: 'cancelled',
};

async function doctorAndService(store, doctorId, serviceId) {
  const doctor = (await store.staff.doctors()).find((d) => d.id === doctorId);
  if (!doctor) throw notFound('Doctor');
  const service = (await store.staff.services()).find((s) => s.id === serviceId);
  if (!service) throw notFound('Service');
  if (service.doctor_id && service.doctor_id !== doctorId) {
    throw badRequest(`${doctor.full_name} does not offer ${service.name}.`, { service_id: 'Choose a service this doctor offers.' });
  }
  return { doctor, service };
}

/** The stretches of one day a doctor is away, as [from, to] minutes. */
export async function awayOn(store, doctorId, date) {
  return (await store.timeOff.onDay(date)).filter((o) => !o.doctor_id || o.doctor_id === doctorId)
    .map((o) => (o.start_time ? [toMinutes(o.start_time), toMinutes(o.end_time)] : [0, 1440]));
}

/** Free start times for one doctor, day and service, skipping times already past. */
export async function freeSlots(store, clinic, { doctorId, serviceId, date, movingId }) {
  const { doctor, service } = await doctorAndService(store, doctorId, serviceId);
  const now = clinicNow(clinic.timezone);
  if (date < now.date || !doctor.work_days.split(',').includes(String(weekday(date)))) return [];
  const taken = (await store.appointments.busy(doctorId, date, movingId)).map((a) => {
    const start = toMinutes(a.start_time);
    return [start, start + a.duration_min];
  });
  taken.push(...(await awayOn(store, doctorId, date)));
  const earliest = date === now.date ? toMinutes(now.time) : 0;
  const slots = [];
  for (let start = toMinutes(doctor.work_start); start + service.duration_min <= toMinutes(doctor.work_end); start += SLOT_STEP) {
    const end = start + service.duration_min;
    if (start > earliest && !taken.some(([from, to]) => start < to && end > from)) slots.push(toTime(start));
  }
  return slots;
}

export function bookAppointment(store, clinic, { patientId, doctorId, serviceId, date, time, reason, source, contactEmail = null }) {
  return store.tx(async () => {
    // Checked inside the write transaction, so two people cannot take one slot.
    const slots = await freeSlots(store, clinic, { doctorId, serviceId, date });
    if (!slots.includes(time)) throw conflict('That time is no longer available. Choose another slot.');
    const { service } = await doctorAndService(store, doctorId, serviceId);
    return store.appointments.create({
      patient_id: patientId, doctor_id: doctorId, service_id: serviceId, appt_date: date, start_time: time,
      duration_min: service.duration_min, status: 'scheduled', source, reason, contact_email: contactEmail,
    });
  });
}

/** Gives a booked appointment, or a missed one, another time. The same record moves, so its history stays together. */
export function moveAppointment(store, clinic, id, { doctorId, date, time }) {
  return store.tx(async () => {
    const appointment = await store.appointments.find(id);
    if (!appointment) throw notFound('Appointment');
    if (!['scheduled', 'no_show'].includes(appointment.status) || appointment.source === 'walk_in') {
      throw conflict(`${appointment.patient_name} is already ${LABEL[appointment.status]}, so this appointment cannot be moved.`);
    }
    if (appointment.status === 'scheduled' && appointment.doctor_id === doctorId && appointment.appt_date === date && appointment.start_time === time) throw badRequest('That is the time it already has.');
    const slots = await freeSlots(store, clinic, { doctorId, serviceId: appointment.service_id, date, movingId: id });
    if (!slots.includes(time)) throw conflict('That time is no longer available. Choose another slot.');
    await store.appointments.update(id, { doctor_id: doctorId, appt_date: date, start_time: time, status: 'scheduled', moved_at: new Date().toISOString() });
    return { patientId: appointment.patient_id, from: `${appointment.appt_date} ${appointment.start_time}`, doctorChanged: appointment.doctor_id !== doctorId };
  });
}

export function checkInWalkIn(store, clinic, { patientId, doctorId, serviceId, reason }) {
  return store.tx(async () => {
    const { service } = await doctorAndService(store, doctorId, serviceId);
    const now = clinicNow(clinic.timezone);
    const minute = toMinutes(now.time);
    if ((await awayOn(store, doctorId, now.date)).some(([from, to]) => minute >= from && minute < to)) {
      throw conflict('This doctor is away now. Choose another doctor, or remove the time off if they are in.');
    }
    const open = await store.appointments.openFor(patientId, now.date);
    if (open) {
      throw conflict(open.status === 'scheduled'
        ? 'This patient has an appointment today. Check them in from the queue instead.'
        : 'This patient is already in today’s queue.');
    }
    return store.appointments.create({
      patient_id: patientId, doctor_id: doctorId, service_id: serviceId, appt_date: now.date, start_time: now.time,
      duration_min: service.duration_min, status: 'checked_in', source: 'walk_in', reason,
      token: await store.appointments.nextToken(now.date), checked_in_at: new Date().toISOString(),
    });
  });
}

export function changeStatus(store, clinic, appointmentId, target) {
  return store.tx(async () => {
    const appointment = await store.appointments.find(appointmentId);
    if (!appointment) throw notFound('Appointment');
    const from = appointment.status;
    if (from === target) return null;
    const isWalkIn = appointment.source === 'walk_in';
    if (!TRANSITIONS[from].includes(target) || (isWalkIn && target === 'scheduled')) {
      throw conflict(`${appointment.patient_name} is already ${LABEL[from]}, so they cannot be ${LABEL[target]}.`);
    }
    const today = clinicNow(clinic.timezone).date;
    if (['checked_in', 'in_consultation'].includes(target) && appointment.appt_date !== today) {
      throw conflict('Only today’s appointments can be moved through the queue.');
    }
    if (target === 'no_show' && appointment.appt_date > today) throw conflict('This appointment has not happened yet.');

    const at = new Date().toISOString();
    const changes = { status: target };
    if (target === 'checked_in') {
      if (from === 'in_consultation') {
        // Sent back to the waiting room: the original arrival time still counts.
        changes.consult_started_at = null;
        await store.visits.removeIfEmpty(appointmentId);
      } else {
        changes.checked_in_at = at;
        changes.token = await store.appointments.nextToken(today);
      }
    }
    if (target === 'scheduled') Object.assign(changes, { checked_in_at: null, token: null });
    if (target === 'in_consultation') {
      changes.completed_at = null;
      if (from === 'checked_in') changes.consult_started_at = at;
      // Every consultation has a visit, so it can always be documented and billed.
      if (!(await store.visits.findByAppointment(appointmentId))) {
        await store.visits.create({
          patient_id: appointment.patient_id, doctor_id: appointment.doctor_id, appointment_id: appointmentId,
          service_id: appointment.service_id, visit_date: appointment.appt_date, reason: appointment.reason,
        });
      }
    }
    if (target === 'completed') changes.completed_at = at;
    await store.appointments.update(appointmentId, changes);
    return { from, patientId: appointment.patient_id };
  });
}
