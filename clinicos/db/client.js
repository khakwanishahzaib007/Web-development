import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

/**
 * The only file that knows which database is in use.
 *
 * Contract (all async, so a PostgreSQL adapter can implement it as-is):
 *   all(sql, params)  -> rows
 *   get(sql, params)  -> first row or undefined
 *   run(sql, params)  -> number of rows changed
 *   exec(sql)         -> run a multi-statement script
 *   tx(fn)            -> run fn in a transaction; calls made inside fn join it
 *   check()           -> array of integrity problems, empty when healthy
 *   compact()         -> rewrite storage so replaced values are really gone
 *   copyTo(file)      -> consistent copy while in use (pg: use pg_dump instead)
 *   cipher            -> see cipher.js; tenantDb encrypts with it
 *   close()
 *
 * Parameters are named (`:clinicId`). A pg adapter rewrites them to $1..$n.
 */
export function openSqlite(file, { cipher }) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const raw = new Database(file);
  raw.pragma('journal_mode = WAL');
  raw.pragma('foreign_keys = ON');
  raw.pragma('busy_timeout = 5000');
  raw.pragma('secure_delete = ON'); // overwrite replaced and deleted content

  const statements = new Map();
  const prepare = (sql) => {
    let statement = statements.get(sql);
    if (!statement) statements.set(sql, (statement = raw.prepare(sql)));
    return statement;
  };

  // One connection is shared by every request. While a transaction is open,
  // work that is not part of it waits, otherwise it would be committed or
  // rolled back along with a stranger's changes.
  const scope = new AsyncLocalStorage();
  let current = null;
  const turn = async () => {
    while (current && scope.getStore() !== current) await current.done;
  };

  const db = {
    cipher,
    async all(sql, params = {}) {
      await turn();
      return prepare(sql).all(params);
    },
    async get(sql, params = {}) {
      await turn();
      return prepare(sql).get(params);
    },
    async run(sql, params = {}) {
      await turn();
      return prepare(sql).run(params).changes;
    },
    async exec(sql) {
      await turn();
      raw.exec(sql);
    },
    async tx(fn) {
      await turn();
      if (current) return fn(); // already inside this transaction
      let finish;
      const own = { done: new Promise((resolve) => (finish = resolve)) };
      raw.exec('BEGIN IMMEDIATE');
      current = own;
      try {
        const result = await scope.run(own, fn);
        raw.exec('COMMIT');
        return result;
      } catch (error) {
        if (raw.inTransaction) raw.exec('ROLLBACK');
        throw error;
      } finally {
        current = null;
        finish();
      }
    },
    async check() {
      const problems = raw.pragma('quick_check').map((r) => r.quick_check).filter((r) => r !== 'ok');
      const orphans = raw.pragma('foreign_key_check');
      return [...problems, ...orphans.map((o) => `${o.table} row ${o.rowid} references a missing ${o.parent}`)];
    },
    async compact() {
      await turn();
      raw.exec('VACUUM');
      raw.pragma('wal_checkpoint(TRUNCATE)');
    },
    async copyTo(target) {
      await turn();
      await raw.backup(target);
    },
    async close() {
      raw.close();
    },
  };
  return db;
}
