import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { tenantDb } from '../db/tenant.js';
import { whatsappNumber } from '../server/services/reminders.js';
import { addRivalClinic, startApp } from './helpers.js';

let app; let owner; let desk; let doctor;
before(async () => { app = await startApp(); [owner, desk, doctor] = [await app.owner(), await app.desk(), await app.doctor()]; });
after(() => app.close());
const today = async () => (await desk.get('/api/appointments')).body;
const stock = async () => (await desk.get('/api/inventory')).body.items;
const newItem = { name: 'Test swabs', sku: 'TST-1', category: 'Cleaning', unit: 'box', quantity: 5, reorder_level: 2, unit_cost: 100 };

test('ten items are seeded: two low, one expiring soon, every quantity explained by its history', async () => {
  const items = await stock();
  assert.equal(items.length, 10);
  assert.equal(items.filter((i) => i.low).length, 2);
  assert.equal(items.filter((i) => i.expiry === 'soon').length, 1);
  const gaps = await app.db.all(`SELECT i.name FROM inventory_items i WHERE i.quantity <> (SELECT SUM(quantity_delta) FROM inventory_transactions x WHERE x.item_id = i.id)`);
  assert.deepEqual(gaps, []);
  assert.equal((await app.db.get('SELECT COUNT(*) AS n FROM clinic_settings')).n, 1);
});

test('stock moves are logged, reach the dashboard, and never go below zero', async () => {
  const before = (await owner.get('/api/analytics')).body.low_stock.length;
  const bibs = (await stock()).find((i) => i.name === 'Dental bibs');
  const move = (type, quantity, extra) => desk.post(`/api/inventory/${bibs.id}/stock`, { type, quantity, note: 'Test', ...extra });
  assert.equal((await move('usage', 9999)).status, 400);
  const used = await move('usage', 230);
  assert.deepEqual([used.body.quantity, used.body.low], [90, true]);
  assert.equal((await owner.get('/api/analytics')).body.low_stock.length, before + 1);
  assert.equal((await move('restock', 50, { expiry_date: '2031-01-01' })).body.expiry_date, '2031-01-01');
  assert.equal((await move('adjustment', 120)).body.quantity, 120);
  assert.equal((await move('adjustment', 120)).status, 400);
  assert.equal((await move('usage', 0)).status, 400);
  const { transactions } = (await owner.get(`/api/inventory/transactions?item=${bibs.id}`)).body;
  assert.deepEqual(transactions.slice(0, 3).map((x) => [x.type, x.quantity_delta, x.user_name]), [['adjustment', -20, 'Ayesha Khan'], ['restock', 50, 'Ayesha Khan'], ['usage', -230, 'Ayesha Khan']]);
  // Two people taking the last of something: only one can.
  const { id } = (await desk.post('/api/inventory', newItem)).body;
  const race = await Promise.all([1, 2, 3].map(() => desk.post(`/api/inventory/${id}/stock`, { type: 'usage', quantity: 4 })));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 400, 400]);
});

test('items can be edited, removed with their history kept, and brought back', async () => {
  const item = (await stock()).find((i) => i.sku === 'TST-1');
  assert.ok((await desk.post('/api/inventory', newItem)).body.error.fields.sku, 'codes are unique');
  const { quantity, ...fields } = newItem;
  assert.equal((await desk.put(`/api/inventory/${item.id}`, { ...fields, name: 'Renamed', quantity: 999 })).body.quantity, 1, 'editing cannot change stock');
  assert.equal((await desk.post(`/api/inventory/${item.id}/active`, { active: false })).body.active, false);
  assert.equal((await desk.post(`/api/inventory/${item.id}/stock`, { type: 'restock', quantity: 1 })).status, 409);
  assert.equal((await desk.post('/api/inventory', newItem)).status, 201, 'its code is free again');
  assert.equal((await desk.post(`/api/inventory/${item.id}/active`, { active: true })).status, 409);
  assert.ok((await desk.get(`/api/inventory/transactions?item=${item.id}`)).body.transactions.length >= 2);
  assert.equal((await doctor.get('/api/inventory')).status, 403);
});

