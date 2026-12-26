import { rmSync } from 'node:fs';
import { loadConfig } from '../server/config.js';

if (process.env.NODE_ENV === 'production') throw new Error('Refusing to delete a production database.');
const { databaseFile } = loadConfig();
for (const suffix of ['', '-wal', '-shm']) rmSync(databaseFile + suffix, { force: true });
console.log(`Deleted ${databaseFile}. The next start recreates and seeds it.`);
