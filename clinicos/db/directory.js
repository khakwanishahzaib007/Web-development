import { randomUUID } from 'node:crypto';
import { startingSubscription } from '../server/lib/plans.js';
import { CLINIC } from './clinic.js';

/**
 * The few lookups that happen before a clinic is known: resolving a login or a
 * public booking link to its tenant. Nothing else may query across clinics.
 */
export const findUserByEmail = (db, email) =>
  db.get('SELECT id, clinic_id, password_hash, active FROM users WHERE email = :email', { email: email.trim().toLowerCase() });

/** The person a one-time link belongs to, unless it has expired or they were deactivated. */
export const findLink = (db, tokenHash, now) => db.get(
  `SELECT l.user_id, l.clinic_id, u.full_name, u.email, u.activated_at, c.name AS clinic_name
   FROM user_links l
   JOIN users u ON u.clinic_id = l.clinic_id AND u.id = l.user_id
   JOIN clinics c ON c.id = l.clinic_id
   WHERE l.token_hash = :tokenHash AND l.expires_at > :now AND u.active = 1`, { tokenHash, now });

export const findClinicBySlug = (db, slug) => db.get(`${CLINIC} WHERE c.slug = :slug`, { slug });

export const findClinicById = (db, id) => db.get(`${CLINIC} WHERE c.id = :id`, { id });

/** For payment webhooks, which may know a clinic only by the provider's customer number. */
export const findClinicsByCustomer = (db, customer) => db.all(
  'SELECT c.id, c.slug FROM clinics c JOIN subscriptions b ON b.clinic_id = c.id WHERE b.external_customer_id = :customer', { customer });
/** For the operator's script. */
export const allSubscriptions = (db) => db.all(
  'SELECT c.slug, c.name, b.* FROM subscriptions b JOIN clinics c ON c.id = b.clinic_id ORDER BY c.slug');

/** For the mail worker, which serves every clinic. It then works through each clinic's own store. */
export const clinicsWithReminders = (db) => db.all(`${CLINIC} WHERE c.email_reminders = 1`);
export const dueMessages = (db, now) => db.all(
  `SELECT id, clinic_id FROM messages WHERE status = 'queued' AND next_attempt_at <= :now ORDER BY next_attempt_at LIMIT 50`, { now });

export const findDemoClinic = (db) => db.get(`${CLINIC} WHERE c.is_demo = 1`);

export async function createClinic(db, { phone = null, address = null, currency = 'USD', footer_note = null, country_code = null, onboarding = null, plan = 'trial', ...clinic }) {
  const id = db.newId?.() ?? randomUUID();
  await db.tx(async () => {
    await db.run(
      `INSERT INTO clinics (id, slug, name, timezone, is_demo, created_at) VALUES (:id, :slug, :name, :timezone, :is_demo, :created_at)`,
      { is_demo: 0, created_at: new Date().toISOString(), ...clinic, id });
    await db.run(
      `INSERT INTO clinic_settings (clinic_id, phone, address, currency, footer_note, country_code, onboarding)
       VALUES (:id, :phone, :address, :currency, :footer_note, :country_code, :onboarding)`, { id, phone, address, currency, footer_note, country_code, onboarding });
    const subscription = { id: db.newId?.() ?? randomUUID(), clinic_id: id, ...startingSubscription(plan) };
    const columns = Object.keys(subscription);
    await db.run(`INSERT INTO subscriptions (${columns.join(', ')}) VALUES (${columns.map((c) => `:${c}`).join(', ')})`, subscription);
  });
  return id;
}
