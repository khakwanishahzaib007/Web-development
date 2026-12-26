// For the server operator: gets an owner back in when nobody at the clinic can.
//   npm run reset-link -- owner@example.com
import { loadConfig } from '../server/config.js';
import { issueLink } from '../server/services/accounts.js';
import { openSqlite } from './client.js';
import { findUserByEmail } from './directory.js';
import { migrate } from './migrate.js';
import { createStore } from './tenant.js';

const email = process.argv[2];
if (!email) { console.error('Usage: npm run reset-link -- person@example.com'); process.exit(1); }
const db = openSqlite(loadConfig().databaseFile);
await migrate(db);
const user = await findUserByEmail(db, email);
if (!user?.active) { console.error('No active account uses that email.'); process.exit(1); }
const { token, days } = await issueLink(createStore(db, user.clinic_id), user.id);
console.log(`Open this path on your ClinicOS address within ${days} days:\n/join#${token}`);
await db.close();
