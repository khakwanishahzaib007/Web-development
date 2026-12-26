import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { seedDemo } from '../db/seed.js';
import { startApp } from './helpers.js';

let app;
before(async () => { app = await startApp(); });
after(() => app.close());

test('the demo clinic is seeded as specified, and only once', async () => {
  const owner = await app.owner();
  const { body } = await owner.get('/api/appointments');
  const count = (s) => body.appointments.filter((a) => a.status === s).length;
  assert.equal(body.appointments.length, 10);
  for (const s of ['scheduled', 'checked_in', 'in_consultation', 'completed', 'no_show']) assert.ok(count(s) > 0, s);
  assert.equal((await owner.get('/api/patients')).body.total, 15);
  assert.equal((await owner.get('/api/directory')).body.doctors.length, 2);
  assert.equal(await seedDemo(app.db, { timezone: 'UTC' }), 'already seeded');
  assert.deepEqual(await app.db.check(), []);
});

test('a later day gets its own demo schedule without duplicating the clinic', async () => {
  const later = await startApp();
  const result = await seedDemo(later.db, { timezone: 'America/New_York', now: new Date(Date.now() + 2 * 864e5) });
  assert.match(result, /^added a schedule/);
  assert.equal((await later.db.get('SELECT COUNT(*) AS n FROM clinics')).n, 1);
  assert.equal((await later.db.get('SELECT COUNT(*) AS n FROM patients')).n, 15);
  await later.close();
});

