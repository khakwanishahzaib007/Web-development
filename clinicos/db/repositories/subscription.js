export const subscription = (t) => ({
  get: () => t.get('SELECT * FROM subscriptions WHERE clinic_id = :clinicId'),
  async update(changes) {
    const row = { updated_at: new Date().toISOString(), ...changes };
    await t.run(`UPDATE subscriptions SET ${Object.keys(row).map((c) => `${c} = :${c}`).join(', ')} WHERE clinic_id = :clinicId`, row);
  },
  /** What counts towards a plan's limits. Someone invited counts from the invitation. */
  async usage() {
    const row = await t.get(
      `SELECT (SELECT COUNT(*) FROM users WHERE clinic_id = :clinicId AND practises = 1 AND active = 1) AS doctors,
              (SELECT COUNT(*) FROM patients WHERE clinic_id = :clinicId) AS patients`);
    return { doctors: Number(row.doctors), patients: Number(row.patients) };
  },
});
