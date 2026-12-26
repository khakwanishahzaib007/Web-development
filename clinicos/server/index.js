import { scheduleBackups } from '../db/backup.js';
import { createCipher } from '../db/cipher.js';
import { openSqlite } from '../db/client.js';
import { migrate } from '../db/migrate.js';
import { sealExisting } from '../db/sealed.js';
import { seedDemo } from '../db/seed.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const db = openSqlite(config.databaseFile, { cipher: createCipher(config.dataKeys) });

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

const stopBackups = scheduleBackups(db, config.backups);
const { app, events } = createApp({ db, config });
const server = app.listen(config.port, (error) => {
  if (error) {
    console.error(error.code === 'EADDRINUSE' ? `Port ${config.port} is in use. Set PORT to another one.` : error);
    process.exit(1);
  }
  console.log(`[startup] ClinicOS is running at http://localhost:${config.port}`);
  if (config.seedDemo) console.log(`[startup] public booking page: http://localhost:${config.port}/book/harbour-street`);
});

const stop = () => {
  events.close();
  server.close(async () => { await stopBackups(); await db.close(); process.exit(0); });
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
