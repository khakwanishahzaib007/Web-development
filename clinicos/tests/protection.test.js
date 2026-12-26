import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createBackup, listBackups, restoreBackup } from '../db/backup.js';
import { createCipher, parseKey } from '../db/cipher.js';
import { openSqlite } from '../db/client.js';
import { findDemoClinic } from '../db/directory.js';
import { sealExisting } from '../db/sealed.js';
import { createStore } from '../db/tenant.js';
import { base32, codeFor, matchCode, stepAt } from '../server/lib/totp.js';
import { startApp } from './helpers.js';

let app;
const dir = mkdtempSync(join(tmpdir(), 'clinicos-test-'));
before(async () => { app = await startApp(); });
after(async () => { await app.close(); rmSync(dir, { recursive: true }); });

const PASSWORD = 'demo1234';
const okafor = { email: 'okafor@demo.clinic', password: PASSWORD };
const audit = async (owner, query = '') => (await owner.get(`/api/admin/audit${query}`)).body.entries;
/** Turns two-factor on and returns what the authenticator app would know. */
async function enrol(client) {
  const { secret, qr } = (await client.post('/api/auth/two-factor/start', { password: PASSWORD })).body;
  assert.match(qr, /^data:image\/svg/);
  const step = stepAt(Date.now());
  const res = await client.post('/api/auth/two-factor/confirm', { code: codeFor(secret, step) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { secret, step, recovery: res.body.recovery_codes };
}

test('codes match the RFC 6238 reference values and cannot be replayed', () => {
  const secret = base32(Buffer.from('12345678901234567890'));
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']]) {
    assert.equal(codeFor(secret, stepAt(seconds * 1000)), code);
    assert.equal(matchCode(secret, code, 0, seconds * 1000), stepAt(seconds * 1000));
    assert.equal(matchCode(secret, code, stepAt(seconds * 1000), seconds * 1000), null);
  }
});

test('two-factor stands between the password and a session', async () => {
  const doctor = await app.doctor();
  const stale = await app.doctor();
  const { secret, step, recovery } = await enrol(doctor);
  assert.equal((await doctor.get('/api/patients')).status, 200);
  assert.equal((await stale.get('/api/patients')).status, 401, 'other sessions end');

  const c = app.client();
  const first = await c.post('/api/auth/login', okafor);
  assert.equal(first.body.needs_code, true);
  assert.equal(first.headers.get('set-cookie'), null);
  const { ticket } = first.body;
  const asSession = await fetch(`${app.origin}/api/patients`, { headers: { cookie: `clinicos_session=${ticket}` } });
  assert.equal(asSession.status, 401, 'the ticket is not a session');
  assert.equal((await c.post('/api/auth/code', { ticket, code: '000000' })).status, 401);
  assert.equal((await c.post('/api/auth/code', { ticket, code: codeFor(secret, step) })).status, 401, 'the enrolment code is spent');
  assert.equal((await c.post('/api/auth/code', { ticket, code: codeFor(secret, step + 1) })).status, 200);
  assert.equal((await c.get('/api/patients')).status, 200);

  assert.equal((await app.client().post('/api/auth/code', { ticket, code: recovery[0].toLowerCase() })).status, 200);
  assert.equal((await app.client().post('/api/auth/code', { ticket, code: recovery[0] })).status, 401, 'recovery codes work once');

  // A reset link alone does not get past it either.
  const owner = await app.owner();
  const { staff } = (await owner.get('/api/admin/staff')).body;
  const me = staff.find((s) => s.email === okafor.email);
  assert.ok(!JSON.stringify(staff).includes(secret));
  const { token } = (await owner.post(`/api/admin/staff/${me.id}/link`)).body;
  assert.equal((await app.client().post('/api/auth/link', { token, password: 'a brand new one' })).body.needs_code, true);
  // The owner can clear it for someone who lost their phone.
  assert.equal((await owner.post(`/api/admin/staff/${me.id}/clear-two-factor`)).status, 200);
  assert.equal((await app.client().post('/api/auth/login', { ...okafor, password: 'a brand new one' })).body.user.two_factor, false);
});

test('a clinic can require two-factor, without locking its owner out', async () => {
  const other = await startApp();
  const owner = await other.owner();
  const desk = await other.desk();
  assert.equal((await owner.put('/api/admin/security', { require_two_factor: true })).status, 409, 'the owner goes first');
  await enrol(owner);
  assert.equal((await owner.put('/api/admin/security', { require_two_factor: true })).status, 200);
  const refused = await desk.get('/api/patients');
  assert.deepEqual([refused.status, refused.body.error.code], [403, 'two_factor_required']);
  assert.equal((await desk.get('/api/auth/me')).body.setup_required, true);
  await enrol(desk);
  assert.equal((await desk.get('/api/patients')).status, 200);
  assert.equal((await desk.post('/api/auth/two-factor/stop', { password: PASSWORD })).status, 409);
  await other.close();
});

test('repeated wrong passwords pause the account without saying so', async () => {
  const wrong = { email: 'fischer@demo.clinic', password: 'nope' };
  const messages = new Set();
  for (let i = 0; i < 8; i++) messages.add((await app.client().post('/api/auth/login', wrong)).body.error.message);
  const paused = await app.client().post('/api/auth/login', { ...wrong, password: PASSWORD });
  const unknown = await app.client().post('/api/auth/login', { email: 'nobody@nowhere.test', password: 'nope' });
  messages.add(paused.body.error.message).add(unknown.body.error.message);
  assert.equal(paused.status, 401, 'even the right password waits');
  assert.equal(messages.size, 1, 'a paused, wrong and unknown account all read the same');
  await app.db.run('UPDATE users SET locked_until = :t WHERE email = :e', { t: new Date(Date.now() - 1).toISOString(), e: wrong.email });
  assert.equal((await app.client().post('/api/auth/login', { ...wrong, password: PASSWORD })).status, 200);
});

test('the audit log records who opened and changed what, without clinical content', async () => {
  const [owner, desk] = [await app.owner(), await app.desk()];
  const { rows: [patient] } = (await desk.get('/api/patients?q=Farhan')).body;
  const path = `/api/patients/${patient.id}`;
  await desk.get(path);
  await desk.get(path);
  await desk.put(path, { ...patient, address: 'SECRET-ADDRESS 9', allergies: ['SECRET-ALLERGY'] });
  await desk.put(path, { ...patient, address: 'SECRET-ADDRESS 9', allergies: ['SECRET-ALLERGY'] });
  const entries = await audit(owner, `?patient=${patient.id}`);
  assert.deepEqual(entries.map((e) => [e.action, e.actor_name, e.detail]), [
    ['patient.update', 'Marisol Vega', 'address, allergies'], ['patient.view', 'Marisol Vega', null],
  ], 'refreshes and unchanged saves add nothing');
  const everything = await app.db.all('SELECT * FROM audit_log');
  assert.doesNotMatch(JSON.stringify(everything), /SECRET|demo1234|nope/);
  const actions = new Set(everything.map((e) => e.action));
  for (const a of ['account.sign_in', 'account.sign_in_failed', 'account.paused', 'account.two_factor_on', 'staff.link']) assert.ok(actions.has(a), a);

  for (const who of [desk, await app.dentist()]) assert.equal((await who.get('/api/admin/audit')).status, 403);
  // A refused change leaves no entry behind.
  const count = async () => (await app.db.get('SELECT COUNT(*) AS n FROM audit_log')).n;
  const n = await count();
  const done = (await desk.get('/api/appointments')).body.appointments.find((a) => a.status === 'completed');
  assert.equal((await desk.post(`/api/appointments/${done.id}/status`, { status: 'scheduled' })).status, 409);
  assert.equal(await count(), n);
});

test('editing or removing an audit entry is detected', async () => {
  const owner = await app.owner();
  const verify = async () => (await owner.get('/api/admin/audit/verify')).body;
  assert.equal((await verify()).ok, true);
  await app.db.run(`UPDATE audit_log SET actor_name = 'Someone else' WHERE seq = 3`);
  assert.deepEqual([(await verify()).ok, (await verify()).broken_at], [false, 3]);
  const row = await app.db.get('SELECT * FROM audit_log WHERE seq = 5');
  await app.db.run('DELETE FROM audit_log WHERE seq = 5');
  assert.ok(row);
  assert.equal((await verify()).ok, false);
});

test('clinical text is unreadable in the file, tied to its clinic, and survives a key change', async () => {
  const file = join(dir, 'sealed.db');
  const own = await startApp({ file });
  const doctor = await own.doctor();
  const patient = (await doctor.get('/api/patients?q=Amara')).body.rows[0];
  assert.deepEqual(patient.allergies, ['Penicillin']);
  const clinic = await findDemoClinic(own.db);
  // A row as an older version would have left it.
  await own.db.run(`UPDATE patients SET address = 'PLAINTEXT-LANE' WHERE id = :id`, { id: patient.id });
  await own.close();

  const [oldKey, newKey] = [Buffer.alloc(32, 7), Buffer.alloc(32, 9)];
  const db = openSqlite(file, { cipher: createCipher([newKey, oldKey]) });
  assert.ok((await sealExisting(db)) > 50);
  assert.equal(await sealExisting(db), 0);
  const reopened = await createStore(db, clinic.id).patients.find(patient.id);
  assert.deepEqual([reopened.address, reopened.allergies], ['PLAINTEXT-LANE', ['Penicillin']]);
  assert.equal((await createStore(db, clinic.id).audit.verify()).ok, true, 'older entries verify with the older key');
  await db.close();
  const raw = readFileSync(file, 'latin1');
  for (const words of ['PLAINTEXT-LANE', 'Penicillin', 'Amlodipine', 'hypertension', 'Home readings']) assert.ok(!raw.includes(words), words);

  const only = openSqlite(file, { cipher: createCipher([newKey]) });
  assert.deepEqual((await createStore(only, clinic.id).patients.find(patient.id)).allergies, ['Penicillin'], 'the old key is no longer needed');
  await only.close();
  const lost = openSqlite(file, { cipher: createCipher([Buffer.alloc(32, 1)]) });
  await assert.rejects(sealExisting(lost), /encrypted with another key/);
  await lost.close();
  const cipher = createCipher([newKey]);
  assert.throws(() => cipher.open(cipher.seal('x', 'clinic-a'), 'clinic-b'));
  assert.throws(() => parseKey('too short'), /32 bytes/);
});

test('backups are encrypted, verified, rotated and restorable', async () => {
  const file = join(dir, 'live.db');
  const backups = join(dir, 'backups');
  const own = await startApp({ file });
  const made = [];
  for (let day = 1; day <= 4; day++) made.push(await createBackup(own.db, { dir: backups, keep: 3, now: new Date(Date.UTC(2026, 0, day)) }));
  assert.deepEqual(await listBackups(backups), made.slice(1));
  const latest = made.at(-1);
  assert.equal(statSync(latest).mode & 0o077, 0, 'private to the server account');
  assert.ok(!readFileSync(latest, 'latin1').includes('Amara'));
  await own.db.run('DELETE FROM payments');
  await own.close();

  const cipher = createCipher([Buffer.alloc(32, 7)]);
  const damaged = join(dir, 'damaged.backup');
  const bytes = readFileSync(latest);
  bytes[Math.floor(bytes.length / 2)] ^= 1;
  writeFileSync(damaged, bytes);
  await assert.rejects(restoreBackup(cipher, damaged, file));
  const untouched = openSqlite(file, { cipher });
  assert.equal((await untouched.get('SELECT COUNT(*) AS n FROM payments')).n, 0, 'a bad backup replaces nothing');
  await untouched.close();

  assert.ok(await restoreBackup(cipher, latest, file), 'the replaced database is kept');
  const back = openSqlite(file, { cipher });
  assert.ok((await back.get('SELECT COUNT(*) AS n FROM payments')).n > 30);
  await back.close();
});
