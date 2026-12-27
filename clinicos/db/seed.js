import { hashPassword } from '../server/lib/passwords.js';
import { addDays, clinicNow, toMinutes, toTime } from '../server/lib/time.js';
import { createClinic, findDemoClinic } from './directory.js';
import { createStore } from './tenant.js';

export const DEMO_PASSWORD = 'demo1234';
export const DEMO_SLUG = 'gulberg-family';

const STAFF = {
  owner: { role: 'owner', full_name: 'Nadia Rahman', email: 'owner@demo.clinic' },
  gp: { role: 'doctor', full_name: 'Dr. Ahmed Raza', email: 'raza@demo.clinic', specialty: 'General practice', credentials: 'MBBS, FCPS. Reg. no. DEMO-48213', work_start: '08:00', work_end: '18:00', work_days: '0,1,2,3,4,5,6' },
  dentist: { role: 'doctor', full_name: 'Dr. Sana Malik', email: 'malik@demo.clinic', specialty: 'Dentistry', credentials: 'BDS, FCPS. Reg. no. DEMO-20377', work_start: '08:00', work_end: '18:00', work_days: '0,1,2,3,4,5,6' },
  desk: { role: 'receptionist', full_name: 'Ayesha Khan', email: 'reception@demo.clinic' },
};
export const demoAccounts = () => Object.values(STAFF).map(({ role, full_name, email }) => ({ role, full_name, email }));

