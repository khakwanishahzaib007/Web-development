/**
 * Tokens for links in emails that need no database row: "this person may
 * manage this appointment", "this address received our email". They name the
 * clinic and record, signed with the data key and tied to one purpose.
 */
export const makeToken = (store, purpose, id, binding = '') =>
  [store.clinicId, id, store.sign(`${purpose} ${store.clinicId} ${id} ${binding}`).replace(':', '-')].join('.');

export function splitToken(token) {
  const [clinicId, id, signature, extra] = String(token).split('.');
  return clinicId && id && signature && extra === undefined ? { clinicId, id, signature: signature.replace('-', ':') } : null;
}
export const checkToken = (store, purpose, { clinicId, id, signature }, binding = '') =>
  store.clinicId === clinicId && store.verify(`${purpose} ${clinicId} ${id} ${binding}`, signature);
