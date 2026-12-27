/**
 * How clinics pay for ClinicOS (not how patients pay clinics: that is routes/billing.js).
 *
 * Each provider turns its own webhook into one shape, so nothing else in the app
 * knows which is in use:
 *   { clinic_slug, external_customer_id, plan, status, current_period_end, at }
 *
 * To connect a provider: set BILLING_PROVIDER and BILLING_WEBHOOK_SECRET, point
 * its webhook at /api/webhooks/billing, and create checkouts that carry the
 * clinic's booking address and plan as metadata (`clinic_slug`, `plan`). Creating
 * those checkouts is the part left to do; until then owners see the payment
 * instructions, and scripts/activate-plan.js turns the plan on.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError } from './lib/errors.js';
import { z } from './lib/validate.js';

const FRESH_SECONDS = 300; // a signed message copied by someone cannot be replayed later
const hmac = (secret, text) => createHmac('sha256', secret).update(text).digest('hex');
const same = (a, b) => { const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))]; return x.length === y.length && timingSafeEqual(x, y); };
const badSignature = () => new HttpError(400, 'The signature is not valid.');
const iso = (value) => (value ? new Date(value).toISOString() : undefined);
const seconds = (value) => (value ? new Date(value * 1000).toISOString() : undefined);

const PROVIDERS = {
  /** Bank transfer or cash. A tool of your own may also call the webhook, signed the same way. */
  manual: {
    verify(raw, headers, secret) {
      if (!same(headers['x-clinicos-signature'] ?? '', hmac(secret, raw))) throw badSignature();
    },
    read(event) {
      if (!event.at || Math.abs(Date.now() - Date.parse(event.at)) > FRESH_SECONDS * 1000) throw new HttpError(400, 'Send "at", the current time. Older messages are refused.');
      return event;
    },
  },
  stripe: {
    verify(raw, headers, secret) {
      const parts = String(headers['stripe-signature'] ?? '').split(',').map((p) => p.trim().split('='));
      const time = parts.find(([k]) => k === 't')?.[1];
      if (!time || Math.abs(Date.now() / 1000 - Number(time)) > FRESH_SECONDS) throw badSignature();
      const expected = hmac(secret, `${time}.${raw}`);
      if (!parts.some(([k, v]) => k === 'v1' && same(v, expected))) throw badSignature();
    },
    read({ type, created, data }) {
      if (!/^customer\.subscription\.(created|updated|deleted)$/.test(type ?? '')) return null;
      const sub = data.object;
      const status = { active: 'active', trialing: 'active', past_due: 'past_due', unpaid: 'past_due', canceled: 'canceled' }[sub.status];
      if (!status) return null; // not paid for the first time yet
      return {
        clinic_slug: sub.metadata?.clinic_slug, plan: sub.metadata?.plan, status, external_customer_id: sub.customer, at: seconds(created),
        current_period_end: type.endsWith('deleted') ? seconds(sub.ended_at ?? created) : seconds(sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end),
      };
    },
  },
  lemonsqueezy: {
    verify(raw, headers, secret) {
      if (!same(headers['x-signature'] ?? '', hmac(secret, raw))) throw badSignature();
    },
    read({ meta, data }) {
      if (!/^subscription_(created|updated|cancelled|resumed|expired|paused|unpaused)$/.test(meta?.event_name ?? '')) return null;
      const sub = data.attributes;
      const status = { active: 'active', on_trial: 'active', past_due: 'past_due', unpaid: 'past_due', paused: 'canceled', cancelled: 'canceled', expired: 'canceled' }[sub.status];
      if (!status) return null;
      return {
        clinic_slug: meta.custom_data?.clinic_slug, plan: meta.custom_data?.plan, status, external_customer_id: sub.customer_id == null ? undefined : String(sub.customer_id), at: iso(sub.updated_at),
        current_period_end: iso(sub.ends_at ?? sub.renews_at),
      };
    },
  },
};
const instant = z.string().refine((v) => !Number.isNaN(Date.parse(v))).transform(iso);
const change = z.object({
  clinic_slug: z.string().max(60).optional(), external_customer_id: z.string().max(200).optional(),
  plan: z.enum(['starter', 'pro']).optional(), status: z.enum(['active', 'past_due', 'canceled']).default('active'),
  current_period_end: instant.optional(), at: instant.optional(),
}).refine((c) => c.clinic_slug || c.external_customer_id).refine((c) => c.status !== 'active' || c.current_period_end); // or it would never run out

export function createBilling({ provider = 'manual', webhookSecret = null, prices = {}, instructions = null } = {}) {
  const adapter = Object.hasOwn(PROVIDERS, provider) && PROVIDERS[provider];
  if (!adapter) throw new Error(`BILLING_PROVIDER must be one of ${Object.keys(PROVIDERS).join(', ')}.`);
  return {
    provider, prices, instructions,
    webhooksOn: Boolean(webhookSecret),
    /** The change a webhook asks for, null for one that does not concern us. Throws unless the signature is right. */
    readWebhook(raw, headers) {
      adapter.verify(raw, headers, webhookSecret);
      let event;
      try { event = JSON.parse(raw); } catch { throw new HttpError(400, 'That request was not valid JSON.'); }
      let found;
      try { found = adapter.read(event); } catch (error) { throw error.status ? error : new HttpError(400, 'That event is not in the expected form.'); }
      if (!found) return null;
      const parsed = change.safeParse(found);
      if (!parsed.success) throw new HttpError(400, 'That event does not name a clinic, plan and status we know.');
      return parsed.data;
    },
  };
}
