// For the server operator: turns a clinic's plan on, or extends it, once they have paid.
//   node scripts/activate-plan.js <clinicSlug> <plan>              one month
//   node scripts/activate-plan.js <clinicSlug> pro --months 12
//   node scripts/activate-plan.js <clinicSlug> pro --until 2027-06-30
//   node scripts/activate-plan.js <clinicSlug> trial               14 more days of trial
//   node scripts/activate-plan.js --list                           every clinic and its plan
// It works while the app is running, and the clinic has the change at once.
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createCipher } from '../db/cipher.js';
import { allSubscriptions, findClinicBySlug } from '../db/directory.js';
import { migrate } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { createStore } from '../db/tenant.js';
import { loadConfig } from '../server/config.js';
import { daysFrom, PLANS, standing, TRIAL_DAYS } from '../server/lib/plans.js';
import { clinicNow, instantAt } from '../server/lib/time.js';
import { changePlan, paidUntil } from '../server/services/plans.js';

const USAGE = `Usage: node scripts/activate-plan.js <clinicSlug> <${Object.keys(PLANS).join('|')}> [--months 1 | --until YYYY-MM-DD]
       node scripts/activate-plan.js --list`;
const later = (iso, now) => (iso && new Date(iso) > now ? new Date(iso) : now);

function describe(row) {
  const now = standing(row);
  const until = now.ends_at ? `${now.ended || now.late ? 'ended' : 'until'} ${now.ends_at.slice(0, 10)}` : 'no end date';
  return `${now.name}${row.status === 'active' ? '' : ` (${row.status})`}, ${until}`;
}

async function main() {
  let options;
  try {
    options = parseArgs({ allowPositionals: true, options: { months: { type: 'string' }, until: { type: 'string' }, list: { type: 'boolean' } } });
  } catch (error) { throw new Error(`${error.message}\n${USAGE}`); }
  const { values, positionals: [slug, plan, ...rest] } = options;
  if (!values.list && (!slug || !Object.hasOwn(PLANS, plan ?? '') || rest.length)) throw new Error(USAGE);
  const months = Number(values.months ?? 1);
  if (!Number.isInteger(months) || months < 1 || months > 60) throw new Error('--months must be a whole number from 1 to 60.');
  if (values.months && (values.until || plan === 'trial')) throw new Error('--months is for a paid plan, and cannot be combined with --until.');
  if (values.until && !/^\d{4}-\d{2}-\d{2}$/.test(values.until)) throw new Error('--until must be a date such as 2027-06-30.');

  const config = loadConfig();
  // Opening a file that is not there would create an empty one and find no clinics in it.
  if (!config.databaseUrl && !existsSync(config.databaseFile)) throw new Error(`There is no database at ${config.databaseFile}. Check DB_PATH.`);
  const db = await openDatabase(config, { cipher: createCipher(config.dataKeys) });
  try {
    await migrate(db);
    if (values.list) {
      const rows = await allSubscriptions(db);
      for (const row of rows) console.log(`${row.slug.padEnd(28)} ${describe(row).padEnd(38)} ${row.name}`);
      if (!rows.length) console.log('No clinics yet.');
      return;
    }
    const clinic = await findClinicBySlug(db, slug);
    if (!clinic) throw new Error(`No clinic uses the booking address "${slug}". Run with --list to see them all.`);
    const store = createStore(db, clinic.id);
    const now = new Date();
    if (values.until) {
      if (values.until < clinicNow(clinic.timezone, now).date) throw new Error('--until is in the past.');
      if (Number.isNaN(Date.parse(values.until)) || new Date(values.until).toISOString().slice(0, 10) !== values.until) throw new Error(`${values.until} is not a real date.`);
    }
    const { subscription } = await db.tx(async () => {
      const current = await store.subscription.get();
      const until = values.until ? instantAt(values.until, '23:59', clinic.timezone).toISOString()
        : plan === 'trial' ? daysFrom(later(current.trial_ends_at, now), TRIAL_DAYS).toISOString() : paidUntil(current, plan, months, now);
      return changePlan(store, { plan, status: 'active', ...(plan === 'trial' ? { trial_ends_at: until } : { current_period_end: until }) }, 'Server operator');
    });
    console.log(`${clinic.name} (${slug}) is now on ${describe(subscription)}.`);
  } finally { await db.close(); }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
