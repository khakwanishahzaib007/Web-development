import { Router } from 'express';
import { findClinicBySlug } from '../../db/directory.js';
import { createStore } from '../../db/tenant.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { addDays, clinicNow } from '../lib/time.js';
import { date, email, fullName, id, parse, phone, text, time, z } from '../lib/validate.js';
import { addPatient, takesOnlineBookings } from '../services/plans.js';
import { bookAppointment, freeSlots } from '../services/scheduling.js';

const WINDOW_DAYS = 30;
const slotQuery = z.object({ doctor_id: id('doctor'), service_id: id('service'), date });
const booking = slotQuery.extend({ time, full_name: fullName, phone, email, reason: text(300) });

/** Unauthenticated. Returns only what a patient needs, and never says whether they are already on file. */
export function publicBookingRoutes({ db, config, events, notify, publicLimit, bookingLimit }) {
  const router = Router();
  router.use(publicLimit);
  router.param('slug', async (req, _res, next, slug) => {
    const clinic = await findClinicBySlug(db, slug);
    if (!clinic) throw notFound('Clinic');
    req.clinic = clinic;
    req.store = createStore(db, clinic.id);
    next();
  });
  const checkWindow = (clinic, day) => {
    const today = clinicNow(clinic.timezone).date;
    if (day < today || day > addDays(today, WINDOW_DAYS)) throw badRequest(`Choose a date in the next ${WINDOW_DAYS} days.`, { date: 'Choose another date.' });
  };
  const checkBookable = async (store, serviceId) => {
    if (!(await store.staff.services()).some((s) => s.id === serviceId && s.bookable)) throw notFound('Service');
  };

  router.get('/:slug', async (req, res) => {
    const { name, phone: clinicPhone, address, currency, timezone } = req.clinic;
    res.json({
      clinic: { name, phone: clinicPhone, address, currency }, public_demo: Boolean(config.publicDemo), sends_email: Boolean(req.clinic.email_confirmations) && await notify.canWriteToOthers(req.store, req.clinic),
      open: await takesOnlineBookings(req.store), today: clinicNow(timezone).date, window_days: WINDOW_DAYS,
      doctors: (await req.store.staff.doctors()).map(({ id: doctorId, full_name, specialty, work_days }) => ({ id: doctorId, full_name, specialty, work_days })),
      services: (await req.store.staff.services()).filter((s) => s.bookable)
        .map((s) => ({ id: s.id, name: s.name, duration_min: s.duration_min, price_cents: s.price_cents, doctor_id: s.doctor_id })),
    });
  });
  router.get('/:slug/slots', async (req, res) => {
    const q = parse(slotQuery, req.query);
    checkWindow(req.clinic, q.date);
    await checkBookable(req.store, q.service_id);
    res.json({ slots: await freeSlots(req.store, req.clinic, { doctorId: q.doctor_id, serviceId: q.service_id, date: q.date }) });
  });
  router.post('/:slug/book', bookingLimit, async (req, res) => {
    const input = parse(booking, req.body);
    checkWindow(req.clinic, input.date);
    await checkBookable(req.store, input.service_id);
    await req.store.tx(async () => {
      if (!(await takesOnlineBookings(req.store))) throw conflict('This clinic is not taking online bookings at the moment. Please call them.');
      const match = await req.store.patients.findMatch(input.full_name, input.phone);
      const patientId = match?.id ?? await addPatient(req.store, {
        full_name: input.full_name, phone: input.phone, email: input.email, source: 'online',
      });
      await req.store.audit.add({ actor_name: 'Online booking', ip: req.ip, action: 'appointment.book', patient_id: patientId, detail: `${input.date} ${input.time}` });
      const id = await bookAppointment(req.store, req.clinic, {
        patientId, doctorId: input.doctor_id, serviceId: input.service_id, date: input.date, time: input.time, reason: input.reason, source: 'online',
        contactEmail: input.email,
      });
      await notify.booked(req.store, req.clinic, id);
    });
    events.publish(req.clinic.id, 'queue');
    res.status(201).json({ date: input.date, time: input.time });
  });
  return router;
}
