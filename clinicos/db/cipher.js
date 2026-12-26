import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

const PREFIX = 'enc1:';

/** Reads a 32-byte key written as base64 or hex. */
export function parseKey(text, name = 'DATA_KEY') {
  const value = text.trim();
  const key = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error(`${name} must be 32 bytes, as base64 or hex. Create one with: openssl rand -base64 32`);
  return key;
}

/**
 * Encryption and keyed hashing for data at rest. New values use the first key;
 * the others only read what was written before a key change. Every value names
 * its key, so the right one is always found.
 */
export function createCipher([current, ...previous]) {
  const derive = (key, purpose) => Buffer.from(hkdfSync('sha256', key, '', `clinicos ${purpose}`, 32));
  const ring = new Map([current, ...previous].map((key) => [
    createHash('sha256').update('clinicos key id').update(key).digest('hex').slice(0, 8),
    { fields: derive(key, 'fields'), audit: derive(key, 'audit'), backup: derive(key, 'backup') },
  ]));
  const [currentId] = ring.keys();
  const keysFor = (id) => {
    const keys = ring.get(id);
    if (!keys) throw new Error(`This data was encrypted with another key (${id}). Set DATA_KEY to that key, or add it to DATA_KEY_PREVIOUS.`);
    return keys;
  };
  const mac = (id, text) => createHmac('sha256', keysFor(id).audit).update(text).digest();
  return {
    currentId,
    currentPrefix: `${PREFIX}${currentId}:`,
    /** `context` is the clinic: a value copied into another clinic will not open. */
    seal(text, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', keysFor(currentId).fields, iv).setAAD(Buffer.from(context));
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return `${PREFIX}${currentId}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
    },
    open(value, context) {
      if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
      const [, id, data] = value.split(':');
      const bytes = Buffer.from(data, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', keysFor(id).fields, bytes.subarray(0, 12), { authTagLength: 16 })
        .setAAD(Buffer.from(context)).setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    },
    sign: (text) => `${currentId}:${mac(currentId, text).toString('hex')}`,
    verify(text, signature) {
      const [id, hex] = signature.split(':');
      const given = Buffer.from(hex ?? '', 'hex');
      return ring.has(id) && given.length === 32 && timingSafeEqual(given, mac(id, text));
    },
    backupKey: (id = currentId) => keysFor(id).backup,
  };
}
