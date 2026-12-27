import { createHash, randomBytes } from 'node:crypto';
import { createClinic, findClinicById, findClinicBySlug, findLink, findUserByEmail } from '../../db/directory.js';
import { createStore } from '../../db/tenant.js';
import { conflict, HttpError, notFound } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { checkToken, splitToken } from '../lib/signed-link.js';
import { clinicNow } from '../lib/time.js';
import { assertRoom } from './plans.js';
import { actor, CLEARED } from './signin.js';

const LINK_HOURS = 7 * 24;
const RESEND_MS = 2 * 60_000;
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const emailTaken = () => new HttpError(409, 'That email already has an account.', { email: 'That email already has an account.' });

/** Registers a clinic, its settings, its trial and its first owner: all of them or none. */
export async function registerClinic(db, notify, { clinic_name, slug, timezone, currency, country_code, password, ...owner }, ip) {
  const password_hash = await hashPassword(password); // slow on purpose, so done before the write lock
  return db.tx(async () => {
    if (await findClinicBySlug(db, slug)) {
      throw new HttpError(409, 'That booking address is taken.', { slug: 'That address is taken. Try adding your street or city.' });
    }
    if (await findUserByEmail(db, owner.email)) throw emailTaken();
    const clinicId = await createClinic(db, { name: clinic_name, slug, timezone, currency, country_code, onboarding: '{}' });
    const store = createStore(db, clinicId);
    const id = await store.staff.createUser({ ...owner, role: 'owner', password_hash });
    const user = await store.staff.find(id);
    await store.audit.add({ ...actor(user, ip), action: 'clinic.registered' });
    await notify.verifyEmail(store, await store.staff.clinic(), user);
    return { store, user };
  });
}

/** Issues a link to join or to choose a new password. The token is shown once and never stored. */
export async function issueLink(store, userId, hours = LINK_HOURS) {
  const token = randomBytes(32).toString('base64url');
  await store.staff.replaceLink(userId, hashToken(token), new Date(Date.now() + hours * 3_600_000).toISOString());
  return { token, hours, days: Math.ceil(hours / 24) };
}

const recentlyMailed = (user) => Boolean(user.link_sent_at && Date.now() - Date.parse(user.link_sent_at) < RESEND_MS);

/** "Forgotten your password?" Does nothing, silently, for addresses it does not know. */
export async function requestReset(db, notify, email, ip) {
  const account = await findUserByEmail(db, email);
  if (!account?.active) return;
  const store = createStore(db, account.clinic_id);
  const clinic = await store.staff.clinic();
  if (!notify.canSend(clinic)) return;
  await db.tx(async () => {
    const user = await store.staff.find(account.id);
    if (recentlyMailed(user)) return;
    await store.staff.updateUser(user.id, { link_sent_at: new Date().toISOString() });
    // Someone invited but not yet joined keeps the longer time to do so.
    const link = await issueLink(store, user.id, user.activated_at ? 1 : LINK_HOURS);
    await notify.staffLink(store, clinic, user, link, { asked: true });
    await store.audit.add({ actor_name: 'Sign-in page', ip, action: 'account.reset_requested', subject: user.full_name });
  });
}

export async function resendVerification(store, notify, clinic, user) {
  if (user.email_verified_at) throw conflict('Your email is already confirmed.');
  if (recentlyMailed(user)) throw conflict('We sent one a moment ago. Check your inbox and spam folder, or try again in two minutes.');
  await store.tx(async () => {
    await store.staff.updateUser(user.id, { link_sent_at: new Date().toISOString() });
    if (!(await notify.verifyEmail(store, clinic, user))) throw conflict('Email is not set up on this server.');
  });
}

export async function confirmEmail(db, token, ip) {
  const refused = new HttpError(410, 'This link does not work any more. Sign in and ask for a new one.');
  const parts = splitToken(token);
  if (!parts || !(await findClinicById(db, parts.clinicId))) throw refused;
  const store = createStore(db, parts.clinicId);
  const user = await store.staff.find(parts.id);
  // Bound to the address, so changing it makes the old link useless.
  if (!user || !checkToken(store, 'verify', parts, user.email)) throw refused;
  if (user.email_verified_at) return;
  await store.tx(async () => {
    await store.staff.updateUser(user.id, { email_verified_at: new Date().toISOString() });
    await store.audit.add({ ...actor(user, ip), action: 'account.email_confirmed' });
  });
}

export async function readLink(db, token) {
  const link = await findLink(db, hashToken(token), new Date().toISOString());
  if (!link) throw new HttpError(410, 'This link has expired or was already used. Ask your clinic’s owner for a new one.');
  return link;
}

