import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { tenantDb } from '../db/tenant.js';
import { addRivalClinic, startApp } from './helpers.js';

let app;
let rival;
before(async () => { app = await startApp(); rival = await addRivalClinic(app.db); });
after(() => app.close());

test('one clinic cannot read or change another clinic’s records', async () => {
  const outsider = await app.login('owner@rival.test', 'rival-pass-1');
  const outsideDoctor = await app.login('doctor@rival.test', 'rival-pass-1');
  const desk = await app.desk();
  const appointment = (await desk.get('/api/appointments')).body.appointments.find((a) => a.visit_id && a.invoice_id);

  assert.equal((await outsider.get('/api/patients')).body.total, 1);
  assert.equal((await outsider.get('/api/appointments')).body.appointments.length, 0);
  assert.equal((await outsider.get('/api/billing/invoices')).body.invoices.length, 0);
  assert.equal((await outsider.get('/api/analytics')).body.revenue_cents, 0);
  const attempts = [
    outsider.get(`/api/patients/${appointment.patient_id}`),
    outsider.put(`/api/patients/${appointment.patient_id}`, { full_name: 'Hacked', phone: '5551234567' }),
    outsider.get(`/api/visits/${appointment.visit_id}`),
    outsideDoctor.put(`/api/visits/${appointment.visit_id}`, { notes: 'Hacked' }),
    outsider.get(`/api/billing/invoices/${appointment.invoice_id}`),
    outsider.post(`/api/billing/invoices/${appointment.invoice_id}/reverse-payments`),
    outsider.post(`/api/billing/invoices/${appointment.invoice_id}/payments`, { amount_cents: 1, method: 'cash' }),
    outsider.post(`/api/appointments/${appointment.id}/status`, { status: 'in_consultation' }),
    outsider.post('/api/appointments/walk-in', { patient_id: appointment.patient_id, doctor_id: rival.doctorId, service_id: rival.serviceId }),
    outsider.post('/api/appointments/walk-in', { patient_id: rival.patientId, doctor_id: appointment.doctor_id, service_id: rival.serviceId }),
  ];
  for (const [i, res] of (await Promise.all(attempts)).entries()) assert.equal(res.status, 404, `attempt ${i}`);
});

test('the data layer itself refuses unscoped and cross-clinic writes', async () => {
  const t = tenantDb(app.db, rival.clinicId);
  assert.throws(() => t.all('SELECT * FROM patients'), /not scoped/);
  const stranger = await app.db.get('SELECT id FROM patients WHERE clinic_id <> :c', { c: rival.clinicId });
  await assert.rejects(rival.store.appointments.create({
    patient_id: stranger.id, doctor_id: rival.doctorId, service_id: rival.serviceId, appt_date: '2030-01-01', start_time: '09:00',
    duration_min: 15, status: 'scheduled', source: 'staff',
  }), /foreign key/i);
});

test('each role reaches only what it should', async () => {
  const people = { owner: await app.owner(), doctor: await app.doctor(), desk: await app.desk() };
  const visit = (await people.doctor.get('/api/appointments')).body.appointments.find((a) => a.visit_id && a.doctor_name.includes('Okafor'));
  const expected = {
    '/api/appointments': [200, 200, 200], '/api/patients': [200, 200, 200],
    [`/api/visits/${visit.visit_id}`]: [200, 200, 403],
    '/api/billing/invoices': [200, 403, 200], '/api/billing/drawer': [200, 403, 200],
    '/api/analytics': [200, 403, 403],
  };
  for (const [path, statuses] of Object.entries(expected)) {
    for (const [i, who] of ['owner', 'doctor', 'desk'].entries()) assert.equal((await people[who].get(path)).status, statuses[i], `${who} ${path}`);
  }
  assert.equal((await people.owner.put(`/api/visits/${visit.visit_id}`, { notes: 'x' })).status, 403);
  assert.equal((await (await app.dentist()).put(`/api/visits/${visit.visit_id}`, { notes: 'x' })).status, 403, 'not the treating doctor');

  const seen = (await people.desk.get(`/api/patients/${visit.patient_id}`)).body.visits;
  assert.ok(seen.length);
  for (const v of seen) for (const field of ['notes', 'diagnosis', 'prescriptions']) assert.ok(!(field in v), field);
});

test('sessions: anonymous, forged, tampered and deactivated users are refused', async () => {
  assert.equal((await app.client().get('/api/patients')).status, 401);
  assert.equal((await app.client().post('/api/auth/login', { email: 'owner@demo.clinic', password: 'wrong' })).status, 401);
  const owner = await app.db.get('SELECT id, clinic_id FROM users WHERE role = :r AND clinic_id <> :c', { r: 'owner', c: rival.clinicId });
  const withToken = (token) => fetch(`${app.origin}/api/patients`, { headers: { cookie: `clinicos_session=${token}` } });
  assert.equal((await withToken(jwt.sign({ clinic: owner.clinic_id }, 'other-secret', { subject: owner.id }))).status, 401);
  // Validly signed, but pairing a user with someone else's clinic.
  assert.equal((await withToken(jwt.sign({ clinic: rival.clinicId, version: 1 }, 'x'.repeat(40), { subject: owner.id, audience: 'session' }))).status, 401);

  const dentist = await app.dentist();
  await app.db.run('UPDATE users SET active = 0 WHERE email = :e', { e: 'fischer@demo.clinic' });
  assert.equal((await dentist.get('/api/patients')).status, 401);
  await app.db.run('UPDATE users SET active = 1 WHERE email = :e', { e: 'fischer@demo.clinic' });
  const session = (await app.client().post('/api/auth/login', { email: 'owner@demo.clinic', password: 'demo1234' })).headers.get('set-cookie');
  assert.match(session, /HttpOnly/);
  assert.match(session, /SameSite=Lax/);
});

test('non-JSON writes are refused and repeated logins are limited', async () => {
  const form = await fetch(`${app.origin}/api/auth/login`, { method: 'POST', body: new URLSearchParams({ email: 'a' }) });
  assert.equal(form.status, 415);
  const limited = await startApp({ rateLimits: true });
  const statuses = [];
  for (let i = 0; i < 21; i++) statuses.push((await limited.client().post('/api/auth/login', { email: 'a@b.c', password: 'x' })).status);
  assert.deepEqual([statuses[19], statuses[20]], [401, 429]);
  await limited.close();
});

test('asking who is signed in is never an error, and says nothing to strangers', async () => {
  const stranger = await app.client().get('/api/auth/session');
  assert.deepEqual([stranger.status, stranger.body], [200, { user: null }]);
  assert.equal((await (await app.desk()).get('/api/auth/session')).body.user.role, 'receptionist');
});
