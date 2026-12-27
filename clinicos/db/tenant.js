import { randomUUID } from 'node:crypto';
import { appointments } from './repositories/appointments.js';
import { audit } from './repositories/audit.js';
import { billing } from './repositories/billing.js';
import { dataExport } from './repositories/data-export.js';
import { inventory } from './repositories/inventory.js';
import { messages } from './repositories/messages.js';
import { patients } from './repositories/patients.js';
import { reminders } from './repositories/reminders.js';
import { staff } from './repositories/staff.js';
import { subscription } from './repositories/subscription.js';
import { timeOff } from './repositories/time-off.js';
import { visits } from './repositories/visits.js';
import { sealRow } from './sealed.js';

/**
 * A database handle bound to one clinic. It supplies :clinicId itself and
 * refuses to run SQL that does not use it, so forgetting the tenant filter is
 * a crash in development rather than a data leak in production.
 */
export function tenantDb(db, clinicId) {
  if (!clinicId) throw new Error('tenantDb needs a clinicId');
  const scoped = (method) => (sql, params = {}) => {
    if (!sql.includes(':clinicId')) throw new Error(`Query is not scoped to a clinic: ${sql}`);
    return db[method](sql, { ...params, clinicId });
  };
  const open = (row) => row && Object.fromEntries(Object.entries(row).map(([k, v]) => [k, db.cipher.open(v, clinicId)]));
  const readAll = scoped('all');
  const readOne = scoped('get');
  const all = (sql, params) => readAll(sql, params).then((rows) => rows.map(open));
  const get = (sql, params) => readOne(sql, params).then(open);
  const run = scoped('run');
  return {
    clinicId, all, get, run,
    tx: (fn) => db.tx(fn, clinicId),
    /** Table and column names come from code, never from a request. */
    async insert(table, row) {
      const record = sealRow(db.cipher, table, { id: db.newId?.() ?? randomUUID(), ...row }, clinicId);
      const columns = Object.keys(record);
      await run(
        `INSERT INTO ${table} (clinic_id, ${columns.join(', ')}) VALUES (:clinicId, ${columns.map((c) => `:${c}`).join(', ')})`,
        record,
      );
      return record.id;
    },
    /** clinic_settings has one row per clinic and no id of its own. */
    async updateSettings(changes) {
      const columns = Object.keys(changes);
      if (columns.length) await run(`UPDATE clinic_settings SET ${columns.map((c) => `${c} = :${c}`).join(', ')} WHERE clinic_id = :clinicId`, changes);
    },
    async update(table, id, changes) {
      const set = Object.keys(changes).map((c) => `${c} = :${c}`).join(', ');
      return run(`UPDATE ${table} SET ${set} WHERE clinic_id = :clinicId AND id = :rowId`, { ...sealRow(db.cipher, table, changes, clinicId), rowId: id });
    },
  };
}

/** Every repository, bound to one clinic. This is what routes and services use. */
export function createStore(db, clinicId) {
  const t = tenantDb(db, clinicId);
  return {
    clinicId,
    tx: (fn) => db.tx(fn, clinicId),
    patients: patients(t),
    appointments: appointments(t),
    visits: visits(t),
    billing: billing(t),
    timeOff: timeOff(t),
    staff: staff(t),
    messages: messages(t),
    inventory: inventory(t),
    reminders: reminders(t),
    subscription: subscription(t),
    dataExport: dataExport(t),
    audit: audit(t, db.cipher),
    sign: db.cipher.sign,
    verify: db.cipher.verify,
  };
}
