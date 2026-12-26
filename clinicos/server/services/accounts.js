import { createHash, randomBytes } from 'node:crypto';
import { createClinic, findClinicBySlug, findLink, findUserByEmail } from '../../db/directory.js';
import { createStore } from '../../db/tenant.js';
import { conflict, HttpError, notFound } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { clinicNow } from '../lib/time.js';
import { actor, CLEARED } from './signin.js';

const LINK_DAYS = 7;
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const emailTaken = () => new HttpError(409, 'That email already has an account.', { email: 'That email already has an account.' });

/** Registers a clinic and its first owner. */
export async function registerClinic(db, { clinic_name, slug, timezone, currency, password, ...owner }, ip) {
  const password_hash = await hashPassword(password); // slow on purpose, so done before the write lock
  return db.tx(async () => {
    if (await findClinicBySlug(db, slug)) {
      throw new HttpError(409, 'That booking address is taken.', { slug: 'That address is taken. Try adding your street or city.' });
    }
    if (await findUserByEmail(db, owner.email)) throw emailTaken();
    const clinicId = await createClinic(db, { name: clinic_name, slug, timezone, currency });
    const store = createStore(db, clinicId);
    const id = await store.staff.createUser({ ...owner, role: 'owner', password_hash });
    const user = await store.staff.find(id);
    await store.audit.add({ ...actor(user, ip), action: 'clinic.registered' });
    return { store, user };
  });
}

/** Issues a link to join or to choose a new password. The token is shown once and never stored. */
export async function issueLink(store, userId) {
  const token = randomBytes(32).toString('base64url');
  await store.staff.replaceLink(userId, hashToken(token), new Date(Date.now() + LINK_DAYS * 864e5).toISOString());
  return { token, days: LINK_DAYS };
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

export async function inviteStaff(db, store, person) {
  const password_hash = await hashPassword(randomBytes(32).toString('hex')); // nobody knows it; the link sets a real one
  return store.tx(async () => {
    if (await findUserByEmail(db, person.email)) throw emailTaken();
    const id = await store.staff.createUser({ ...person, password_hash, activated_at: null });
    return { user: await store.staff.findAny(id), link: await issueLink(store, id) };
  });
}

/** Stops a change that would strand booked patients with nobody to see them. */
async function assertNoOpenWork(store, clinic, user) {
  const open = await store.appointments.openForDoctor(user.id, clinicNow(clinic.timezone).date);
  if (open) throw conflict(`${user.full_name} still has ${open} open ${open === 1 ? 'appointment' : 'appointments'}. Finish or cancel ${open === 1 ? 'it' : 'them'} first.`);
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
    await store.staff.updateUser(id, person);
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
    }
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

export function linkFor(store, id) {
  return store.tx(async () => {
    const user = await target(store, id);
    if (!user.active) throw conflict('Reactivate this person before creating a link.');
    return issueLink(store, id);
  });
}
