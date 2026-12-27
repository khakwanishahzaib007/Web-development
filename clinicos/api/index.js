// Entry point for the public demo on Vercel. A real installation runs server/index.js.
import { parseKey } from '../db/cipher.js';
import { createDemo } from '../server/demo.js';

const { JWT_SECRET, DATA_KEY, DEMO_TIMEZONE, DATABASE_URL, POSTGRES_URL } = process.env;
if (!JWT_SECRET || !DATA_KEY) throw new Error('Set JWT_SECRET and DATA_KEY for this project.');

export default createDemo({ jwtSecret: JWT_SECRET, dataKey: parseKey(DATA_KEY), databaseUrl: DATABASE_URL || POSTGRES_URL, timezone: DEMO_TIMEZONE, pollSeconds: 4 }); // open connections make Vercel start more copies, each with data of its own
