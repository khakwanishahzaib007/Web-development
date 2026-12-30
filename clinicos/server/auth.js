import { parseCookie } from 'cookie';
import jwt from 'jsonwebtoken';
import { createStore } from '../db/tenant.js';
import { forbidden, HttpError } from './lib/errors.js';

const COOKIE = 'clinicos_session';
const TTL_SECONDS = 12 * 60 * 60;
const TICKET_SECONDS = 5 * 60;

/** Who may do what. Routes name a permission, never a role. */
const PERMISSIONS = {
  'queue:read': ['owner', 'doctor', 'receptionist'],
  'schedule:manage': ['owner', 'receptionist'],
  'queue:write': ['owner', 'doctor', 'receptionist'],
  'patients:read': ['owner', 'doctor', 'receptionist'],
  'patients:write': ['owner', 'doctor', 'receptionist'],
  'clinical:read': ['owner', 'doctor'],
  'clinical:write': [], // anyone who practises, see can()
  'billing:read': ['owner', 'receptionist'],
  'billing:write': ['owner', 'receptionist'],
  'inventory:manage': ['owner', 'receptionist'],
  'analytics:read': ['owner'],
  'clinic:manage': ['owner'],
};
export const can = (user, permission) =>
  (permission === 'clinical:write' ? Boolean(user.practises) : PERMISSIONS[permission].includes(user.role));
export const permissionsFor = (user) => Object.keys(PERMISSIONS).filter((p) => can(user, p));

export function createAuth({ db, config }) {
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/' };
  // The audience keeps the two apart: a ticket for the code step is not a session.
  const issue = (user, audience, expiresIn) =>
    jwt.sign({ clinic: user.clinic_id, version: user.session_version }, config.jwtSecret, { subject: user.id, audience, expiresIn, algorithm: 'HS256' });
  async function resolve(token, audience) {
    let claims;
    try { claims = jwt.verify(token ?? '', config.jwtSecret, { algorithms: ['HS256'], audience }); } catch { return null; }
    const store = createStore(db, claims.clinic);
    const user = await store.staff.find(claims.sub);
    return user && user.session_version === claims.version ? { store, user } : null;
  }
  return {
    /** Proof that the password step was passed, exchanged with a code for a session. */
    issueTicket: (user) => issue(user, 'code', TICKET_SECONDS),
    readTicket: (ticket) => resolve(ticket, 'code'),
    startSession(res, user) {
      const token = issue(user, 'session', TTL_SECONDS);
      res.cookie(COOKIE, token, { ...cookieOptions, maxAge: TTL_SECONDS * 1000 });
    },
    endSession: (res) => res.clearCookie(COOKIE, cookieOptions),

    /**
     * Resolves the signed-in user and binds req.store to their clinic. The user
     * is re-read on every request, so deactivating or re-roling someone takes
     * effect immediately. The clinic never comes from the client.
     */
    async requireUser(req, _res, next) {
      const found = await resolve(parseCookie(req.headers.cookie ?? '')[COOKIE], 'session');
      if (!found) throw new HttpError(401, 'Sign in to continue.');
      const { store, user } = found;
      req.user = user;
      req.store = store;
      req.clinic = await store.staff.clinic();
      const by = { user_id: user.id, actor_name: user.full_name, ip: req.ip };
      /** Notes that a record was opened. If it cannot be noted, the record is not shown. */
      req.viewed = (action, entry) => store.audit.addView({ ...by, action, ...entry });
      /** Runs a change and its audit entry (or entries) in one transaction: both happen or neither does. */
      req.recorded = (action, change, describe = () => ({})) => store.tx(async () => {
        const result = await change();
        for (const entry of [await describe(result)].flat()) if (entry) await store.audit.add({ ...by, action, ...entry });
        return result;
      });
      next();
    },
    /** Where the clinic requires two-factor, nothing else opens until it is set up. */
    requireTwoFactor(req, _res, next) {
      if (needsSetup(req.user, req.clinic)) throw Object.assign(new HttpError(403, 'Your clinic requires two-factor sign-in. Set it up to continue.'), { code: 'two_factor_required' });
      next();
    },
  };
}

/** Whether the browser carries a session at all. Not proof of one: for choosing a page, never for showing data. */
export const hasSession = (req) => Boolean(parseCookie(req.headers.cookie ?? '')[COOKIE]);

export const needsSetup = (user, clinic) => Boolean(clinic.require_two_factor && !user.two_factor);

export const allow = (permission) => (req, _res, next) => {
  if (!can(req.user, permission)) throw forbidden();
  next();
};
