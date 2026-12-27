import { Router } from 'express';
import { allow } from '../auth.js';
import { conflict, notFound } from '../lib/errors.js';
import { cents, email, loginEmail, parse, personName, text, time, z } from '../lib/validate.js';
import { changedFields } from './patients.js';
import { TEMPLATES, templateProblem, VARIABLES, wording } from '../services/reminders.js';
import { GRACE_DAYS, PLANS, TRIAL_DAYS } from '../lib/plans.js';
import { assertFeature, hasFeature, planOf } from '../services/plans.js';
import { onboardingOf, updateOnboarding } from '../services/onboarding.js';
import { clearTwoFactor, inviteStaff, linkFor, setActive, updateStaff } from '../services/accounts.js';

const validTimezone = (v) => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } };
/** Amounts are stored in hundredths, so three-decimal currencies (KWD, BHD) cannot be held exactly. */
const validCurrency = (v) => Intl.supportedValuesOf('currency').includes(v)
  && new Intl.NumberFormat('en', { style: 'currency', currency: v }).resolvedOptions().maximumFractionDigits <= 2;
export const clinicBasics = {
  name: z.string({ error: 'Enter the clinic’s name.' }).trim().min(2, 'Enter the clinic’s name.').max(120, 'That name is too long.'),
  timezone: z.string({ error: 'Choose a time zone.' }).max(60).refine(validTimezone, 'Choose a time zone from the list.'),
  currency: z.string({ error: 'Choose a currency.' }).refine(validCurrency, 'Choose a currency from the list.'),
};
const MAX_LOGO = 200_000;
const clinicInput = z.object({
  ...clinicBasics, phone: text(30), address: text(300),
  brand_color: z.string().regex(/^#[0-9a-f]{6}$/i, 'Choose a colour.').transform((v) => v.toLowerCase()).optional(),
  footer_note: text(300).optional(),
  // Kept inside the row as a data: URL, so a printed document never calls another server. SVG can carry scripts, so it is refused.
  logo_url: z.string().max(MAX_LOGO, 'That image is too large.').regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/, 'Use a PNG, JPEG or WebP image.').nullable().optional(),
});
export const countryCode = z.preprocess((v) => (typeof v === 'string' ? v.replace(/^[\s+0]+|\s/g, '') || null : v), z.string().regex(/^[1-9]\d{0,3}$/, 'Enter a country code, such as 92.').nullable());
const remindersInput = z.object({
  country_code: countryCode,
  templates: z.object(Object.fromEntries(Object.keys(TEMPLATES).map((name) => [name, z.string({ error: 'Write a message.' }).trim().min(1, 'Write a message.').max(600, 'Keep this under 600 characters.')
    .superRefine((text_, ctx) => { const problem = templateProblem(name, text_); if (problem) ctx.addIssue({ code: 'custom', message: problem }); })]))),
});

const staffInput = z.object({
  full_name: personName, email: loginEmail,
  role: z.enum(['owner', 'doctor', 'receptionist'], 'Choose a role.'),
  practises: z.boolean().default(false), specialty: text(80), credentials: text(160),
  work_start: z.string().optional(), work_end: z.string().optional(),
  work_days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
}).transform((p, ctx) => {
  const practises = p.role === 'doctor' || (p.role === 'owner' && p.practises);
  const base = { full_name: p.full_name, email: p.email, role: p.role, practises: practises ? 1 : 0 };
  // Hours are left alone when someone stops practising, so past days still add up.
  if (!practises) return base;
  const bad = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (!time.safeParse(p.work_start).success) bad('work_start', 'Enter a start time.');
  else if (!time.safeParse(p.work_end).success) bad('work_end', 'Enter a finish time.');
  else if (p.work_end <= p.work_start) bad('work_end', 'Finish must be later than start.');
  if (!p.work_days?.length) bad('work_days', 'Choose at least one working day.');
  return { ...base, specialty: p.specialty, credentials: p.credentials, work_start: p.work_start, work_end: p.work_end, work_days: [...new Set(p.work_days)].sort().join(',') };
});
const serviceInput = z.object({
  name: z.string({ error: 'Name the service.' }).trim().min(2, 'Name the service.').max(120, 'That name is too long.'),
  duration_min: z.number({ error: 'Enter a length in minutes.' }).int('Use whole minutes.').min(5, 'Use at least 5 minutes.').max(480, 'Use at most 480 minutes.'),
  price_cents: cents, bookable: z.boolean().default(true),
  doctor_id: z.preprocess((v) => v || null, z.string().max(64).nullable()),
});
const activeInput = z.object({ active: z.boolean() });

