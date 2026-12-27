const SELECT = `
  SELECT o.id, o.doctor_id, o.start_date, o.end_date, o.start_time, o.end_time, o.note, u.full_name AS doctor_name
  FROM time_off o LEFT JOIN users u ON u.clinic_id = o.clinic_id AND u.id = o.doctor_id`;

export const timeOff = (t) => ({
  onDay: (date) => t.all(`${SELECT} WHERE o.clinic_id = :clinicId AND :date BETWEEN o.start_date AND o.end_date ORDER BY o.start_time`, { date }),
  from: (date) => t.all(`${SELECT} WHERE o.clinic_id = :clinicId AND o.end_date >= :date ORDER BY o.start_date, o.start_time`, { date }),
  find: (id) => t.get(`${SELECT} WHERE o.clinic_id = :clinicId AND o.id = :id`, { id }),
  create: (data) => t.insert('time_off', { ...data, created_at: new Date().toISOString() }),
  remove: (id) => t.run('DELETE FROM time_off WHERE clinic_id = :clinicId AND id = :id', { id }),
  /** Booked patients who can no longer be seen as planned. */
  affected: ({ doctor_id, start_date, end_date, start_time, end_time }) => t.all(
    `SELECT a.id, a.appt_date, a.start_time, a.duration_min, p.full_name AS patient_name, u.full_name AS doctor_name
     FROM appointments a
     JOIN patients p ON p.clinic_id = a.clinic_id AND p.id = a.patient_id
     JOIN users u ON u.clinic_id = a.clinic_id AND u.id = a.doctor_id
     WHERE a.clinic_id = :clinicId AND a.status = 'scheduled' AND a.appt_date BETWEEN :start_date AND :end_date
       ${doctor_id ? 'AND a.doctor_id = :doctor_id' : ''}
     ORDER BY a.appt_date, a.start_time`, { start_date, end_date, ...(doctor_id ? { doctor_id } : {}) })
    .then((rows) => (start_time === null ? rows : rows.filter((a) => a.start_time < end_time && endOf(a) > start_time))),
});
const endOf = ({ start_time, duration_min }) => {
  const end = Number(start_time.slice(0, 2)) * 60 + Number(start_time.slice(3)) + duration_min;
  return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
};
