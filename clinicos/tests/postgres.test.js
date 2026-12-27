import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createCipher } from '../db/cipher.js';
import { createClinic } from '../db/directory.js';
import { migrate } from '../db/migrate.js';
import { openPostgres } from '../db/postgres.js';
import { seedDemo } from '../db/seed.js';
import { createStore } from '../db/tenant.js';
import { createDemo } from '../server/demo.js';
import { createHosted } from '../server/hosted.js';
import { newPostgres, onPostgres } from './helpers.js';

const options = { cipher: createCipher([Buffer.alloc(32, 3)]) };
const only = { skip: onPostgres ? false : 'needs TEST_DATABASE_URL' };

test('two servers on one database never hand out the same number or lose an update', only, async (t) => {
  const one = await newPostgres(options);
  const two = openPostgres(one.url, options);
  t.after(async () => { await two.close(); await one.close(); });
  // Starting together: one builds the tables, the other waits and finds them ready.
  const ran = await Promise.all([migrate(one), migrate(two)]);
  assert.deepEqual(ran.map((r) => r.ran.length > 0).sort(), [false, true]);
  const seeded = await Promise.all([one, two].map((db) => seedDemo(db, { timezone: 'UTC' })));
  assert.equal(seeded.filter((s) => s === 'already seeded').length, 1);

  const { id: clinicId } = await one.get('SELECT id FROM clinics');
  const stores = [createStore(one, clinicId), createStore(two, clinicId)];
  const ids = await Promise.all(Array.from({ length: 60 }, (_, i) => stores[i % 2].patients.create({ full_name: `Rush ${i}`, phone: `55500${1000 + i}` })));
  const { distinct } = await one.get(`SELECT COUNT(DISTINCT mrn) AS distinct FROM patients WHERE full_name LIKE 'Rush%'`);
  assert.deepEqual([ids.length, distinct], [60, 60]);

  const { id: userId } = await one.get(`SELECT id FROM users WHERE role = 'owner'`);
  const item = await stores[0].inventory.create({ name: 'Shared', sku: null, category: 'x', unit: 'piece', reorder_level: 0, unit_cost: 0, expiry_date: null });
  await stores[0].inventory.move(item, { userId, type: 'restock', delta: 25 });
  const taken = await Promise.all(Array.from({ length: 40 }, (_, i) => stores[i % 2].inventory.move(item, { userId, type: 'usage', delta: -1 })));
  assert.equal(taken.filter(Boolean).length, 25);
  assert.equal((await stores[1].inventory.find(item)).quantity, 0);

  await Promise.all(Array.from({ length: 40 }, (_, i) => stores[i % 2].audit.add({ actor_name: 'Test', action: 'patient.view' })));
  assert.equal((await stores[0].audit.verify()).ok, true, 'one unbroken audit chain from both');
  assert.ok((await stores[0].audit.version()) >= 40);
});

test('amounts beyond 32 bits are stored exactly', only, async (t) => {
  const db = await newPostgres(options);
  t.after(() => db.close());
  await migrate(db);
  await seedDemo(db, { timezone: 'UTC' });
  await db.run('UPDATE invoices SET subtotal_cents = :n, total_cents = :n WHERE number = 1', { n: 900_000_000_000 });
  assert.equal((await db.get('SELECT SUM(total_cents) AS n FROM invoices WHERE number = 1')).n, 900_000_000_000);
});

