export const messages = (t) => ({
  /** Returns false when a message with the same dedupe key already exists. */
  async queue({ dedupe_key = null, ...message }) {
    if (dedupe_key && (await t.get('SELECT id FROM messages WHERE clinic_id = :clinicId AND dedupe_key = :dedupe_key', { dedupe_key }))) return false;
    const now = new Date().toISOString();
    await t.insert('messages', { patient_id: null, appointment_id: null, user_id: null, ...message, dedupe_key, status: 'queued', next_attempt_at: now, created_at: now });
    return true;
  },
  find: (id) => t.get('SELECT * FROM messages WHERE clinic_id = :clinicId AND id = :id', { id }),
  update: (id, changes) => t.update('messages', id, changes),
  /** An appointment was cancelled: anything still waiting about it is now wrong. */
  dropQueued: (appointmentId) => t.run(
    `UPDATE messages SET status = 'skipped', content = NULL WHERE clinic_id = :clinicId AND appointment_id = :appointmentId AND status = 'queued'`, { appointmentId }),
  async wasTold(appointmentId) {
    return Boolean(await t.get(
      `SELECT id FROM messages WHERE clinic_id = :clinicId AND appointment_id = :appointmentId AND status = 'sent'`, { appointmentId }));
  },
  recent: () => t.all(
    `SELECT m.id, m.kind, m.status, m.recipient, m.attempts, m.last_error, m.created_at, m.sent_at, m.next_attempt_at, m.patient_id, p.full_name AS patient_name, u.full_name AS user_name
     FROM messages m
     LEFT JOIN patients p ON p.clinic_id = m.clinic_id AND p.id = m.patient_id
     LEFT JOIN users u ON u.clinic_id = m.clinic_id AND u.id = m.user_id
     WHERE m.clinic_id = :clinicId ORDER BY m.created_at DESC LIMIT 100`),
});
