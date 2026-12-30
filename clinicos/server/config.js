import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOffsite } from '../db/offsite.js';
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

function mail() {
  const url = process.env.SMTP_URL;
  // Render tells a service its own address, so APP_URL is only needed there for a custom domain.
  const known = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL;
  const appUrl = (known ?? `http://localhost:${process.env.PORT ?? 3000}`).replace(/\/+$/, '');
  if (!URL.canParse(appUrl)) throw new Error('APP_URL must be a full address, such as https://app.example.com');
  if (!url) return { mode: production ? 'off' : 'file', appUrl, from: 'clinicos@localhost', outboxDir: `${root}data/outbox` };
  // Links in emails come from here and never from the request, which a sender can fake.
  if (!known) throw new Error('SMTP_URL is set, so APP_URL is needed too: the address people open ClinicOS at. Links in emails use it.');
  if (!process.env.MAIL_FROM) throw new Error('SMTP_URL is set, so MAIL_FROM is needed too: the address emails are sent from.');
  return { mode: 'smtp', url, appUrl, from: process.env.MAIL_FROM };
}

function offsiteBackups() {
  const names = ['BACKUP_S3_ENDPOINT', 'BACKUP_S3_BUCKET', 'BACKUP_S3_KEY_ID', 'BACKUP_S3_SECRET'];
  const [endpoint, bucket, accessKeyId, secretAccessKey] = names.map((n) => process.env[n]);
  const missing = names.filter((n) => !process.env[n]);
  if (missing.length === names.length) return null;
  if (missing.length) throw new Error(`Off-site backups also need ${missing.join(', ')}.`);
  if (!URL.canParse(endpoint)) throw new Error('BACKUP_S3_ENDPOINT must be a full address, such as https://s3.eu-central-1.amazonaws.com');
  return createOffsite({ endpoint, bucket, accessKeyId, secretAccessKey, region: process.env.BACKUP_S3_REGION || 'auto' });
}

/** Addresses the app is opened at, such as https://app.example.com. */
function allowedOrigins() {
  return (process.env.ALLOWED_ORIGIN ?? '').split(',').map((o) => o.trim()).filter(Boolean).map((o) => {
    if (!/^https?:\/\//.test(o) || !URL.canParse(o)) throw new Error('ALLOWED_ORIGIN must be a full address, such as https://app.example.com');
    return new URL(o).origin;
  });
}

/** The demo clinic the front page offers visitors. */
function demoUrl() {
  const url = process.env.DEMO_URL;
  if (url && !(/^https?:\/\//.test(url) && URL.canParse(url))) throw new Error('DEMO_URL must be a full address, such as https://demo.example.com');
  return url || null;
}

export const loadConfig = () => ({
  port: Number(process.env.PORT ?? 3000),
  mail: mail(),
  databaseUrl: process.env.DATABASE_URL || process.env.POSTGRES_URL || null,
  databaseFile: process.env.DB_PATH || process.env.DATABASE_FILE || `${root}data/clinicos.db`,
  jwtSecret: jwtSecret(),
  dataKeys: dataKeys(),
  backups: { dir: process.env.BACKUP_DIR ?? `${root}data/backups`, keep: Math.max(1, Number(process.env.BACKUP_KEEP ?? 14) || 14), offsite: offsiteBackups() },
  restoreBackup: process.env.RESTORE_BACKUP || null,
  clientIpHeader: process.env.CLIENT_IP_HEADER?.toLowerCase() || null,
  cookieSecure: flag('COOKIE_SECURE', production),
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
  seedDemo: flag('SEED_DEMO', !production),
  demoTimezone: process.env.DEMO_TIMEZONE ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  signupsOpen: flag('SIGNUPS_OPEN', true),
  demoUrl: demoUrl(),
  pollSeconds: Number(process.env.LIVE_POLL_SECONDS) || null,
  allowedOrigins: allowedOrigins(),
  billing: {
    provider: process.env.BILLING_PROVIDER || 'manual', webhookSecret: process.env.BILLING_WEBHOOK_SECRET || null,
    prices: { starter: process.env.PRICE_STARTER || null, pro: process.env.PRICE_PRO || null },
    instructions: process.env.BILLING_INSTRUCTIONS?.replaceAll('\\n', '\n') || null,
  },
  rateLimits: true,
});
