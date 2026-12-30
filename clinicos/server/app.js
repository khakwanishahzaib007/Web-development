import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { allow, createAuth, hasSession } from './auth.js';
import { createBilling } from './billing.js';
import { createEvents } from './lib/events.js';
import { demoGuard } from './demo.js';
import { homePage } from './home.js';
import { HttpError } from './lib/errors.js';
import { adminRoutes } from './routes/admin.js';
import { analyticsRoutes } from './routes/analytics.js';
import { authRoutes } from './routes/auth.js';
import { billingRoutes } from './routes/billing.js';
import { exportRoutes } from './routes/exports.js';
import { inventoryRoutes } from './routes/inventory.js';
import { manageRoutes } from './routes/manage.js';
import { patientRoutes } from './routes/patients.js';
import { printRoutes } from './routes/print.js';
import { publicBookingRoutes } from './routes/public-booking.js';
import { queueRoutes } from './routes/queue.js';
import { reminderRoutes } from './routes/reminders.js';
import { timeOffRoutes } from './routes/time-off.js';
import { visitRoutes } from './routes/visits.js';
import { webhookRoutes } from './routes/webhooks.js';
import { createNotifier } from './services/notify.js';

/** Codes the screens act on. Any other code comes from a library, and stays here. */
const APP_CODES = ['two_factor_required', 'plan_limit'];
const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));

export function createApp({ db, config, mailer }) {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  // For hosts whose edge puts the visitor's address in a header of its own. Only
  // safe where every request passes through that edge, which then overwrites it.
  if (config.clientIpHeader) {
    app.use((req, _res, next) => {
      const address = req.headers[config.clientIpHeader];
      if (isIP(address ?? '')) Object.defineProperty(req, 'ip', { value: address, configurable: true });
      next();
    });
  }
  /** For the host and for monitoring: can this copy serve requests, database included? */
  app.get(['/healthz', '/api/health'], async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const uptime_seconds = Math.floor(process.uptime());
    try {
      await db.get('SELECT name FROM schema_migrations LIMIT 1');
      res.json({ ok: true, status: 'ok', uptime_seconds, database: 'ok' });
    } catch (error) {
      console.error('[health]', error);
      res.status(503).json({ ok: false, status: 'error', uptime_seconds, database: 'unavailable' });
    }
  });
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"],
        baseUri: ["'none'"], frameAncestors: ["'none'"], formAction: ["'self'"],
      },
    },
    strictTransportSecurity: config.cookieSecure,
  }));

  const limit = (max, message, options) => rateLimit({
    ...options,
    windowMs: 15 * 60_000, limit: max, standardHeaders: 'draft-8', legacyHeaders: false,
    skip: () => !config.rateLimits,
    handler: () => { throw new HttpError(429, message); },
  });
  const events = createEvents({ streamMinutes: config.streamMinutes });
  const auth = createAuth({ db, config });
  const notify = createNotifier({ mailer });
  const context = {
    db, auth, config, events, notify, billing: createBilling(config.billing),
    publicLimit: limit(600, 'Too many requests from this connection. Try again in 15 minutes, or call the clinic.'),
    manageLimit: limit(60, 'Too many requests. Try again in 15 minutes, or call the clinic.'),
    forgotLimit: limit(10, 'Too many requests from this connection. Try again in 15 minutes.'),
    loginLimit: limit(20, 'Too many failed attempts from this connection. Try again in 15 minutes.', { skipSuccessfulRequests: true }),
    signupLimit: limit(10, 'Too many sign-ups from this connection. Try again later.'),
    bookingLimit: limit(20, 'Too many bookings from this connection. Try again later or call the clinic.'),
  };

  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // A JSON body cannot be sent cross-site without a CORS preflight, which this app never grants.
    if (!['GET', 'HEAD'].includes(req.method) && !req.is('application/json')) throw new HttpError(415, 'Send JSON.');
    // And where the site's own address is known, a page from anywhere else may not change anything at all.
    if (config.allowedOrigins?.length && !['GET', 'HEAD'].includes(req.method) && req.headers.origin && !config.allowedOrigins.includes(req.headers.origin)) {
      throw new HttpError(403, 'This page is not open at the clinic’s own address. Check the address and try again.');
    }
    next();
  });
  api.use('/webhooks', webhookRoutes(context)); // before the line below, because signatures cover the raw body
  api.use(express.json({ limit: '300kb' })); // room for a clinic logo
  if (config.publicDemo) api.use(demoGuard(db));
  api.use('/auth', authRoutes(context));
  api.use('/public', publicBookingRoutes(context));
  api.use('/manage', manageRoutes(context));
  api.use(auth.requireUser, auth.requireTwoFactor);
  api.get('/changes', allow('queue:read'), async (req, res) => res.json({ version: await req.store.audit.version() }));
  api.get('/events', allow('queue:read'), (req, res) => events.subscribe(req.clinic.id, req, res));
  api.use('/patients', patientRoutes());
  api.use('/visits', visitRoutes(context));
  api.use('/billing', billingRoutes(context));
  api.use('/inventory', inventoryRoutes(context));
  api.use('/reminders', reminderRoutes(context));
  api.use('/time-off', timeOffRoutes(context));
  api.use('/print', printRoutes());
  api.use('/export', exportRoutes());
  api.use('/admin', adminRoutes(context));
  api.use('/analytics', analyticsRoutes());
  api.use(queueRoutes(context));
  api.use(() => { throw new HttpError(404, 'Not found.'); });
  api.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    // PostgreSQL: two requests on different servers collided. Nothing was saved, so trying again is safe.
    if (['23505', '40P01'].includes(error.code)) error = new HttpError(409, 'Someone else changed this at the same moment. Try again.');
    const status = error.status ?? 500;
    if (status >= 500) console.error(error);
    const message = status >= 500 ? 'Something went wrong on our side. Try again.'
      : error.type === 'entity.parse.failed' ? 'That request was not valid JSON.' : error.message;
    res.status(status).json({ error: { message, fields: error.fields, code: APP_CODES.includes(error.code) ? error.code : undefined } });
  });
  app.use('/api', api);

  app.use(express.static(PUBLIC, { index: false }));
  // Where clinics can register, visitors first see what ClinicOS is. Everywhere else "/" opens the sign-in page.
  if (config.signupsOpen) {
    const home = homePage({ appUrl: mailer.appUrl, demoUrl: config.demoUrl });
    app.get('/', (req, res) => {
      res.set({ 'Cache-Control': 'private, no-cache', Vary: 'Cookie' });
      if (hasSession(req)) res.redirect('/today'); else res.type('html').send(home);
    });
  }
  app.get('/book/:slug', (_req, res) => res.sendFile('book.html', { root: PUBLIC }));
  app.get('/print/:document/:id', (_req, res) => res.sendFile('print.html', { root: PUBLIC }));
  app.get('/appointment', (_req, res) => res.sendFile('appointment.html', { root: PUBLIC }));
  // Every other extensionless path is a screen of the staff app, routed in the browser.
  app.use((req, res) => {
    if (!['GET', 'HEAD'].includes(req.method) || /\.\w+$/.test(req.path)) return res.status(404).send('Not found');
    res.sendFile('index.html', { root: PUBLIC });
  });
  // Express would otherwise show the error's inner workings outside production.
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    if (status === 500) console.error(error);
    res.status(status).type('text').send(status === 500 ? 'Something went wrong on our side. Try again.' : 'That address does not work.');
  });
  return { app, events, notify };
}
