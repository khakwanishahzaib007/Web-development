import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCipher } from '../db/cipher.js';
import { findClinicBySlug } from '../db/directory.js';
import { migrate } from '../db/migrate.js';
import { openSqlite } from '../db/client.js';
import { createStore } from '../db/tenant.js';
import { createBilling } from '../server/billing.js';
import { toCsv } from '../server/lib/csv.js';
import { monthsFrom, standing, startingSubscription } from '../server/lib/plans.js';
import { registerClinic } from '../server/services/accounts.js';
import { changePlan, paidUntil } from '../server/services/plans.js';
import { openTestDb, startApp } from './helpers.js';

const SECRET = 'webhook-secret';
let app;
before(async () => { app = await startApp({ config: { billing: { provider: 'manual', webhookSecret: SECRET, prices: { pro: 'Rs 5,000 a month' }, instructions: 'Pay into account 123.' } } }); });
after(() => app.close());

const HOURS = { work_start: '00:00', work_end: '23:59', work_days: [0, 1, 2, 3, 4, 5, 6] };
const form = (n, extra) => ({ clinic_name: `Plan ${n}`, slug: `plan-${n}`, timezone: 'Asia/Karachi', currency: 'PKR', country_code: '92', full_name: `Owner ${n}`, email: `owner${n}@plan.test`, password: 'a long enough one', ...extra });
async function newClinic(n, extra) {
  const c = app.client();
  const res = await c.post('/api/auth/signup', form(n, extra));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { id } = await findClinicBySlug(app.db, `plan-${n}`);
  return Object.assign(c, { session: res.body, clinicId: id, store: createStore(app.db, id) });
}
const doctor = (n, extra) => ({ full_name: `Dr. ${n}`, email: `dr.${n}@plan.test`, role: 'doctor', ...HOURS, ...extra });
const person = (n) => ({ full_name: `Patient ${n}`, phone: `0300 1${String(n).padStart(6, '0')}` });
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();

test('signing up makes the clinic, its settings, a trial and the owner together', async () => {
  const c = await newClinic(1);
  const sub = await c.store.subscription.get();
  assert.deepEqual([sub.plan, sub.status, sub.max_doctors, sub.max_patients], ['trial', 'active', 2, 500]);
  assert.ok(Math.abs(Date.parse(sub.trial_ends_at) - Date.now() - 14 * 864e5) < 60_000);
  assert.deepEqual([c.session.plan.id, c.session.plan.days_left, c.session.onboarding], ['trial', 14, true]);

  const count = async () => Object.values(await app.db.get('SELECT (SELECT COUNT(*) FROM clinics) AS a, (SELECT COUNT(*) FROM clinic_settings) AS b, (SELECT COUNT(*) FROM subscriptions) AS c, (SELECT COUNT(*) FROM users) AS d'));
  const start = await count();
  const { full_name, email, password, ...clinic } = form('broken');
  const failsLate = { verifyEmail: async () => { throw new Error('late failure'); } };
  await assert.rejects(registerClinic(app.db, failsLate, { ...clinic, full_name, email, password }, null), /late failure/);
  assert.deepEqual(await count(), start, 'a failure at the last step leaves nothing behind');
});

test('guided set-up follows what is really there, and can be skipped', async () => {
  const c = await newClinic(2);
  const state = async () => (await c.get('/api/admin/onboarding')).body;
  assert.deepEqual([(await state()).done, (await state()).total, (await state()).closed], [0, 4, false]);
  await c.post('/api/admin/onboarding', { done: 'profile' });
  assert.equal((await c.post('/api/admin/staff', doctor('two'))).status, 201);
  assert.equal((await c.post('/api/admin/services', { name: 'Consultation', duration_min: 15, price_cents: 200000 })).status, 201);
  assert.deepEqual((await state()).steps, { profile: true, doctor: true, service: true, share: false });
  await c.post('/api/admin/onboarding', { closed: true });
  assert.deepEqual([(await state()).closed, (await state()).done], [true, 3], 'skipping keeps what was done');
  assert.equal((await c.get('/api/auth/me')).body.onboarding, false);
  assert.equal((await c.post('/api/admin/onboarding', { done: 'doctor' })).status, 400, 'a doctor counts when there is one');
  assert.equal((await (await app.owner()).get('/api/auth/me')).body.onboarding, false, 'existing clinics are left alone');
  assert.equal((await (await app.desk()).get('/api/admin/onboarding')).status, 403);
});

