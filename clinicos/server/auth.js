import { parseCookie } from 'cookie';
import jwt from 'jsonwebtoken';
import { createStore } from '../db/tenant.js';
import { forbidden, HttpError } from './lib/errors.js';

const COOKIE = 'clinicos_session';
const TTL_SECONDS = 12 * 60 * 60;

/** Who may do what. Routes name a permission, never a role. */
const PERMISSIONS = {
  'queue:read': ['owner', 'doctor', 'receptionist'],
  'queue:write': ['owner', 'doctor', 'receptionist'],
  'patients:read': ['owner', 'doctor', 'receptionist'],
  'patients:write': ['owner', 'doctor', 'receptionist'],
  'clinical:read': ['owner', 'doctor'],
  'clinical:write': [], // anyone who practises, see can()
  'billing:read': ['owner', 'receptionist'],
  'billing:write': ['owner', 'receptionist'],
  'analytics:read': ['owner'],
  'clinic:manage': ['owner'],
};
export const can = (user, permission) =>
  (permission === 'clinical:write' ? Boolean(user.practises) : PERMISSIONS[permission].includes(user.role));
export const permissionsFor = (user) => Object.keys(PERMISSIONS).filter((p) => can(user, p));

export function createAuth({ db, config }) {
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/' };
  return {
    startSession(res, user) {
      const token = jwt.sign({ clinic: user.clinic_id, version: user.session_version }, config.jwtSecret, { subject: user.id, expiresIn: TTL_SECONDS, algorithm: 'HS256' });
      res.cookie(COOKIE, token, { ...cookieOptions, maxAge: TTL_SECONDS * 1000 });
    },
    endSession: (res) => res.clearCookie(COOKIE, cookieOptions),

    /**
     * Resolves the signed-in user and binds req.store to their clinic. The user
     * is re-read on every request, so deactivating or re-roling someone takes
     * effect immediately. The clinic never comes from the client.
     */
    async requireUser(req, _res, next) {
      const signedOut = new HttpError(401, 'Sign in to continue.');
      let claims;
      try {
        claims = jwt.verify(parseCookie(req.headers.cookie ?? '')[COOKIE] ?? '', config.jwtSecret, { algorithms: ['HS256'] });
      } catch {
        throw signedOut;
      }
      const store = createStore(db, claims.clinic);
      const user = await store.staff.find(claims.sub);
      if (!user || user.session_version !== claims.version) throw signedOut;
      req.user = user;
      req.store = store;
      req.clinic = await store.staff.clinic();
      next();
    },
  };
}

export const allow = (permission) => (req, _res, next) => {
  if (!can(req.user, permission)) throw forbidden();
  next();
};