const SERVICES = {
  consult: { name: 'General consultation', duration_min: 15, price_cents: 200000, doctor: 'gp' },
  followUp: { name: 'Follow-up visit', duration_min: 15, price_cents: 100000 },
  health: { name: 'Annual health check', duration_min: 30, price_cents: 500000, doctor: 'gp' },
  dental: { name: 'Dental check-up and clean', duration_min: 30, price_cents: 350000, doctor: 'dentist' },
  filling: { name: 'Composite filling', duration_min: 45, price_cents: 600000, doctor: 'dentist' },
  extraction: { name: 'Tooth extraction', duration_min: 45, price_cents: 500000, doctor: 'dentist', bookable: 0 },
};
// Made-up people. No network uses 0399, so a reminder sent from the demo reaches nobody.
// name, phone, dob, sex, blood group, address, allergies, flags
const PATIENTS = [
  ['Amna Javed', '0399 5552231', '1988-03-14', 'female', 'O+', '18 Canal View, Lahore', ['Penicillin'], []],
  ['Bashir Ahmed', '0399 5554478', '1959-11-02', 'male', 'A+', '4 Model Town, Lahore', ['Aspirin'], ['Hypertension', 'On warfarin']],
  ['Hira Aslam', '0399 5551190', '1996-07-25', 'female', 'B+', '72 Garden Town, Lahore', [], []],
  ['Imran Butt', '0399 5558823', '1979-01-30', 'male', 'O-', '9 Johar Town, Lahore', [], ['Type 2 diabetes']],
  ['Fatima Noor', '0399 5553317', '1991-09-08', 'female', 'AB+', '31 Faisal Town, Lahore', ['Latex'], ['Pregnant, 2nd trimester']],
  ['Farhan Siddiqui', '0399 5557702', '1984-05-19', 'male', 'B+', '15 Iqbal Town, Lahore', [], []],
  ['Zubaida Begum', '0399 5555564', '1947-12-11', 'female', 'A-', '2 Shadman, Lahore', ['Sulfa drugs', 'Codeine'], ['Fall risk', 'Hard of hearing']],
  ['Hamza Tariq', '0399 5559135', '2016-04-03', 'male', 'O+', '56 Wapda Town, Lahore', ['Peanuts'], ['Minor: guardian Tariq Mehmood']],
  ['Iqra Shahid', '0399 5556641', '2001-08-17', 'female', null, '88 Valencia, Lahore', [], ['Asthma']],
  ['Usman Ghani', '0399 5552098', '1993-02-21', 'male', 'A+', '7 Township, Lahore', [], []],
  ['Kausar Parveen', '0399 5554410', '1972-06-06', 'female', 'AB-', '40 Samanabad, Lahore', ['Ibuprofen'], []],
  ['Bilal Hussain', '0399 5553859', '1986-10-28', 'male', 'O+', '23 Gulshan-e-Ravi, Lahore', [], ['Dental anxiety']],
  ['Mahnoor Sheikh', '0399 5557276', '1999-12-05', 'female', 'B-', '61 Cavalry Ground, Lahore', [], []],
  ['Nadeem Akhtar', '0399 5555023', '1968-03-29', 'male', 'A+', '12 Muslim Town, Lahore', ['Local anaesthetic (articaine)'], ['Pacemaker']],
  ['Rabia Yousaf', '0399 5558167', '1990-11-13', 'female', null, '5 Askari, Lahore', [], []],
];
// name, code, category, quantity, unit, reorder level, unit cost, days until expiry. Two are low, one expires soon.
const INVENTORY = [
  ['Nitrile gloves, medium', 'GLV-M', 'Protective wear', 34, 'box', 10, 180000, 720],
  ['Surgical masks, type IIR', 'MSK-2R', 'Protective wear', 4, 'box', 8, 60000, 540],
  ['Syringes, 5 ml', 'SYR-05', 'Injection', 260, 'piece', 100, 2500, 900],
  ['Hypodermic needles, 25G', 'NDL-25', 'Injection', 180, 'piece', 100, 1200, 860],
  ['Lidocaine 2% cartridges', 'ANA-LID', 'Anaesthesia', 45, 'cartridge', 20, 12000, 21],
  ['Composite resin, shade A2', 'RES-A2', 'Dental materials', 2, 'syringe', 3, 550000, 300],
  ['Dental bibs', 'BIB-01', 'Dental materials', 320, 'piece', 100, 1000, null],
  ['Sterile gauze, 10 x 10 cm', 'GAU-10', 'Dressings', 48, 'pack', 15, 18000, 1100],
  ['Alcohol swabs', 'SWB-70', 'Cleaning', 22, 'box', 6, 35000, 640],
  ['Surface disinfectant, 5 L', 'DIS-5L', 'Cleaning', 5, 'bottle', 2, 320000, 410],
];
const rx = (drug, dose, frequency, duration, instructions = null) => ({ drug, dose, frequency, duration, instructions });
const CASES = {
  sinusitis: { service: 'consult', reason: 'Blocked nose and facial pressure', diagnosis: 'Acute viral sinusitis', notes: 'Six days of congestion with frontal pressure. Afebrile. No purulent discharge, no orbital signs.\nAdvised saline rinses and fluids. Return if fever develops or symptoms pass 10 days.', prescriptions: [rx('Mometasone nasal spray', '50 mcg', 'Once daily', '14 days', 'Two sprays in each nostril')] },
  bp: { service: 'followUp', reason: 'Blood pressure review', diagnosis: 'Essential hypertension, improving', notes: 'Home readings average 136/84, down from 152/92. No dizziness or ankle swelling.\nContinue current dose. Repeat renal panel in 3 months.', prescriptions: [rx('Amlodipine', '5 mg', 'Once daily', '90 days', 'Take at the same time each morning')], followUp: 90 },
  diabetes: { service: 'followUp', reason: 'Diabetes review', diagnosis: 'Type 2 diabetes mellitus', notes: 'HbA1c 7.4%, previously 8.1%. Foot exam normal, sensation intact.\nDiscussed evening snacking. Retinal screening is due.', prescriptions: [rx('Metformin', '1000 mg', 'Twice daily', '90 days', 'Take with food')], followUp: 90 },
  bpNew: { service: 'consult', reason: 'Headaches, high reading at pharmacy', diagnosis: 'Essential hypertension, new diagnosis', notes: '158/96 and 154/94 seated, ten minutes apart. Fundi normal, ECG normal.\nStarted treatment. Home readings twice a day for two weeks, reduce salt.', prescriptions: [rx('Amlodipine', '2.5 mg', 'Once daily', '30 days')], followUp: 30 },
  bpRaise: { service: 'followUp', reason: 'Blood pressure review', diagnosis: 'Essential hypertension, not yet controlled', notes: 'Home readings average 152/92. Taking tablets daily, no side effects.\nDose increased to 5 mg.', prescriptions: [rx('Amlodipine', '5 mg', 'Once daily', '30 days')], followUp: 30 },
  diabetesNew: { service: 'consult', reason: 'Tired and thirsty', diagnosis: 'Type 2 diabetes mellitus, new diagnosis', notes: 'HbA1c 8.1%, fasting glucose 9.4 mmol/L. No ketones. BMI 29.\nStarted metformin, referred for diabetes education and eye screening.', prescriptions: [rx('Metformin', '500 mg', 'Twice daily', '90 days', 'Take with food')], followUp: 90 },
  back: { service: 'consult', reason: 'Lower back pain after lifting', diagnosis: 'Mechanical lower back pain', notes: 'Three days of right-sided lumbar pain, no radiation. Straight leg raise negative, no red flags.\nStay active, heat packs, physio exercises given.', prescriptions: [rx('Paracetamol', '1 g', 'Every 6 hours if needed', '5 days', 'No more than 4 g in 24 hours')] },
  asthma: { service: 'consult', reason: 'Wheeze with exercise', diagnosis: 'Exercise-induced asthma', notes: 'Peak flow 410 L/min, 88% of predicted. Chest clear at rest.\nInhaler technique checked and corrected.', prescriptions: [rx('Salbutamol inhaler', '100 mcg', 'If needed', '60 days', 'Two puffs, 15 minutes before exercise')], followUp: 30 },
  health: { service: 'health', reason: 'Annual health check', diagnosis: 'Routine examination, no concerns', notes: 'BP 122/78, BMI 24.1, heart sounds normal. Bloods taken: full blood count, lipids, glucose.\nResults by phone within a week.', prescriptions: [] },
  clean: { service: 'dental', reason: 'Six-month check-up', diagnosis: 'Mild gingivitis', notes: 'Generalised light plaque, calculus on lower anteriors removed. No new caries on bitewings.\nShowed interdental brush technique.', prescriptions: [rx('Chlorhexidine mouthwash', '0.2%, 10 ml', 'Twice daily', '7 days', 'Rinse your mouth, do not swallow')], followUp: 180 },
  filling: { service: 'filling', reason: 'Sensitivity to cold, upper left', diagnosis: 'Caries, tooth 26 (occlusal)', notes: 'Caries into dentine on 26. Lidocaine infiltration, composite A2 placed under rubber dam. Occlusion checked.\nMay be sensitive for a few days.', prescriptions: [] },
  extraction: { service: 'extraction', reason: 'Broken molar, painful', diagnosis: 'Unrestorable fracture, tooth 47', notes: 'Consent obtained. Simple extraction of 47, socket intact, haemostasis achieved with pressure.\nWritten aftercare given: no smoking or straws for 48 hours.', prescriptions: [rx('Paracetamol', '1 g', 'Every 6 hours', '3 days')], followUp: 7 },
};
// Days ago, patient index, case. Everything from the last 13 days feeds the revenue chart.
const HISTORY = [
  [184, 0, 'clean'], [152, 6, 'health'], [121, 1, 'bpNew'], [98, 3, 'diabetesNew'], [90, 11, 'clean'], [74, 8, 'asthma'], [61, 10, 'back'],
  [45, 13, 'health'], [38, 5, 'filling'], [30, 1, 'bpRaise'], [27, 2, 'sinusitis'], [21, 14, 'clean'], [18, 7, 'sinusitis'],
  [13, 3, 'diabetes'], [13, 9, 'filling'], [12, 12, 'health'], [11, 4, 'clean'], [11, 6, 'bp'], [10, 10, 'filling'], [9, 0, 'sinusitis'],
  [9, 13, 'back'], [8, 11, 'extraction'], [7, 2, 'health'], [7, 14, 'filling'], [6, 5, 'sinusitis'], [5, 8, 'asthma'], [5, 12, 'clean'],
  [4, 7, 'clean'], [4, 9, 'health'], [3, 1, 'back'], [3, 0, 'filling'], [2, 10, 'clean'], [2, 13, 'bp'], [1, 6, 'health'], [1, 11, 'filling'],
];
const doctorFor = (serviceKey) => SERVICES[serviceKey].doctor ?? 'gp';

