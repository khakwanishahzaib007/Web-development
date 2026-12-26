import { randomUUID } from 'node:crypto';

/**
 * The few lookups that happen before a clinic is known: resolving a login or a
 * public booking link to its tenant. Nothing else may query across clinics.
 */
export const findUserByEmail = (db, email) =>
  db.get('SELECT id, clinic_id, password_hash, active FROM users WHERE email = :email', { email: email.trim().toLowerCase() });

export const findClinicBySlug = (db, slug) => db.get('SELECT * FROM clinics WHERE slug = :slug', { slug });

export const findDemoClinic = (db) => db.get('SELECT * FROM clinics WHERE is_demo = 1');

export async function createClinic(db, clinic) {
  const id = randomUUID();
  await db.run(
    `INSERT INTO clinics (id, slug, name, phone, address, timezone, currency, is_demo, created_at)
     VALUES (:id, :slug, :name, :phone, :address, :timezone, :currency, :is_demo, :created_at)`,
    { phone: null, address: null, currency: 'USD', is_demo: 0, created_at: new Date().toISOString(), ...clinic, id },
  );
  return id;
}
