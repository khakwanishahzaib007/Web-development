// npm run backup                      make a backup now
// npm run restore -- <file.backup>    replace the database with a backup (stop the app first)
import { existsSync } from 'node:fs';
import { loadConfig } from '../server/config.js';
import { createBackup, restoreBackup } from './backup.js';
import { createCipher } from './cipher.js';
import { openSqlite } from './client.js';

const [command, file] = process.argv.slice(2);
const config = loadConfig();
const cipher = createCipher(config.dataKeys);
try {
  if (command === 'backup') {
    if (!existsSync(config.databaseFile)) throw new Error(`There is no database at ${config.databaseFile}.`);
    const db = openSqlite(config.databaseFile, { cipher });
    console.log(`Wrote and verified ${await createBackup(db, config.backups)}`);
    await db.close();
  } else if (command === 'restore' && file) {
    if (await fetch(`http://localhost:${config.port}/`).then(() => true, () => false)) throw new Error(`Something is running on port ${config.port}. Stop ClinicOS before restoring.`);
    const aside = await restoreBackup(cipher, file, config.databaseFile);
    console.log(`Restored ${file}.${aside ? `\nThe previous database is kept at ${aside}` : ''}`);
  } else throw new Error('Usage: npm run backup   or   npm run restore -- <file.backup>');
} catch (error) { console.error(error.message); process.exit(1); }