export async function redeemLink(db, token, password, ip) {
  await readLink(db, token); // cheap refusal before the slow hash
  const password_hash = await hashPassword(password);
  return db.tx(async () => {
    const link = await readLink(db, token);
    const store = createStore(db, link.clinic_id);
    await store.staff.updateUser(link.user_id, { password_hash, activated_at: link.activated_at ?? new Date().toISOString(), failed_logins: 0, locked_until: null });
    await store.staff.removeLink(link.user_id);
    await store.staff.signOutEverywhere(link.user_id);
    const user = await store.staff.find(link.user_id);
    await store.audit.add({ ...actor(user, ip), action: link.activated_at ? 'account.password_reset' : 'account.joined' });
    return { store, user };
  });
}

export async function changeOwnPassword(store, user, { current, password }, ip) {
  if (!(await verifyPassword(current, (await store.staff.secrets(user.id)).password_hash))) {
    throw new HttpError(400, 'That is not your current password.', { current: 'That is not your current password.' });
  }
  const password_hash = await hashPassword(password);
  return store.tx(async () => {
    await store.staff.updateUser(user.id, { password_hash });
    await store.staff.removeLink(user.id);
    await store.staff.signOutEverywhere(user.id);
    await store.audit.add({ ...actor(user, ip), action: 'account.password_changed' });
    return store.staff.find(user.id);
  });
}

export async function inviteStaff(db, store, notify, clinic, person) {
  const password_hash = await hashPassword(randomBytes(32).toString('hex')); // nobody knows it; the link sets a real one
  return store.tx(async () => {
    if (await findUserByEmail(db, person.email)) throw emailTaken();
    if (person.practises) await assertRoom(store, 'doctors');
    const id = await store.staff.createUser({ ...person, password_hash, activated_at: null });
    return sendLink(store, notify, clinic, await store.staff.findAny(id));
  });
}

/** Stops a change that would strand booked patients with nobody to see them. */
async function assertNoOpenWork(store, clinic, user) {
  const open = await store.appointments.openForDoctor(user.id, clinicNow(clinic.timezone).date);
  if (open) throw conflict(`${user.full_name} still has ${open} open ${open === 1 ? 'appointment' : 'appointments'}. Finish, move or cancel ${open === 1 ? 'it' : 'them'} first.`);
}
async function assertOwnerRemains(store, user) {
  if (user.role === 'owner' && user.active && !(await store.staff.otherActiveOwners(user.id))) {
    throw conflict('A clinic needs at least one owner who can sign in.');
  }
}
async function target(store, id) {
  const user = await store.staff.findAny(id);
  if (!user) throw notFound('Staff member');
  return user;
}

export function updateStaff(db, store, clinic, id, person) {
  return store.tx(async () => {
    const user = await target(store, id);
    if (person.email !== user.email && (await findUserByEmail(db, person.email))) throw emailTaken();
    if (person.role !== 'owner') await assertOwnerRemains(store, user);
    if (user.practises && !person.practises) await assertNoOpenWork(store, clinic, user);
    if (person.practises && !user.practises && user.active) await assertRoom(store, 'doctors');
    await store.staff.updateUser(id, person.email === user.email ? person : { ...person, email_verified_at: null });
    return store.staff.findAny(id);
  });
}

export function setActive(store, clinic, actor, id, active) {
  return store.tx(async () => {
    const user = await target(store, id);
    if (!active) {
      if (id === actor.id) throw conflict('You cannot deactivate your own account.');
      await assertOwnerRemains(store, user);
      await assertNoOpenWork(store, clinic, user);
      await store.staff.removeLink(id);
      await store.staff.signOutEverywhere(id);
    } else if (!user.active && user.practises) await assertRoom(store, 'doctors');
    await store.staff.updateUser(id, { active: active ? 1 : 0 });
    return store.staff.findAny(id);
  });
}

/** For someone who lost their phone and their recovery codes. */
export async function clearTwoFactor(store, actingUser, id) {
  const user = await target(store, id);
  if (id === actingUser.id) throw conflict('Turn off your own two-factor sign-in from your account menu.');
  if (!user.two_factor) throw conflict(`${user.full_name} does not use two-factor sign-in.`);
  await store.staff.updateUser(id, CLEARED);
  await store.staff.signOutEverywhere(id);
  return store.staff.findAny(id);
}

/** Emails the link where possible. It is also returned, for the owner to pass on another way. */
async function sendLink(store, notify, clinic, user) {
  const link = await issueLink(store, user.id);
  return { user, link, emailed: await notify.staffLink(store, clinic, user, link) };
}

export function linkFor(store, notify, clinic, id) {
  return store.tx(async () => {
    const user = await target(store, id);
    if (!user.active) throw conflict('Reactivate this person before creating a link.');
    return sendLink(store, notify, clinic, user);
  });
}
