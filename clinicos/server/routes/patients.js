import { Router } from 'express';
import { allow, can } from '../auth.js';
import { notFound } from '../lib/errors.js';
import { clinicNow } from '../lib/time.js';
import { addPatient } from '../services/plans.js';
import { email, fullName, optionalDate, parse, phone, text, z } from '../lib/validate.js';

const tags = z.array(z.string().trim().min(1).max(80)).max(30).optional();
export const patientInput = z.object({
  full_name: fullName, phone, email: email.optional(), dob: optionalDate.optional(),
  sex: z.preprocess((v) => v || null, z.enum(['female', 'male', 'other']).nullable()).optional(),
  blood_group: z.preprocess((v) => v || null, z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).nullable()).optional(),
  address: text(300).optional(), allergies: tags, flags: tags,
  reminders: z.boolean().optional(),
}).refine((p) => !p.dob || p.dob <= new Date(Date.now() + 864e5).toISOString().slice(0, 10), { message: 'Date of birth is in the future.', path: ['dob'] });

const searchQuery = z.object({
  q: z.string().max(100).default(''),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** Names of the fields whose value differs. The log says what changed, never to what. */
export const changedFields = (before, after) => Object.keys(after)
  .filter((k) => after[k] !== undefined && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)).join(', ');

/** Front desk sees that a visit happened, and its billing state, but not what was said. */
export const redactVisit = ({ notes, diagnosis, prescriptions, follow_up_on, ...rest }) => ({ ...rest, redacted: true });

export function patientRoutes() {
  const router = Router();
  router.get('/', allow('patients:read'), async (req, res) => {
    res.json(await req.store.patients.search(parse(searchQuery, req.query)));
  });
  router.post('/', allow('patients:write'), async (req, res) => {
    const id = await req.recorded('patient.create', () => addPatient(req.store, parse(patientInput, req.body)), (created) => ({ patient_id: created }));
    res.status(201).json(await req.store.patients.find(id));
  });
  router.get('/:id', allow('patients:read'), async (req, res) => {
    const patient = await req.store.patients.find(req.params.id);
    if (!patient) throw notFound('Patient');
    await req.viewed('patient.view', { patient_id: patient.id });
    const visits = await req.store.visits.forPatient(patient.id);
    res.json({
      patient,
      upcoming: await req.store.appointments.upcomingFor(patient.id, clinicNow(req.clinic.timezone).date),
      visits: can(req.user, 'clinical:read') ? visits : visits.map(redactVisit),
      balance_cents: can(req.user, 'billing:read') ? await req.store.billing.balanceOf(patient.id) : null,
      reminders: (await req.store.reminders.forPatient(patient.id)).filter((m) => m.template_name !== 'balance' || can(req.user, 'billing:read')),
    });
  });
  router.put('/:id', allow('patients:write'), async (req, res) => {
    const before = await req.store.patients.find(req.params.id);
    if (!before) throw notFound('Patient');
    const input = parse(patientInput, req.body);
    const detail = changedFields(before, input);
    await req.recorded('patient.update', () => req.store.patients.update(before.id, input), () => detail && { patient_id: before.id, detail });
    res.json(await req.store.patients.find(req.params.id));
  });
  return router;
}
