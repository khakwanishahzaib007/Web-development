import { Router } from 'express';
import { allow, can } from '../auth.js';
import { forbidden, HttpError, notFound } from '../lib/errors.js';
import { clinicNow } from '../lib/time.js';
import { date, parse, text, time, z } from '../lib/validate.js';

const optionalTime = z.preprocess((v) => v || null, time.nullable());
const input = z.object({
  doctor_id: z.preprocess((v) => v || null, z.string().max(64).nullable()),
  start_date: date, end_date: date, start_time: optionalTime, end_time: optionalTime, note: text(120),
}).superRefine((v, ctx) => {
  const bad = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (v.end_date < v.start_date) bad('end_date', 'The last day is before the first.');
  if (!v.start_time !== !v.end_time) bad(v.start_time ? 'end_time' : 'start_time', 'Enter both times, or neither for the whole day.');
  else if (v.start_time && v.end_time <= v.start_time) bad('end_time', 'Must be later than the start.');
});

export function timeOffRoutes({ events }) {
  const router = Router();
  /** Reception and the owner manage everyone's; a doctor manages their own. */
  const assertMay = (req, doctorId) => { if (!can(req.user, 'schedule:manage') && doctorId !== req.user.id) throw forbidden(); };
  const span = (o) => `${o.start_date}${o.end_date === o.start_date ? '' : ` to ${o.end_date}`}${o.start_time ? `, ${o.start_time} to ${o.end_time}` : ''}`;

  router.get('/', allow('queue:read'), async (req, res) => {
    const entries = await req.store.timeOff.from(clinicNow(req.clinic.timezone).date);
    res.json({ time_off: await Promise.all(entries.map(async (o) => ({ ...o, can_remove: can(req.user, 'schedule:manage') || o.doctor_id === req.user.id, affected: await req.store.timeOff.affected(o) }))) });
  });
  router.post('/', allow('queue:write'), async (req, res) => {
    const off = parse(input, req.body);
    assertMay(req, off.doctor_id);
    if (off.end_date < clinicNow(req.clinic.timezone).date) throw new HttpError(400, 'Those days have passed.', { end_date: 'Those days have passed.' });
    const doctor = off.doctor_id && (await req.store.staff.doctors()).find((d) => d.id === off.doctor_id);
    if (off.doctor_id && !doctor) throw notFound('Doctor');
    const id = await req.recorded('time_off.add', () => req.store.timeOff.create({ ...off, created_by: req.user.id }), () => ({ subject: doctor?.full_name ?? 'Whole clinic', detail: span(off) }));
    events.publish(req.clinic.id, 'queue');
    res.status(201).json({ id, affected: await req.store.timeOff.affected(off) });
  });
  router.post('/:id/remove', allow('queue:write'), async (req, res) => {
    const off = await req.store.timeOff.find(req.params.id);
    if (!off) throw notFound('Time off');
    assertMay(req, off.doctor_id);
    await req.recorded('time_off.remove', () => req.store.timeOff.remove(off.id), () => ({ subject: off.doctor_name ?? 'Whole clinic', detail: span(off) }));
    events.publish(req.clinic.id, 'queue');
    res.json({ ok: true });
  });
  return router;
}
