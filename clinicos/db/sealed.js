/**
 * Columns encrypted at rest. tenantDb seals them on write and opens them on
 * read, so repositories work with plain values. None of these can be searched
 * in SQL. Names and phone numbers are searched, so they are not here; protect
 * those with disk encryption (backups are encrypted whole).
 */
export const SEALED = {
  patients: ['email', 'dob', 'blood_group', 'address', 'allergies', 'flags'],
  appointments: ['reason', 'contact_email'],
  visits: ['reason', 'diagnosis', 'notes'],
  prescription_items: ['drug', 'dose', 'frequency', 'duration', 'instructions'],
  message_logs: ['body'],
  messages: ['recipient', 'content'],
  users: ['totp_secret', 'totp_pending'],
};

export function sealRow(cipher, table, row, clinicId) {
  const sealed = { ...row };
  for (const column of SEALED[table] ?? []) {
    if (typeof sealed[column] === 'string') sealed[column] = cipher.seal(sealed[column], clinicId);
  }
  return sealed;
}

/**
 * Brings every stored value under the current key: plain text from before
 * encryption existed, and values under an older key. Runs at startup, where it
 * normally finds nothing. Stops with an explanation if a key is missing.
 */
export async function sealExisting(db) {
  const { cipher } = db;
  let count = 0;
  for (const [table, columns] of Object.entries(SEALED)) {
    const stale = columns.map((c) => `(${c} IS NOT NULL AND ${c} NOT LIKE :current)`).join(' OR ');
    await db.tx(async () => {
      const rows = await db.all(`SELECT id, clinic_id, ${columns.join(', ')} FROM ${table} WHERE ${stale}`, { current: `${cipher.currentPrefix}%` });
      for (const { id, clinic_id, ...values } of rows) {
        const opened = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, cipher.open(v, clinic_id)]));
        const set = columns.map((c) => `${c} = :${c}`).join(', ');
        await db.run(`UPDATE ${table} SET ${set} WHERE id = :id`, { ...sealRow(cipher, table, opened, clinic_id), id });
      }
      count += rows.length;
    });
  }
  // Otherwise the old plain text would linger in the file's unused pages.
  if (count) await db.compact();
  return count;
}