test('the doctor limit holds for invitations, changes of role, reactivation and a rush', async () => {
  const c = await newClinic(3, { practises: true });
  const tries = await Promise.all([1, 2, 3, 4].map((n) => c.post('/api/admin/staff', doctor(`rush${n}`))));
  assert.deepEqual(tries.map((r) => r.status).sort(), [201, 402, 402, 402], 'the owner and one more');
  const refused = tries.find((r) => r.status === 402).body.error;
  assert.equal(refused.code, 'plan_limit');
  assert.match(refused.message, /^The Trial plan has room for 2 people who see patients/);
  const owner = { ...doctor('extra'), role: 'owner' };
  const desk = (await c.post('/api/admin/staff', { full_name: 'Front Desk', email: 'desk@plan.test', role: 'receptionist' })).body.user;
  assert.equal((await c.put(`/api/admin/staff/${desk.id}`, { ...doctor('desk'), email: desk.email })).status, 402, 'nobody becomes the third doctor');
  assert.equal((await c.post('/api/admin/staff', { ...owner, practises: false })).status, 201, 'people who see no patients are not counted');
  const second = tries.find((r) => r.status === 201).body.user;
  assert.equal((await c.put(`/api/admin/staff/${second.id}`, { ...doctor('renamed'), email: second.email })).status, 200, 'editing an existing doctor is fine');
  assert.equal((await c.post(`/api/admin/staff/${second.id}/active`, { active: false })).status, 200);
  assert.equal((await c.post('/api/admin/staff', doctor('replacement'))).status, 201, 'a place is free again');
  assert.equal((await c.post(`/api/admin/staff/${second.id}/active`, { active: true })).status, 402);
  await changePlan(c.store, { plan: 'pro', current_period_end: daysAgo(-30) }, 'Test');
  assert.equal((await c.post(`/api/admin/staff/${second.id}/active`, { active: true })).status, 200, 'a bigger plan works at once');
});

test('the patient limit holds at every way in, and the booking page gives nothing away', async () => {
  const c = await newClinic(4, { practises: true });
  await c.post('/api/admin/services', { name: 'Consultation', duration_min: 15, price_cents: 200000 });
  const { doctors: [d], services: [s] } = (await c.get('/api/directory')).body;
  await c.store.subscription.update({ max_patients: 2 });
  const page = async () => (await app.client().get('/api/public/plan-4')).body;
  assert.equal((await page()).open, true);
  const added = await Promise.all([1, 2, 3, 4].map((n) => c.post('/api/patients', person(n))));
  assert.deepEqual(added.map((r) => r.status).sort(), [201, 201, 402, 402]);
  const visit = { doctor_id: d.id, service_id: s.id };
  assert.equal((await c.post('/api/appointments/walk-in', { new_patient: person(9), ...visit })).status, 402);
  const known = added.find((r) => r.status === 201).body;
  assert.equal((await c.post('/api/appointments/walk-in', { patient_id: known.id, ...visit })).status, 201, 'existing patients are still seen');
  assert.equal((await page()).open, false);
  const date = (await page()).today;
  const online = (who) => app.client().post('/api/public/plan-4/book', { ...visit, date, time: '23:30', ...who });
  const [stranger, regular] = [await online(person(50)), await online({ full_name: known.full_name, phone: known.phone })];
  assert.deepEqual([stranger.status, stranger.body], [regular.status, regular.body], 'the same answer whether or not someone is a patient');
  assert.equal(stranger.status, 409);
  assert.doesNotMatch(JSON.stringify(stranger.body), /plan|trial|limit/i, 'and no word about the clinic’s plan');
});

