import { Router } from 'express';
import { findClinicById } from '../../db/directory.js';
import { createStore } from '../../db/tenant.js';
import { conflict, HttpError } from '../lib/errors.js';
import { checkToken, splitToken } from '../lib/signed-link.js';
import { instantAt } from '../lib/time.js';
import { parse, z } from '../lib/validate.js';
import { changeStatus } from '../services/scheduling.js';

const input = z.object({ token: z.string().max(400) });
const ACTOR = 'Patient, by email link';

/** What a patient can do from the link in their email. The link is the only credential. */
export function manageRoutes({ db, events, notify, manageLimit }) {
  const router = Router();
  router.use(manageLimit, async (req, _res, next) => {
    const refused = new HttpError(404, 'This link does not work. Copy the whole link from your email, or call the clinic.');
    const parts = splitToken(parse(input, req.body).token);
    const clinic = parts && (await findClinicById(db, parts.clinicId));
    if (!clinic) throw refused;
    req.clinic = clinic;
    req.store = createStore(db, clinic.id);
    if (!checkToken(req.store, 'appointment', parts)) throw refused;
    req.appointment = await req.store.appointments.find(parts.id);
    if (!req.appointment) throw refused;
    next();
  });
  const open = (req) => req.appointment.status === 'scheduled' && instantAt(req.appointment.appt_date, req.appointment.start_time, req.clinic.timezone) > new Date();
  const entry = (req, action, detail) => req.store.audit.add({ actor_name: ACTOR, ip: req.ip, action, patient_id: req.appointment.patient_id, detail });

  router.post('/', async (req, res) => {
    const { appointment: a, clinic } = req;
    const patient = await req.store.patients.find(a.patient_id);
    res.json({
      clinic: { name: clinic.name, phone: clinic.phone, address: clinic.address, slug: clinic.slug },
      doctor_name: a.doctor_name, date: a.appt_date, time: a.start_time, status: a.status, can_cancel: open(req), reminders: patient.reminders,
    });
  });
  router.post('/cancel', async (req, res) => {
    if (req.appointment.status !== 'cancelled') {
      if (!open(req)) throw conflict('This appointment can no longer be cancelled here. Please call the clinic.');
      await req.store.tx(async () => {
        await changeStatus(req.store, req.clinic, req.appointment.id, 'cancelled');
        await req.store.messages.dropQueued(req.appointment.id);
        await entry(req, 'appointment.status', 'scheduled > cancelled');
      });
      events.publish(req.clinic.id, 'queue');
    }
    res.json({ ok: true });
  });
  router.post('/stop-reminders', async (req, res) => {
    await req.store.tx(async () => {
      await req.store.patients.update(req.appointment.patient_id, { reminders: false });
      await entry(req, 'patient.update', 'reminders');
    });
    res.json({ ok: true });
  });
  return router;
}
