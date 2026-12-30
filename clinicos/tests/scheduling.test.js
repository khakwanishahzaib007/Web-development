import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { clinicsWithReminders } from '../db/directory.js';
import { createStore } from '../db/tenant.js';
import { addDays, instantAt } from '../server/lib/time.js';
import { queueReminders } from '../server/services/notify.js';
import { addRivalClinic, startApp } from './helpers.js';

let app; let desk; let owner; let doctor; let today; let service; let raza; let malik; let patients;
before(async () => {
  app = await startApp();
  [desk, owner, doctor] = [await app.desk(), await app.owner(), await app.doctor()];
  today = (await desk.get('/api/appointments')).body.today;
  const { doctors, services } = (await desk.get('/api/directory')).body;
  [raza, malik] = doctors;
  service = services.find((s) => s.name === 'Follow-up visit');
  patients = (await desk.get('/api/patients')).body.rows;
});
after(() => app.close());
const slots = async (doc, date, extra = '') => (await desk.get(`/api/slots?doctor_id=${doc.id}&service_id=${service.id}&date=${date}${extra}`)).body.slots;
const book = async (date, time, p = 0, doc = raza) => { const r = await desk.post('/api/appointments', { patient_id: patients[p].id, doctor_id: doc.id, service_id: service.id, date, time }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
const move = (a, date, time, doc = raza, who = desk) => who.post(`/api/appointments/${a.id}/move`, { doctor_id: doc.id, date, time });
const day = async (date) => (await desk.get(`/api/appointments?date=${date}`)).body;

test('an appointment moves to another time and doctor, freeing the old one', async () => {
  const [d1, d2] = [addDays(today, 10), addDays(today, 11)];
  const a = await book(d1, '10:00');
  await book(d2, '09:00', 1, malik);
  assert.ok((await slots(raza, d1, `&moving=${a.id}`)).includes('10:00'), 'its own time does not block it');
  assert.equal((await move(a, d1, '10:00')).status, 400);
  assert.equal((await move(a, d2, '09:00', malik)).status, 409, 'taken');
  const moved = await move(a, d2, '09:15', malik);
  assert.deepEqual([moved.status, moved.body.id, moved.body.doctor_name, moved.body.start_time], [200, a.id, 'Dr. Sana Malik', '09:15']);
  assert.ok((await slots(raza, d1)).includes('10:00'));
  const [entry] = (await owner.get(`/api/admin/audit?patient=${a.patient_id}`)).body.entries;
  assert.deepEqual([entry.action, entry.detail], ['appointment.move', `${d1} 10:00 to ${d2} 09:15, other doctor`]);
  const seeded = (await day(today)).appointments;
  assert.equal((await move(seeded.find((x) => x.status === 'completed'), d2, '14:00')).status, 409);
  const missed = seeded.find((x) => x.status === 'no_show');
  assert.equal((await move(missed, d2, '14:00')).body.status, 'scheduled', 'a missed appointment can be given a new time');
});

test('two people moving into one slot: one succeeds', async () => {
  const date = addDays(today, 12);
  const both = [await book(date, '09:00', 2), await book(date, '09:30', 3), await book(date, '10:00', 4)];
  const race = await Promise.all(both.map((a) => move(a, date, '15:00')));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409, 409]);
});

test('time off closes the calendar everywhere and lists who has to move', async () => {
  const [d1, d2] = [addDays(today, 15), addDays(today, 16)];
  const a = await book(d1, '11:00', 5);
  const added = await desk.post('/api/time-off', { doctor_id: raza.id, start_date: d1, end_date: d2, note: 'Conference' });
  assert.equal(added.status, 201);
  assert.deepEqual(added.body.affected.map((x) => x.id), [a.id]);
  assert.deepEqual(await slots(raza, d1), []);
  assert.ok((await slots(malik, d1)).length);
  const pub = await app.client().get(`/api/public/gulberg-family/slots?doctor_id=${raza.id}&service_id=${service.id}&date=${d2}`);
  assert.deepEqual(pub.body.slots, []);
  assert.equal((await day(d1)).time_off[0].note, 'Conference');
  assert.equal((await move(a, d1, '11:00', malik)).status, 200);
  const listed = (await desk.get('/api/time-off')).body.time_off.find((o) => o.id === added.body.id);
  assert.deepEqual(listed.affected, []);
  assert.equal((await desk.post(`/api/time-off/${added.body.id}/remove`)).status, 200);
  assert.ok((await slots(raza, d1)).length);
});

