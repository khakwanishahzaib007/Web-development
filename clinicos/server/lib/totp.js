import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// RFC 6238 with the settings every authenticator app supports: SHA-1, 6 digits, 30 seconds.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;

export function base32(bytes) {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  return bits.match(/.{1,5}/g).map((chunk) => ALPHABET[parseInt(chunk.padEnd(5, '0'), 2)]).join('');
}
function unbase32(text) {
  const bits = [...text].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
}
export const newSecret = () => base32(randomBytes(20));
export const stepAt = (ms) => Math.floor(ms / 1000 / STEP_SECONDS);

export function codeFor(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', unbase32(secret)).update(counter).digest();
  const offset = digest[19] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/** Returns the time step a code belongs to, or null. Allows one step of clock drift, never a used step. */
export function matchCode(secret, code, lastStep, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const current = stepAt(now);
  for (const step of [current, current - 1, current + 1]) {
    if (step > lastStep && timingSafeEqual(Buffer.from(codeFor(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}
export const provisioningUri = (secret, account) =>
  `otpauth://totp/${encodeURIComponent(`ClinicOS:${account}`)}?secret=${secret}&issuer=ClinicOS`;
