import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './helpers.js';

let app;
before(async () => { app = await startApp(); });
after(() => app.close());

const PASSWORD = 'a long enough one';
const HOURS = { work_start: '08:00', work_end: '18:00', work_days: [0, 1, 2, 3, 4, 5, 6] };
const form = (n, extra) => ({
  clinic_name: `Clinic ${n}`, slug: `clinic-${n}`, timezone: 'Asia/Karachi', currency: 'PKR', country_code: '+92',
  full_name: `Owner ${n}`, email: `owner${n}@new.test`, password: PASSWORD, ...extra,
});
async function newClinic(n, extra) {
  const c = app.client();
  const res = await c.post('/api/auth/signup', form(n, extra));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return Object.assign(c, { session: res.body });
}
const doctorForm = (n, extra) => ({ full_name: `Doctor ${n}`, email: `doctor${n}@new.test`, role: 'doctor', specialty: 'Dentistry', ...HOURS, ...extra });

test('a new clinic goes from sign-up to a paid visit with one practising owner', async () => {
  const owner = await newClinic(1, { practises: true, specialty: 'Dentistry' });
  assert.ok(owner.session.permissions.includes('clinical:write'));
  assert.equal((await owner.get('/api/patients')).body.total, 0, 'starts empty, not with demo data');
  const { doctors } = (await owner.get('/api/directory')).body;
  assert.equal(doctors.length, 1);
  assert.equal((await owner.post('/api/admin/services', { name: 'Check-up', duration_min: 20, price_cents: 250000 })).status, 201);
  const service = (await owner.get('/api/directory')).body.services[0];
  const walkIn = await owner.post('/api/appointments/walk-in', { new_patient: { full_name: 'First Patient', phone: '0300 1234567' }, doctor_id: doctors[0].id, service_id: service.id });
  assert.deepEqual([walkIn.status, walkIn.body.token], [201, 1]);
  const draft = (await owner.get(`/api/reminders/draft?appointment=${walkIn.body.id}`)).body;
  assert.equal(draft.whatsapp_number, '923001234567', 'the code given at sign-up makes local numbers work');
  const { visit_id } = (await owner.post(`/api/appointments/${walkIn.body.id}/status`, { status: 'in_consultation' })).body;
  assert.equal((await owner.put(`/api/visits/${visit_id}`, { notes: 'Fine.' })).status, 200);
  const invoice = (await owner.post('/api/billing/invoices', { visit_id, items: [{ description: 'Check-up', quantity: 1, unit_price_cents: 250000 }] })).body;
  assert.equal(invoice.number, 1);
  // Money is on the books in PKR now, so the currency is fixed; other details are not.
  const clinic = { name: 'Clinic One', timezone: 'Asia/Karachi', phone: '021 555', address: '' };
  assert.equal((await owner.put('/api/admin/clinic', { ...clinic, currency: 'USD' })).status, 409);
  assert.equal((await owner.put('/api/admin/clinic', { ...clinic, currency: 'PKR' })).status, 200);
  assert.equal((await owner.get('/api/auth/me')).body.clinic.name, 'Clinic One');
});

test('a clinic elsewhere signs up with its own currency, and no code is assumed', async () => {
  const owner = await newClinic(20, { timezone: 'Europe/London', currency: 'GBP', country_code: '' });
  assert.equal((await owner.get('/api/admin/reminders')).body.country_code, null);
  assert.equal(owner.session.clinic.currency, 'GBP');
  assert.ok((await app.client().post('/api/auth/signup', form(21, { country_code: 'PK' }))).body.error.fields.country_code);
});

test('sign-up refuses taken addresses and emails, weak passwords and odd input', async () => {
  await newClinic(2);
  const post = (extra) => app.client().post('/api/auth/signup', form(3, extra));
  assert.ok((await post({ slug: 'clinic-2' })).body.error.fields.slug);
  assert.ok((await post({ email: 'OWNER2@new.test' })).body.error.fields.email);
  assert.ok((await post({ password: 'short' })).body.error.fields.password);
  assert.ok((await post({ slug: 'no spaces!' })).body.error.fields.slug);
  assert.ok((await post({ timezone: 'Mars/Olympus' })).body.error.fields.timezone);
  assert.ok((await post({ currency: 'KWD' })).body.error.fields.currency, 'three decimals cannot be stored exactly');
  assert.equal((await app.db.get(`SELECT COUNT(*) AS n FROM clinics WHERE slug = 'clinic-3'`)).n, 0);
  const closed = await startApp({ signupsOpen: false });
  assert.equal((await closed.client().post('/api/auth/signup', form(3))).status, 403);
  await closed.close();
});