async function createBase(db, timezone) {
  const clinicId = await createClinic(db, {
    slug: DEMO_SLUG, name: 'Gulberg Family Clinic', phone: '0399 5551000', address: '12 Main Boulevard, Gulberg, Lahore', timezone, is_demo: 1, plan: 'pro', currency: 'PKR', country_code: '92',
    footer_note: 'Thank you for visiting. Please bring this document to your next appointment.',
  });
  const store = createStore(db, clinicId);
  const password_hash = await hashPassword(DEMO_PASSWORD);
  const staff = {};
  for (const [key, person] of Object.entries(STAFF)) staff[key] = await store.staff.createUser({ ...person, password_hash, email_verified_at: new Date().toISOString() });
  for (const [i, { doctor, ...service }] of Object.values(SERVICES).entries()) {
    await store.staff.createService({ ...service, doctor_id: doctor ? staff[doctor] : null, sort_order: i });
  }
  for (const [full_name, phone, dob, sex, blood_group, address, allergies, flags] of PATIENTS) {
    const email = `${full_name.toLowerCase().replace(' ', '.')}@example.com`;
    await store.patients.create({ full_name, phone, email, dob, sex, blood_group, address, allergies, flags });
  }
  return store;
}

/** Looks the demo records up again, so a later start can add a new day to them. */
async function loadRefs(store) {
  const users = Object.fromEntries((await store.staff.doctors()).map((d) => [d.full_name, d.id]));
  const services = await store.staff.services();
  const { rows } = await store.patients.search({ limit: 100 });
  const byMrn = rows.sort((a, b) => a.mrn - b.mrn);
  return {
    doctor: (key) => users[STAFF[key].full_name],
    service: (key) => services.find((s) => s.name === SERVICES[key].name),
    patient: (index) => byMrn[index].id,
  };
}

