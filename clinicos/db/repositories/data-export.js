/** Whole tables for a clinic to take away. Clinical notes and prescriptions are not among them. */
export const dataExport = (t) => ({
  patients: () => t.all('SELECT * FROM patients WHERE clinic_id = :clinicId ORDER BY mrn'),
  appointments: () => t.all(
    `SELECT a.*, p.mrn, p.full_name AS patient_name, u.full_name AS doctor_name, s.name AS service_name
     FROM appointments a
     JOIN patients p ON p.clinic_id = a.clinic_id AND p.id = a.patient_id
     JOIN users u    ON u.clinic_id = a.clinic_id AND u.id = a.doctor_id
     JOIN services s ON s.clinic_id = a.clinic_id AND s.id = a.service_id
     WHERE a.clinic_id = :clinicId ORDER BY a.appt_date, a.start_time, a.id`),
  invoices: () => t.all(
    `SELECT i.*, p.mrn, p.full_name AS patient_name, u.full_name AS doctor_name, v.visit_date
     FROM invoices i
     JOIN patients p ON p.clinic_id = i.clinic_id AND p.id = i.patient_id
     JOIN visits v   ON v.clinic_id = i.clinic_id AND v.id = i.visit_id
     JOIN users u    ON u.clinic_id = v.clinic_id AND u.id = v.doctor_id
     WHERE i.clinic_id = :clinicId ORDER BY i.number`),
  invoiceItems: () => t.all('SELECT invoice_id, description, quantity FROM invoice_items WHERE clinic_id = :clinicId ORDER BY invoice_id, position'),
});
