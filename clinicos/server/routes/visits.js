import { Router } from 'express';
import { allow } from '../auth.js';
import { HttpError, notFound } from '../lib/errors.js';
import { changedFields } from './patients.js';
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
    await req.viewed('visit.view', { patient_id: visit.patient_id, subject: visit.visit_date });
    res.json({ visit, patient: await req.store.patients.find(visit.patient_id) });
  });
  router.put('/:id', allow('clinical:write'), async (req, res) => {
    const visit = await req.store.visits.find(req.params.id);
    if (!visit) throw notFound('Visit');
    if (visit.doctor_id !== req.user.id) throw new HttpError(403, `Only ${visit.doctor_name} can edit this visit.`);
    const input = parse(visitInput, req.body);
    const plain = ({ drug, dose, frequency, duration, instructions }) => ({ drug, dose, frequency, duration, instructions });
    const detail = changedFields({ ...visit, prescriptions: visit.prescriptions.map(plain) }, { ...input, prescriptions: input.prescriptions.map(plain) });
    const about = { patient_id: visit.patient_id, subject: visit.visit_date, entity_id: visit.id };
    const [had, has] = [visit.prescriptions.length, input.prescriptions.length];
    // The prescription gets an entry of its own: how many medicines, never which.
    await req.recorded('visit.update', () => req.store.visits.save(visit.id, input), () => [
      detail && { ...about, detail },
      detail.split(', ').includes('prescriptions') && { ...about, action: !had ? 'prescription.create' : has ? 'prescription.update' : 'prescription.remove', detail: has ? `${has} ${has === 1 ? 'medicine' : 'medicines'}` : null, metadata: { medicines: has } },
    ]);
    events.publish(req.clinic.id, 'visits');
    res.json(await req.store.visits.find(visit.id));
  });
  return router;
}
