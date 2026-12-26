import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { openSqlite } from './client.js';

// File layout: magic (8), key id (8), iv (12), gzip-then-encrypted database, tag (16).
const MAGIC = 'CLINICB1';
const HEADER = 28;
const TAG = 16;
const NAME = /^clinicos-\d{4}-\d{2}-\d{2}T\d{6}Z\.backup$/;

export async function listBackups(dir) {
  const names = await readdir(dir).catch((error) => { if (error.code === 'ENOENT') return []; throw error; });
  return names.filter((n) => NAME.test(n)).sort().map((n) => join(dir, n));
}

/** Turns a backup file back into a database file. Fails if a single byte was altered. */
export async function decryptBackup(cipher, file, target) {
  const { size } = await stat(file);
  const handle = await open(file);
  const header = Buffer.alloc(HEADER);
  const tag = Buffer.alloc(TAG);
  try {
    await handle.read(header, 0, HEADER, 0);
    await handle.read(tag, 0, TAG, Math.max(0, size - TAG));
  } finally { await handle.close(); }
  if (size <= HEADER + TAG || header.toString('latin1', 0, 8) !== MAGIC) throw new Error(`${file} is not a ClinicOS backup.`);
  const decipher = createDecipheriv('aes-256-gcm', cipher.backupKey(header.toString('latin1', 8, 16)), header.subarray(16), { authTagLength: TAG })
    .setAAD(header.subarray(0, 16)).setAuthTag(tag);
  await writeFile(target, '', { mode: 0o600 });
  await pipeline(createReadStream(file, { start: HEADER, end: size - TAG - 1 }), decipher, createGunzip(), createWriteStream(target));
}

async function assertHealthy(cipher, file) {
  const copy = openSqlite(file, { cipher });
  try {
    const problems = await copy.check();
    if (problems.length) throw new Error(`The backup copy failed its integrity check: ${problems[0]}`);
  } finally { await copy.close(); }
}

/**
 * Takes a consistent copy while the app keeps running, encrypts it, then reads
 * it back and checks it before it counts. Keeps the newest `keep` files.
 */
export async function createBackup(db, { dir, keep, now = new Date() }) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `clinicos-${now.toISOString().slice(0, 19).replaceAll(':', '')}Z.backup`);
  const plain = `${file}.plain`;
  const partial = `${file}.partial`;
  try {
    await writeFile(plain, '', { mode: 0o600 });
    await db.copyTo(plain);
    await chmod(plain, 0o600);
    const header = Buffer.concat([Buffer.from(MAGIC + db.cipher.currentId, 'latin1'), randomBytes(12)]);
    const cipher = createCipheriv('aes-256-gcm', db.cipher.backupKey(), header.subarray(16)).setAAD(header.subarray(0, 16));
    const out = createWriteStream(partial, { mode: 0o600 });
    out.write(header);
    await pipeline(createReadStream(plain), createGzip(), cipher, out, { end: false });
    await new Promise((resolve, reject) => { out.on('error', reject); out.end(cipher.getAuthTag(), resolve); });
    await rm(plain);
    await decryptBackup(db.cipher, partial, plain);
    await assertHealthy(db.cipher, plain);
    await rename(partial, file);
  } finally {
    for (const leftover of [plain, `${plain}-wal`, `${plain}-shm`, partial]) await rm(leftover, { force: true });
  }
  for (const old of (await listBackups(dir)).slice(0, -keep)) await rm(old);
  return file;
}

export async function restoreBackup(cipher, file, target) {
  const staged = `${target}.restoring`;
  try {
    await decryptBackup(cipher, file, staged);
    await assertHealthy(cipher, staged);
    // The current database is moved aside, never overwritten.
    const aside = `${target}.before-restore-${Date.now()}`;
    let kept = null;
    for (const suffix of ['', '-wal', '-shm']) {
      await rename(target + suffix, aside + suffix).then(() => { kept = aside; }, (error) => { if (error.code !== 'ENOENT') throw error; });
    }
    await rename(staged, target);
    return kept;
  } finally {
    for (const suffix of ['', '-wal', '-shm']) await rm(staged + suffix, { force: true });
  }
}

/** Backs up now if the newest is a day old, then keeps checking hourly. */
export function scheduleBackups(db, { dir, keep }, log = console) {
  let running = null;
  const run = async () => {
    try {
      const newest = (await listBackups(dir)).at(-1);
      if (newest && Date.now() - (await stat(newest)).mtimeMs < 24 * 3_600_000) return;
      log.log(`[backup] wrote and verified ${await createBackup(db, { dir, keep })}`);
    } catch (error) { log.error('[backup] FAILED, no new backup was made:', error); }
  };
  const tick = () => { running ??= run().finally(() => { running = null; }); };
  tick();
  const timer = setInterval(tick, 3_600_000);
  return async () => { clearInterval(timer); await running; };
}
