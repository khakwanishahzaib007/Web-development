import { Router } from 'express';
import { findUserByEmail } from '../../db/directory.js';
import { DEMO_PASSWORD, DEMO_SLUG, demoAccounts } from '../../db/seed.js';
import { createStore } from '../../db/tenant.js';
import { permissionsFor } from '../auth.js';
import { HttpError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { loginEmail, newPassword, parse, personName, text, z } from '../lib/validate.js';
import { changeOwnPassword, readLink, redeemLink, registerClinic } from '../services/accounts.js';
import { clinicBasics } from './admin.js';

const credentials = z.object({
  email: z.string({ error: 'Enter your email.' }).trim().min(1, 'Enter your email.').max(200),
  password: z.string({ error: 'Enter your password.' }).min(1, 'Enter your password.').max(200),
});
const signup = z.object({
  clinic_name: clinicBasics.name, timezone: clinicBasics.timezone, currency: clinicBasics.currency,
  slug: z.string({ error: 'Choose a booking address.' }).trim().toLowerCase().min(3, 'Use at least 3 characters.').max(60, 'Use at most 60 characters.')
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use letters, numbers and single hyphens.'),
  full_name: personName, email: loginEmail, password: newPassword,
  practises: z.boolean().default(false), specialty: text(80),
});
const token = z.string({ error: 'This link is incomplete.' }).min(20, 'This link is incomplete.').max(100, 'This link is not valid.');
const passwordChange = z.object({ current: z.string({ error: 'Enter your current password.' }).min(1, 'Enter your current password.').max(200), password: newPassword });
const STARTING_HOURS = { work_start: '09:00', work_end: '17:00', work_days: '1,2,3,4,5' };

const session = (user, clinic) => ({
  user: { id: user.id, full_name: user.full_name, email: user.email, role: user.role, specialty: user.specialty },
  clinic: { name: clinic.name, slug: clinic.slug, timezone: clinic.timezone, currency: clinic.currency, address: clinic.address, phone: clinic.phone },
  permissions: permissionsFor(user),
});

export function authRoutes({ db, auth, config, loginLimit, signupLimit }) {
  const router = Router();
  // Compared against when the email is unknown, so timing does not reveal who has an account.
  const decoy = hashPassword('not a real account');
  const enter = async (res, store, user, status = 200) => {
    auth.startSession(res, user);
    res.status(status).json(session(user, await store.staff.clinic()));
  };

  router.post('/login', loginLimit, async (req, res) => {
    const { email, password } = parse(credentials, req.body);
    const account = await findUserByEmail(db, email);
    const valid = await verifyPassword(password, account?.password_hash ?? (await decoy));
    if (!account || !valid || !account.active) throw new HttpError(401, 'That email and password do not match.');
    const store = createStore(db, account.clinic_id);
    await enter(res, store, await store.staff.find(account.id));
  });
  router.post('/signup', signupLimit, async (req, res) => {
    if (!config.signupsOpen) throw new HttpError(403, 'New clinics cannot register here at the moment.');
    const { practises, specialty, ...input } = parse(signup, req.body);
    const { store, user } = await registerClinic(db, { ...input, ...(practises ? { practises: 1, specialty, ...STARTING_HOURS } : {}) });
    await enter(res, store, user, 201);
  });
  // The token travels in the body, so it stays out of access logs.
  router.post('/link/check', loginLimit, async (req, res) => {
    const link = await readLink(db, parse(z.object({ token }), req.body).token);
    res.json({ full_name: link.full_name, email: link.email, clinic_name: link.clinic_name, joining: !link.activated_at });
  });
  router.post('/link', loginLimit, async (req, res) => {
    const input = parse(z.object({ token, password: newPassword }), req.body);
    const { store, user } = await redeemLink(db, input.token, input.password);
    await enter(res, store, user);
  });
  router.post('/password', loginLimit, auth.requireUser, async (req, res) => {
    const user = await changeOwnPassword(req.store, req.user, parse(passwordChange, req.body));
    await enter(res, req.store, user);
  });
  // What the sign-in page may offer: registration, and the demo accounts where they exist.
  router.get('/options', (_req, res) => {
    res.json({
      signups_open: config.signupsOpen,
      demo: config.seedDemo ? { accounts: demoAccounts(), password: DEMO_PASSWORD, booking_path: `/book/${DEMO_SLUG}` } : null,
    });
  });
  router.post('/logout', (_req, res) => { auth.endSession(res); res.status(204).end(); });
  router.get('/me', auth.requireUser, (req, res) => res.json(session(req.user, req.clinic)));
  return router;
}
