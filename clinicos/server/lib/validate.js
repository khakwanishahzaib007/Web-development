import { z } from 'zod';
import { HttpError } from './errors.js';

/** Parses input or throws a 400 whose `fields` maps each input to its problem. */
export function parse(schema, input) {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  const fields = {};
  for (const issue of result.error.issues) fields[issue.path.join('.')] ??= issue.message;
  throw new HttpError(400, Object.values(fields)[0] ?? 'Check the form and try again.', fields);
}

const blankToNull = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);
const realDate = (v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

export const id = (label) => z.string({ error: `Choose a ${label}.` }).min(1, `Choose a ${label}.`).max(64);
export const date = z.string({ error: 'Enter a date.' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date.').refine(realDate, 'Enter a valid date.');
export const time = z.string({ error: 'Choose a time.' }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a time.');
export const text = (max) => z.preprocess(blankToNull, z.string().trim().max(max, `Keep this under ${max} characters.`).nullish().transform((v) => v ?? null));
export const optionalDate = z.preprocess(blankToNull, date.nullish().transform((v) => v ?? null));
export const cents = z.number({ error: 'Enter an amount.' }).int('Enter an amount.').min(0, 'Amounts cannot be negative.').max(100_000_000, 'That amount is too large.');

export const fullName = z.string({ error: 'Enter a full name.' }).trim().min(2, 'Enter a full name.').max(120, 'That name is too long.');
export const phone = z.string({ error: 'Enter a phone number.' }).trim().max(30, 'Enter a valid phone number.')
  .regex(/^[+()\d\s.-]+$/, 'Enter a valid phone number.')
  .refine((v) => { const n = v.replace(/\D/g, '').length; return n >= 7 && n <= 15; }, 'Enter a valid phone number.');
export const personName = z.string({ error: 'Enter a full name.' }).trim().min(2, 'Enter a full name.').max(120, 'That name is too long.');
export const loginEmail = z.string({ error: 'Enter an email address.' }).trim().toLowerCase().pipe(z.email('Enter a valid email address.').max(200));
export const newPassword = z.string({ error: 'Choose a password.' }).min(10, 'Use at least 10 characters.').max(200, 'Use at most 200 characters.');
export const email = z.preprocess(blankToNull, z.email('Enter a valid email address.').max(200).nullish().transform((v) => v ?? null));
export { z };