test('reminders are filled in, logged against the appointment, and stored encrypted', async () => {
  const { appointments } = await today();
  const scheduled = appointments.find((a) => a.status === 'scheduled');
  const draft = (await desk.get(`/api/reminders/draft?appointment=${scheduled.id}`)).body;
  assert.match(draft.whatsapp_number, /^92399555\d{4}$/);
  const [message] = draft.messages;
  assert.equal(message.template, 'appointment');
  for (const part of [scheduled.patient_name, scheduled.doctor_name, 'Gulberg Family Clinic']) assert.ok(message.body.includes(part), part);
  assert.doesNotMatch(draft.messages.map((m) => m.body).join(), /[{}]/);
  const missed = appointments.find((a) => a.status === 'no_show');
  assert.equal((await desk.get(`/api/reminders/draft?appointment=${missed.id}`)).body.messages[0].template, 'missed');

  assert.equal(scheduled.reminded_at, null);
  const send = { patient_id: scheduled.patient_id, appointment_id: scheduled.id, channel: 'whatsapp', template: 'appointment', body: message.body };
  const { status, body: { id } } = await desk.post('/api/reminders', send);
  assert.equal(status, 201);
  assert.ok((await today()).appointments.find((a) => a.id === scheduled.id).reminded_at);
  const row = await app.db.get('SELECT * FROM message_logs WHERE id = :id', { id });
  assert.equal(row.status, 'opened');
  assert.ok(!row.body.includes(scheduled.patient_name));
  assert.equal((await desk.post(`/api/reminders/${id}/sent`)).status, 200);
  assert.equal((await desk.get(`/api/patients/${scheduled.patient_id}`)).body.reminders[0].status, 'sent');
  const other = appointments.find((a) => a.patient_id !== scheduled.patient_id);
  assert.equal((await desk.post('/api/reminders', { ...send, patient_id: other.patient_id })).status, 400);
});

test('balances and follow-ups are offered from the patient, and doctors see no money', async () => {
  const invoice = (await desk.get('/api/billing/invoices?status=partial')).body.invoices.find((i) => i.patient_name === 'Rabia Yousaf');
  const names = async (who) => (await who.get(`/api/reminders/draft?patient=${invoice.patient_id}`)).body.messages;
  const all = await names(desk);
  assert.deepEqual(all.map((m) => m.template), ['follow_up', 'balance']);
  assert.match(all[1].body, /Rs 1,750/);
  assert.deepEqual((await names(doctor)).map((m) => m.template), ['follow_up']);
  assert.equal((await doctor.get(`/api/patients/${invoice.patient_id}`)).body.balance_cents, null);
});

test('phone numbers become WhatsApp numbers, or are reported as unusable', () => {
  assert.equal(whatsappNumber('+92 300 1234567', '1'), '923001234567');
  assert.equal(whatsappNumber('0092 300 1234567', null), '923001234567');
  assert.equal(whatsappNumber('0300-1234567', '92'), '923001234567');
  assert.equal(whatsappNumber('923001234567', '92'), '923001234567');
  assert.equal(whatsappNumber('(555) 010-2231', '1'), '15550102231');
  assert.equal(whatsappNumber('0300-1234567', null), null);
});

