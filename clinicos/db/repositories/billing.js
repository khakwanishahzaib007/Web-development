import { like } from '../sql.js';

const SELECT = `
  SELECT i.*, p.full_name AS patient_name, p.mrn AS patient_mrn, p.phone AS patient_phone,
         v.visit_date, u.full_name AS doctor_name
  FROM invoices i
  JOIN patients p ON p.clinic_id = i.clinic_id AND p.id = i.patient_id
  JOIN visits v   ON v.clinic_id = i.clinic_id AND v.id = i.visit_id
  JOIN users u    ON u.clinic_id = v.clinic_id AND u.id = v.doctor_id`;

export const billing = (t) => ({
  list({ status, q } = {}) {
    const filters = [];
    const params = {};
    if (status) { filters.push('AND i.status = :status'); params.status = status; }
    if (q?.trim()) {
      const text = q.trim().toLowerCase();
      filters.push(`AND (LOWER(p.full_name) LIKE :q ESCAPE '!' OR CAST(i.number AS TEXT) = :number)`);
      params.q = like(text);
      params.number = text.replace(/^inv-?0*/, '').replace(/^0+/, '');
    }
    return t.all(`${SELECT} WHERE i.clinic_id = :clinicId ${filters.join(' ')} ORDER BY i.number DESC LIMIT 200`, params);
  },
  async find(id) {
    const invoice = await t.get(`${SELECT} WHERE i.clinic_id = :clinicId AND i.id = :id`, { id });
    if (!invoice) return undefined;
    const items = await t.all('SELECT * FROM invoice_items WHERE clinic_id = :clinicId AND invoice_id = :id ORDER BY position', { id });
    const payments = await t.all(
      `SELECT y.*, u.full_name AS received_by_name FROM payments y
       JOIN users u ON u.clinic_id = y.clinic_id AND u.id = y.received_by
       WHERE y.clinic_id = :clinicId AND y.invoice_id = :id ORDER BY y.created_at`, { id });
    return { ...invoice, items, payments };
  },
  async balanceOf(patientId) {
    const row = await t.get('SELECT COALESCE(SUM(total_cents - paid_cents), 0) AS due FROM invoices WHERE clinic_id = :clinicId AND patient_id = :patientId', { patientId });
    return Number(row.due);
  },
  async any() {
    return Boolean(await t.get('SELECT id FROM invoices WHERE clinic_id = :clinicId LIMIT 1'));
  },
  async nextNumber() {
    const row = await t.get('SELECT COALESCE(MAX(number), 0) + 1 AS next FROM invoices WHERE clinic_id = :clinicId');
    return Number(row.next);
  },
  create(data) {
    const now = new Date().toISOString();
    return t.insert('invoices', { created_at: now, updated_at: now, ...data });
  },
  update: (id, changes) => t.update('invoices', id, { ...changes, updated_at: new Date().toISOString() }),
  async replaceItems(invoiceId, items) {
    await t.run('DELETE FROM invoice_items WHERE clinic_id = :clinicId AND invoice_id = :invoiceId', { invoiceId });
    for (const [position, item] of items.entries()) {
      await t.insert('invoice_items', { ...item, invoice_id: invoiceId, position });
    }
  },
  addPayment: (data) => t.insert('payments', { created_at: new Date().toISOString(), ...data }),
  paymentsOn: (date) => t.all(
    `SELECT y.*, i.number AS invoice_number, p.full_name AS patient_name, r.full_name AS received_by_name, v.doctor_id
     FROM payments y
     JOIN invoices i ON i.clinic_id = y.clinic_id AND i.id = y.invoice_id
     JOIN visits v   ON v.clinic_id = i.clinic_id AND v.id = i.visit_id
     JOIN patients p ON p.clinic_id = i.clinic_id AND p.id = i.patient_id
     JOIN users r    ON r.clinic_id = y.clinic_id AND r.id = y.received_by
     WHERE y.clinic_id = :clinicId AND y.paid_on = :date ORDER BY y.created_at DESC`, { date }),
  async billedOn(date) {
    const row = await t.get(
      `SELECT COUNT(*) AS invoices, COALESCE(SUM(total_cents), 0) AS total_cents,
              COALESCE(SUM(total_cents - paid_cents), 0) AS outstanding_cents
       FROM invoices WHERE clinic_id = :clinicId AND issued_on = :date`, { date });
    return { invoices: Number(row.invoices), total_cents: Number(row.total_cents), outstanding_cents: Number(row.outstanding_cents) };
  },
  collectedByDay: (from, to) => t.all(
    `SELECT paid_on AS date, SUM(amount_cents) AS total_cents FROM payments
     WHERE clinic_id = :clinicId AND paid_on BETWEEN :from AND :to GROUP BY paid_on`, { from, to }),
});
