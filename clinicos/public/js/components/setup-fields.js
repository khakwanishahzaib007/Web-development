import { ApiError } from '../api.js';
import { h } from '../dom.js';
import { fromCents, toCents } from '../format.js';
import { currencies, timezones } from '../locale.js';
import { field, input, openForm, select, toast } from '../ui.js';

/** Fields used both by Settings and by the guided set-up. Each returns its element and `read`, the values to send. */
export const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
export const check = (name, label, checked, props = {}) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked, ...props }), h('span', null, label));

/** What someone who sees patients needs: specialty, credentials and working hours. */
export function practiceFields(person) {
  const shift = (person?.work_days ?? '1,2,3,4,5').split(',');
  const daysError = h('p', { class: 'field-error', id: 'work-days-error', hidden: true });
  const el = h('div', { class: 'form-grid span-2' }, field('Specialty', input('specialty', { value: person?.specialty }), { optional: true }), field('Credentials', input('credentials', { value: person?.credentials, placeholder: 'MBBS, FCPS. Reg. no. 12345' }), { optional: true, hint: 'Printed on prescriptions.' }),
    field('Starts at', input('work_start', { type: 'time', value: person?.work_start ?? '09:00' })), field('Finishes at', input('work_end', { type: 'time', value: person?.work_end ?? '17:00' })),
    h('fieldset', { class: 'field span-2' }, h('legend', { class: 'legend' }, 'Working days'), h('div', { class: 'day-picks' }, DAYS.map(([n, label], i) => h('label', { class: 'choice' },
      h('input', { type: 'checkbox', name: 'work_days', id: i ? null : 'work-days', value: n, checked: shift.includes(String(n)) }), h('span', null, label)))), daysError));
  const value = (n) => el.querySelector(`[name=${n}]`).value;
  return {
    el,
    read: () => ({ specialty: value('specialty'), credentials: value('credentials'), work_start: value('work_start'), work_end: value('work_end'),
      work_days: [...el.querySelectorAll('[name=work_days]:checked')].map((box) => Number(box.value)) }),
  };
}

export function serviceFields(service, doctors) {
  const el = h('div', { class: 'form-grid' }, field('Name', input('name', { value: service?.name, autofocus: true, placeholder: 'General consultation' }), { span: true }),
    field('Length in minutes', input('duration_min', { type: 'number', min: 5, max: 480, step: 5, value: service?.duration_min ?? 15 })),
    field('Price', input('price_cents', { inputmode: 'decimal', value: service ? fromCents(service.price_cents) : '', placeholder: '0.00' })),
    field('Offered by', select('doctor_id', [['', 'Every doctor'], ...doctors.map((d) => [d.id, d.full_name])], { value: service?.doctor_id ?? '' }), { span: true }),
    h('div', { class: 'span-2' }, check('bookable', 'Patients can book this online', service ? Boolean(service.bookable) : true)));
  return {
    el,
    read() {
      const f = (n) => el.querySelector(`[name=${n}]`);
      const price = toCents(f('price_cents').value);
      if (Number.isNaN(price)) throw new ApiError('', 400, { price_cents: 'Enter an amount, such as 65.00.' });
      return { name: f('name').value, duration_min: Number(f('duration_min').value), price_cents: price, doctor_id: f('doctor_id').value, bookable: f('bookable').checked };
    },
  };
}

export function profileFields(c) {
  const symbol = h('span');
  const currency = select('currency', currencies(), { value: c.currency, disabled: c.currency_locked });
  const showSymbol = () => { symbol.textContent = `Shown as ${new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.value, currencyDisplay: 'narrowSymbol' }).format(1250)}.${c.currency_locked ? ' Fixed once the first invoice exists.' : ''}`; };
  currency.addEventListener('change', showSymbol);
  showSymbol();
  const el = h('div', { class: 'stack' }, field('Clinic name', input('name', { value: c.name })), h('div', { class: 'form-grid' }, field('Phone', input('phone', { type: 'tel', value: c.phone }), { optional: true }), field('Address', input('address', { value: c.address }), { optional: true }),
    field('Time zone', select('timezone', timezones(), { value: c.timezone })), field('Currency', currency, { hint: symbol })));
  const value = (n) => el.querySelector(`[name=${n}]`).value;
  return { el, read: () => ({ name: value('name'), phone: value('phone'), address: value('address'), timezone: value('timezone'), currency: currency.value }) };
}

/** Shown once: the server keeps only a hash of it. */
export function showLink(person, { token, days: valid }, emailed) {
  const link = `${location.origin}/join#${token}`;
  const box = input('link', { value: link, readonly: true, 'aria-label': 'Link', onFocus: (e) => e.target.select() });
  openForm({
    title: person.activated_at ? 'Password reset link' : 'Invitation link', submit: 'Copy link',
    body: h('div', { class: 'stack' }, h('p', null, emailed ? `We are emailing this to ${person.email}. You can also pass it on yourself. It works once, within ${valid} days, and is not shown again.` : `Send this to ${person.full_name} yourself. It works once, within ${valid} days, and is not shown again.`), box),
    async onSubmit() {
      try { await navigator.clipboard.writeText(link); } catch { box.focus(); throw new ApiError('Copying is blocked here. Select the link and copy it.'); }
      toast('Link copied.');
    },
  });
}
