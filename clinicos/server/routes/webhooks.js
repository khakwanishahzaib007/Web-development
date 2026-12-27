import express, { Router } from 'express';
import { findClinicBySlug, findClinicsByCustomer } from '../../db/directory.js';
import { createStore } from '../../db/tenant.js';
import { HttpError, notFound } from '../lib/errors.js';
import { changePlan } from '../services/plans.js';

/** Called by the payment provider. The signature is the credential, so it is checked over the bytes as they arrived. */
export function webhookRoutes({ db, billing, events }) {
  const router = Router();
  router.post('/billing', express.raw({ type: 'application/json', limit: '200kb' }), async (req, res) => {
    if (!billing.webhooksOn) throw notFound('Webhook');
    const change = billing.readWebhook(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '', req.headers);
    if (!change) return res.json({ received: true, applied: false });
    const { clinic_slug, ...rest } = change;
    // A customer who pays for two clinics cannot be told apart by their customer number alone.
    const matches = clinic_slug ? [await findClinicBySlug(db, clinic_slug)].filter(Boolean) : await findClinicsByCustomer(db, change.external_customer_id);
    if (matches.length !== 1) throw new HttpError(404, 'No single clinic matches this event.');
    const [clinic] = matches;
    const store = createStore(db, clinic.id);
    if (!rest.plan && (await store.subscription.get()).plan === 'trial') throw new HttpError(400, 'This event does not say which plan was bought.');
    const { changed } = await changePlan(store, rest, `Billing (${billing.provider})`);
    if (changed) events.publish(clinic.id, 'settings');
    res.json({ received: true, applied: changed });
  });
  return router;
}
