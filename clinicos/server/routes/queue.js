import { Router } from 'express';
import { allow } from '../auth.js';
import { notFound } from '../lib/errors.js';
import { clinicNow } from '../lib/time.js';
import { date, id, parse, text, time, z } from '../lib/validate.js';
import { addPatient } from '../services/plans.js';
import { bookAppointment, changeStatus, checkInWalkIn, freeSlots, moveAppointment, TRANSITIONS } from '../services/scheduling.js';
import { patientInput } from './patients.js';

const who = { patient_id: z.string().max(64).optional(), new_patient: patientInput.optional() };
const pickedOne = [(v) => Boolean(v.patient_id) !== Boolean(v.new_patient), { message: 'Choose a patient or add a new one.', path: ['patient_id'] }];
const visit = { doctor_id: id('doctor'), service_id: id('service'), reason: text(300) };
const booking = z.object({ ...who, ...visit, date, time }).refine(...pickedOne);
const walkIn = z.object({ ...who, ...visit }).refine(...pickedOne);
const slotQuery = z.object({ doctor_id: id('doctor'), service_id: id('service'), date, moving: z.string().max(64).optional() });
const newTime = z.object({ doctor_id: id('doctor'), date, time });

async function resolvePatient({ store, recorded }, input) {
  if (input.new_patient) {
    return recorded('patient.create', () => addPatient(store, input.new_patient), (id) => ({ patient_id: id }));
  }
  if (!(await store.patients.find(input.patient_id))) throw notFound('Patient');
  return input.patient_id;
}

export function queueRoutes({ events, notify }) {
  const router = Router();
  const reply = async (req, res, appointmentId, status = 200) => {
    events.publish(req.clinic.id, 'queue');
    res.status(status).json(await req.store.appointments.find(appointmentId));
  };

  router.get('/appointments', allow('queue:read'), async (req, res) => {
    const today = clinicNow(req.clinic.timezone).date;
    const day = parse(date.default(today), req.query.date ?? today);
    res.json({ date: day, today, now: new Date().toISOString(), appointments: await req.store.appointments.forDay(day), time_off: await req.store.timeOff.onDay(day) });
  });
  router.get('/directory', allow('queue:read'), async (req, res) => {
    res.json({ doctors: await req.store.staff.doctors(), services: await req.store.staff.services() });
  });
  router.get('/slots', allow('queue:read'), async (req, res) => {
    const q = parse(slotQuery, req.query);
    res.json({ slots: await freeSlots(req.store, req.clinic, { doctorId: q.doctor_id, serviceId: q.service_id, date: q.date, movingId: q.moving }) });
  });
  router.post('/appointments', allow('queue:write'), async (req, res) => {
    const input = parse(booking, req.body);
    let patientId;
    const created = await req.recorded('appointment.book', async () => {
      patientId = await resolvePatient(req, input);
      const id = await bookAppointment(req.store, req.clinic, {
        patientId, doctorId: input.doctor_id, serviceId: input.service_id,
        date: input.date, time: input.time, reason: input.reason, source: 'staff',
      });
      await notify.booked(req.store, req.clinic, id);
      return id;
    }, () => ({ patient_id: patientId, detail: `${input.date} ${input.time}` }));
    await reply(req, res, created, 201);
  });
  router.post('/appointments/walk-in', allow('queue:write'), async (req, res) => {
    const input = parse(walkIn, req.body);
    let patientId;
    const created = await req.recorded('appointment.walk_in', async () => checkInWalkIn(req.store, req.clinic, {
      patientId: (patientId = await resolvePatient(req, input)), doctorId: input.doctor_id, serviceId: input.service_id, reason: input.reason,
    }), () => ({ patient_id: patientId }));
    await reply(req, res, created, 201);
  });
  router.post('/appointments/:id/move', allow('queue:write'), async (req, res) => {
    const input = parse(newTime, req.body);
    await req.recorded('appointment.move', async () => {
      const moved = await moveAppointment(req.store, req.clinic, req.params.id, { doctorId: input.doctor_id, date: input.date, time: input.time });
      await notify.moved(req.store, req.clinic, req.params.id);
      return moved;
    }, (moved) => ({ patient_id: moved.patientId, detail: `${moved.from} to ${input.date} ${input.time}${moved.doctorChanged ? ', other doctor' : ''}` }));
    await reply(req, res, req.params.id);
  });
  router.post('/appointments/:id/status', allow('queue:write'), async (req, res) => {
    const { status } = parse(z.object({ status: z.enum(Object.keys(TRANSITIONS), 'Choose a valid status.') }), req.body);
    await req.recorded('appointment.status', async () => {
      const moved = await changeStatus(req.store, req.clinic, req.params.id, status);
      if (status === 'cancelled' && moved?.from === 'scheduled') await notify.cancelled(req.store, req.clinic, req.params.id);
      return moved;
    },
      (moved) => moved && { patient_id: moved.patientId, detail: `${moved.from} > ${status}` });
    await reply(req, res, req.params.id);
  });
  return router;
}