const emailInput = z.object({
  email, email_confirmations: z.boolean(), email_reminders: z.boolean(),
  reminder_hours: z.number().int().refine((h) => [2, 24, 48, 72].includes(h), 'Choose when reminders go out.'),
});
const AUDIT_PAGE = 50;
const blank = (schema) => z.preprocess((v) => v || undefined, schema.optional());
const auditQuery = z.object({
  actor: blank(z.string().max(64)), patient: blank(z.string().max(64)), before: blank(z.coerce.number().int().positive()),
  group: blank(z.enum(['patient', 'visit', 'appointment', 'invoice', 'account', 'staff', 'service', 'clinic', 'inventory', 'reminder', 'time_off', 'prescription', 'data', 'sensitive'])),
});

/** Owner-only: staff, services and clinic details. */
export function adminRoutes({ db, events, notify, billing }) {
  const router = Router();
  router.use(allow('clinic:manage'));
  const changed = (req) => events.publish(req.clinic.id, 'settings');
  const present = ({ session_version, clinic_id, link_sent_at, ...user }) => user;

  router.get('/staff', async (req, res) => res.json({ staff: (await req.store.staff.list()).map(present) }));
  router.post('/staff', async (req, res) => {
    const input = parse(staffInput, req.body);
    const { user, link, emailed } = await req.recorded('staff.invite', () => inviteStaff(db, req.store, notify, req.clinic, input), ({ user: added }) => ({ subject: added.full_name, entity_id: added.id, detail: input.role }));
    changed(req);
    res.status(201).json({ user: present(user), link, emailed });
  });
  router.put('/staff/:id', async (req, res) => {
    const input = parse(staffInput, req.body);
    const before = await req.store.staff.findAny(req.params.id);
    const user = await req.recorded('staff.update', () => updateStaff(db, req.store, req.clinic, req.params.id, input), (saved) => ({ subject: saved.full_name, entity_id: saved.id, detail: changedFields(before, input) }));
    changed(req);
    res.json(present(user));
  });
  router.post('/staff/:id/active', async (req, res) => {
    const { active } = parse(activeInput, req.body);
    const user = await req.recorded(active ? 'staff.reactivate' : 'staff.deactivate', () => setActive(req.store, req.clinic, req.user, req.params.id, active), (saved) => ({ subject: saved.full_name, entity_id: saved.id }));
    changed(req);
    res.json(present(user));
  });
  router.post('/staff/:id/link', async (req, res) => {
    const { link, emailed } = await req.recorded('staff.link', () => linkFor(req.store, notify, req.clinic, req.params.id), ({ user }) => ({ subject: user.full_name, entity_id: user.id }));
    res.json({ ...link, emailed });
  });
  router.post('/staff/:id/clear-two-factor', async (req, res) => {
    res.json(present(await req.recorded('staff.two_factor_cleared', () => clearTwoFactor(req.store, req.user, req.params.id), (saved) => ({ subject: saved.full_name, entity_id: saved.id }))));
  });
  router.get('/email', async (req, res) => {
    const { email: reply_to, email_confirmations, email_reminders, reminder_hours } = req.clinic;
    res.json({
      mode: notify.canSend(req.clinic) ? notify.mode : 'off', demo: Boolean(req.clinic.is_demo), confirmed: Boolean(await req.store.staff.verifiedOwner()),
      settings: { email: reply_to, email_confirmations: Boolean(email_confirmations), email_reminders: Boolean(email_reminders), reminder_hours },
      messages: await req.store.messages.recent(),
    });
  });
  router.put('/email', async (req, res) => {
    const input = parse(emailInput, req.body);
    const row = { ...input, email_confirmations: Number(input.email_confirmations), email_reminders: Number(input.email_reminders) };
    await req.recorded('clinic.email', () => req.store.staff.updateEmail(row), () => ({ detail: changedFields(req.clinic, row) }));
    res.json({ ok: true });
  });
  router.post('/email/test', async (req, res) => {
    if (!(await notify.canWriteToOthers(req.store, req.clinic))) throw conflict('Email is not ready for this clinic yet.');
    await notify.test(req.store, req.clinic, req.user);
    res.json({ ok: true });
  });
  router.get('/security', async (req, res) => res.json({ require_two_factor: Boolean(req.clinic.require_two_factor) }));
  router.put('/security', async (req, res) => {
    const { require_two_factor: on } = parse(z.object({ require_two_factor: z.boolean() }), req.body);
    if (on && !req.user.two_factor) throw conflict('Turn on two-factor sign-in for yourself first.');
    await req.recorded('clinic.two_factor_policy', () => req.store.staff.requireTwoFactor(on ? 1 : 0), () => ({ detail: on ? 'Required' : 'Optional' }));
    changed(req);
    res.json({ require_two_factor: on });
  });
  router.get('/audit', async (req, res) => {
    const q = parse(auditQuery, req.query);
    const rows = await req.store.audit.list({ actorId: q.actor, patientId: q.patient, group: q.group, before: q.before, limit: AUDIT_PAGE + 1 });
    res.json({ entries: rows.slice(0, AUDIT_PAGE), more: rows.length > AUDIT_PAGE });
  });
  router.get('/audit/verify', async (req, res) => res.json(await req.store.audit.verify()));

  const serviceFields = async (req) => {
    const input = parse(serviceInput, req.body);
    if (input.doctor_id && !(await req.store.staff.doctors()).some((d) => d.id === input.doctor_id)) throw notFound('Doctor');
    return { ...input, bookable: input.bookable ? 1 : 0 };
  };
  const findService = async (req) => {
    const service = (await req.store.staff.allServices()).find((s) => s.id === req.params.id);
    if (!service) throw notFound('Service');
    return service;
  };
  router.get('/services', async (req, res) => {
    res.json({ services: await req.store.staff.allServices(), doctors: await req.store.staff.doctors() });
  });
  router.post('/services', async (req, res) => {
    const fields = await serviceFields(req);
    await req.recorded('service.create', () => req.store.staff.createService(fields), (id) => ({ subject: fields.name, entity_id: id }));
    changed(req);
    res.status(201).json({ ok: true });
  });
  router.put('/services/:id', async (req, res) => {
    const before = await findService(req);
    const fields = await serviceFields(req);
    await req.recorded('service.update', () => req.store.staff.updateService(before.id, fields), () => ({ subject: fields.name, entity_id: before.id, detail: changedFields(before, fields) }));
    changed(req);
    res.json({ ok: true });
  });
  router.post('/services/:id/active', async (req, res) => {
    const { active } = parse(activeInput, req.body);
    const service = await findService(req);
    await req.recorded(active ? 'service.restore' : 'service.retire', () => req.store.staff.updateService(service.id, { active: active ? 1 : 0 }), () => ({ subject: service.name, entity_id: service.id }));
    changed(req);
    res.json({ ok: true });
  });

  router.get('/clinic', async (req, res) => {
    const { name, phone, address, timezone, currency, slug, brand_color, footer_note } = req.clinic;
    res.json({ name, phone, address, timezone, currency, slug, brand_color, footer_note, logo_url: (await req.store.staff.branding()).logo_url, currency_locked: await req.store.billing.any(), branding_included: await hasFeature(req.store, 'branding') });
  });
  router.put('/clinic', async (req, res) => {
    // Fields left out stay as they are.
    const input = Object.fromEntries(Object.entries(parse(clinicInput, req.body)).filter(([, v]) => v !== undefined));
    const before = { ...req.clinic, ...(await req.store.staff.branding()) };
    await req.recorded('clinic.update', async () => {
      // Taking a logo away is always possible. Setting or changing one is what the plan covers.
      if ((input.logo_url && input.logo_url !== before.logo_url) || (input.brand_color && input.brand_color !== before.brand_color)) await assertFeature(req.store, 'branding');
      if (input.currency !== req.clinic.currency && (await req.store.billing.any())) {
        throw conflict('The currency cannot change once invoices exist, because their amounts would no longer be true.');
      }
      await req.store.staff.updateClinic(input);
    }, () => ({ detail: changedFields(before, input) }));
    changed(req);
    res.json({ ok: true });
  });
  router.get('/plan', async (req, res) => {
    const { max_doctors, max_patients } = await req.store.subscription.get();
    res.json({
      ...(await planOf(req.store)), usage: await req.store.subscription.usage(), limits: { doctors: max_doctors, patients: max_patients },
      grace_days: GRACE_DAYS, trial_days: TRIAL_DAYS, reference: req.clinic.slug, instructions: billing.instructions,
      plans: ['starter', 'pro'].map((id) => ({ id, name: PLANS[id].name, price: billing.prices[id] ?? null, limits: { doctors: PLANS[id].max_doctors, patients: PLANS[id].max_patients }, features: PLANS[id].features })),
    });
  });
  router.get('/onboarding', async (req, res) => res.json(await onboardingOf(req.store, req.clinic)));
  router.post('/onboarding', async (req, res) => {
    const input = parse(z.object({ done: z.enum(['profile', 'share']).optional(), closed: z.boolean().optional() }), req.body);
    res.json(await updateOnboarding(req.store, input));
  });
  router.get('/reminders', async (req, res) => {
    const texts = wording((await req.store.staff.branding()).reminder_template);
    res.json({ country_code: req.clinic.country_code, variables: VARIABLES, templates: Object.entries(TEMPLATES).map(([name, t]) => ({ name, label: t.label, text: texts[name], standard: t.text })) });
  });
  router.put('/reminders', async (req, res) => {
    const { templates, country_code } = parse(remindersInput, req.body);
    // Only the clinic's own wording is stored, so later improvements to ours still reach everyone else.
    const own = Object.fromEntries(Object.entries(templates).filter(([name, words]) => words !== TEMPLATES[name].text));
    await req.recorded('clinic.reminders', () => req.store.staff.updateSettings({ country_code, reminder_template: Object.keys(own).length ? JSON.stringify(own) : null }));
    res.json({ ok: true });
  });
  return router;
}
