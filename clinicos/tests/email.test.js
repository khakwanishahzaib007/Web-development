import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { after, before, test } from 'node:test';
import { clinicsWithReminders } from '../db/directory.js';
import { createStore } from '../db/tenant.js';
import { createMailer } from '../server/lib/mailer.js';
import { addDays, instantAt } from '../server/lib/time.js';
import { queueReminders } from '../server/services/notify.js';
import { startApp } from './helpers.js';

let app;
let desk;
let owner;
let page;
before(async () => {
  app = await startApp();
  [desk, owner] = [await app.desk(), await app.owner()];
  page = (await app.client().get('/api/public/harbour-street')).body;
});
after(() => app.close());

const PASSWORD = 'a long enough one';
const tokenIn = (message) => /#(\S+)/.exec(message.text)[1];
const book = async (extra) => {
  const service = page.services.find((s) => s.name === 'Annual health check');
  const date = extra?.date ?? addDays(page.today, 3);
  const { slots } = (await app.client().get(`/api/public/harbour-street/slots?doctor_id=${service.doctor_id}&service_id=${service.id}&date=${date}`)).body;
  const input = { doctor_id: service.doctor_id, service_id: service.id, date, time: slots[0], full_name: 'Mail Person', phone: '555 400 5000', email: 'person@mail.test', reason: 'PRIVATE-REASON', ...extra };
  assert.equal((await app.client().post('/api/public/harbour-street/book', input)).status, 201);
  const { appointments } = (await desk.get(`/api/appointments?date=${date}`)).body;
  return appointments.find((a) => a.start_time === input.time && a.status === 'scheduled');
};
const cancelByDesk = (a) => desk.post(`/api/appointments/${a.id}/status`, { status: 'cancelled' });

test('clinic times become the right instant, across clock changes', () => {
  const at = (...args) => instantAt(...args).toISOString();
  assert.equal(at('2026-07-01', '09:00', 'America/New_York'), '2026-07-01T13:00:00.000Z');
  assert.equal(at('2026-03-08', '09:00', 'America/New_York'), '2026-03-08T13:00:00.000Z');
  assert.equal(at('2026-03-07', '09:00', 'America/New_York'), '2026-03-07T14:00:00.000Z');
  assert.equal(at('2026-11-01', '09:00', 'America/New_York'), '2026-11-01T14:00:00.000Z');
  assert.equal(at('2026-05-05', '00:15', 'Asia/Karachi'), '2026-05-04T19:15:00.000Z');
});

