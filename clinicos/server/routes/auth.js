import { Router } from 'express';
import { DEMO_PASSWORD, DEMO_SLUG, demoAccounts } from '../../db/seed.js';
import { needsSetup, permissionsFor } from '../auth.js';
import { HttpError } from '../lib/errors.js';
import { loginEmail, newPassword, parse, personName, text, z } from '../lib/validate.js';
import { changeOwnPassword, confirmEmail, readLink, redeemLink, registerClinic, requestReset, resendVerification } from '../services/accounts.js';
import { planOf } from '../services/plans.js';
import { isGuided } from '../services/onboarding.js';
import { checkCode, checkPassword, completeSignIn, confirmTwoFactor, startTwoFactor, stopTwoFactor } from '../services/signin.js';
import { clinicBasics, countryCode } from './admin.js';

const credentials = z.object({
  email: z.string({ error: 'Enter your email.' }).trim().min(1, 'Enter your email.').max(200),
  password: z.string({ error: 'Enter your password.' }).min(1, 'Enter your password.').max(200),
});
const signup = z.object({
  clinic_name: clinicBasics.name, timezone: clinicBasics.timezone, currency: clinicBasics.currency, country_code: countryCode.default(null),
  slug: z.string({ error: 'Choose a booking address.' }).trim().toLowerCase().min(3, 'Use at least 3 characters.').max(60, 'Use at most 60 characters.')
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use letters, numbers and single hyphens.'),
  full_name: personName, email: loginEmail, password: newPassword,
  practises: z.boolean().default(false), specialty: text(80),
});
const token = z.string({ error: 'This link is incomplete.' }).min(20, 'This link is incomplete.').max(100, 'This link is not valid.');
const passwordChange = z.object({ current: z.string({ error: 'Enter your current password.' }).min(1, 'Enter your current password.').max(200), password: newPassword });
const ownPassword = z.object({ password: z.string({ error: 'Enter your password.' }).min(1, 'Enter your password.').max(200) });
const code = z.string({ error: 'Enter the code.' }).trim().min(6, 'Enter the code.').max(30, 'That code is too long.');
const STARTING_HOURS = { work_start: '09:00', work_end: '17:00', work_days: '1,2,3,4,5' };

const session = (user, clinic, plan, mailOn, { publicDemo, pollSeconds }) => ({
  user: { id: user.id, full_name: user.full_name, email: user.email, role: user.role, specialty: user.specialty, two_factor: Boolean(user.two_factor), email_verified: Boolean(user.email_verified_at) },
  clinic: { name: clinic.name, slug: clinic.slug, timezone: clinic.timezone, currency: clinic.currency, brand_color: clinic.brand_color, address: clinic.address, phone: clinic.phone },
  plan: { id: plan.plan, name: plan.name, ended: plan.ended, late: plan.late, days_left: plan.days_left, features: plan.features },
  onboarding: isGuided(clinic),
  mail_on: mailOn, public_demo: Boolean(publicDemo), poll_seconds: pollSeconds ?? null,
  permissions: permissionsFor(user),
  setup_required: needsSetup(user, clinic), // two-factor must be set up before anything else opens
});

