// npm run backup                      make a backup now
// npm run backup:list                 list what there is, here and off-site
// npm run restore -- <name or file>   replace the database with a backup (stop the app first)
import { existsSync } from 'node:fs';
import { loadConfig } from '../server/config.js';
import { basename } from 'node:path';
import { createBackup, fetchBackup, listBackups, restoreBackup } from './backup.js';
import { createCipher } from './cipher.js';
import { openSqlite } from './client.js';

const [command, file] = process.argv.slice(2);
const config = loadConfig();
const cipher = createCipher(config.dataKeys);
try {
  if (config.databaseUrl) throw new Error('These backups are for SQLite. Back PostgreSQL up with your provider’s backups or pg_dump.');
  if (command === 'backup') {
    if (!existsSync(config.databaseFile)) throw new Error(`There is no database at ${config.databaseFile}.`);
    const db = openSqlite(config.databaseFile, { cipher });
    const made = await createBackup(db, config.backups);
    await db.close();
    console.log(`Wrote and verified ${made}`);
    if (config.backups.offsite) { await config.backups.offsite.upload(made); console.log('Copied off-site.'); }
  } else if (command === 'list') {
    const show = (title, names) => console.log(`${title}\n${names.length ? names.map((n) => `  ${n}`).join('\n') : '  none'}`);
    show(`In ${config.backups.dir}:`, (await listBackups(config.backups.dir)).map((f) => basename(f)));
    if (config.backups.offsite) show('Off-site:', await config.backups.offsite.list()); else console.log('Off-site storage is not set up.');
  } else if (command === 'restore' && file) {
    if (await fetch(`http://localhost:${config.port}/`).then(() => true, () => false)) throw new Error(`Something is running on port ${config.port}. Stop ClinicOS before restoring.`);
    const aside = await restoreBackup(cipher, existsSync(file) ? file : await fetchBackup(file, config.backups), config.databaseFile);
    console.log(`Restored ${file}.${aside ? `\nThe previous database is kept at ${aside}` : ''}`);
  } else throw new Error('Usage: npm run backup   or   npm run restore -- <file.backup>');
} catch (error) { console.error(error.message); process.exit(1); }
