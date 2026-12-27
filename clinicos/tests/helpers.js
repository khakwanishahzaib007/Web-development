import { randomBytes } from 'node:crypto';
import { createCipher } from '../db/cipher.js';
import { openSqlite } from '../db/client.js';
import { openPostgres } from '../db/postgres.js';
import { createClinic } from '../db/directory.js';
import { migrate } from '../db/migrate.js';
import { DEMO_PASSWORD, seedDemo } from '../db/seed.js';
import { createStore } from '../db/tenant.js';
import { createApp } from '../server/app.js';
import { createDelivery } from '../server/services/delivery.js';
import { hashPassword } from '../server/lib/passwords.js';

const SERVER = process.env.TEST_DATABASE_URL;

/** With TEST_DATABASE_URL set, an empty PostgreSQL database of the test's own, removed on close. */
export async function newPostgres(options) {
  const admin = openPostgres(SERVER, { poolSize: 1 });
  const name = `clinicos_test_${randomBytes(6).toString('hex')}`;
  await admin.exec(`CREATE DATABASE ${name}`);
  const url = Object.assign(new URL(SERVER), { pathname: `/${name}` }).href;
  const db = openPostgres(url, options);
  const close = db.close;
  return Object.assign(db, { url, close: async () => { await close(); await admin.exec(`DROP DATABASE ${name} WITH (FORCE)`); await admin.close(); } });
}
/** Tests that look inside the database file name one, and always use SQLite. */
export const openTestDb = (file, options) => (SERVER && file === ':memory:' ? newPostgres(options) : openSqlite(file, options));
export const onPostgres = Boolean(SERVER);

export async function startApp({ rateLimits = false, signupsOpen = true, file = ':memory:', mailMode = 'memory', config = {} } = {}) {
  const db = await openTestDb(file, { cipher: createCipher([Buffer.alloc(32, 7)]) });
  await migrate(db);
  await seedDemo(db, { timezone: 'America/New_York' });
  const sent = [];
  const mailer = { mode: mailMode, appUrl: 'https://clinic.test', send: async (m) => { if (mailer.fail) throw mailer.fail; sent.push(m); } };
  const { app, events, notify } = createApp({ db, mailer, config: { jwtSecret: 'x'.repeat(40), cookieSecure: false, trustProxy: 0, rateLimits, signupsOpen, seedDemo: true, ...config } });
  const delivery = createDelivery({ db, mailer, notify, log: { error() {} } });
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const origin = `http://localhost:${server.address().port}`;

  /** A small client that keeps its own session cookie. */
  const client = () => {
    let cookie = '';
    const call = async (method, path, body) => {
      const res = await fetch(origin + path, {
        method, headers: { cookie, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }) },
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      });
      if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      const text = await res.text();
      return { status: res.status, body: text.startsWith('{') ? JSON.parse(text) : text, headers: res.headers };
    };
    return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), put: (p, b) => call('PUT', p, b), cookie: () => cookie };
  };
  const login = async (email, password = DEMO_PASSWORD) => {
    const c = client();
    const res = await c.post('/api/auth/login', { email, password });
    if (res.status !== 200) throw new Error(`login failed for ${email}: ${JSON.stringify(res.body)}`);
    return Object.assign(c, { session: res.body });
  };
  return {
    db, origin, mailer, sent, notify,
    /** Runs the mail worker once and returns what it sent. */
    async deliver() { const from = sent.length; await delivery.run(); return sent.slice(from); }, client, login,
    owner: () => login('owner@demo.clinic'),
    doctor: () => login('raza@demo.clinic'),
    dentist: () => login('malik@demo.clinic'),
    desk: () => login('reception@demo.clinic'),
    async close() { events.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); await db.close(); },
  };
}

/** A second tenant with its own staff, service and patient. */
export async function addRivalClinic(db) {
  const clinicId = await createClinic(db, { slug: 'rival', name: 'Rival Clinic', timezone: 'Europe/Berlin' });
  const store = createStore(db, clinicId);
  const password_hash = await hashPassword('rival-pass-1');
  await store.staff.createUser({ role: 'owner', full_name: 'Rival Owner', email: 'owner@rival.test', password_hash });
  const doctorId = await store.staff.createUser({
    role: 'doctor', full_name: 'Dr. Rival', email: 'doctor@rival.test', password_hash, work_start: '09:00', work_end: '17:00', work_days: '0,1,2,3,4,5,6',
  });
  const serviceId = await store.staff.createService({ name: 'Rival consult', duration_min: 30, price_cents: 5000 });
  const patientId = await store.patients.create({ full_name: 'Rival Patient', phone: '555 999 0000' });
  return { clinicId, store, doctorId, serviceId, patientId };
}