async function addVisit(store, refs, deskId, { appointmentId = null, patient, doctorId, caseKey, date, at, paid, method = 'card' }) {
  const { service: serviceKey, reason, diagnosis, notes, prescriptions, followUp } = CASES[caseKey];
  const service = refs.service(serviceKey);
  const visitId = await store.visits.create({
    patient_id: refs.patient(patient), doctor_id: doctorId, appointment_id: appointmentId, service_id: service.id, visit_date: date, created_at: at,
  });
  await store.visits.save(visitId, { reason, diagnosis, notes, follow_up_on: followUp ? addDays(date, followUp) : null, prescriptions });
  if (paid === undefined) return;
  const total = service.price_cents;
  const amount = Math.round(total * paid);
  const invoiceId = await store.billing.create({
    number: await store.billing.nextNumber(), visit_id: visitId, patient_id: refs.patient(patient), issued_on: date,
    subtotal_cents: total, discount_cents: 0, total_cents: total, paid_cents: amount,
    status: amount === total ? 'paid' : amount ? 'partial' : 'pending', created_at: at,
  });
  await store.billing.replaceItems(invoiceId, [{ description: service.name, quantity: 1, unit_price_cents: total }]);
  if (amount) await store.billing.addPayment({ invoice_id: invoiceId, amount_cents: amount, method, paid_on: date, received_by: deskId, created_at: at });
}

async function seedHistory(store, refs, deskId, today) {
  const perDay = new Map();
  for (const [index, [daysAgo, patient, caseKey]] of HISTORY.entries()) {
    const date = addDays(today, -daysAgo);
    const slot = perDay.get(date) ?? 0;
    perDay.set(date, slot + 1);
    const { service: serviceKey, reason } = CASES[caseKey];
    const service = refs.service(serviceKey);
    const doctorId = refs.doctor(doctorFor(serviceKey));
    // A fixed instant on that day; only the differences between them are ever shown.
    const base = Date.parse(`${date}T14:00:00Z`) + slot * 3_600_000;
    const iso = (min) => new Date(base + min * 60_000).toISOString();
    const wait = 6 + (index * 7) % 19;
    const appointmentId = await store.appointments.create({
      patient_id: refs.patient(patient), doctor_id: doctorId, service_id: service.id, appt_date: date, start_time: toTime(9 * 60 + 15 + slot * 60),
      duration_min: service.duration_min, status: 'completed', source: index % 5 === 0 ? 'online' : 'staff', token: slot + 1, reason,
      checked_in_at: iso(0), consult_started_at: iso(wait), completed_at: iso(wait + service.duration_min), created_at: iso(-2880),
    });
    await addVisit(store, refs, deskId, {
      appointmentId, patient, doctorId, caseKey, date, at: iso(wait + service.duration_min),
      paid: index === 24 ? 0 : index === 21 ? 0.5 : 1, method: ['card', 'cash', 'card', 'transfer'][index % 4],
    });
  }
  // Two missed bookings, so past days have a no-show rate too.
  for (const [daysAgo, patient] of [[1, 4], [6, 3]]) {
    await store.appointments.create({
      patient_id: refs.patient(patient), doctor_id: refs.doctor('gp'), service_id: refs.service('consult').id, appt_date: addDays(today, -daysAgo),
      start_time: '15:30', duration_min: 15, status: 'no_show', source: 'online', token: null, reason: null,
    });
  }
}

async function seedInventory(store, deskId, today, now) {
  const at = (days) => new Date(now.getTime() - days * 864e5).toISOString();
  for (const [index, [name, sku, category, quantity, unit, reorder_level, unit_cost, expires]] of INVENTORY.entries()) {
    const id = await store.inventory.create({ name, sku, category, unit, reorder_level, unit_cost, expiry_date: expires === null ? null : addDays(today, expires) });
    const used = 1 + (index % 4);
    await store.inventory.move(id, { userId: deskId, type: 'restock', delta: quantity + used, note: 'Opening stock', at: at(20 - index) });
    await store.inventory.move(id, { userId: deskId, type: 'usage', delta: -used, note: 'Used in clinic', at: at(4 - index / 10) });
  }
}

