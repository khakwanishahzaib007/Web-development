const FIELDS = ['seq', 'created_at', 'user_id', 'actor_name', 'ip', 'action', 'patient_id', 'subject', 'detail'];
const LATER_FIELDS = ['entity_type', 'entity_id', 'metadata_json']; // since migration 007
const VIEW_WINDOW_MS = 10 * 60_000;
/** What an owner looks for first: who got in, what changed about money, medicines, stock, people and settings. */
const SENSITIVE = ['account.%', 'staff.%', 'service.%', 'clinic.%', 'inventory.%', 'prescription.%', 'data.%', 'invoice.update', 'invoice.payment', 'invoice.reverse'];

export const audit = (t, cipher) => {
  // Entries from before the later fields existed were signed without them, and still have to verify.
  const content = (row, previous) => JSON.stringify([t.clinicId, previous, ...FIELDS.map((f) => row[f] ?? null),
    ...(LATER_FIELDS.some((f) => row[f] != null) ? LATER_FIELDS.map((f) => row[f] ?? null) : [])]);
  /** `metadata` holds figures and field names that help explain the entry. Never clinical content: this table is not encrypted. */
  const add = ({ metadata, ...entry }) => t.tx(async () => {
    const last = await t.get('SELECT seq, hash FROM audit_logs WHERE clinic_id = :clinicId ORDER BY seq DESC LIMIT 1');
    const entity_type = entry.action.split('.')[0];
    const row = {
      user_id: null, ip: null, patient_id: null, subject: null, detail: null, entity_type,
      entity_id: { patient: entry.patient_id, account: entry.user_id, clinic: t.clinicId }[entity_type] ?? null,
      ...entry, metadata_json: metadata ? JSON.stringify(metadata) : null, seq: (last?.seq ?? 0) + 1, created_at: new Date().toISOString(),
    };
    await t.insert('audit_logs', { ...row, hash: cipher.sign(content(row, last?.hash ?? '')) });
  });
  return {
    add,
    /** Open screens refresh themselves, so repeat views by one person count once per ten minutes. */
    addView: (entry) => t.tx(async () => {
      const recent = await t.get(
        `SELECT id FROM audit_logs WHERE clinic_id = :clinicId AND user_id = :user AND patient_id = :patient AND action = :action
           AND COALESCE(subject, '') = :subject AND created_at > :since`,
        { user: entry.user_id, patient: entry.patient_id, action: entry.action, subject: entry.subject ?? '', since: new Date(Date.now() - VIEW_WINDOW_MS).toISOString() });
      if (!recent) await add(entry);
    }),
    /** Goes up with every recorded change, whichever server made it. */
    async version() {
      return (await t.get('SELECT COALESCE(MAX(seq), 0) AS version FROM audit_logs WHERE clinic_id = :clinicId')).version;
    },
    list({ actorId, patientId, group, before, limit }) {
      const filters = [];
      const params = { limit };
      if (actorId) { filters.push('AND l.user_id = :actorId'); params.actorId = actorId; }
      if (patientId) { filters.push('AND l.patient_id = :patientId'); params.patientId = patientId; }
      if (group === 'sensitive') filters.push(`AND (${SENSITIVE.map((pattern) => `l.action LIKE '${pattern}'`).join(' OR ')})`);
      else if (group) { filters.push('AND l.action LIKE :group'); params.group = `${group}.%`; }
      if (before) { filters.push('AND l.seq < :before'); params.before = before; }
      return t.all(
        `SELECT l.seq, l.created_at AS at, l.actor_name, l.ip, l.action, l.patient_id, l.subject, l.detail, l.entity_type, l.entity_id, l.metadata_json, p.full_name AS patient_name
         FROM audit_logs l LEFT JOIN patients p ON p.clinic_id = l.clinic_id AND p.id = l.patient_id
         WHERE l.clinic_id = :clinicId ${filters.join(' ')} ORDER BY l.seq DESC LIMIT :limit`, params);
    },
    /** Walks the whole chain. Returns where it first breaks, if anywhere. */
    async verify() {
      let previous = '';
      let seq = 0;
      for (;;) {
        const rows = await t.all('SELECT * FROM audit_logs WHERE clinic_id = :clinicId AND seq > :seq ORDER BY seq LIMIT 500', { seq });
        for (const row of rows) {
          if (row.seq !== seq + 1 || !cipher.verify(content(row, previous), row.hash)) return { ok: false, entries: seq, broken_at: seq + 1 };
          previous = row.hash;
          seq = row.seq;
        }
        if (rows.length < 500) return { ok: true, entries: seq };
      }
    },
  };
};
