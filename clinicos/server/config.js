import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);

const production = process.env.NODE_ENV === 'production';
const flag = (name, fallback) => (process.env[name] === undefined ? fallback : process.env[name] === 'true');

function jwtSecret() {
  if (process.env.JWT_SECRET) {
    if (process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');
    return process.env.JWT_SECRET;
  }
  if (production) throw new Error('JWT_SECRET is required in production.');
  // Development: keep one generated secret on disk so restarts do not sign everyone out.
  const file = `${root}data/.jwt-secret`;
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, randomBytes(48).toString('hex'), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8').trim();
}

export const loadConfig = () => ({
  port: Number(process.env.PORT ?? 3000),
  databaseFile: process.env.DATABASE_FILE ?? `${root}data/clinicos.db`,
  jwtSecret: jwtSecret(),
  cookieSecure: flag('COOKIE_SECURE', production),
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
  seedDemo: flag('SEED_DEMO', !production),
  demoTimezone: process.env.DEMO_TIMEZONE ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  signupsOpen: flag('SIGNUPS_OPEN', true),
  rateLimits: true,
});
