import { CLINIC } from '../clinic.js';

const USER = 'id, clinic_id, email, full_name, role, specialty, credentials, work_start, work_end, work_days, active, practises, activated_at, email_verified_at, link_sent_at, session_version, CASE WHEN totp_secret IS NULL THEN 0 ELSE 1 END AS two_factor';

export const staff = (t) => ({
  clinic: () => t.get(`${CLINIC} WHERE c.id = :clinicId`),
  branding: () => t.get('SELECT logo_url, reminder_template FROM clinic_settings WHERE clinic_id = :clinicId'),
  updateClinic: ({ name, timezone, ...settings }) => t.tx(async () => {
    await t.run('UPDATE clinics SET name = :name, timezone = :timezone WHERE id = :clinicId', { name, timezone });
    await t.updateSettings(settings);
  }),
  updateSettings: (settings) => t.updateSettings(settings),

  updateEmail: (s) => t.run(
    `UPDATE clinics SET email = :email, email_confirmations = :email_confirmations, email_reminders = :email_reminders, reminder_hours = :reminder_hours
     WHERE id = :clinicId`, s),
  verifiedOwner: () => t.get(
    `SELECT id FROM users WHERE clinic_id = :clinicId AND role = 'owner' AND active = 1 AND email_verified_at IS NOT NULL LIMIT 1`),
  requireTwoFactor: (on) => t.run('UPDATE clinics SET require_two_factor = :on WHERE id = :clinicId', { on }),

  find: (id) => t.get(`SELECT ${USER} FROM users WHERE clinic_id = :clinicId AND id = :id AND active = 1`, { id }),
  findAny: (id) => t.get(`SELECT ${USER} FROM users WHERE clinic_id = :clinicId AND id = :id`, { id }),
  /** For the sign-in service only. Never part of a response. */
  secrets: (id) => t.get(
    `SELECT password_hash, totp_secret, totp_pending, totp_last_step, recovery_codes, failed_logins, locked_until
     FROM users WHERE clinic_id = :clinicId AND id = :id`, { id }),
  list: () => t.all(`SELECT ${USER} FROM users WHERE clinic_id = :clinicId ORDER BY active DESC, full_name`),
  /** Everyone who sees patients now, including owners who practise. */
  doctors: () => t.all(
    `SELECT id, full_name, specialty, work_start, work_end, work_days FROM users
     WHERE clinic_id = :clinicId AND practises = 1 AND active = 1 ORDER BY full_name`),
  async otherActiveOwners(id) {
    const row = await t.get(
      `SELECT COUNT(*) AS n FROM users WHERE clinic_id = :clinicId AND role = 'owner' AND active = 1
         AND activated_at IS NOT NULL AND id <> :id`, { id });
    return Number(row.n);
  },
  createUser(data) {
    const now = new Date().toISOString();
    return t.insert('users', {
      specialty: null, work_start: null, work_end: null, work_days: null, practises: data.role === 'doctor' ? 1 : 0,
      activated_at: now, created_at: now, ...data, email: data.email.trim().toLowerCase(),
    });
  },
  updateUser: (id, changes) => t.update('users', id, changes),
  signOutEverywhere: (id) => t.run('UPDATE users SET session_version = session_version + 1 WHERE clinic_id = :clinicId AND id = :id', { id }),

  async replaceLink(userId, tokenHash, expiresAt) {
    await this.removeLink(userId);
    await t.insert('user_links', { user_id: userId, token_hash: tokenHash, expires_at: expiresAt });
  },
  removeLink: (userId) => t.run('DELETE FROM user_links WHERE clinic_id = :clinicId AND user_id = :userId', { userId }),

  services: () => t.all('SELECT * FROM services WHERE clinic_id = :clinicId AND active = 1 ORDER BY sort_order, name'),
  allServices: () => t.all('SELECT * FROM services WHERE clinic_id = :clinicId ORDER BY active DESC, sort_order, name'),
  createService: (data) => t.insert('services', { doctor_id: null, ...data }),
  updateService: (id, changes) => t.update('services', id, changes),
});