test('the front page greets visitors where clinics can register, and nobody else', async (t) => {
  const page = await app.client().get('/');
  assert.equal(page.status, 200);
  assert.match(page.body, /href="\/signup">Start free trial/);
  assert.match(page.body, /<link rel="canonical" href="https:\/\/clinic\.test\/">/);
  assert.doesNotMatch(page.body, /{{|demo clinic/i, 'nothing is left unfilled, and no demo is offered without one');
  assert.equal((await fetch(`${app.origin}/social.png`)).headers.get('content-type'), 'image/png');

  const desk = await app.desk();
  const signedIn = await fetch(app.origin, { headers: { cookie: desk.cookie() }, redirect: 'manual' });
  assert.equal(signedIn.status, 302);
  assert.equal(signedIn.headers.get('location'), '/today');
  assert.match(signedIn.headers.get('cache-control'), /private/, 'a shared cache must not hand this answer to a visitor');

  const closed = await startApp({ signupsOpen: false });
  t.after(() => closed.close());
  assert.match((await closed.client().get('/')).body, /<div id="app"/, 'the app itself, which asks to sign in');
  const linked = await startApp({ config: { demoUrl: 'https://demo.test/?a=1&b="2"' } });
  t.after(() => linked.close());
  assert.match((await linked.client().get('/')).body, /href="https:\/\/demo\.test\/\?a=1&amp;b=&quot;2&quot;">Try the demo clinic/);
});

test('an invitation works once, and a reset signs out old sessions', async () => {
  const owner = await newClinic(4);
  const { user, link } = (await owner.post('/api/admin/staff', doctorForm(4))).body;
  assert.equal(user.activated_at, null);
  assert.ok(!('password_hash' in user));
  const stored = JSON.stringify(await app.db.all('SELECT * FROM user_links'));
  assert.ok(!stored.includes(link.token), 'only a hash is stored');

  const doctor = app.client();
  assert.deepEqual((await doctor.post('/api/auth/link/check', { token: link.token })).body, { full_name: 'Doctor 4', email: 'doctor4@new.test', clinic_name: 'Clinic 4', joining: true });
  assert.equal((await doctor.post('/api/auth/link', { token: link.token, password: 'short' })).status, 400);
  assert.equal((await doctor.post('/api/auth/link', { token: link.token, password: PASSWORD })).status, 200);
  assert.equal((await doctor.get('/api/appointments')).status, 200);
  assert.equal((await app.client().post('/api/auth/link', { token: link.token, password: PASSWORD })).status, 410);

  const first = (await owner.post(`/api/admin/staff/${user.id}/link`)).body;
  const second = (await owner.post(`/api/admin/staff/${user.id}/link`)).body;
  assert.equal((await app.client().post('/api/auth/link/check', { token: first.token })).status, 410, 'a newer link replaces it');
  assert.equal((await app.client().post('/api/auth/link', { token: second.token, password: 'another good one' })).status, 200);
  assert.equal((await doctor.get('/api/appointments')).status, 401);

  const expiring = (await owner.post(`/api/admin/staff/${user.id}/link`)).body;
  await app.db.run('UPDATE user_links SET expires_at = :t', { t: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await app.client().post('/api/auth/link/check', { token: expiring.token })).status, 410);
});

test('changing your own password needs the current one and ends other sessions', async () => {
  const here = await newClinic(5);
  const elsewhere = await app.login('owner5@new.test', PASSWORD);
  assert.ok((await here.post('/api/auth/password', { current: 'wrong', password: 'brand new secret' })).body.error.fields.current);
  assert.equal((await here.post('/api/auth/password', { current: PASSWORD, password: 'brand new secret' })).status, 200);
  assert.equal((await here.get('/api/auth/me')).status, 200);
  assert.equal((await elsewhere.get('/api/auth/me')).status, 401);
});

test('deactivating protects booked patients, the last owner and yourself', async () => {
  const owner = await app.owner();
  const { staff } = (await owner.get('/api/admin/staff')).body;
  const raza = staff.find((s) => s.email.startsWith('raza'));
  const path = `/api/admin/staff/${raza.id}`;
  const self = staff.find((s) => s.role === 'owner');
  assert.match((await owner.post(`${path}/active`, { active: false })).body.error.message, /still has \d+ open appointments/);
  assert.equal((await owner.put(path, { full_name: raza.full_name, email: raza.email, role: 'receptionist' })).status, 409);
  assert.equal((await owner.post(`/api/admin/staff/${self.id}/active`, { active: false })).status, 409);
  assert.equal((await owner.put(`/api/admin/staff/${self.id}`, { full_name: self.full_name, email: self.email, role: 'receptionist' })).status, 409);

  // Clear the day, then the doctor can go, and their past work still counts.
  const doctor = await app.doctor();
  const before = (await owner.get('/api/analytics')).body;
  await app.db.run(`UPDATE appointments SET status = 'cancelled' WHERE doctor_id = :id AND status IN ('scheduled', 'checked_in', 'in_consultation')`, { id: raza.id });
  assert.equal((await owner.post(`${path}/active`, { active: false })).status, 200);
  assert.equal((await doctor.get('/api/patients')).status, 401);
  assert.equal((await app.client().post('/api/auth/login', { email: raza.email, password: 'demo1234' })).status, 401);
  assert.equal((await owner.post(`${path}/link`)).status, 409);
  assert.ok(!(await owner.get('/api/directory')).body.doctors.some((d) => d.id === raza.id));
  const after = (await owner.get('/api/analytics')).body;
  assert.equal(after.doctors.find((d) => d.id === raza.id).collected_cents, before.doctors.find((d) => d.id === raza.id).collected_cents);
  assert.equal((await owner.post(`${path}/active`, { active: true })).status, 200);
});

test('only owners administer, and only their own clinic', async () => {
  const outsider = await newClinic(6);
  const { staff } = (await (await app.owner()).get('/api/admin/staff')).body;
  const { services } = (await (await app.owner()).get('/api/admin/services')).body;
  for (const who of [await app.desk(), await app.dentist()]) {
    assert.equal((await who.get('/api/admin/staff')).status, 403);
    assert.equal((await who.post('/api/admin/staff', doctorForm(6))).status, 403);
    assert.equal((await who.put('/api/admin/clinic', {})).status, 403);
  }
  const service = { name: 'Hacked', duration_min: 15, price_cents: 1 };
  const results = await Promise.all([
    outsider.put(`/api/admin/staff/${staff[0].id}`, doctorForm(6)), outsider.post(`/api/admin/staff/${staff[0].id}/link`),
    outsider.post(`/api/admin/staff/${staff[0].id}/active`, { active: false }), outsider.put(`/api/admin/services/${services[0].id}`, service),
    outsider.post(`/api/admin/services/${services[0].id}/active`, { active: false }), outsider.post('/api/admin/services', { ...service, doctor_id: staff[0].id }),
  ]);
  for (const [i, r] of results.entries()) assert.equal(r.status, 404, `attempt ${i}`);
  assert.equal((await outsider.get('/api/admin/staff')).body.staff.length, 1);
});

test('a retired service leaves the menus but keeps its history', async () => {
  const owner = await app.owner();
  const service = (await owner.get('/api/admin/services')).body.services.find((s) => s.name === 'Dental check-up and clean');
  assert.equal((await owner.post(`/api/admin/services/${service.id}/active`, { active: false })).status, 200);
  assert.ok(!(await owner.get('/api/directory')).body.services.some((s) => s.id === service.id));
  assert.ok(!(await app.client().get('/api/public/gulberg-family')).body.services.some((s) => s.id === service.id));
  assert.ok((await owner.get('/api/appointments')).body.appointments.some((a) => a.service_name === service.name));
  const bad = doctorForm(7, { work_start: '18:00', work_end: '09:00', work_days: [] });
  const { fields } = (await owner.post('/api/admin/staff', bad)).body.error;
  assert.ok(fields.work_end && fields.work_days);
});
