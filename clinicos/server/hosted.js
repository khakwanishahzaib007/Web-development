import { createCipher } from '../db/cipher.js';
import { migrate } from '../db/migrate.js';
import { openPostgres } from '../db/postgres.js';
import { sealExisting } from '../db/sealed.js';
import { createApp } from './app.js';
import { createMailer } from './lib/mailer.js';

/**
 * A real installation on a host that starts copies of the app as visitors
 * arrive and freezes them in between, such as Vercel. Everything is kept in
 * PostgreSQL. Email needs a server that stays on, so here it is always off, and
 * the screens offer links to copy instead.
 */
export function createHosted(config) {
  if (!config.databaseUrl) throw new Error('Set DATABASE_URL. Without a PostgreSQL database, everything clinics enter here would be lost.');
  if (config.mail.mode === 'smtp') console.warn('[startup] SMTP_URL is ignored: email needs a server that stays on.');
  const db = openPostgres(config.databaseUrl, { cipher: createCipher(config.dataKeys), poolSize: 4 });
  const { app } = createApp({ db, config, mailer: createMailer({ mode: 'off', appUrl: config.mail.appUrl }) });
  let ready = null;

  const handler = async (req, res) => {
    ready ??= migrate(db).then(() => sealExisting(db));
    const own = ready;
    try { await own; } catch (error) {
      if (ready === own) ready = null; // the next request tries again
      console.error('[startup] could not start:', error);
      res.writeHead(503, { 'Content-Type': 'text/plain', 'Retry-After': '5' }).end('ClinicOS is not available right now. Try again in a moment.');
      return;
    }
    app(req, res);
  };
  handler.close = () => db.close();
  return handler;
}
