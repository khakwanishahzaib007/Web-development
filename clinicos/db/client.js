import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

/**
 * The SQLite adapter. postgres.js is the other one; nothing else knows which is in use.
 *
 * Contract:
 *   all(sql, params)  -> rows
 *   get(sql, params)  -> first row or undefined
 *   run(sql, params)  -> number of rows changed
 *   exec(sql)         -> run a multi-statement script
 *   tx(fn, key)       -> run fn in a transaction; calls made inside fn join it. Those with the
 *                        same key never overlap (here, none ever do)
 *   check()           -> array of integrity problems, empty when healthy
 *   compact()         -> rewrite storage so replaced values are really gone
 *   copyTo(file)      -> consistent copy while in use (SQLite only)
 *   cipher            -> see cipher.js; tenantDb encrypts with it
 *   close()
 *
 * Parameters are named (`:clinicId`).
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
  //
  // `while (blocked()) await current.done;` has to be written out in each method,
  // with nothing awaited between it and the work. Everyone waiting wakes up at the
  // same moment; the first takes the lock at once, and the rest must see that and
  // wait again. Moved into an async helper, all of them would get through.
  const scope = new AsyncLocalStorage();
  let current = null;
  const blocked = () => current !== null && scope.getStore() !== current;

  const db = {
    cipher,
    async all(sql, params = {}) {
      while (blocked()) await current.done;
      return prepare(sql).all(params);
    },
    async get(sql, params = {}) {
      while (blocked()) await current.done;
      return prepare(sql).get(params);
    },
    async run(sql, params = {}) {
      while (blocked()) await current.done;
      return prepare(sql).run(params).changes;
    },
    async exec(sql) {
      while (blocked()) await current.done;
      raw.exec(sql);
    },
    async tx(fn) {
      while (blocked()) await current.done;
      if (current) return fn(); // not blocked, so this is our own transaction: join it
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
      while (blocked()) await current.done;
      raw.exec('VACUUM');
      raw.pragma('wal_checkpoint(TRUNCATE)');
    },
    async copyTo(target) {
      // Through a connection of its own, which only ever sees committed work.
      const reader = file === ':memory:' ? raw : new Database(file, { readonly: true });
      try { await reader.backup(target); } finally { if (reader !== raw) reader.close(); }
    },
    async close() {
      raw.close();
    },
  };
  return db;
}