test('branding and wording reach documents and messages', async () => {
  const clinic = { name: 'Harbour Dental', timezone: 'America/New_York', currency: 'PKR', phone: '555 1', address: '1 New Road', brand_color: '#7A1F5C', footer_note: 'Get well soon.', logo_url: 'data:image/png;base64,iVBORw0KGgo=' };
  assert.equal((await owner.put('/api/admin/clinic', clinic)).status, 200);
  for (const bad of [{ logo_url: 'https://evil.test/x.png' }, { logo_url: 'data:image/svg+xml;base64,AAAA' }, { brand_color: 'red;}' }]) assert.equal((await owner.put('/api/admin/clinic', { ...clinic, ...bad })).status, 400);
  const { logo_url, brand_color, footer_note, ...basics } = clinic;
  await owner.put('/api/admin/clinic', basics);
  const { appointments } = await today();
  const done = appointments.find((a) => a.status === 'completed' && a.invoice_id && a.doctor_name.includes('Raza'));
  const rx = (await doctor.get(`/api/print/prescription/${done.visit_id}`)).body;
  assert.deepEqual([rx.clinic.name, rx.clinic.brand_color, rx.clinic.footer_note, rx.clinic.logo_url], ['Harbour Dental', '#7a1f5c', 'Get well soon.', logo_url], 'fields left out are kept');
  assert.match(rx.doctor.credentials, /Reg\. no\./);
  assert.ok(rx.medicines.length);
  assert.equal(rx.clinic.urdu, true, 'offered first in Pakistan');
  assert.ok(!('notes' in rx.visit) && !('diagnosis' in rx.visit));
  const receipt = (await desk.get(`/api/print/invoice/${done.invoice_id}`)).body;
  assert.equal(receipt.invoice.status, 'paid');
  assert.equal((await desk.get(`/api/print/prescription/${done.visit_id}`)).status, 403);
  assert.equal((await doctor.get(`/api/print/invoice/${done.invoice_id}`)).status, 403);

  const { templates, country_code } = (await owner.get('/api/admin/reminders')).body;
  const texts = Object.fromEntries(templates.map((t) => [t.name, t.text]));
  assert.equal(country_code, '92');
  assert.match((await owner.put('/api/admin/reminders', { country_code, templates: { ...texts, balance: 'Pay on {date}' } })).body.error.message, /not available/);
  assert.match((await owner.put('/api/admin/reminders', { country_code, templates: { ...texts, balance: 'Hi {nmae}' } })).body.error.message, /not a field/);
  assert.equal((await owner.put('/api/admin/reminders', { country_code: '+92', templates: { ...texts, appointment: 'Dear {patient_name}: {date}' } })).status, 200);
  const next = appointments.filter((a) => a.status === 'scheduled').at(-1);
  const draft = (await desk.get(`/api/reminders/draft?appointment=${next.id}`)).body;
  assert.match(draft.messages[0].body, /^Dear .+: \w+day, /);
  assert.match(draft.whatsapp_number, /^92/);
  assert.equal((await desk.put('/api/admin/reminders', { country_code, templates: texts })).status, 403);
});

test('the new tables are closed to other clinics', async () => {
  const rival = await addRivalClinic(app.db);
  const outsider = await app.login('owner@rival.test', 'rival-pass-1');
  const outsideDoctor = await app.login('doctor@rival.test', 'rival-pass-1');
  const item = (await stock())[0];
  const a = (await today()).appointments.find((x) => x.invoice_id);
  assert.deepEqual((await outsider.get('/api/inventory')).body.items, []);
  assert.deepEqual((await outsider.get('/api/inventory/transactions')).body.transactions, []);
  const results = await Promise.all([
    outsider.post(`/api/inventory/${item.id}/stock`, { type: 'usage', quantity: 1 }), outsider.post(`/api/inventory/${item.id}/active`, { active: false }),
    outsider.get(`/api/reminders/draft?appointment=${a.id}`), outsider.get(`/api/reminders/draft?patient=${a.patient_id}`),
    outsider.post('/api/reminders', { patient_id: a.patient_id, channel: 'sms', template: 'missed', body: 'x' }),
    outsideDoctor.get(`/api/print/prescription/${a.visit_id}`), outsider.get(`/api/print/invoice/${a.invoice_id}`),
  ]);
  for (const [i, r] of results.entries()) assert.equal(r.status, 404, `attempt ${i}`);
  const { quantity, ...fields } = newItem;
  assert.equal((await outsider.put(`/api/inventory/${item.id}`, fields)).status, 404);
  const t = tenantDb(app.db, rival.clinicId);
  await assert.rejects(t.insert('inventory_transactions', { item_id: item.id, user_id: rival.doctorId, type: 'usage', quantity_delta: -1, created_at: 'x' }), /foreign key/i);
});
