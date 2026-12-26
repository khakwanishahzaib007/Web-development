import { randomUUID } from 'node:crypto';
import { appointments } from './repositories/appointments.js';
import { billing } from './repositories/billing.js';
import { patients } from './repositories/patients.js';
import { staff } from './repositories/staff.js';
import { visits } from './repositories/visits.js';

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
  const all = scoped('all');
  const get = scoped('get');
  const run = scoped('run');
  return {
    clinicId, all, get, run,
    tx: db.tx,
    /** Table and column names come from code, never from a request. */
    async insert(table, row) {
      const record = { id: randomUUID(), ...row };
      const columns = Object.keys(record);
      await run(
        `INSERT INTO ${table} (clinic_id, ${columns.join(', ')}) VALUES (:clinicId, ${columns.map((c) => `:${c}`).join(', ')})`,
        record,
      );
      return record.id;
    },
    async update(table, id, changes) {
      const set = Object.keys(changes).map((c) => `${c} = :${c}`).join(', ');
      return run(`UPDATE ${table} SET ${set} WHERE clinic_id = :clinicId AND id = :rowId`, { ...changes, rowId: id });
    },
  };
}

/** Every repository, bound to one clinic. This is what routes and services use. */
export function createStore(db, clinicId) {
  const t = tenantDb(db, clinicId);
  return {
    clinicId,
    tx: db.tx,
    patients: patients(t),
    appointments: appointments(t),
    visits: visits(t),
    billing: billing(t),
    staff: staff(t),
  };
}