test('a booking is confirmed by email, without private details, and can be cancelled from it', async () => {
  const booked = await book();
  const [message, ...rest] = await app.deliver();
  assert.equal(rest.length, 0);
  assert.deepEqual([message.to, message.fromName], ['person@mail.test', 'Harbour Street Clinic']);
  for (const part of [message.subject, message.text, message.html]) assert.doesNotMatch(part, /PRIVATE-REASON|Mail Person|health check/i);
  assert.match(message.text, /Dr\. Samuel Okafor/);
  assert.match(message.text, /https:\/\/clinic\.test\/appointment#/);
  assert.equal((await app.deliver()).length, 0, 'sent once');
  const stored = await app.db.get(`SELECT * FROM messages WHERE status = 'sent'`);
  assert.equal(stored.content, null);
  assert.doesNotMatch(JSON.stringify(stored), /person@mail/);

  const visitor = app.client();
  const token = tokenIn(message);
  const seen = await visitor.post('/api/manage', { token });
  assert.equal(seen.body.can_cancel, true);
  assert.doesNotMatch(JSON.stringify(seen.body), /PRIVATE-REASON|Mail Person|health/i);
  const tampered = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
  for (const bad of ['nonsense', 'a.b.c', tampered]) assert.equal((await visitor.post('/api/manage/cancel', { token: bad })).status, 404);
  assert.equal((await visitor.post('/api/manage/cancel', { token })).status, 200);
  assert.equal((await visitor.post('/api/manage/cancel', { token })).status, 200, 'a second click is harmless');
  assert.equal((await visitor.post('/api/manage', { token })).body.status, 'cancelled');
  assert.equal((await app.deliver()).length, 0, 'no email about something they did themselves');
  const log = (await owner.get(`/api/admin/audit?patient=${booked.patient_id}`)).body.entries;
  assert.equal(log[0].actor_name, 'Patient, by email link');
  assert.equal((await book({ time: booked.start_time })).start_time, booked.start_time, 'the slot is free again');
  await app.deliver();
});

test('a clinic cancelling tells only people it had written to', async () => {
  const told = await book({ date: addDays(page.today, 4) });
  await app.deliver();
  await cancelByDesk(told);
  const [notice] = await app.deliver();
  assert.match(notice.subject, /cancelled/);
  const untold = await book({ date: addDays(page.today, 4) });
  await cancelByDesk(untold);
  assert.equal((await app.deliver()).length, 0, 'the waiting confirmation is dropped, and there is nothing to retract');
});

test('reminders go out once, at the right time, to those who want them', async () => {
  const date = addDays(page.today, 6);
  const [wants, stops, cancels] = [await book({ date }), await book({ date, full_name: 'No Thanks', email: 'no@mail.test' }), await book({ date, full_name: 'Gone', email: 'gone@mail.test' })];
  const confirmations = await app.deliver();
  const stopToken = tokenIn(confirmations.find((m) => m.to === 'no@mail.test'));
  assert.equal((await app.client().post('/api/manage/stop-reminders', { token: stopToken })).status, 200);
  await cancelByDesk(cancels);
  await app.deliver();
  const run = (at) => queueReminders(app.db, app.notify, { createStore, clinics: clinicsWithReminders }, at);
  const starts = instantAt(date, wants.start_time, 'America/New_York').getTime();
  const hour = 3_600_000;
  await run(new Date(starts - 25 * hour));
  assert.equal((await app.deliver()).length, 0, 'too early');
  await run(new Date(starts - 23 * hour));
  await run(new Date(starts - 22 * hour));
  assert.deepEqual((await app.deliver()).map((m) => [m.to, m.subject.startsWith('Reminder')]), [['person@mail.test', true]]);
  assert.ok(stops);

  // Booked inside the reminder window: the confirmation already told them.
  const late = await book({ date: addDays(page.today, 7), full_name: 'Late', email: 'late@mail.test' });
  await app.deliver();
  await app.db.run('UPDATE appointments SET created_at = :t WHERE id = :id', { t: new Date(instantAt(late.appt_date, late.start_time, 'America/New_York').getTime() - 5 * hour).toISOString(), id: late.id });
  await run(new Date(instantAt(late.appt_date, late.start_time, 'America/New_York').getTime() - 4 * hour));
  assert.equal((await app.deliver()).filter((m) => m.to === 'late@mail.test').length, 0);

  // Switched off for the clinic.
  const other = await book({ date: addDays(page.today, 8), full_name: 'Other', email: 'other@mail.test' });
  await app.deliver();
  const settings = { email: 'desk@harbour.test', email_confirmations: true, email_reminders: false, reminder_hours: 24 };
  assert.equal((await owner.put('/api/admin/email', settings)).status, 200);
  assert.equal(await run(new Date(instantAt(other.appt_date, other.start_time, 'America/New_York').getTime() - 23 * hour)), 0);
  assert.equal((await owner.put('/api/admin/email', { ...settings, reminder_hours: 5 })).status, 400);
  assert.equal((await desk.get('/api/admin/email')).status, 403);
});

test('a mail server outage delays messages; a refused address does not retry', async () => {
  const at = addDays(page.today, 9);
  app.mailer.fail = Object.assign(new Error('connect refused to person@mail.test'), { code: 'ECONNECTION' });
  await book({ date: at });
  assert.equal((await app.deliver()).length, 0);
  const row = () => app.db.get('SELECT * FROM messages ORDER BY created_at DESC LIMIT 1');
  assert.deepEqual([(await row()).status, (await row()).attempts, (await row()).last_error], ['queued', 1, 'ECONNECTION']);
  app.mailer.fail = null;
  assert.equal((await app.deliver()).length, 0, 'waits before trying again');
  await app.db.run(`UPDATE messages SET next_attempt_at = :t WHERE status = 'queued'`, { t: new Date().toISOString() });
  assert.equal((await app.deliver()).length, 1);

  app.mailer.fail = Object.assign(new Error('no such user'), { code: 'EENVELOPE', responseCode: 550 });
  await book({ date: at, full_name: 'Typo', email: 'typo@mail.test' });
  await app.deliver();
  app.mailer.fail = null;
  assert.deepEqual([(await row()).status, (await row()).content], ['failed', null]);
  const shown = (await owner.get('/api/admin/email')).body.messages[0];
  assert.deepEqual([shown.status, shown.recipient, shown.last_error], ['failed', 'typo@mail.test', 'EENVELOPE, server said 550']);
});

test('forgotten passwords: same answer for everyone, one short-lived link, no flooding', async () => {
  const ask = async (email) => { const r = await app.client().post('/api/auth/forgot', { email }); await new Promise((d) => setTimeout(d, 60)); return [r.status, JSON.stringify(r.body)]; };
  const unknown = await ask('nobody@nowhere.test');
  assert.equal((await app.deliver()).length, 0);
  assert.deepEqual(await ask('fischer@demo.clinic'), unknown);
  await ask('fischer@demo.clinic');
  const sent = await app.deliver();
  assert.deepEqual(sent.map((m) => m.to), ['fischer@demo.clinic'], 'asking twice sends one');
  const { expires_at } = await app.db.get('SELECT expires_at FROM user_links');
  assert.ok(Date.parse(expires_at) - Date.now() <= 3_600_000);
  assert.equal((await app.client().post('/api/auth/link', { token: tokenIn(sent[0]), password: PASSWORD })).status, 200);
});

test('a new clinic emails nobody else until its owner confirms their address', async () => {
  const boss = app.client();
  const signup = await boss.post('/api/auth/signup', { clinic_name: 'BUY-PILLS http://spam.test', slug: 'fresh', timezone: 'UTC', currency: 'USD', full_name: 'Fresh Owner', email: 'boss@fresh.test', password: PASSWORD });
  assert.deepEqual([signup.body.mail_on, signup.body.user.email_verified], [true, false]);
  const [verify] = await app.deliver();
  assert.equal(verify.to, 'boss@fresh.test');
  assert.doesNotMatch(verify.text + verify.html + verify.subject + verify.fromName, /BUY-PILLS|Fresh Owner/, 'nothing typed at sign-up is passed on');
  const invite = (n) => boss.post('/api/admin/staff', { full_name: `Helper ${n}`, email: `helper${n}@fresh.test`, role: 'receptionist' });
  assert.equal((await invite(1)).body.emailed, false);
  assert.equal((await boss.post('/api/admin/email/test')).status, 409);
  assert.equal((await app.deliver()).length, 0);
  assert.equal((await app.client().post('/api/auth/verify-email', { token: tokenIn(verify) })).status, 200);
  const invited = await invite(2);
  assert.equal(invited.body.emailed, true);
  const [invitation] = await app.deliver();
  assert.equal(invitation.to, 'helper2@fresh.test');
  assert.equal(tokenIn(invitation), invited.body.link.token);

  // A new address has to be confirmed again, and the old link no longer does it.
  const { user } = (await boss.get('/api/auth/me')).body;
  assert.equal((await boss.put(`/api/admin/staff/${user.id}`, { full_name: user.full_name, email: 'boss2@fresh.test', role: 'owner' })).status, 200);
  assert.equal((await boss.get('/api/auth/me')).body.user.email_verified, false);
  assert.equal((await app.client().post('/api/auth/verify-email', { token: tokenIn(verify) })).status, 410);
  assert.equal((await boss.post('/api/auth/verify-email/resend')).status, 200);
  assert.equal((await boss.post('/api/auth/verify-email/resend')).status, 409);
  assert.deepEqual((await app.deliver()).map((m) => m.to), ['boss2@fresh.test']);
});

test('demo addresses are never written to through a real mail server', async () => {
  const real = await startApp({ mailMode: 'smtp' });
  const demoOwner = await real.owner();
  assert.equal((await demoOwner.get('/api/admin/email')).body.mode, 'off');
  assert.equal((await demoOwner.post('/api/admin/staff', { full_name: 'New Desk', email: 'new@demo.clinic', role: 'receptionist' })).body.emailed, false);
  await real.client().post('/api/auth/forgot', { email: 'okafor@demo.clinic' });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal((await real.db.get('SELECT COUNT(*) AS n FROM messages')).n, 0);
  await real.close();
});

test('messages go out over SMTP with safe headers', async () => {
  let received = '';
  const server = createServer((socket) => {
    let data = false;
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      const text = chunk.toString();
      received += text;
      if (data) { if (received.endsWith('\r\n.\r\n')) { data = false; socket.write('250 ok\r\n'); } return; }
      for (const line of text.split('\r\n').filter(Boolean)) {
        if (line === 'DATA') { data = true; socket.write('354 go\r\n'); } else if (line === 'QUIT') socket.end('221 bye\r\n'); else socket.write('250 ok\r\n');
      }
    });
    socket.on('error', () => {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const mailer = createMailer({ mode: 'smtp', url: `smtp://127.0.0.1:${server.address().port}`, from: 'noreply@clinic.test', appUrl: 'https://clinic.test' });
  await mailer.send({ id: 'abc', to: 'person@mail.test', fromName: 'Clinic\r\nBcc: victim@x.test', replyTo: 'desk@clinic.test', subject: 'Hello\r\nX-Evil: 1', text: 'Hi', html: '<p>Hi</p>' });
  mailer.close();
  server.close();
  assert.match(received, /RCPT TO:<person@mail\.test>/);
  assert.doesNotMatch(received, /RCPT TO:<victim/);
  assert.doesNotMatch(received, /^(Bcc|X-Evil):/m);
  assert.match(received, /^Reply-To: desk@clinic\.test/m);
  assert.match(received, /^Message-ID: <abc@clinic\.test>/m);
});
