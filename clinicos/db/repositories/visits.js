import { inList } from '../sql.js';

const SELECT = `
  SELECT v.*, u.full_name AS doctor_name, u.specialty AS doctor_specialty, s.name AS service_name, s.price_cents AS service_price_cents,
         p.full_name AS patient_name, p.mrn AS patient_mrn, a.status AS appointment_status,
         i.id AS invoice_id, i.number AS invoice_number, i.status AS invoice_status
  FROM visits v
  JOIN patients p ON p.clinic_id = v.clinic_id AND p.id = v.patient_id
  JOIN users u ON u.clinic_id = v.clinic_id AND u.id = v.doctor_id
  LEFT JOIN services s     ON s.clinic_id = v.clinic_id AND s.id = v.service_id
  LEFT JOIN appointments a ON a.clinic_id = v.clinic_id AND a.id = v.appointment_id
  LEFT JOIN invoices i     ON i.clinic_id = v.clinic_id AND i.visit_id = v.id`;

export const visits = (t) => {
  async function withPrescriptions(rows) {
    if (!rows.length) return [];
    const list = inList(rows.map((r) => r.id));
    const items = await t.all(
      `SELECT * FROM prescription_items WHERE clinic_id = :clinicId AND visit_id IN (${list.sql}) ORDER BY position`, list.params);
    return rows.map((row) => ({ ...row, prescriptions: items.filter((i) => i.visit_id === row.id) }));
  }
  return {
    async find(id) {
      const row = await t.get(`${SELECT} WHERE v.clinic_id = :clinicId AND v.id = :id`, { id });
      return row && (await withPrescriptions([row]))[0];
    },
    findByAppointment: (appointmentId) =>
      t.get('SELECT * FROM visits WHERE clinic_id = :clinicId AND appointment_id = :appointmentId', { appointmentId }),
    async forPatient(patientId) {
      return withPrescriptions(await t.all(
        `${SELECT} WHERE v.clinic_id = :clinicId AND v.patient_id = :patientId ORDER BY v.visit_date DESC, v.created_at DESC`, { patientId }));
    },
    unbilled: () => t.all(
      `SELECT v.id, v.visit_date, v.patient_id, p.full_name AS patient_name, p.mrn AS patient_mrn,
              u.full_name AS doctor_name, s.name AS service_name, s.price_cents AS service_price_cents
       FROM visits v
       JOIN patients p ON p.clinic_id = v.clinic_id AND p.id = v.patient_id
       JOIN users u ON u.clinic_id = v.clinic_id AND u.id = v.doctor_id
       LEFT JOIN services s     ON s.clinic_id = v.clinic_id AND s.id = v.service_id
       LEFT JOIN appointments a ON a.clinic_id = v.clinic_id AND a.id = v.appointment_id
       LEFT JOIN invoices i     ON i.clinic_id = v.clinic_id AND i.visit_id = v.id
       WHERE v.clinic_id = :clinicId AND i.id IS NULL AND (a.id IS NULL OR a.status = 'completed')
       ORDER BY v.visit_date DESC, v.created_at DESC`),
    create(data) {
      const now = new Date().toISOString();
      return t.insert('visits', { created_at: now, updated_at: now, ...data });
    },
    async save(id, { prescriptions, ...fields }) {
      await t.tx(async () => {
        await t.update('visits', id, { ...fields, updated_at: new Date().toISOString() });
        await t.run('DELETE FROM prescription_items WHERE clinic_id = :clinicId AND visit_id = :id', { id });
        for (const [position, item] of prescriptions.entries()) {
          await t.insert('prescription_items', { ...item, visit_id: id, position });
        }
      });
    },
    /** Removes a visit opened by mistake, only while nothing was recorded on it. */
    removeIfEmpty: (appointmentId) => t.run(
      `DELETE FROM visits WHERE clinic_id = :clinicId AND appointment_id = :appointmentId
         AND notes IS NULL AND diagnosis IS NULL
         AND NOT EXISTS (SELECT 1 FROM prescription_items x WHERE x.clinic_id = visits.clinic_id AND x.visit_id = visits.id)
         AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.clinic_id = visits.clinic_id AND i.visit_id = visits.id)`, { appointmentId }),
  };
};