/** Ten appointments around the present moment, one group per queue status. */
async function seedToday(store, refs, deskId, clinicTime, now) {
  // Slot times stay inside opening hours even when the app is first started at night.
  const anchor = Math.min(Math.max(Math.floor(toMinutes(clinicTime.time) / 15) * 15, 10 * 60 + 30), 16 * 60 + 45);
  const ago = (min) => new Date(now.getTime() - min * 60_000).toISOString();
  // patient, doctor, service, slot offset, status, minutes ago: [checked in, started, completed]
  const plan = [
    { p: 1, d: 'gp', s: 'followUp', at: -150, status: 'completed', t: [156, 145, 128], visit: 'bp', paid: 1, method: 'cash' },
    { p: 14, d: 'dentist', s: 'dental', at: -135, status: 'completed', t: [140, 131, 98], visit: 'clean', paid: 0.5, method: 'card' },
    { p: 2, d: 'gp', s: 'consult', at: -105, status: 'completed', t: [112, 90, 74], visit: 'sinusitis' },
    { p: 9, d: 'gp', s: 'consult', at: -90, status: 'no_show' },
    { p: 3, d: 'gp', s: 'followUp', at: -15, status: 'in_consultation', t: [27, 9], reason: 'Diabetes review' },
    { p: 6, d: 'gp', s: 'consult', at: -30, status: 'checked_in', t: [34], reason: 'Dizziness when standing' },
    { p: 11, d: 'dentist', s: 'filling', at: -15, status: 'checked_in', t: [18], reason: 'Lost filling, lower right' },
    { p: 7, d: 'dentist', s: 'dental', at: 30, status: 'checked_in', t: [5], reason: 'First check-up' },
    { p: 4, d: 'gp', s: 'consult', at: 15, status: 'scheduled', reason: 'Persistent heartburn', source: 'online' },
    { p: 12, d: 'dentist', s: 'dental', at: 60, status: 'scheduled', reason: 'Six-month check-up' },
  ];
  const tokens = plan.filter((a) => a.t).sort((a, b) => b.t[0] - a.t[0]);
  for (const a of plan) {
    const [checkedIn, started, completed] = a.t ?? [];
    const service = refs.service(a.s);
    const doctorId = refs.doctor(a.d);
    const reason = a.reason ?? (a.visit ? CASES[a.visit].reason : null);
    const appointmentId = await store.appointments.create({
      patient_id: refs.patient(a.p), doctor_id: doctorId, service_id: service.id, appt_date: clinicTime.date, start_time: toTime(anchor + a.at),
      duration_min: service.duration_min, status: a.status, source: a.source ?? 'staff', token: a.t ? tokens.indexOf(a) + 1 : null, reason,
      checked_in_at: checkedIn ? ago(checkedIn) : null, consult_started_at: started ? ago(started) : null, completed_at: completed ? ago(completed) : null,
    });
    if (a.visit) {
      await addVisit(store, refs, deskId, { appointmentId, patient: a.p, doctorId, caseKey: a.visit, date: clinicTime.date, at: ago(completed), paid: a.paid, method: a.method });
    } else if (a.status === 'in_consultation') {
      await store.visits.create({ patient_id: refs.patient(a.p), doctor_id: doctorId, appointment_id: appointmentId, service_id: service.id, visit_date: clinicTime.date, reason });
    }
  }
}

/**
 * Idempotent. The first start creates the clinic; a start on a later day gives
 * the demo clinic a fresh schedule if that day is still empty. Only the clinic
 * marked is_demo is ever touched.
 */
export function seedDemo(db, { timezone, now = new Date() }) {
  return db.tx(async () => {
    const existing = await findDemoClinic(db);
    if (existing && existing.slug !== DEMO_SLUG) return 'from an older version, left as it is. "npm run db:reset" builds the new one';
    const store = existing ? createStore(db, existing.id) : await createBase(db, timezone);
    const clinicTime = clinicNow(existing?.timezone ?? timezone, now);
    const refs = await loadRefs(store);
    const { id: deskId } = await db.get('SELECT id FROM users WHERE email = :email', { email: STAFF.desk.email });
    if (!existing) await seedHistory(store, refs, deskId, clinicTime.date);
    if (!(await store.inventory.list()).length) await seedInventory(store, deskId, clinicTime.date, now);
    if (existing && (await store.appointments.forDay(clinicTime.date)).length) return 'already seeded';
    await seedToday(store, refs, deskId, clinicTime, now);
    return existing ? `added a schedule for ${clinicTime.date}` : `created (${PATIENTS.length} patients, 10 appointments for ${clinicTime.date})`;
  });
}