test('demo copies sharing a database show the same data, start afresh daily, and refuse a real clinic', only, async (t) => {
  const db = await newPostgres(options);
  const open = [];
  t.after(async () => { for (const close of open) await close(); await db.close(); });
  const copy = async () => {
    const handler = createDemo({ jwtSecret: 'j'.repeat(40), dataKey: Buffer.alloc(32, 3), databaseUrl: db.url, cookieSecure: false, pollSeconds: 4 });
    const server = createServer(handler);
    await new Promise((r) => server.listen(0, r));
    open.push(async () => { server.closeAllConnections(); server.close(); await handler.close(); });
    return async (method, path, { cookie = '', body = {} } = {}) => {
      const res = await fetch(`http://localhost:${server.address().port}/api${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
      return { status: res.status, body: await res.json().catch(() => null), cookie: res.headers.get('set-cookie')?.split(';')[0] };
    };
  };
  const [a, b] = await Promise.all([copy(), copy()]);
  const logins = await Promise.all([a, b].map((c) => c('POST', '/auth/login', { body: { email: 'reception@demo.clinic', password: 'demo1234' } })));
  assert.deepEqual(logins.map((l) => l.status), [200, 200]);
  const { cookie } = logins[0];
  const { items } = (await a('GET', '/inventory', { cookie })).body;
  const seen = (await b('GET', '/changes', { cookie })).body.version;
  for (let i = 1; i <= 10; i++) {
    const { quantity } = (await a('POST', `/inventory/${items[0].id}/stock`, { cookie, body: { type: 'restock', quantity: 1 } })).body;
    assert.equal((await b('GET', '/inventory', { cookie })).body.items.find((x) => x.id === items[0].id).quantity, quantity);
  }
  assert.equal((await b('GET', '/changes', { cookie })).body.version, seen + 10, 'the other copy knows something changed');

  // As if it had been set up yesterday: the next copy to start clears it.
  await db.run('UPDATE clinics SET created_at = :t', { t: new Date(Date.now() - 864e5).toISOString() });
  const c = await copy();
  await c('GET', '/auth/options');
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM clinics')).n, 1);
  assert.equal((await db.get(`SELECT COUNT(*) AS n FROM inventory_transactions WHERE type = 'restock'`)).n, 10, 'only the seeded ones are left');

  // The demo clinic of an older version, made today.
  await db.run(`UPDATE clinics SET slug = 'old-demo'`);
  await (await copy())('GET', '/auth/options');
  assert.deepEqual((await db.all('SELECT slug FROM clinics')).map((x) => x.slug), ['gulberg-family']);

  await db.run('UPDATE clinics SET created_at = :t', { t: new Date(Date.now() - 864e5).toISOString() });
  await createClinic(db, { slug: 'real', name: 'Real Clinic', timezone: 'UTC' });
  const d = await copy();
  assert.equal((await d('GET', '/auth/options')).status, 503);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM clinics')).n, 2, 'nothing was cleared');
});

test('a real clinic on a host that starts copies on demand keeps its data in every copy', only, async (t) => {
  const db = await newPostgres(options);
  const open = [];
  t.after(async () => { for (const close of open) await close(); await db.close(); });
  const config = (databaseUrl) => ({
    databaseUrl, dataKeys: [Buffer.alloc(32, 3)], jwtSecret: 'j'.repeat(40), mail: { mode: 'off', appUrl: 'https://clinic.test' }, cookieSecure: false, trustProxy: 1, signupsOpen: true, rateLimits: true, pollSeconds: 10, allowedOrigins: [], billing: { provider: 'manual', webhookSecret: null, prices: {}, instructions: null },
  });
  const copy = async (url = db.url) => {
    const handler = createHosted(config(url));
    const server = createServer(handler);
    await new Promise((r) => server.listen(0, r));
    open.push(async () => { server.closeAllConnections(); server.close(); await handler.close(); });
    return (method, path, { cookie = '', body } = {}) => fetch(`http://localhost:${server.address().port}/api${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  };
  assert.throws(() => createHosted(config(null)), /Set DATABASE_URL/);

  // An empty database, and two copies woken by the first visitors at once.
  const [a, b] = await Promise.all([copy(), copy()]);
  assert.deepEqual((await Promise.all([a, b].map((c) => c('GET', '/health')))).map((r) => r.status), [200, 200]);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM clinics')).n, 0, 'no demo clinic');
  const signup = await a('POST', '/auth/signup', { body: { clinic_name: 'Real Clinic', slug: 'real', timezone: 'Asia/Karachi', currency: 'PKR', full_name: 'Real Owner', email: 'o@real.test', password: 'long enough pass' } });
  assert.equal(signup.status, 201);
  const cookie = signup.headers.get('set-cookie').split(';')[0];
  assert.equal((await a('POST', '/patients', { cookie, body: { full_name: 'Kept Safe', phone: '0300 1234567' } })).status, 201);
  assert.equal((await (await b('GET', '/patients', { cookie })).json()).rows[0].full_name, 'Kept Safe');
  assert.equal((await (await (await copy())('GET', '/patients', { cookie })).json()).rows.length, 1, 'and in a copy started later');

  const lost = await copy('postgres://nobody:wrong@localhost:1/none');
  const down = await lost('GET', '/health');
  assert.equal(down.status, 503);
  assert.ok(!/ECONN|nobody|localhost/.test(await down.text()));
});
