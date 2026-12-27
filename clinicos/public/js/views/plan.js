import { api } from '../api.js';
import { h, icon, replace } from '../dom.js';
import { plural } from '../format.js';
import { clinic, state } from '../state.js';
import { input, openForm, pill, toast } from '../ui.js';

const FEATURES = { inventory: 'Inventory with low stock alerts', branding: 'Your logo and colour on documents' };
const count = (n) => n.toLocaleString();
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: clinic().timezone });

/** Where the clinic's plan stands, in one sentence. */
function standing(p) {
  if (p.ended) return `Ended on ${day(p.ends_at)}. Everything here stays open and can be exported. New patients, new doctors and online booking are closed until you choose a plan.`;
  if (p.late) return `Payment was due on ${day(p.ends_at)}. Everything keeps working for ${p.grace_days} days after that date.`;
  if (!p.ends_at) return 'No end date.';
  const left = `${plural(p.days_left, 'day')} left`;
  return p.status === 'canceled' ? `Cancelled. ${left}, until ${day(p.ends_at)}.` : `${left}, until ${day(p.ends_at)}.`;
}
function usageMeter(label, used, limit) {
  const share = limit ? Math.min(100, (used / limit) * 100) : 0;
  return h('div', { class: 'usage' }, h('div', { class: 'usage-line' }, h('strong', null, label), h('span', { class: 'num' }, limit === null ? `${count(used)}, no limit` : `${count(used)} of ${count(limit)}`)),
    limit !== null && h('div', { class: `meter${share >= 90 ? ' is-near' : ''}`, 'aria-hidden': 'true' }, h('div', { style: { width: `${share}%` } })));
}
function howToPay(p, plan) {
  const reference = input('reference', { value: p.reference, readonly: true, onFocus: (e) => e.target.select() });
  openForm({
    title: `${plan.name}${plan.price ? `, ${plan.price}` : ''}`, submit: 'Copy reference',
    body: h('div', { class: 'stack' }, p.instructions ? h('p', { class: 'pre-line' }, p.instructions) : h('p', null, 'Contact whoever set up ClinicOS for you to pay for this plan. They will tell you the price and how to pay.'),
      h('div', { class: 'field' }, h('label', { for: (reference.id = 'pay-reference') }, 'Your reference'), reference, h('p', { class: 'small muted' }, 'Give this with your payment, so it is matched to your clinic. The plan starts as soon as the payment is confirmed.'))),
    async onSubmit() {
      try { await navigator.clipboard.writeText(p.reference); toast('Reference copied.'); } catch { reference.focus(); toast('Copying is blocked here. Select the reference and copy it.', { error: true }); return false; }
      return true;
    },
  });
}
function planCard(p, plan) {
  const current = p.plan === plan.id;
  const over = [plan.limits.doctors !== null && p.usage.doctors > plan.limits.doctors && plural(p.usage.doctors, 'doctor'), plan.limits.patients !== null && p.usage.patients > plan.limits.patients && plural(p.usage.patients, 'patient')].filter(Boolean);
  const line = (included, text) => h('li', { class: included ? '' : 'muted' }, icon(included ? 'check' : 'close'), h('span', null, !included && h('span', { class: 'sr-only' }, 'Not included: '), text));
  return h('section', { class: `panel pad plan-card${current ? ' is-current' : ''}`, 'aria-label': plan.name },
    h('div', { class: 'usage-line' }, h('h3', null, plan.name), current && pill('paid', 'Your plan')), h('p', { class: 'plan-price' }, plan.price ?? 'Price on request'),
    h('ul', { class: 'plan-lines' }, line(true, plan.limits.doctors === null ? 'As many doctors as you need' : `Up to ${plural(plan.limits.doctors, 'doctor')}`), line(true, plan.limits.patients === null ? 'As many patients as you need' : `Up to ${count(plan.limits.patients)} patients`),
      line(true, 'Queue, online booking, notes and billing'), Object.entries(FEATURES).map(([key, text]) => line(plan.features.includes(key), text))),
    over.length > 0 && !current && h('p', { class: 'small muted' }, `You have ${over.join(' and ')}, more than this plan holds. They would all stay, but you could not add more.`),
    h('button', { class: `btn${plan.id === 'pro' && !current ? ' btn-primary' : ''}`, type: 'button', onClick: () => howToPay(p, plan) }, current ? 'Extend this plan' : plan.id === 'pro' ? 'Upgrade to Pro' : 'Choose Starter'));
}

export async function planTab(body) {
  const p = await api.get('/admin/plan');
  // Turned on by the operator since this page was opened: bring the rest of the screen up to date.
  if (p.plan !== state.session.plan.id || p.ended !== state.session.plan.ended || p.late !== state.session.plan.late) { dispatchEvent(new Event('session-changed')); return; }
  replace(body, h('div', { class: 'stack' },
    h('section', { class: 'panel pad stack', 'aria-labelledby': 'plan-title' }, h('div', null, h('div', { class: 'plan-now' }, h('h2', { id: 'plan-title' }, `${p.name}${p.plan === 'trial' ? '' : ' plan'}`),
      p.ended ? pill('pending', 'Ended') : p.late ? pill('partial', 'Payment due') : p.status === 'canceled' ? pill('partial', 'Cancelled') : pill('paid', 'Active')), h('p', null, standing(p))),
    h('div', { class: 'usage-grid' }, usageMeter('Doctors', p.usage.doctors, p.limits.doctors), usageMeter('Patients', p.usage.patients, p.limits.patients)),
    h('p', { class: 'small muted' }, 'Everyone who sees patients counts as a doctor, including people you have invited. Reception staff are never limited.')),
    h('h2', null, 'Plans'), h('div', { class: 'plan-cards' }, p.plans.map((plan) => planCard(p, plan)))));
}
