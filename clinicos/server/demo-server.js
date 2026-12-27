// The shared public demo as one ordinary server: made-up data in memory, rebuilt daily and at every start.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { parseKey } from '../db/cipher.js';
import { createDemo } from './demo.js';

const { DATABASE_URL, PORT = '3000', DEMO_TIMEZONE, CLIENT_IP_HEADER, COOKIE_SECURE } = process.env;
const handler = createDemo({
  // In memory, nothing outlives the process, so its keys need not either. A shared database needs fixed ones.
  databaseUrl: DATABASE_URL || null, jwtSecret: process.env.JWT_SECRET || randomBytes(48).toString('hex'), dataKey: process.env.DATA_KEY ? parseKey(process.env.DATA_KEY) : randomBytes(32), timezone: DEMO_TIMEZONE || undefined, pollSeconds: Number(process.env.LIVE_POLL_SECONDS) || null,
  cookieSecure: COOKIE_SECURE ? COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production', clientIpHeader: CLIENT_IP_HEADER?.toLowerCase() || null,
});
const server = createServer((req, res) => {
  handler(req, res).catch((error) => { console.error('[demo]', error); if (!res.headersSent) res.writeHead(500); res.end(); });
}).listen(Number(PORT), () => console.log(`[startup] ClinicOS demo is running on port ${PORT}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { server.close(() => handler.close().finally(() => process.exit(0))); server.closeAllConnections(); });
