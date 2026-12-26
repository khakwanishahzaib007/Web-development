const USER = 'id, clinic_id, email, full_name, role, specialty, work_start, work_end, work_days, active';

export const staff = (t) => ({
  clinic: () => t.get('SELECT * FROM clinics WHERE id = :clinicId'),
  find: (id) => t.get(`SELECT ${USER} FROM users WHERE clinic_id = :clinicId AND id = :id AND active = 1`, { id }),
  doctors: () => t.all(
    `SELECT id, full_name, specialty, work_start, work_end, work_days FROM users
     WHERE clinic_id = :clinicId AND role = 'doctor' AND active = 1 ORDER BY full_name`),
  services: () => t.all('SELECT * FROM services WHERE clinic_id = :clinicId ORDER BY sort_order, name'),
  createUser: (data) => t.insert('users', {
    specialty: null, work_start: null, work_end: null, work_days: null, created_at: new Date().toISOString(), ...data,
    email: data.email.trim().toLowerCase(),
  }),
  createService: (data) => t.insert('services', { doctor_id: null, ...data }),
});
