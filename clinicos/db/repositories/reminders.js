export const reminders = (t) => ({
  log: (data) => t.insert('message_logs', { appointment_id: null, status: 'opened', created_at: new Date().toISOString(), ...data }),
  find: (id) => t.get('SELECT * FROM message_logs WHERE clinic_id = :clinicId AND id = :id', { id }),
  markSent: (id) => t.update('message_logs', id, { status: 'sent' }),
  forPatient: (patientId) => t.all(
    `SELECT id, channel, template_name, status, body, created_at FROM message_logs
     WHERE clinic_id = :clinicId AND patient_id = :patientId ORDER BY created_at DESC LIMIT 20`, { patientId }),
});
