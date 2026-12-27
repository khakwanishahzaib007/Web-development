// The shared public demo as one ordinary server: made-up data in memory, rebuilt daily and at every start.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createDemo } from './demo.js';

const { PORT = '3000', DEMO_TIMEZONE, CLIENT_IP_HEADER, COOKIE_SECURE } = process.env;
const handler = createDemo({
  // Nothing outlives the process, so its keys need not either.
  jwtSecret: randomBytes(48).toString('hex'), dataKey: randomBytes(32), timezone: DEMO_TIMEZONE || 'UTC',
  cookieSecure: COOKIE_SECURE ? COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production', clientIpHeader: CLIENT_IP_HEADER?.toLowerCase() || null,
});
const server = createServer((req, res) => {
  handler(req, res).catch((error) => { console.error('[demo]', error); if (!res.headersSent) res.writeHead(500); res.end(); });
}).listen(Number(PORT), () => console.log(`[startup] ClinicOS demo is running on port ${PORT}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { server.close(() => process.exit(0)); server.closeAllConnections(); });