test('Starter closes inventory and branding without losing what is there', async () => {
  const c = await newClinic(5);
  const item = { name: 'Gloves', category: 'Protective wear', unit: 'box', quantity: 3, reorder_level: 1 };
  assert.equal((await c.post('/api/inventory', item)).status, 201, 'the trial has everything');
  const clinic = { name: 'Plan 5', timezone: 'Asia/Karachi', currency: 'PKR', phone: '', address: '', brand_color: '#7a1f5c', logo_url: 'data:image/png;base64,AAAA' };
  assert.equal((await c.put('/api/admin/clinic', clinic)).status, 200);
  await changePlan(c.store, { plan: 'starter', current_period_end: daysAgo(-30) }, 'Test');
  for (const res of [await c.get('/api/inventory'), await c.post('/api/inventory', item)]) assert.deepEqual([res.status, res.body.error.message], [402, 'Inventory is part of the Pro plan.']);
  assert.equal((await c.put('/api/admin/clinic', { ...clinic, name: 'New name' })).status, 200, 'other details still save');
  assert.equal((await c.put('/api/admin/clinic', { ...clinic, brand_color: '#123456' })).status, 402);
  assert.equal((await c.put('/api/admin/clinic', { ...clinic, logo_url: 'data:image/png;base64,BBBB' })).status, 402);
  await changePlan(c.store, { plan: 'pro', current_period_end: daysAgo(-30) }, 'Test');
  assert.equal((await c.get('/api/inventory')).body.items[0].name, 'Gloves');
  assert.equal((await c.get('/api/admin/clinic')).body.brand_color, '#7a1f5c');
});

test('an ended trial stops growth but never the clinic’s access to its records', async () => {
  const c = await newClinic(6, { practises: true });
  const patient = (await c.post('/api/patients', person(1))).body;
  await c.store.subscription.update({ trial_ends_at: daysAgo(1) });
  const refused = await c.post('/api/patients', person(2));
  assert.equal(refused.status, 402);
  assert.match(refused.body.error.message, /^Your trial has ended, so new patients cannot be added/);
  assert.equal((await c.get(`/api/patients/${patient.id}`)).status, 200);
  assert.equal((await c.put(`/api/patients/${patient.id}`, { ...person(1), address: 'Moved' })).status, 200);
  assert.equal((await c.get('/api/export/patients.csv')).status, 200);
  assert.equal((await c.get('/api/auth/me')).body.plan.ended, true);
});

test('dates decide where a plan stands', () => {
  const now = new Date('2026-05-10T12:00:00Z');
  const row = (changes) => ({ ...startingSubscription('pro', now), ...changes });
  const at = (changes) => { const s = standing(row(changes), now); return [s.ended, s.late, s.days_left]; };
  assert.deepEqual(at({}), [false, false, null], 'no end date');
  assert.deepEqual(at({ current_period_end: '2026-05-12T00:00:00Z' }), [false, false, 2]);
  assert.deepEqual(at({ current_period_end: '2026-05-05T00:00:00Z' }), [false, true, 0], 'a week for a late transfer');
  assert.deepEqual(at({ current_period_end: '2026-05-01T00:00:00Z' }), [true, false, 0]);
  assert.deepEqual(at({ status: 'canceled', current_period_end: '2026-05-12T00:00:00Z' }), [false, false, 2], 'paid time is kept after cancelling');
  assert.deepEqual(at({ status: 'canceled', current_period_end: '2026-05-10T00:00:00Z' }), [true, false, 0]);
  assert.deepEqual(at({ plan: 'trial', trial_ends_at: '2026-05-10T11:59:00Z' }), [true, false, 0]);
  assert.equal(monthsFrom(new Date('2027-01-31T08:00:00Z'), 1).toISOString(), '2027-02-28T08:00:00.000Z');
  assert.equal(paidUntil(row({ current_period_end: '2026-05-20T00:00:00.000Z' }), 'pro', 1, now), '2026-06-20T00:00:00.000Z', 'paying early loses nothing');
  assert.equal(paidUntil(row({ current_period_end: '2026-05-20T00:00:00.000Z' }), 'starter', 1, now), '2026-06-10T12:00:00.000Z');
});

