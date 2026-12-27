import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { addDays } from '../server/lib/time.js';
import { startApp } from './helpers.js';

let app;
let page;
let form;
before(async () => {
  app = await startApp();
  page = (await app.client().get('/api/public/gulberg-family')).body;
  const service = page.services.find((s) => s.name === 'Annual health check');
  form = { doctor_id: service.doctor_id, service_id: service.id, date: addDays(page.today, 3), full_name: 'Online Person', phone: '+1 555 777 8888' };
});
after(() => app.close());
const base = '/api/public/gulberg-family';
const slots = async (f) => (await app.client().get(`${base}/slots?doctor_id=${f.doctor_id}&service_id=${f.service_id}&date=${f.date}`)).body.slots;

test('the public page exposes no staff or patient details', () => {
  assert.equal(page.doctors.length, 2);
  assert.ok(!page.services.some((s) => s.name === 'Tooth extraction'), 'non-bookable services are hidden');
  assert.doesNotMatch(JSON.stringify(page), /@|password|Javed/);
});

test('a public booking lands in the clinic queue and announces itself live', async () => {
  const desk = await app.desk();
  const abort = new AbortController();
  const stream = await fetch(`${app.origin}/api/events`, { headers: { cookie: desk.cookie() }, signal: abort.signal });
  const received = (async () => {
    let text = '';
    for await (const chunk of stream.body) { text += Buffer.from(chunk).toString(); if (text.includes('event: change')) return text; }
  })();
  const time = (await slots(form))[0];
  const res = await app.client().post(`${base}/book`, { ...form, time, reason: 'Check-up' });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body, { date: form.date, time });
  const message = await received;
  abort.abort();
  assert.match(message, /"topic":"queue"/);
  assert.doesNotMatch(message, /Online Person/);
  const [booked] = (await desk.get(`/api/appointments?date=${form.date}`)).body.appointments;
  assert.deepEqual([booked.patient_name, booked.status, booked.source], ['Online Person', 'scheduled', 'online']);
});

test('overlapping slots disappear and a race for one slot has a single winner', async () => {
  const date = addDays(page.today, 5);
  const open = await slots({ ...form, date });
  const race = await Promise.all(Array.from({ length: 5 }, (_, i) =>
    app.client().post(`${base}/book`, { ...form, date, time: '10:00', full_name: `Racer ${i}`, phone: `555000111${i}` })));
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409, 409, 409, 409]);
  const left = await slots({ ...form, date });
  assert.deepEqual(open.filter((s) => !left.includes(s)), ['09:45', '10:00', '10:15'], 'a 30-minute booking blocks every overlapping start');
  const strays = await app.db.get(`SELECT COUNT(*) AS n FROM patients WHERE full_name LIKE 'Racer%'`);
  assert.equal(strays.n, 1, 'losing bookings leave no patient records behind');
});

test('a rush of bookings, walk-ins and stock changes stays consistent', async () => {
  const date = addDays(page.today, 9);
  const rush = await Promise.all(Array.from({ length: 15 }, (_, i) =>
    app.client().post(`${base}/book`, { ...form, date, time: '11:00', full_name: `Rush ${i}`, phone: `55500022${10 + i}` })));
  assert.equal(rush.filter((r) => r.status === 201).length, 1);
  assert.equal((await app.db.get(`SELECT COUNT(*) AS n FROM patients WHERE full_name LIKE 'Rush%'`)).n, 1);

  const desk = await app.desk();
  const walkIns = await Promise.all(Array.from({ length: 25 }, (_, i) => desk.post('/api/appointments/walk-in', {
    new_patient: { full_name: `Walk ${i}`, phone: `55500033${10 + i}` }, doctor_id: form.doctor_id, service_id: form.service_id,
  })));
  assert.deepEqual(walkIns.map((r) => r.status), Array(25).fill(201));
  assert.equal(new Set(walkIns.map((r) => r.body.token)).size, 25, 'every token is different');
  assert.equal(new Set(walkIns.map((r) => r.body.patient_mrn)).size, 25, 'and every patient number');

  const item = (await desk.post('/api/inventory', { name: 'Rush item', category: 'Office', unit: 'piece', quantity: 10, reorder_level: 0 })).body;
  const taken = await Promise.all(Array.from({ length: 25 }, () => desk.post(`/api/inventory/${item.id}/stock`, { type: 'usage', quantity: 1 })));
  assert.equal(taken.filter((r) => r.status === 200).length, 10);
  const owner = await app.owner();
  assert.equal((await owner.get('/api/admin/audit/verify')).body.ok, true, 'the audit chain has no gaps or forks');
});

test('returning patients are matched by name and phone; relatives sharing a phone are not', async () => {
  const count = async () => (await app.db.get('SELECT COUNT(*) AS n FROM patients')).n;
  const before = await count();
  const book = (full_name, time) => app.client().post(`${base}/book`, { ...form, date: addDays(page.today, 6), time, full_name, phone: '0399-555-2231' });
  assert.equal((await book('amna javed', '09:00')).status, 201);
  assert.equal(await count(), before);
  assert.equal((await book('Ada Javed', '11:00')).status, 201);
  assert.equal(await count(), before + 1);
});

test('bad input is refused with field messages', async () => {
  const post = (extra) => app.client().post(`${base}/book`, { ...form, time: '09:00', ...extra });
  assert.ok((await post({ phone: 'abc' })).body.error.fields.phone);
  assert.ok((await post({ full_name: '' })).body.error.fields.full_name);
  assert.equal((await post({ date: addDays(page.today, -1) })).status, 400);
  assert.equal((await post({ date: addDays(page.today, 45) })).status, 400);
  assert.equal((await post({ date: '2026-02-31' })).status, 400);
  assert.equal((await post({ time: '03:00' })).status, 409);
  assert.equal((await app.client().get('/api/public/nope')).status, 404);
});
