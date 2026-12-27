import { HttpError } from '../lib/errors.js';
import { limitsOf, monthsFrom, PLANS, standing, startingSubscription } from '../lib/plans.js';

/** The app turns this code into an offer to upgrade, so the words are for clinic staff to read. */
const refused = (message) => Object.assign(new HttpError(402, message), { code: 'plan_limit' });

const REFUSALS = {
  doctors: { limit: 'max_doctors', full: (name, max) => `The ${name} plan has room for ${max} ${max === 1 ? 'person' : 'people'} who see${max === 1 ? 's' : ''} patients, and you have reached that.`, ended: 'nobody else who sees patients can be added' },
  patients: { limit: 'max_patients', full: (name, max) => `The ${name} plan has room for ${max.toLocaleString('en')} patients, and you have reached that.`, ended: 'new patients cannot be added' },
};
const FEATURES = { inventory: 'Inventory', branding: 'Your own logo and accent colour' };
const endedText = (now, consequence) => `Your ${now.plan === 'trial' ? 'trial' : `${now.name} plan`} has ended, so ${consequence}. Everything already here stays open.`;

export const planOf = async (store, now) => standing(await store.subscription.get(), now);

/** Call inside the transaction that adds the doctor or patient: then two at once cannot both take the last place. */
export async function assertRoom(store, what) {
  const sub = await store.subscription.get();
  const now = standing(sub);
  const rule = REFUSALS[what];
  if (now.ended) throw refused(endedText(now, rule.ended));
  const max = sub[rule.limit];
  if (max !== null && (await store.subscription.usage())[what] >= max) throw refused(rule.full(now.name, max));
}
export async function hasFeature(store, feature) {
  return (await planOf(store)).features.includes(feature);
}
export async function assertFeature(store, feature) {
  const now = await planOf(store);
  if (now.features.includes(feature)) return;
  throw refused(now.ended ? endedText(now, `${FEATURES[feature].toLowerCase()} is closed`) : `${FEATURES[feature]} is part of the Pro plan.`);
}
export const needsFeature = (feature) => async (req, _res, next) => { await assertFeature(req.store, feature); next(); };

/** The only way a patient is added, so none gets past the plan. */
export const addPatient = (store, data) => store.tx(async () => {
  await assertRoom(store, 'patients');
  return store.patients.create(data);
});
/** Asked before looking anyone up, so the answer is the same for a new and a known patient. */
export async function takesOnlineBookings(store) {
  const sub = await store.subscription.get();
  return !standing(sub).ended && (sub.max_patients === null || (await store.subscription.usage()).patients < sub.max_patients);
}

/**
 * Moves a clinic to a plan. Used by the payment webhook and by the operator's
 * script. Limits return to the plan's own when the plan changes, and otherwise
 * stay, in case this clinic was given more room.
 */
export function changePlan(store, change, by) {
  return store.tx(async () => {
    const before = await store.subscription.get();
    const { plan = before.plan, status = 'active', trial_ends_at, current_period_end, external_customer_id, at } = change;
    if (at && at < before.updated_at) return { changed: false, subscription: before }; // an old message, delivered late
    await store.subscription.update({
      plan, status, ...(plan === before.plan ? {} : limitsOf(plan)),
      trial_ends_at: plan === 'trial' ? trial_ends_at ?? before.trial_ends_at ?? startingSubscription().trial_ends_at : before.trial_ends_at,
      current_period_end: plan === 'trial' ? null : current_period_end === undefined ? before.current_period_end : current_period_end,
      ...(external_customer_id ? { external_customer_id } : {}), ...(at ? { updated_at: at } : {}),
    });
    const after = await store.subscription.get();
    const until = plan === 'trial' ? after.trial_ends_at : after.current_period_end;
    await store.audit.add({
      actor_name: by, action: 'clinic.plan', detail: `${PLANS[plan].name}${status === 'active' ? '' : `, ${status === 'canceled' ? 'cancelled' : 'payment overdue'}`}${until ? `, until ${until.slice(0, 10)}` : ''}`,
      metadata: { from: before.plan, to: plan, status, until },
    });
    return { changed: true, subscription: after };
  });
}

/** When a payment made today runs out. Time already paid for on the same plan is added to, not lost. */
export function paidUntil(sub, plan, months, now = new Date()) {
  const current = sub.plan === plan && sub.status !== 'canceled' && sub.current_period_end ? new Date(sub.current_period_end) : null;
  return monthsFrom(current && current > now ? current : now, months).toISOString();
}
