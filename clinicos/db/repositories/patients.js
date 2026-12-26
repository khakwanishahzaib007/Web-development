import { digits, like } from '../sql.js';

const parse = (row) => row && { ...row, allergies: JSON.parse(row.allergies), flags: JSON.parse(row.flags), reminders: Boolean(row.reminders) };
const serialise = (data) => {
  const row = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  if (row.phone !== undefined) row.phone_digits = digits(row.phone);
  if (row.reminders !== undefined) row.reminders = Number(row.reminders);
  if (row.allergies) row.allergies = JSON.stringify(row.allergies);
  if (row.flags) row.flags = JSON.stringify(row.flags);
  return row;
};

export const patients = (t) => ({
  async search({ q = '', limit = 50, offset = 0 } = {}) {
    const text = q.trim();
    const mrn = /^(?:p-?)?(\d+)$/i.exec(text)?.[1];
    const phone = /^[\d\s()+.-]+$/.test(text) ? digits(text) : '';
    const conditions = [];
    const params = { limit, offset };
    if (text) {
      conditions.push(`LOWER(p.full_name) LIKE :name ESCAPE '!'`);
      params.name = like(text.toLowerCase());
      if (phone.length >= 3) {
        conditions.push(`p.phone_digits LIKE :phone ESCAPE '!'`);
        params.phone = like(phone);
      }
      if (mrn) {
        conditions.push('CAST(p.mrn AS TEXT) LIKE :mrn');
        params.mrn = `${mrn}%`;
      }
    }
    const where = `p.clinic_id = :clinicId ${conditions.length ? `AND (${conditions.join(' OR ')})` : ''}`;
    const rows = await t.all(
      `SELECT p.*, (SELECT MAX(v.visit_date) FROM visits v WHERE v.clinic_id = p.clinic_id AND v.patient_id = p.id) AS last_visit
       FROM patients p WHERE ${where} ORDER BY p.full_name, p.mrn LIMIT :limit OFFSET :offset`, params);
    const { limit: _l, offset: _o, ...countParams } = params;
    const { total } = await t.get(`SELECT COUNT(*) AS total FROM patients p WHERE ${where}`, countParams);
    return { total: Number(total), rows: rows.map(parse) };
  },
  async find(id) {
    return parse(await t.get('SELECT * FROM patients WHERE clinic_id = :clinicId AND id = :id', { id }));
  },
  /** Same phone and same name. Phone alone is not enough: families share one. */
  async findMatch(fullName, phone) {
    return parse(await t.get(
      `SELECT * FROM patients WHERE clinic_id = :clinicId AND phone_digits = :phone AND LOWER(full_name) = :name ORDER BY mrn`,
      { phone: digits(phone), name: fullName.trim().toLowerCase() }));
  },
  async create(data) {
    return t.tx(async () => {
      const { next } = await t.get('SELECT COALESCE(MAX(mrn), 1000) + 1 AS next FROM patients WHERE clinic_id = :clinicId');
      const now = new Date().toISOString();
      return t.insert('patients', { ...serialise(data), mrn: Number(next), created_at: now, updated_at: now });
    });
  },
  update: (id, data) => t.update('patients', id, { ...serialise(data), updated_at: new Date().toISOString() }),
});
