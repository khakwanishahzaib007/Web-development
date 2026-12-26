// For the server operator: gets an owner back in when nobody at the clinic can.
//   npm run reset-link -- owner@example.com
//   npm run reset-link -- owner@example.com --clear-two-factor
import { loadConfig } from '../server/config.js';
import { issueLink } from '../server/services/accounts.js';
import { CLEARED } from '../server/services/signin.js';
import { createCipher } from './cipher.js';
import { openSqlite } from './client.js';
import { findUserByEmail } from './directory.js';
import { migrate } from './migrate.js';
import { createStore } from './tenant.js';

const email = process.argv[2];
if (!email) { console.error('Usage: npm run reset-link -- person@example.com'); process.exit(1); }
const config = loadConfig();
const db = openSqlite(config.databaseFile, { cipher: createCipher(config.dataKeys) });
await migrate(db);
const user = await findUserByEmail(db, email);
if (!user?.active) { console.error('No active account uses that email.'); process.exit(1); }
const store = createStore(db, user.clinic_id);
const clear = process.argv.includes('--clear-two-factor');
const { token, days } = await db.tx(async () => {
  const person = await store.staff.find(user.id);
  if (clear) await store.staff.updateUser(user.id, CLEARED);
  await store.audit.add({ actor_name: 'Server operator', action: 'staff.link', subject: person.full_name, detail: clear ? 'Two-factor cleared' : null });
  return issueLink(store, user.id);
});
console.log(`Open this path on your ClinicOS address within ${days} days:\n/join#${token}`);
await db.close();
