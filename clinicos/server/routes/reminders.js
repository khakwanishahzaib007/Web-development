import { Router } from 'express';
import { allow, can } from '../auth.js';
import { forbidden, notFound } from '../lib/errors.js';
import { parse, z } from '../lib/validate.js';
import { draftReminders, logReminder, TEMPLATES } from '../services/reminders.js';

const id = z.string().max(64);
const draftQuery = z.object({ appointment: id.optional(), patient: id.optional() }).refine((q) => q.appointment || q.patient, 'Choose a patient.');
const logInput = z.object({
  patient_id: id, appointment_id: id.nullish(), channel: z.enum(['whatsapp', 'sms']), template: z.enum(Object.keys(TEMPLATES)),
  body: z.string({ error: 'Write a message.' }).trim().min(1, 'Write a message.').max(1000, 'Keep this under 1000 characters.'),
});

export function reminderRoutes({ events }) {
  const router = Router();
  router.use(allow('queue:write'));
  router.get('/draft', async (req, res) => {
    const q = parse(draftQuery, req.query);
    res.json(await draftReminders(req.store, req.clinic, req.user, { appointmentId: q.appointment, patientId: q.patient }));
  });
  router.post('/', async (req, res) => {
    const input = parse(logInput, req.body);
    if (input.template === 'balance' && !can(req.user, 'billing:read')) throw forbidden();
    const logged = await req.recorded('reminder.open', () => logReminder(req.store, { patientId: input.patient_id, appointmentId: input.appointment_id, channel: input.channel, template: input.template, body: input.body }),
      () => ({ patient_id: input.patient_id, subject: TEMPLATES[input.template].label, detail: input.channel === 'whatsapp' ? 'WhatsApp' : 'SMS text copied' }));
    events.publish(req.clinic.id, 'queue');
    res.status(201).json({ id: logged });
  });
  router.post('/:id/sent', async (req, res) => {
    const log = await req.store.reminders.find(req.params.id);
    if (!log) throw notFound('Message');
    await req.recorded('reminder.sent', () => req.store.reminders.markSent(log.id), () => ({ patient_id: log.patient_id }));
    events.publish(req.clinic.id, 'queue');
    res.json({ ok: true });
  });
  return router;
}
