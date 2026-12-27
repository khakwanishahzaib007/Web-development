/** What each plan includes. null = no limit. */
export const PLANS = {
  trial: { name: 'Trial', max_doctors: 2, max_patients: 500, features: ['inventory', 'branding'] },
  starter: { name: 'Starter', max_doctors: 2, max_patients: 500, features: [] },
  pro: { name: 'Pro', max_doctors: null, max_patients: null, features: ['inventory', 'branding'] },
};
export const TRIAL_DAYS = 14;
/** A paid plan carries on this long after its end date, because bank transfers arrive late. */
export const GRACE_DAYS = 7;
const DAY = 86_400_000;

export const daysFrom = (date, days) => new Date(date.getTime() + days * DAY);
/** 31 January plus one month is the last day of February, not 3 March. */
export function monthsFrom(date, months) {
  const target = new Date(date);
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + months);
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), last));
  return target;
}

export const limitsOf = (plan) => ({ max_doctors: PLANS[plan].max_doctors, max_patients: PLANS[plan].max_patients });

/** The row a clinic starts with. */
export const startingSubscription = (plan = 'trial', now = new Date()) => ({
  plan, status: 'active', trial_ends_at: plan === 'trial' ? daysFrom(now, TRIAL_DAYS).toISOString() : null, current_period_end: null,
  ...limitsOf(plan), external_customer_id: null, updated_at: now.toISOString(),
});

/** Where a subscription stands now. The dates decide, so nothing has to run at midnight for a trial to end. */
export function standing(sub, now = new Date()) {
  const trial = sub.plan === 'trial';
  const endsAt = trial ? sub.trial_ends_at : sub.current_period_end;
  const left = endsAt ? new Date(endsAt) - now : null;
  const grace = trial || sub.status === 'canceled' ? 0 : GRACE_DAYS * DAY;
  const ended = left === null ? sub.status === 'canceled' : left + grace <= 0;
  return {
    plan: sub.plan, name: PLANS[sub.plan].name, status: sub.status, ends_at: endsAt, ended,
    late: !ended && !trial && sub.status !== 'canceled' && (sub.status === 'past_due' || (left !== null && left <= 0)),
    days_left: left === null ? null : Math.max(0, Math.ceil(left / DAY)),
    features: ended ? [] : PLANS[sub.plan].features,
  };
}
