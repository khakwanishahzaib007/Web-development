import { badRequest, conflict, notFound } from '../lib/errors.js';
import { clinicNow } from '../lib/time.js';

const statusFor = (paid, total) => (paid >= total ? 'paid' : paid > 0 ? 'partial' : 'pending');

function totals(items, discount) {
  const subtotal = items.reduce((sum, i) => sum + i.quantity * i.unit_price_cents, 0);
  if (discount > subtotal) throw badRequest('The discount is larger than the subtotal.', { discount_cents: 'The discount is larger than the subtotal.' });
  return { subtotal_cents: subtotal, discount_cents: discount, total_cents: subtotal - discount };
}

export function createInvoice(store, clinic, { visitId, items, discount }) {
  return store.tx(async () => {
    const visit = await store.visits.find(visitId);
    if (!visit) throw notFound('Visit');
    if (visit.invoice_id) throw conflict('This visit already has an invoice.');
    const sums = totals(items, discount);
    const id = await store.billing.create({
      number: await store.billing.nextNumber(), visit_id: visitId, patient_id: visit.patient_id,
      issued_on: clinicNow(clinic.timezone).date, ...sums, paid_cents: 0, status: statusFor(0, sums.total_cents),
    });
    await store.billing.replaceItems(id, items);
    return id;
  });
}

export function editInvoice(store, id, { items, discount }) {
  return store.tx(async () => {
    const invoice = await store.billing.find(id);
    if (!invoice) throw notFound('Invoice');
    if (invoice.paid_cents > 0) throw conflict('This invoice has payments on it. Reverse them before editing.');
    const sums = totals(items, discount);
    await store.billing.update(id, { ...sums, status: statusFor(0, sums.total_cents) });
    await store.billing.replaceItems(id, items);
  });
}

export function recordPayment(store, clinic, id, { amount, method, userId }) {
  return store.tx(async () => {
    const invoice = await store.billing.find(id);
    if (!invoice) throw notFound('Invoice');
    const balance = invoice.total_cents - invoice.paid_cents;
    if (balance === 0) throw conflict('This invoice is already paid.');
    if (amount > balance) throw badRequest('That is more than the balance due.', { amount_cents: 'That is more than the balance due.' });
    const paid = invoice.paid_cents + amount;
    await store.billing.addPayment({ invoice_id: id, amount_cents: amount, method, paid_on: clinicNow(clinic.timezone).date, received_by: userId });
    await store.billing.update(id, { paid_cents: paid, status: statusFor(paid, invoice.total_cents) });
  });
}

/** Back to Pending: offsets what was received, per method, dated today. */
export function reversePayments(store, clinic, id, userId) {
  return store.tx(async () => {
    const invoice = await store.billing.find(id);
    if (!invoice) throw notFound('Invoice');
    if (invoice.paid_cents === 0) throw conflict('There are no payments to reverse.');
    const net = new Map();
    for (const p of invoice.payments) net.set(p.method, (net.get(p.method) ?? 0) + p.amount_cents);
    const today = clinicNow(clinic.timezone).date;
    for (const [method, amount] of net) {
      if (amount) await store.billing.addPayment({ invoice_id: id, amount_cents: -amount, method, paid_on: today, received_by: userId });
    }
    await store.billing.update(id, { paid_cents: 0, status: statusFor(0, invoice.total_cents) });
  });
}

export async function drawer(store, date) {
  const payments = await store.billing.paymentsOn(date);
  const byMethod = { cash: 0, card: 0, transfer: 0 };
  for (const p of payments) byMethod[p.method] += p.amount_cents;
  return {
    date, by_method: byMethod,
    collected_cents: payments.reduce((sum, p) => sum + p.amount_cents, 0),
    billed: await store.billing.billedOn(date),
    payments: payments.map(({ doctor_id, ...p }) => p),
  };
}
