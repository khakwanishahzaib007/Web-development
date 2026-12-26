import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { findUserByEmail } from '../../db/directory.js';
import { createStore } from '../../db/tenant.js';
import { badRequest, conflict, HttpError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { base32, matchCode, newSecret, provisioningUri } from '../lib/totp.js';

const MAX_FAILURES = 8;
const PAUSE_MINUTES = 15;
// The same words for a wrong password, an unknown email and a paused account.
const REFUSED = `That email and password do not match. After ${MAX_FAILURES} failed attempts an account pauses for ${PAUSE_MINUTES} minutes.`;
const decoy = hashPassword('not a real account');

export const actor = (user, ip) => ({ actor_id: user.id, actor_name: user.full_name, ip });
const isPaused = (secrets) => Boolean(secrets.locked_until && secrets.locked_until > new Date().toISOString());

async function recordFailure(store, user, ip, detail) {
  await store.tx(async () => {
    const failures = (await store.staff.secrets(user.id)).failed_logins + 1;
    const pause = failures >= MAX_FAILURES;
    await store.staff.updateUser(user.id, pause
      ? { failed_logins: 0, locked_until: new Date(Date.now() + PAUSE_MINUTES * 60_000).toISOString() } : { failed_logins: failures });
    await store.audit.add({ ...actor(user, ip), action: 'account.sign_in_failed', detail });
    if (pause) await store.audit.add({ ...actor(user, ip), action: 'account.paused', detail: `${PAUSE_MINUTES} minutes` });
  });
}

/** First step. The caller decides whether a second is needed from `user.two_factor`. */
export async function checkPassword(db, { email, password }, ip) {
  const account = await findUserByEmail(db, email);
  const valid = await verifyPassword(password, account?.password_hash ?? (await decoy));
  if (!account?.active) throw new HttpError(401, REFUSED);
  const store = createStore(db, account.clinic_id);
  const user = await store.staff.find(account.id);
  if (isPaused(await store.staff.secrets(user.id))) throw new HttpError(401, REFUSED);
  if (!valid) {
    await recordFailure(store, user, ip, 'Wrong password');
    throw new HttpError(401, REFUSED);
  }
  return { store, user };
}

/** Second step: a code from the authenticator app, or one of the recovery codes. Each works once. */
export async function checkCode(store, user, code, ip) {
  const given = code.replace(/[\s-]/g, '').toUpperCase();
  const used = await store.tx(async () => {
    const secrets = await store.staff.secrets(user.id);
    if (isPaused(secrets) || !secrets.totp_secret) return null;
    const step = matchCode(secrets.totp_secret, given, secrets.totp_last_step);
    if (step !== null) {
      await store.staff.updateUser(user.id, { totp_last_step: step });
      return 'app';
    }
    const codes = JSON.parse(secrets.recovery_codes);
    const index = codes.findIndex((hash) => store.verify(`recovery ${user.id} ${given}`, hash));
    if (index < 0) return null;
    codes.splice(index, 1);
    await store.staff.updateUser(user.id, { recovery_codes: JSON.stringify(codes) });
    await store.audit.add({ ...actor(user, ip), action: 'account.recovery_code_used', detail: `${codes.length} left` });
    return 'recovery';
  });
  if (used) return;
  await recordFailure(store, user, ip, 'Wrong two-factor code');
  throw new HttpError(401, 'That code is not right, or was already used. Try the next one your app shows.');
}

export const completeSignIn = (store, user, ip) => store.tx(async () => {
  await store.staff.updateUser(user.id, { failed_logins: 0, locked_until: null });
  await store.audit.add({ ...actor(user, ip), action: 'account.sign_in' });
});

async function confirmPassword(store, user, password) {
  if (!(await verifyPassword(password, (await store.staff.secrets(user.id)).password_hash))) throw badRequest('That is not your password.', { password: 'That is not your password.' });
}

export async function startTwoFactor(store, user, password) {
  await confirmPassword(store, user, password);
  if (user.two_factor) throw conflict('Two-factor sign-in is already on.');
  const secret = newSecret();
  await store.staff.updateUser(user.id, { totp_pending: secret });
  const svg = await QRCode.toString(provisioningUri(secret, user.email), { type: 'svg', margin: 2 });
  return { secret, qr: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` };
}
export function confirmTwoFactor(store, user, code, ip) {
  return store.tx(async () => {
    const { totp_pending: secret } = await store.staff.secrets(user.id);
    if (!secret) throw conflict('Start again to get a new QR code.');
    const step = matchCode(secret, code.replace(/\s/g, ''), 0);
    if (step === null) throw badRequest('That code does not match. Check the app and try again.', { code: 'That code does not match. Check the app and try again.' });
    const codes = Array.from({ length: 10 }, () => base32(randomBytes(10)).slice(0, 12));
    await store.staff.updateUser(user.id, {
      totp_secret: secret, totp_pending: null, totp_last_step: step,
      recovery_codes: JSON.stringify(codes.map((c) => store.sign(`recovery ${user.id} ${c}`))),
    });
    await store.staff.signOutEverywhere(user.id);
    await store.audit.add({ ...actor(user, ip), action: 'account.two_factor_on' });
    return { user: await store.staff.find(user.id), codes: codes.map((c) => c.match(/.{4}/g).join('-')) };
  });
}
export const CLEARED = { totp_secret: null, totp_pending: null, recovery_codes: '[]' };
export async function stopTwoFactor(store, user, clinic, password, ip) {
  await confirmPassword(store, user, password);
  if (clinic.require_two_factor) throw conflict('Your clinic requires two-factor sign-in, so it cannot be turned off.');
  return store.tx(async () => {
    await store.staff.updateUser(user.id, CLEARED);
    await store.staff.signOutEverywhere(user.id);
    await store.audit.add({ ...actor(user, ip), action: 'account.two_factor_off' });
    return store.staff.find(user.id);
  });
}
