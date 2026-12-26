import { randomUUID } from 'node:crypto';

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

export const findClinicBySlug = (db, slug) => db.get('SELECT * FROM clinics WHERE slug = :slug', { slug });

export const findClinicById = (db, id) => db.get('SELECT * FROM clinics WHERE id = :id', { id });

/** For the mail worker, which serves every clinic. It then works through each clinic's own store. */
export const clinicsWithReminders = (db) => db.all('SELECT * FROM clinics WHERE email_reminders = 1');
export const dueMessages = (db, now) => db.all(
  `SELECT id, clinic_id FROM messages WHERE status = 'queued' AND next_attempt_at <= :now ORDER BY next_attempt_at LIMIT 50`, { now });

export const findDemoClinic = (db) => db.get('SELECT * FROM clinics WHERE is_demo = 1');

export async function createClinic(db, clinic) {
  const id = db.newId?.() ?? randomUUID();
  await db.run(
    `INSERT INTO clinics (id, slug, name, phone, address, timezone, currency, is_demo, created_at)
     VALUES (:id, :slug, :name, :phone, :address, :timezone, :currency, :is_demo, :created_at)`,
    { phone: null, address: null, currency: 'USD', is_demo: 0, created_at: new Date().toISOString(), ...clinic, id },
  );
  return id;
}