const post = (body, headers) => fetch(`${app.origin}/api/webhooks/billing`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
const signed = (event) => { const body = JSON.stringify(event); return post(body, { 'x-clinicos-signature': createHmac('sha256', SECRET).update(body).digest('hex') }); };

test('the billing webhook changes a plan only when properly signed', async () => {
  const c = await newClinic(7);
  const event = { clinic_slug: 'plan-7', plan: 'pro', current_period_end: daysAgo(-30), external_customer_id: 'cus_7', at: new Date().toISOString() };
  assert.equal((await post(JSON.stringify(event))).status, 400);
  assert.equal((await post(JSON.stringify(event), { 'x-clinicos-signature': 'a'.repeat(64) })).status, 400);
  assert.equal((await signed({ ...event, at: daysAgo(1) })).status, 400, 'a copied message does not work later');
  assert.equal((await signed({ ...event, current_period_end: undefined })).status, 400, 'a paid plan needs an end');
  assert.equal((await signed({ ...event, clinic_slug: 'nobody' })).status, 404);
  assert.equal((await c.store.subscription.get()).plan, 'trial');
  assert.deepEqual(await (await signed(event)).json(), { received: true, applied: true });
  assert.equal((await c.get('/api/auth/me')).body.plan.id, 'pro');
  assert.equal((await signed({ external_customer_id: 'cus_7', status: 'past_due', at: new Date().toISOString() })).status, 200, 'found by customer number too');
  const { plan, status, current_period_end } = await c.store.subscription.get();
  assert.deepEqual([plan, status, current_period_end], ['pro', 'past_due', event.current_period_end]);
  assert.deepEqual(await (await signed({ ...event, plan: 'starter', at: new Date(Date.now() - 60_000).toISOString() })).json(), { received: true, applied: false }, 'an older message does not undo a newer one');
  const [entry] = (await c.get('/api/admin/audit?group=clinic')).body.entries;
  assert.deepEqual([entry.action, entry.actor_name], ['clinic.plan', 'Billing (manual)']);
  const without = await startApp();
  try { assert.equal((await without.client().post('/api/webhooks/billing', event)).status, 404, 'closed until a secret is set'); } finally { await without.close(); }
});

test('Stripe and Lemon Squeezy events are read as they send them', () => {
  const seconds = Math.floor(Date.now() / 1000);
  const stripe = createBilling({ provider: 'stripe', webhookSecret: SECRET });
  const send = (type, object, time = seconds) => {
    const raw = JSON.stringify({ type, created: seconds, data: { object } });
    return stripe.readWebhook(raw, { 'stripe-signature': `t=${time},v1=${createHmac('sha256', SECRET).update(`${time}.${raw}`).digest('hex')}` });
  };
  const sub = { status: 'active', customer: 'cus_1', metadata: { clinic_slug: 'a', plan: 'pro' }, items: { data: [{ current_period_end: 1893456000 }] } };
  const read = send('customer.subscription.updated', sub);
  assert.deepEqual([read.clinic_slug, read.plan, read.status, read.current_period_end], ['a', 'pro', 'active', '2030-01-01T00:00:00.000Z']);
  assert.equal(send('customer.subscription.deleted', { ...sub, status: 'canceled', ended_at: seconds }).status, 'canceled');
  assert.equal(send('invoice.paid', {}), null);
  assert.throws(() => send('customer.subscription.updated', sub, seconds - 4000), /signature/);
  assert.throws(() => stripe.readWebhook('{}', {}), /signature/);

  const lemon = createBilling({ provider: 'lemonsqueezy', webhookSecret: SECRET });
  const raw = JSON.stringify({ meta: { event_name: 'subscription_created', custom_data: { clinic_slug: 'b', plan: 'starter' } }, data: { attributes: { status: 'active', customer_id: 55, renews_at: '2030-01-01T00:00:00Z', ends_at: null, updated_at: '2026-01-01T00:00:00Z' } } });
  const order = lemon.readWebhook(raw, { 'x-signature': createHmac('sha256', SECRET).update(raw).digest('hex') });
  assert.deepEqual([order.clinic_slug, order.plan, order.external_customer_id, order.current_period_end], ['b', 'starter', '55', '2030-01-01T00:00:00.000Z']);
  assert.throws(() => createBilling({ provider: 'constructor' }), /BILLING_PROVIDER/);
});

test('the plan page is for the owner, and shows usage, prices and how to pay', async () => {
  const c = await newClinic(8, { practises: true });
  await c.post('/api/patients', person(1));
  const { body } = await c.get('/api/admin/plan');
  assert.deepEqual([body.usage, body.limits, body.days_left], [{ doctors: 1, patients: 1 }, { doctors: 2, patients: 500 }, 14]);
  assert.deepEqual(body.plans.map((p) => p.price), [null, 'Rs 5,000 a month']);
  assert.deepEqual([body.instructions, body.reference], ['Pay into account 123.', 'plan-8']);
  assert.equal((await (await app.desk()).get('/api/admin/plan')).status, 403);
});

test('exports hold this clinic’s rows only, are safe in a spreadsheet, and are recorded', async () => {
  const c = await newClinic(9, { practises: true });
  await c.post('/api/patients', { ...person(1), full_name: '=HYPERLINK("http://evil.test","Hi")', phone: '+92 300 1234567', address: 'House 5, "Lane" 2', allergies: ['Penicillin', 'Latex'] });
  const res = await c.get('/api/export/patients.csv');
  assert.match(res.headers.get('content-disposition'), /attachment; filename="?plan-9-patients-\d{4}-\d\d-\d\d\.csv"?$/);
  const [head, row, end] = res.body.replace(/^\uFEFF/, '').split('\r\n');
  assert.match(head, /^Patient number,Full name,Phone,Email/);
  assert.ok(row.startsWith(`P-1001,"'=HYPERLINK(""http://evil.test"",""Hi"")",+92 300 1234567,`), row);
  assert.ok(row.includes('"House 5, ""Lane"" 2",Penicillin; Latex'));
  assert.equal(end, '');
  assert.equal(toCsv({ A: (r) => r }, ['-5', '-cmd|x', '@SUM(1)', null]), "\uFEFFA\r\n-5\r\n'-cmd|x\r\n'@SUM(1)\r\n\r\n");

  const demo = await app.owner();
  const files = await Promise.all(['patients', 'appointments', 'invoices'].map((f) => demo.get(`/api/export/${f}.csv`)));
  for (const f of files) { assert.equal(f.status, 200); assert.ok(f.body.includes('Amna Javed')); assert.doesNotMatch(f.body, /HYPERLINK|enc:|undefined|NaN/); }
  assert.match(files[2].body, /INV-0001,\d{4}-/);
  assert.equal((await demo.get('/api/export/users.csv')).status, 404);
  assert.equal((await demo.get('/api/export/constructor.csv')).status, 404);
  for (const who of [await app.desk(), await app.doctor()]) assert.equal((await who.get('/api/export/patients.csv')).status, 403);
  assert.equal((await app.client().get('/api/export/patients.csv')).status, 401);
  const entries = (await demo.get('/api/admin/audit?group=data')).body.entries;
  assert.deepEqual(entries.map((e) => e.subject).sort(), ['appointments', 'invoices', 'patients']);
});

test('the audit log names the record and the figures for sensitive actions', async () => {
  const c = await newClinic(10, { practises: true });
  await c.post('/api/admin/services', { name: 'Consultation', duration_min: 15, price_cents: 200000 });
  const { doctors: [d], services: [s] } = (await c.get('/api/directory')).body;
  const a = (await c.post('/api/appointments/walk-in', { new_patient: person(1), doctor_id: d.id, service_id: s.id })).body;
  const { visit_id } = (await c.post(`/api/appointments/${a.id}/status`, { status: 'in_consultation' })).body;
  const rx = { drug: 'SECRETOL', dose: '5 mg', frequency: '', duration: '', instructions: '' };
  await c.put(`/api/visits/${visit_id}`, { notes: 'x', prescriptions: [rx] });
  await c.put(`/api/visits/${visit_id}`, { notes: 'x', prescriptions: [rx, { ...rx, drug: 'SECRETIN' }] });
  await c.put(`/api/visits/${visit_id}`, { notes: 'x', prescriptions: [rx, { ...rx, drug: 'SECRETIN' }] });
  const line = (cents) => ({ items: [{ description: 'Consultation', quantity: 1, unit_price_cents: cents }] });
  const invoice = (await c.post('/api/billing/invoices', { visit_id, ...line(200000) })).body;
  await c.put(`/api/billing/invoices/${invoice.id}`, line(150000));
  const { entries } = (await c.get('/api/admin/audit?group=sensitive')).body;
  assert.deepEqual(entries.map((e) => [e.action, e.detail]), [
    ['invoice.update', 'Total 2000.00 to 1500.00'], ['prescription.update', '2 medicines'], ['prescription.create', '1 medicine'], ['service.create', null], ['clinic.registered', null],
  ]);
  assert.deepEqual([entries[0].entity_type, entries[0].entity_id, JSON.parse(entries[0].metadata_json)], ['invoice', invoice.id, { total_cents_before: 200000, total_cents: 150000 }]);
  assert.equal(entries[1].entity_id, visit_id);
  assert.doesNotMatch(JSON.stringify(await app.db.all('SELECT * FROM audit_logs')), /SECRET/);
  assert.equal((await c.get('/api/admin/audit/verify')).body.ok, true);
  await app.db.run('UPDATE audit_logs SET metadata_json = NULL WHERE entity_id = :id', { id: invoice.id });
  assert.equal((await c.get('/api/admin/audit/verify')).body.ok, false, 'the new columns are covered by the seal');
});

test('health, foreign pages and broken addresses are answered plainly', async () => {
  const strict = await startApp({ config: { allowedOrigins: ['https://app.clinic.test'] } });
  try {
    const health = await (await fetch(`${strict.origin}/api/health`)).json();
    assert.deepEqual([health.status, health.database, typeof health.uptime_seconds], ['ok', 'ok', 'number']);
    const login = (origin) => fetch(`${strict.origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', ...(origin && { origin }) }, body: JSON.stringify({ email: 'owner@demo.clinic', password: 'demo1234' }) });
    assert.deepEqual([(await login('https://evil.test')).status, (await login('https://app.clinic.test')).status, (await login()).status], [403, 200, 200]);
    const broken = await fetch(`${strict.origin}/book/%E0%A4%A`);
    assert.equal(broken.status, 400);
    assert.doesNotMatch(await broken.text(), /node_modules|Error:/);
    strict.db.get = async () => { throw new Error('SECRET disk path /var/x'); };
    const down = await fetch(`${strict.origin}/api/health`);
    assert.deepEqual([down.status, (await down.json()).database], [503, 'unavailable']);
  } finally { await strict.close(); }
});

test('the operator’s script turns a plan on while the app is running', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'clinicos-plan-'));
  const file = join(dir, 'c.db');
  const key = Buffer.alloc(32, 7);
  const db = openSqlite(file, { cipher: createCipher([key]) }); // left open, as the running app would
  t.after(async () => { await db.close(); rmSync(dir, { recursive: true }); });
  await migrate(db);
  const { store } = await registerClinic(db, { verifyEmail: async () => {} }, { clinic_name: 'Script Clinic', slug: 'script', timezone: 'Asia/Karachi', currency: 'PKR', country_code: null, password: 'a long enough one', full_name: 'Owner', email: 'o@script.test' }, null);
  const run = (...args) => {
    const r = spawnSync(process.execPath, ['scripts/activate-plan.js', ...args], { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8',
      env: { PATH: process.env.PATH, NODE_ENV: 'production', DB_PATH: file, JWT_SECRET: 'j'.repeat(44), DATA_KEY: key.toString('base64') } });
    return [r.status, r.stdout + r.stderr];
  };
  const [code, said] = run('script', 'pro');
  assert.equal(code, 0, said);
  assert.match(said, /Script Clinic \(script\) is now on Pro, until \d{4}-/);
  const first = await store.subscription.get();
  assert.deepEqual([first.plan, first.max_doctors], ['pro', null]);
  run('script', 'pro', '--months', '2');
  const second = await store.subscription.get();
  assert.ok(Date.parse(second.current_period_end) - Date.parse(first.current_period_end) > 58 * 864e5, 'extends from the date already paid to');
  assert.match(run('script', 'starter', '--until', '2030-06-30')[1], /Starter, until 2030-06-30/);
  assert.match(run('--list')[1], /script +Starter, until 2030-06-30 +Script Clinic/);
  for (const bad of [[], ['script'], ['script', 'gold'], ['nobody', 'pro'], ['script', 'pro', '--months', '0'], ['script', 'pro', '--until', '2030-02-31'], ['script', 'pro', '--wat']]) {
    const [status, text] = run(...bad);
    assert.equal(status, 1, bad.join(' '));
    assert.doesNotMatch(text, /\n\s+at /, 'no stack trace');
  }
  assert.equal((await store.audit.list({ limit: 5 }))[0].actor_name, 'Server operator');
  assert.equal((await store.audit.verify()).ok, true);
});

test('a clinic from before plans keeps everything, and its old audit entries still verify', async () => {
  const cipher = createCipher([Buffer.alloc(32, 7)]);
  const db = await openTestDb(':memory:', { cipher });
  try {
    const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url));
    await db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)');
    for (const name of readdirSync(dir).filter((f) => f < '007').sort()) {
      const sql = readFileSync(dir + name, 'utf8');
      await db.exec(sql);
      await db.run('INSERT INTO schema_migrations VALUES (:name, :sum, :at)', { name, sum: createHash('sha256').update(sql).digest('hex'), at: 'x' });
    }
    await db.run(`INSERT INTO clinics (id, slug, name, timezone, created_at) VALUES ('c1', 'old', 'Old Clinic', 'UTC', '2026-01-01T00:00:00.000Z')`);
    await db.run(`INSERT INTO clinic_settings (clinic_id, currency) VALUES ('c1', 'PKR')`);
    const at = '2026-02-01T00:00:00.000Z';
    let hash = '';
    for (const seq of [1, 2]) {
      hash = cipher.sign(JSON.stringify(['c1', hash, seq, at, null, 'Someone', null, 'clinic.update', null, null, 'name']));
      await db.run(`INSERT INTO audit_log (id, clinic_id, seq, at, actor_name, action, detail, hash) VALUES (:id, 'c1', :seq, :at, 'Someone', 'clinic.update', 'name', :hash)`, { id: `a${seq}`, seq, at, hash });
    }
    assert.ok((await migrate(db)).ran.includes('007_subscriptions.sql'));
    const store = createStore(db, 'c1');
    const now = standing(await store.subscription.get());
    assert.deepEqual([now.plan, now.ends_at, now.ended, now.features.length], ['pro', null, false, 2]);
    await store.audit.add({ actor_name: 'Someone', action: 'clinic.update', detail: 'phone' });
    assert.deepEqual(await store.audit.verify(), { ok: true, entries: 3 });
  } finally { await db.close(); }
});
