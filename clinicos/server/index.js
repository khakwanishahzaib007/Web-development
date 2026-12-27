import { restoreOnce, scheduleBackups } from '../db/backup.js';
import { createCipher } from '../db/cipher.js';
import { migrate } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { sealExisting } from '../db/sealed.js';
import { seedDemo } from '../db/seed.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createMailer } from './lib/mailer.js';
import { createDelivery } from './services/delivery.js';

const config = loadConfig();
const cipher = createCipher(config.dataKeys);
if (config.restoreBackup && config.databaseUrl) throw new Error('RESTORE_BACKUP is for SQLite. Restore PostgreSQL through your provider or pg_restore.');
if (config.restoreBackup) await restoreOnce(cipher, config.restoreBackup, config.databaseFile, config.backups);
const db = await openDatabase(config, { cipher });
console.log(`[startup] database: ${config.databaseUrl ? 'PostgreSQL' : config.databaseFile}`);

const { total, ran } = await migrate(db);
console.log(`[startup] migrations: ${ran.length ? `applied ${ran.join(', ')}` : 'up to date'} (${total} total)`);

const sealed = await sealExisting(db);
console.log(`[startup] encryption: ${sealed ? `encrypted ${sealed} existing records` : 'all clinical data is encrypted'}`);

if (config.seedDemo) {
  const seeded = await seedDemo(db, { timezone: config.demoTimezone });
  console.log(`[startup] demo clinic: ${seeded}`);
}
const problems = await db.check();
if (problems.length) {
  console.error('[startup] database integrity check failed:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log('[startup] integrity check: ok');

let stopBackups = async () => {};
if (config.databaseUrl) {
  console.log('[startup] backups: NOT made by ClinicOS on PostgreSQL. Turn on your provider’s backups.');
} else {
  console.log(`[startup] off-site backups: ${config.backups.offsite ? 'on' : 'OFF, backups stay on this machine only'}`);
  stopBackups = scheduleBackups(db, config.backups);
}
const mailer = createMailer(config.mail);
const { app, events, notify } = createApp({ db, config, mailer });
const delivery = createDelivery({ db, mailer, notify });
delivery.start();
console.log(`[startup] email: ${{ smtp: `sending as ${config.mail.from}`, file: `saved to ${config.mail.outboxDir}, not sent`, off: 'off, SMTP_URL is not set' }[mailer.mode]}`);
mailer.check().catch((error) => console.error(`[mail] the mail server did not accept us (${error.code ?? error.message}). Messages will wait and be retried.`));
const server = app.listen(config.port, (error) => {
  if (error) {
    console.error(error.code === 'EADDRINUSE' ? `Port ${config.port} is in use. Set PORT to another one.` : error);
    process.exit(1);
  }
  console.log(`[startup] ClinicOS is running at http://localhost:${config.port}`);
  if (config.seedDemo) console.log(`[startup] public booking page: http://localhost:${config.port}/book/gulberg-family`);
});

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  events.close();
  // Hosts allow about 30 seconds. Requests get ten to finish; the database is then closed properly.
  setTimeout(() => server.closeAllConnections(), 10_000).unref();
  server.close(async () => {
    await Promise.race([Promise.all([delivery.stop(), stopBackups()]), new Promise((resolve) => setTimeout(resolve, 10_000))]);
    mailer.close();
    await db.close();
    console.log('[shutdown] finished cleanly');
    process.exit(0);
  });
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
