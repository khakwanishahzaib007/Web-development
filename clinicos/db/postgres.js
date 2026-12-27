import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';

const { Pool, types } = pg;
// COUNT, SUM and BIGINT arrive as text by default. Everything counted here fits a JavaScript number.
types.setTypeParser(types.builtins.INT8, Number);
types.setTypeParser(types.builtins.NUMERIC, Number);

/** ":name" parameters become $1, $2... A name used twice stays one parameter. */
export function toPositional(sql) {
  const names = [];
  const text = sql.replace(/:([a-zA-Z_]\w*)/g, (_, name) => {
    if (!names.includes(name)) names.push(name);
    return `$${names.indexOf(name) + 1}`;
  });
  return { text, names };
}

/**
 * The same contract as openSqlite in client.js, for PostgreSQL. Any number of
 * servers may share the database.
 */
export function openPostgres(url, { cipher, poolSize = 5 }) {
  const pool = new Pool({ connectionString: url, max: poolSize, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 15_000 });
  // An idle connection the server closed (it does, to save resources) is replaced on next use.
  pool.on('error', (error) => console.error('[db] idle connection lost:', error.message));

  const statements = new Map();
  const prepare = (sql) => {
    let statement = statements.get(sql);
    if (!statement) statements.set(sql, (statement = toPositional(sql)));
    return statement;
  };
  const scope = new AsyncLocalStorage();
  /** The transaction this code runs in, unless it has already ended. */
  const own = () => { const tx = scope.getStore(); return tx && !tx.ended ? tx : null; };
  const query = (sql, params) => {
    const { text, names } = prepare(sql);
    for (const name of names) if (!(name in params)) throw new Error(`Missing parameter :${name} in ${sql}`);
    return (own()?.client ?? pool).query(text, names.map((name) => params[name] ?? null));
  };
  const lock = async (tx, key) => {
    if (tx.locks.has(key)) return;
    await tx.client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
    tx.locks.add(key);
  };

  return {
    cipher, shared: true,
    all: async (sql, params = {}) => (await query(sql, params)).rows,
    get: async (sql, params = {}) => (await query(sql, params)).rows[0],
    run: async (sql, params = {}) => (await query(sql, params)).rowCount,
    /** SQLite's INTEGER holds 64 bits and PostgreSQL's only 32: too few for money in some currencies. */
    async exec(sql) { await (own()?.client ?? pool).query(sql.replace(/\bINTEGER\b/g, 'BIGINT')); },
    /**
     * Transactions with the same key run one after another, on every server.
     * That is what makes "read the highest number, then use the next one" and
     * "is this slot free? then take it" safe. The key is the clinic, so clinics
     * do not wait for each other. The lock comes first, and each later statement
     * then sees everything committed before it.
     */
    async tx(fn, key = 'everything') {
      const joined = own();
      if (joined) { await lock(joined, key); return fn(); }
      const client = await pool.connect();
      const tx = { client, locks: new Set(), ended: false };
      let broken;
      try {
        await client.query('BEGIN');
        await lock(tx, key);
        const result = await scope.run(tx, fn);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch((problem) => { broken = problem; });
        throw error;
      } finally {
        tx.ended = true;
        client.release(broken); // a connection that could not roll back is thrown away
      }
    },
    /** PostgreSQL enforces its own constraints, so being able to read is enough. */
    async check() { await pool.query('SELECT 1'); return []; },
    async compact() { await pool.query('VACUUM'); },
    async copyTo() { throw new Error('File backups are for SQLite. Back PostgreSQL up with your provider’s backups or pg_dump.'); },
    close: () => pool.end(),
  };
}
