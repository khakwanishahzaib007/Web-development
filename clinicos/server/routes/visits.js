import { Router } from 'express';
import { allow } from '../auth.js';
import { HttpError, notFound } from '../lib/errors.js';
import { optionalDate, parse, text, z } from '../lib/validate.js';

const visitInput = z.object({
  reason: text(300), diagnosis: text(300), notes: text(10_000), follow_up_on: optionalDate,
  prescriptions: z.array(z.object({
    drug: z.string().trim().min(1, 'Name the medicine or remove the line.').max(120),
    dose: text(60), frequency: text(80), duration: text(60), instructions: text(200),
  })).max(30).default([]),
});

export function visitRoutes({ events }) {
  const router = Router();
  router.get('/:id', allow('clinical:read'), async (req, res) => {
    const visit = await req.store.visits.find(req.params.id);
    if (!visit) throw notFound('Visit');
    res.json({ visit, patient: await req.store.patients.find(visit.patient_id) });
  });
  router.put('/:id', allow('clinical:write'), async (req, res) => {
    const visit = await req.store.visits.find(req.params.id);
    if (!visit) throw notFound('Visit');
    if (visit.doctor_id !== req.user.id) throw new HttpError(403, `Only ${visit.doctor_name} can edit this visit.`);
    await req.store.visits.save(visit.id, parse(visitInput, req.body));
    events.publish(req.clinic.id, 'visits');
    res.json(await req.store.visits.find(visit.id));
  });
  return router;
}
