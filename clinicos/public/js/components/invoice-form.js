import { api } from '../api.js';
import { h, icon, replace } from '../dom.js';
import { fromCents, money, toCents } from '../format.js';
import { ApiError } from '../api.js';
import { field, input, openForm, select, toast, uid } from '../ui.js';
import { loadDirectory } from './appointment-forms.js';

/** Creates an invoice for a visit, or edits an unpaid one. */
export async function openInvoiceForm({ visit, invoice, onDone }) {
  const { services } = await loadDirectory();
  const listId = uid('services');
  const rows = h('div', { class: 'line-items' });
  const summary = h('dl', { class: 'totals' });
  const discount = input('discount_cents', { inputmode: 'decimal', value: fromCents(invoice?.discount_cents ?? 0) });

  const cell = (label, control) => { control.setAttribute('aria-label', label); return control; };
  function addRow(item = { description: '', quantity: 1, unit_price_cents: 0 }) {
    const price = cell('Unit price', input('price', { inputmode: 'decimal', value: item.description ? fromCents(item.unit_price_cents) : '', placeholder: '0.00' }));
    const description = cell('Description', input('description', { value: item.description, list: listId, placeholder: 'Service or item' }));
    description.addEventListener('change', () => {
      const known = services.find((s) => s.name === description.value);
      if (known) { price.value = fromCents(known.price_cents); update(); }
    });
    const row = h('div', { class: 'line-item' }, description,
      cell('Quantity', input('quantity', { type: 'number', min: 1, max: 999, step: 1, value: item.quantity })), price,
      h('output', { class: 'num line-total' }),
      h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': 'Remove line', onClick: () => { row.remove(); update(); } }, icon('close')));
    rows.append(row);
    return description;
  }
  const read = () => [...rows.children].map((row) => {
    const get = (n) => row.querySelector(`[name="${n}"]`);
    return { row, description: get('description').value.trim(), quantity: Number(get('quantity').value), unit_price_cents: toCents(get('price').value) };
  });
  function update() {
    let subtotal = 0;
    for (const line of read()) {
      const total = line.quantity * line.unit_price_cents;
      line.row.querySelector('output').textContent = Number.isFinite(total) ? money(total) : '';
      subtotal += Number.isFinite(total) ? total : 0;
    }
    const off = toCents(discount.value || '0') || 0;
    replace(summary, h('dt', null, 'Subtotal'), h('dd', { class: 'num' }, money(subtotal)), h('dt', { class: 'grand' }, 'Total'), h('dd', { class: 'grand num' }, money(Math.max(0, subtotal - off))));
  }
  const start = invoice?.items ?? [{ description: visit.service_name ?? '', quantity: 1, unit_price_cents: visit.service_price_cents ?? services.find((s) => s.id === visit.service_id)?.price_cents ?? 0 }];
  start.forEach(addRow);

  const body = h('div', { class: 'stack' },
    h('p', null, 'For ', h('strong', null, (visit ?? invoice).patient_name), `, seen by ${(visit ?? invoice).doctor_name}.`),
    h('datalist', { id: listId }, services.map((s) => h('option', { value: s.name }))),
    h('div', { class: 'line-item line-head small muted', 'aria-hidden': 'true' }, h('span', null, 'Description'), h('span', null, 'Quantity'), h('span', null, 'Unit price'), h('span', { class: 'line-total' }, 'Amount'), h('span')),
    rows, h('button', { class: 'btn', type: 'button', onClick: () => { addRow().focus(); update(); } }, icon('plus'), 'Add line'),
    h('div', { class: 'invoice-foot' }, field('Discount', discount), summary));
  body.addEventListener('input', update);
  update();
  openForm({
    title: invoice ? 'Edit invoice' : 'New invoice', submit: invoice ? 'Save invoice' : 'Create invoice', wide: true, body,
    async onSubmit() {
      const items = read().map(({ row, ...item }) => item);
      if (items.some((i) => Number.isNaN(i.unit_price_cents))) throw new ApiError('Enter each price as an amount, such as 65.00.');
      const off = toCents(discount.value || '0');
      if (Number.isNaN(off)) throw new ApiError('', 400, { discount_cents: 'Enter an amount, such as 5.00.' });
      const payload = { items, discount_cents: off };
      const saved = invoice ? await api.put(`/billing/invoices/${invoice.id}`, payload) : await api.post('/billing/invoices', { visit_id: visit.id, ...payload });
      toast(invoice ? 'Invoice saved.' : 'Invoice created.');
      onDone(saved);
    },
  });
}

/** Records money received. With `full`, the balance is filled in ready to confirm. */
export function openPaymentForm(invoice, { full, onDone }) {
  const balance = invoice.total_cents - invoice.paid_cents;
  openForm({
    title: full ? 'Mark as paid' : 'Record a part payment', submit: 'Record payment',
    body: h('div', { class: 'stack' },
      h('p', null, `Balance due from ${invoice.patient_name}: `, h('strong', { class: 'num' }, money(balance))),
      h('div', { class: 'form-grid' },
        field('Amount received', input('amount_cents', { inputmode: 'decimal', value: full ? fromCents(balance) : '', placeholder: '0.00', autofocus: true })),
        field('Paid by', select('method', [['card', 'Card'], ['cash', 'Cash'], ['transfer', 'Bank transfer']])))),
    async onSubmit(form) {
      const amount = toCents(form.elements.amount_cents.value);
      if (Number.isNaN(amount)) throw new ApiError('', 400, { amount_cents: 'Enter an amount, such as 65.00.' });
      const saved = await api.post(`/billing/invoices/${invoice.id}/payments`, { amount_cents: amount, method: form.elements.method.value });
      toast(saved.status === 'paid' ? 'Invoice paid in full.' : `Payment recorded. ${money(saved.total_cents - saved.paid_cents)} still due.`);
      onDone(saved);
    },
  });
}
