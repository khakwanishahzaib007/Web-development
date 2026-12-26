import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseKey } from '../db/cipher.js';

const root = fileURLToPath(new URL('..', import.meta.url));
if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);

const production = process.env.NODE_ENV === 'production';
const flag = (name, fallback) => (process.env[name] === undefined ? fallback : process.env[name] === 'true');

/** Development only: keeps one generated secret on disk so restarts keep working. */
function generated(name, make) {
  const file = `${root}data/${name}`;
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, make(), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8').trim();
}
function dataKeys() {
  if (!process.env.DATA_KEY && production) {
    throw new Error('DATA_KEY is required in production. Create one with "openssl rand -base64 32" and keep a copy somewhere safe: without it, patient data and backups cannot be read.');
  }
  const current = process.env.DATA_KEY ?? generated('.data-key', () => randomBytes(32).toString('base64'));
  const previous = (process.env.DATA_KEY_PREVIOUS ?? '').split(',').filter((k) => k.trim());
  return [parseKey(current), ...previous.map((k) => parseKey(k, 'DATA_KEY_PREVIOUS'))];
}

function jwtSecret() {
  if (process.env.JWT_SECRET) {
    if (process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');
    return process.env.JWT_SECRET;
  }
  if (production) throw new Error('JWT_SECRET is required in production.');
  return generated('.jwt-secret', () => randomBytes(48).toString('hex'));
}

export const loadConfig = () => ({
  port: Number(process.env.PORT ?? 3000),
  databaseFile: process.env.DATABASE_FILE ?? `${root}data/clinicos.db`,
  jwtSecret: jwtSecret(),
  dataKeys: dataKeys(),
  backups: { dir: process.env.BACKUP_DIR ?? `${root}data/backups`, keep: Math.max(1, Number(process.env.BACKUP_KEEP ?? 14) || 14) },
  cookieSecure: flag('COOKIE_SECURE', production),
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
  seedDemo: flag('SEED_DEMO', !production),
  demoTimezone: process.env.DEMO_TIMEZONE ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  signupsOpen: flag('SIGNUPS_OPEN', true),
  rateLimits: true,
});