test('walk-in → consultation → note and prescription → paid invoice → owner metrics', async () => {
  const [desk, doctor, owner] = [await app.desk(), await app.doctor(), await app.owner()];
  const before = (await owner.get('/api/analytics')).body;
  const { doctors, services } = (await desk.get('/api/directory')).body;
  const okafor = doctors.find((d) => d.full_name.includes('Okafor'));
  const service = services.find((s) => s.name === 'General consultation');

  const walkIn = await desk.post('/api/appointments/walk-in', {
    new_patient: { full_name: 'Test Walkin', phone: '555 123 4567', allergies: ['Penicillin'] },
    doctor_id: okafor.id, service_id: service.id, reason: 'Cough',
  });
  assert.equal(walkIn.status, 201);
  assert.equal(walkIn.body.status, 'checked_in');
  assert.equal(walkIn.body.token, 8, 'next token after the seven seeded ones');

  // Backdate the arrival so the wait is a known 30 minutes.
  await app.db.run('UPDATE appointments SET checked_in_at = :at WHERE id = :id', { at: new Date(Date.now() - 30 * 60_000).toISOString(), id: walkIn.body.id });
  const started = await doctor.post(`/api/appointments/${walkIn.body.id}/status`, { status: 'in_consultation' });
  assert.equal(started.status, 200);
  const visitId = started.body.visit_id;
  assert.ok(visitId, 'starting a consultation opens a visit');

  const saved = await doctor.put(`/api/visits/${visitId}`, {
    reason: 'Cough', diagnosis: 'Acute bronchitis', notes: 'Chest clear.',
    prescriptions: [{ drug: 'Dextromethorphan', dose: '15 mg', frequency: 'Every 8 hours', duration: '5 days' }],
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.prescriptions[0].drug, 'Dextromethorphan');
  assert.equal((await doctor.post(`/api/appointments/${walkIn.body.id}/status`, { status: 'completed' })).status, 200);

  const list = (await desk.get('/api/billing/invoices')).body;
  assert.ok(list.unbilled.some((v) => v.id === visitId), 'the finished visit is offered for billing');
  const invoice = await desk.post('/api/billing/invoices', {
    visit_id: visitId, discount_cents: 500,
    items: [{ description: 'General consultation', quantity: 1, unit_price_cents: 6500 }, { description: 'Swab', quantity: 2, unit_price_cents: 1000 }],
  });
  assert.equal(invoice.status, 201);
  assert.deepEqual([invoice.body.total_cents, invoice.body.status], [8000, 'pending']);
  const partial = await desk.post(`/api/billing/invoices/${invoice.body.id}/payments`, { amount_cents: 3000, method: 'cash' });
  assert.equal(partial.body.status, 'partial');
  const paid = await desk.post(`/api/billing/invoices/${invoice.body.id}/payments`, { amount_cents: 5000, method: 'card' });
  assert.equal(paid.body.status, 'paid');

  const now = (await owner.get('/api/analytics')).body;
  assert.equal(now.revenue_cents, before.revenue_cents + 8000);
  assert.equal(now.revenue_by_day.at(-1).total_cents, now.revenue_cents);
  assert.equal(now.patients, before.patients + 1);
  assert.equal(now.walk_ins, before.walk_ins + 1);
  assert.equal(now.no_show_rate, before.no_show_rate, 'walk-ins do not dilute the no-show rate');
  const expectedWait = (before.average_wait_min * before.waits_counted + 30) / (before.waits_counted + 1);
  assert.ok(Math.abs(now.average_wait_min - expectedWait) < 0.1);
  const row = (a) => a.doctors.find((d) => d.id === okafor.id);
  assert.equal(row(now).patients, row(before).patients + 1);
  assert.equal(row(now).collected_cents, row(before).collected_cents + 8000);

  const drawer = (await desk.get('/api/billing/drawer')).body;
  assert.equal(drawer.collected_cents, now.revenue_cents);
  assert.equal(drawer.by_method.cash + drawer.by_method.card + drawer.by_method.transfer, drawer.collected_cents);
});

test('reversing a payment nets the drawer without deleting history', async () => {
  const desk = await app.desk();
  const paid = (await desk.get('/api/billing/invoices?status=paid')).body.invoices[0];
  const before = (await desk.get('/api/billing/drawer')).body.collected_cents;
  const reversed = await desk.post(`/api/billing/invoices/${paid.id}/reverse-payments`);
  assert.deepEqual([reversed.body.status, reversed.body.paid_cents], ['pending', 0]);
  assert.equal(reversed.body.payments.reduce((s, p) => s + p.amount_cents, 0), 0);
  assert.ok(reversed.body.payments.length >= 2);
  assert.equal((await desk.get('/api/billing/drawer')).body.collected_cents, before - paid.total_cents);
});

test('billing refuses overpayment, double invoicing, bad discounts and edits after payment', async () => {
  const desk = await app.desk();
  const { unbilled } = (await desk.get('/api/billing/invoices')).body;
  const items = [{ description: 'Consult', quantity: 1, unit_price_cents: 1000 }];
  const visit_id = unbilled[0].id;
  assert.equal((await desk.post('/api/billing/invoices', { visit_id, items, discount_cents: 1001 })).status, 400);
  assert.equal((await desk.post('/api/billing/invoices', { visit_id, items: [] })).status, 400);
  const invoice = (await desk.post('/api/billing/invoices', { visit_id, items })).body;
  assert.equal((await desk.post('/api/billing/invoices', { visit_id, items })).status, 409);
  const path = `/api/billing/invoices/${invoice.id}`;
  assert.equal((await desk.put(path, { items: [{ ...items[0], quantity: 3 }] })).body.total_cents, 3000);
  assert.equal((await desk.post(`${path}/payments`, { amount_cents: 3001, method: 'cash' })).status, 400);
  assert.equal((await desk.post(`${path}/payments`, { amount_cents: 10.5, method: 'cash' })).status, 400);
  assert.equal((await desk.post(`${path}/payments`, { amount_cents: 1, method: 'cash' })).body.status, 'partial');
  assert.equal((await desk.put(path, { items })).status, 409);
});

test('the queue only allows sensible moves', async () => {
  const desk = await app.desk();
  const { appointments } = (await desk.get('/api/appointments')).body;
  const pick = (s) => appointments.find((a) => a.status === s);
  const move = (a, status) => desk.post(`/api/appointments/${a.id}/status`, { status });
  const scheduled = pick('scheduled');
  assert.equal((await move(scheduled, 'completed')).status, 409);
  assert.equal((await move(scheduled, 'nonsense')).status, 400);
  const checkedIn = (await move(scheduled, 'checked_in')).body;
  assert.ok(checkedIn.token > 7 && checkedIn.checked_in_at);
  // A mistaken start can be undone: arrival time kept, empty visit removed.
  const started = (await move(scheduled, 'in_consultation')).body;
  assert.ok(started.visit_id);
  const back = (await move(scheduled, 'checked_in')).body;
  assert.deepEqual([back.visit_id, back.checked_in_at, back.token], [null, checkedIn.checked_in_at, checkedIn.token]);
  const undone = (await move(scheduled, 'scheduled')).body;
  assert.deepEqual([undone.token, undone.checked_in_at], [null, null]);
});

test('patient search matches name, phone in any format, and ID', async () => {
  const desk = await app.desk();
  const names = async (q) => (await desk.get(`/api/patients?q=${encodeURIComponent(q)}`)).body.rows.map((p) => p.full_name);
  assert.deepEqual(await names('amara'), ['Amara Nwosu']);
  assert.deepEqual(await names('555-010-2231'), ['Amara Nwosu']);
  assert.deepEqual(await names('P-1003'), ['Chloe Dubois']);
  assert.deepEqual(await names('%'), [], 'wildcards are literal');
});