test('part of a day, and the whole clinic', async () => {
  const date = addDays(today, 18);
  const inside = await book(date, '12:15', 6);
  await book(date, '14:00', 7);
  const lunch = await desk.post('/api/time-off', { doctor_id: null, start_date: date, end_date: date, start_time: '12:00', end_time: '13:00' });
  assert.deepEqual(lunch.body.affected.map((x) => x.id), [inside.id]);
  for (const doc of [raza, malik]) {
    const free = await slots(doc, date);
    assert.ok(free.includes('11:45') && free.includes('13:00') && !free.some((s) => s >= '12:00' && s < '13:00'));
  }
  for (const [bad, name] of [[{ start_time: '12:00' }, 'end_time'], [{ start_time: '13:00', end_time: '12:00' }, 'end_time'], [{ end_date: addDays(date, -1) }, 'end_date']]) {
    assert.ok((await desk.post('/api/time-off', { doctor_id: null, start_date: date, end_date: date, ...bad })).body.error.fields[name], name);
  }
});

test('doctors manage only their own time off; today counts for walk-ins and utilisation', async () => {
  const whole = { start_date: today, end_date: today };
  assert.equal((await doctor.post('/api/time-off', { doctor_id: malik.id, ...whole })).status, 403);
  assert.equal((await doctor.post('/api/time-off', { doctor_id: null, ...whole })).status, 403);
  const mine = await doctor.post('/api/time-off', { doctor_id: raza.id, ...whole });
  assert.equal(mine.status, 201);
  const walkIn = { new_patient: { full_name: 'Walk In', phone: '555 111 0000' }, doctor_id: raza.id, service_id: service.id };
  assert.equal((await desk.post('/api/appointments/walk-in', walkIn)).status, 409);
  const row = (await owner.get('/api/analytics')).body.doctors.find((d) => d.id === raza.id);
  assert.deepEqual([row.shift_min, row.utilisation], [0, null]);
  assert.equal((await (await app.dentist()).post(`/api/time-off/${mine.body.id}/remove`)).status, 403);
  assert.equal((await doctor.post(`/api/time-off/${mine.body.id}/remove`)).status, 200);
  assert.equal((await desk.post('/api/appointments/walk-in', walkIn)).status, 201);
});

test('a move is emailed, and the reminder follows the new time', async () => {
  await app.deliver();
  const [d1, d2] = [addDays(today, 20), addDays(today, 22)];
  const a = await book(d1, '10:00', 8);
  await move(a, d1, '10:30');
  const first = await app.deliver();
  assert.deepEqual(first.map((m) => m.subject.split(':')[0]), ['Appointment moved'], 'the unsent confirmation of the old time is dropped');
  const run = (at) => queueReminders(app.db, app.notify, { createStore, clinics: clinicsWithReminders }, at);
  const before24 = (date, time) => new Date(instantAt(date, time, 'America/New_York').getTime() - 23.5 * 3_600_000);
  await run(before24(d1, '10:30'));
  assert.equal((await app.deliver()).filter((m) => m.subject.startsWith('Reminder')).length, 1);
  await move(a, d2, '16:00');
  await app.deliver();
  await run(before24(d2, '16:00'));
  const again = (await app.deliver()).filter((m) => m.subject.startsWith('Reminder') && m.text.includes('4:00 PM'));
  assert.equal(again.length, 1, 'a second reminder, for the new time');
});

test('another clinic can neither move appointments nor see time off', async () => {
  const rival = await addRivalClinic(app.db);
  const outsider = await app.login('owner@rival.test', 'rival-pass-1');
  const a = await book(addDays(today, 25), '10:00', 9);
  const off = (await desk.post('/api/time-off', { doctor_id: raza.id, start_date: addDays(today, 26), end_date: addDays(today, 26) })).body;
  assert.equal((await outsider.post(`/api/appointments/${a.id}/move`, { doctor_id: rival.doctorId, date: addDays(today, 25), time: '11:00' })).status, 404);
  assert.equal((await outsider.post(`/api/time-off/${off.id}/remove`)).status, 404);
  const later = addDays(today, 27); // not today: this clinic's day has already ended where the other one is, for part of every evening
  assert.equal((await outsider.post('/api/time-off', { doctor_id: raza.id, start_date: later, end_date: later })).status, 404);
  assert.deepEqual((await outsider.get('/api/time-off')).body.time_off, []);
});
