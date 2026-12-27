import { createHash, randomBytes } from 'node:crypto';
import { createCipher } from '../db/cipher.js';
import { openSqlite } from '../db/client.js';
import { migrate } from '../db/migrate.js';
import { openPostgres } from '../db/postgres.js';
import { DEMO_SLUG, seedDemo } from '../db/seed.js';
import { createApp } from './app.js';
import { createMailer } from './lib/mailer.js';
import { HttpError } from './lib/errors.js';
import { clinicNow } from './lib/time.js';

const LOCKED = /^\/(admin|auth\/(password|two-factor|forgot))(\/|$)/;

/** Everyone shares these accounts, so nobody may change them or shut others out. */
export function demoGuard(db) {
  return async (req, _res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) && LOCKED.test(req.path)) {
      throw new HttpError(403, 'This is a shared demo, so accounts and settings cannot be changed.');
    }
    if (req.path === '/auth/login') await db.run('UPDATE users SET failed_logins = 0, locked_until = NULL');
    next();
  };
}

/**
 * Makes today's demo, once. The previous day's is thrown away with everything
 * visitors added, so this refuses to go near a database with a real clinic in it.
 */
async function prepare(db, date, timezone) {
  await migrate(db);
  await db.tx(async () => {
    const clinics = await db.all('SELECT id, slug, is_demo, created_at FROM clinics');
    if (clinics.some((c) => !c.is_demo)) throw new Error('This database holds a real clinic. The demo clears its database every day, so give it one of its own.');
    // Also replaced when a new version brings a different demo clinic.
    if (clinics[0]?.slug === DEMO_SLUG && clinicNow(timezone, new Date(clinics[0].created_at)).date === date) return;
    if (clinics.length) await db.exec('TRUNCATE clinics CASCADE'); // and with it every table that belongs to a clinic
    await seedDemo(db, { timezone });
  });
}

/**
 * The shared public demo. With a PostgreSQL address, any number of copies show
 * the same data. Without one it lives in this process's memory, which is only
 * dependable where there is a single copy; seeded records then at least get the
 * same ids everywhere, so a session made by one copy works in another. Either
 * way it starts afresh every day. Not a way to run a real clinic.
 */
export function createDemo({ jwtSecret, dataKey, databaseUrl = null, timezone = 'Asia/Karachi', cookieSecure = true, pollSeconds = null, clientIpHeader = null }) {
  let current = null;
  const copy = randomBytes(4).toString('hex'); // tells hosts' copies apart when testing
  const cipher = createCipher([dataKey]);
  const appFor = (db) => createApp({ db, mailer: createMailer({ mode: 'off', appUrl: 'http://localhost' }), config: {
    jwtSecret, cookieSecure, trustProxy: 1, seedDemo: true, signupsOpen: false, publicDemo: true, rateLimits: true, pollSeconds, clientIpHeader,
  } }).app;

  async function inMemory(date) {
    const db = openSqlite(':memory:', { cipher });
    let n = 0;
    db.newId = () => createHash('sha256').update(`${date} ${++n}`).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5');
    await prepare(db, date, timezone);
    db.newId = undefined;
    return appFor(db);
  }
  const shared = databaseUrl && openPostgres(databaseUrl, { cipher, poolSize: 4 });
  const sharedApp = shared && appFor(shared);
  const build = async (date) => {
    if (!shared) return inMemory(date);
    await prepare(shared, date, timezone);
    return sharedApp;
  };

  const handler = async (req, res) => {
    const { date } = clinicNow(timezone);
    if (current?.date !== date) current = { date, app: build(date) }; // a new day gets a new schedule
    const own = current;
    let app;
    try { app = await own.app; } catch (error) {
      if (current === own) current = null; // the next request tries again
      console.error('[demo] could not start:', error);
      res.writeHead(503, { 'Content-Type': 'text/plain', 'Retry-After': '5' }).end('The demo is not available right now. Try again in a moment.');
      return;
    }
    res.setHeader('X-Demo-Copy', copy);
    app(req, res);
  };
  handler.close = async () => { await shared?.close(); };
  return handler;
}
