const SELECT = `
  SELECT a.*, p.full_name AS patient_name, p.mrn AS patient_mrn, p.phone AS patient_phone, p.email AS patient_email,
         p.allergies AS patient_allergies, p.flags AS patient_flags,
         u.full_name AS doctor_name, s.name AS service_name, s.price_cents AS service_price_cents,
         v.id AS visit_id, i.id AS invoice_id, i.status AS invoice_status,
         (SELECT MAX(m.created_at) FROM message_logs m WHERE m.clinic_id = a.clinic_id AND m.appointment_id = a.id
            AND m.created_at > COALESCE(a.moved_at, '')) AS reminded_at
  FROM appointments a
  JOIN patients p ON p.clinic_id = a.clinic_id AND p.id = a.patient_id
  JOIN users u    ON u.clinic_id = a.clinic_id AND u.id = a.doctor_id
  JOIN services s ON s.clinic_id = a.clinic_id AND s.id = a.service_id
  LEFT JOIN visits v   ON v.clinic_id = a.clinic_id AND v.appointment_id = a.id
  LEFT JOIN invoices i ON i.clinic_id = a.clinic_id AND i.visit_id = v.id`;

const parse = (row) => row && {
  ...row,
  patient_allergies: JSON.parse(row.patient_allergies),
  patient_flags: JSON.parse(row.patient_flags),
};

export const appointments = (t) => ({
  async forDay(date) {
    const rows = await t.all(
      `${SELECT} WHERE a.clinic_id = :clinicId AND a.appt_date = :date ORDER BY a.start_time, a.id`, { date });
    return rows.map(parse);
  },
  async find(id) {
    return parse(await t.get(`${SELECT} WHERE a.clinic_id = :clinicId AND a.id = :id`, { id }));
  },
  async upcomingFor(patientId, fromDate) {
    const rows = await t.all(
      `${SELECT} WHERE a.clinic_id = :clinicId AND a.patient_id = :patientId AND a.appt_date >= :fromDate
         AND a.status IN ('scheduled', 'checked_in', 'in_consultation') ORDER BY a.appt_date, a.start_time`,
      { patientId, fromDate });
    return rows.map(parse);
  },
  async lastMissed(patientId, fromDate) {
    return parse(await t.get(
      `${SELECT} WHERE a.clinic_id = :clinicId AND a.patient_id = :patientId AND a.appt_date >= :fromDate AND a.status = 'no_show'
       ORDER BY a.appt_date DESC, a.start_time DESC LIMIT 1`, { patientId, fromDate }));
  },
  /** Bookings that hold a slot. Walk-ins are seen in token order and hold none. */
  busy: (doctorId, date, exceptId = '') => t.all(
    `SELECT start_time, duration_min FROM appointments
     WHERE clinic_id = :clinicId AND doctor_id = :doctorId AND appt_date = :date AND id <> :exceptId
       AND source <> 'walk_in' AND status NOT IN ('cancelled', 'no_show')`, { doctorId, date, exceptId }),
  /** Booked patients who accept reminders and have not been sent one. */
  toRemind: (from, to) => t.all(
    `SELECT a.id, a.appt_date, a.start_time, COALESCE(a.moved_at, a.created_at) AS booked_at FROM appointments a
     JOIN patients p ON p.clinic_id = a.clinic_id AND p.id = a.patient_id
     WHERE a.clinic_id = :clinicId AND a.appt_date BETWEEN :from AND :to AND a.status = 'scheduled'
       AND p.reminders = 1 AND (p.email IS NOT NULL OR a.contact_email IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.clinic_id = a.clinic_id AND m.dedupe_key = 'reminder:' || a.id || ':' || a.appt_date || 'T' || a.start_time)`, { from, to }),
  /** Work still ahead of a doctor from the given day on. */
  async openForDoctor(doctorId, fromDate) {
    const row = await t.get(
      `SELECT COUNT(*) AS n FROM appointments WHERE clinic_id = :clinicId AND doctor_id = :doctorId AND appt_date >= :fromDate
         AND status IN ('scheduled', 'checked_in', 'in_consultation')`, { doctorId, fromDate });
    return Number(row.n);
  },
  async nextToken(date) {
    const row = await t.get(
      'SELECT COALESCE(MAX(token), 0) + 1 AS next FROM appointments WHERE clinic_id = :clinicId AND appt_date = :date', { date });
    return Number(row.next);
  },
  async openFor(patientId, date) {
    return t.get(
      `SELECT id, status FROM appointments WHERE clinic_id = :clinicId AND patient_id = :patientId AND appt_date = :date
         AND status IN ('scheduled', 'checked_in', 'in_consultation')`, { patientId, date });
  },
  create(data) {
    const now = new Date().toISOString();
    return t.insert('appointments', { created_at: now, updated_at: now, ...data });
  },
  update: (id, changes) => t.update('appointments', id, { ...changes, updated_at: new Date().toISOString() }),
});
