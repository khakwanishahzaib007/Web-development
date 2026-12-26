import { Router } from 'express';
import { findUserByEmail } from '../../db/directory.js';
import { DEMO_PASSWORD, DEMO_SLUG, demoAccounts } from '../../db/seed.js';
import { createStore } from '../../db/tenant.js';
import { permissionsFor } from '../auth.js';
import { HttpError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { parse, z } from '../lib/validate.js';

const credentials = z.object({
  email: z.string({ error: 'Enter your email.' }).trim().min(1, 'Enter your email.').max(200),
  password: z.string({ error: 'Enter your password.' }).min(1, 'Enter your password.').max(200),
});
const session = (user, clinic) => ({
  user: { id: user.id, full_name: user.full_name, email: user.email, role: user.role, specialty: user.specialty },
  clinic: { name: clinic.name, slug: clinic.slug, timezone: clinic.timezone, currency: clinic.currency, address: clinic.address, phone: clinic.phone },
  permissions: permissionsFor(user),
});

export function authRoutes({ db, auth, config, loginLimit }) {
  const router = Router();
  // Compared against when the email is unknown, so timing does not reveal who has an account.
  const decoy = hashPassword('not a real account');

  router.post('/login', loginLimit, async (req, res) => {
    const { email, password } = parse(credentials, req.body);
    const account = await findUserByEmail(db, email);
    const valid = await verifyPassword(password, account?.password_hash ?? (await decoy));
    if (!account || !valid || !account.active) throw new HttpError(401, 'That email and password do not match.');
    const store = createStore(db, account.clinic_id);
    const user = await store.staff.find(account.id);
    auth.startSession(res, user);
    res.json(session(user, await store.staff.clinic()));
  });
  // Lets the sign-in page offer the demo accounts, only where they exist.
  router.get('/demo', (_req, res) => {
    res.json(config.seedDemo ? { accounts: demoAccounts(), password: DEMO_PASSWORD, booking_path: `/book/${DEMO_SLUG}` } : { accounts: [] });
  });
  router.post('/logout', (_req, res) => { auth.endSession(res); res.status(204).end(); });
  router.get('/me', auth.requireUser, (req, res) => res.json(session(req.user, req.clinic)));
  return router;
}