export function authRoutes({ db, auth, config, notify, loginLimit, signupLimit, forgotLimit }) {
  const router = Router();
  const present = async (store, user) => {
    const clinic = await store.staff.clinic();
    return session(user, clinic, await planOf(store), notify.canSend(clinic), config);
  };
  const enter = async (res, store, user, status = 200) => {
    auth.startSession(res, user);
    res.status(status).json(await present(store, user));
  };

  /** After a correct password: a session, or a ticket for the code step. */
  const proceed = async (req, res, store, user) => {
    if (user.two_factor) return res.json({ needs_code: true, ticket: auth.issueTicket(user) });
    await completeSignIn(store, user, req.ip);
    return enter(res, store, user);
  };

  router.post('/login', loginLimit, async (req, res) => {
    const { store, user } = await checkPassword(db, parse(credentials, req.body), req.ip);
    await proceed(req, res, store, user);
  });
  router.post('/code', loginLimit, async (req, res) => {
    const input = parse(z.object({ ticket: z.string().max(2000), code }), req.body);
    const found = await auth.readTicket(input.ticket);
    if (!found) throw new HttpError(410, 'That took too long. Enter your password again.');
    await checkCode(found.store, found.user, input.code, req.ip);
    await completeSignIn(found.store, found.user, req.ip);
    await enter(res, found.store, found.user);
  });
  router.post('/two-factor/start', loginLimit, auth.requireUser, async (req, res) => {
    res.json(await startTwoFactor(req.store, req.user, parse(ownPassword, req.body).password));
  });
  router.post('/two-factor/confirm', loginLimit, auth.requireUser, async (req, res) => {
    const { user, codes } = await confirmTwoFactor(req.store, req.user, parse(z.object({ code }), req.body).code, req.ip);
    auth.startSession(res, user);
    res.json({ recovery_codes: codes });
  });
  router.post('/two-factor/stop', loginLimit, auth.requireUser, async (req, res) => {
    const user = await stopTwoFactor(req.store, req.user, req.clinic, parse(ownPassword, req.body).password, req.ip);
    await enter(res, req.store, user);
  });
  router.post('/signup', signupLimit, async (req, res) => {
    if (!config.signupsOpen) throw new HttpError(403, 'New clinics cannot register here at the moment.');
    const { practises, specialty, ...input } = parse(signup, req.body);
    const { store, user } = await registerClinic(db, notify, { ...input, ...(practises ? { practises: 1, specialty, ...STARTING_HOURS } : {}) }, req.ip);
    await enter(res, store, user, 201);
  });
  // The token travels in the body, so it stays out of access logs.
  router.post('/link/check', loginLimit, async (req, res) => {
    const link = await readLink(db, parse(z.object({ token }), req.body).token);
    res.json({ full_name: link.full_name, email: link.email, clinic_name: link.clinic_name, joining: !link.activated_at });
  });
  router.post('/link', loginLimit, async (req, res) => {
    const input = parse(z.object({ token, password: newPassword }), req.body);
    const { store, user } = await redeemLink(db, input.token, input.password, req.ip);
    await proceed(req, res, store, user); // a reset link alone does not get past two-factor
  });
  router.post('/forgot', forgotLimit, async (req, res) => {
    const { email } = parse(z.object({ email: loginEmail }), req.body);
    // Answered first, so neither the words nor the timing say whether the address is known.
    res.status(202).json({ ok: true });
    requestReset(db, notify, email, req.ip).catch((error) => console.error('[mail] password reset request failed:', error));
  });
  router.post('/verify-email', loginLimit, async (req, res) => {
    await confirmEmail(db, parse(z.object({ token: z.string().max(400) }), req.body).token, req.ip);
    res.json({ ok: true });
  });
  router.post('/verify-email/resend', auth.requireUser, async (req, res) => {
    await resendVerification(req.store, notify, req.clinic, req.user);
    res.json({ ok: true });
  });
  router.post('/password', loginLimit, auth.requireUser, async (req, res) => {
    const user = await changeOwnPassword(req.store, req.user, parse(passwordChange, req.body), req.ip);
    await enter(res, req.store, user);
  });
  // What the sign-in page may offer: registration, and the demo accounts where they exist.
  router.get('/options', (_req, res) => {
    res.json({
      signups_open: config.signupsOpen, mail_on: notify.mode !== 'off',
      demo: config.seedDemo ? { accounts: demoAccounts(), password: DEMO_PASSWORD, booking_path: `/book/${DEMO_SLUG}` } : null,
    });
  });
  router.post('/logout', async (req, res) => {
    // Signing out always works, including with a session that has already ended.
    await auth.requireUser(req, res, () => {}).then(() => req.recorded('account.sign_out', async () => {}), (error) => { if (error.status !== 401) throw error; });
    auth.endSession(res);
    res.status(204).end();
  });
  // Asked on every page load. Being signed out is an ordinary answer here, not an error.
  router.get('/session', async (req, res) => {
    const signedIn = await auth.requireUser(req, res, () => {}).then(() => true, (error) => { if (error.status === 401) return false; throw error; });
    res.json(signedIn ? await present(req.store, req.user) : { user: null });
  });
  router.get('/me', auth.requireUser, async (req, res) => res.json(await present(req.store, req.user)));
  return router;
}
