import { createHash, randomBytes } from 'node:crypto';
import { createCipher } from '../db/cipher.js';
import { openSqlite } from '../db/client.js';
import { migrate } from '../db/migrate.js';
import { seedDemo } from '../db/seed.js';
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
 * A public demo for hosts that keep no disk and may run several copies.
 * Everything lives in memory. Seeded records get the same ids in every copy, so
 * a session or link made by one works in another; anything visitors add is
 * lost when a copy stops. Not a way to run a real clinic.
 */
export function createDemo({ jwtSecret, dataKey, timezone = 'UTC', cookieSecure = true, pollSeconds = null, clientIpHeader = null }) {
  let current = null;
  const copy = randomBytes(4).toString('hex'); // tells hosts' copies apart when testing
  async function build(date) {
    const db = openSqlite(':memory:', { cipher: createCipher([dataKey]) });
    await migrate(db);
    let n = 0;
    db.newId = () => createHash('sha256').update(`${date} ${++n}`).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5');
    await seedDemo(db, { timezone });
    db.newId = undefined;
    const mailer = createMailer({ mode: 'off', appUrl: 'http://localhost' });
    return createApp({ db, mailer, config: {
      jwtSecret, cookieSecure, trustProxy: 1, seedDemo: true, signupsOpen: false, publicDemo: true, rateLimits: true,
      pollSeconds, clientIpHeader,
    } }).app;
  }
  return async (req, res) => {
    const { date } = clinicNow(timezone);
    if (current?.date !== date) current = { date, app: build(date) }; // a new day gets a new schedule
    const own = current;
    let app;
    try { app = await own.app; } catch (error) { if (current === own) current = null; throw error; }
    res.setHeader('X-Demo-Copy', copy);
    app(req, res);
  };
}
