import { Router } from 'express';
import { allow } from '../auth.js';
import { notFound } from '../lib/errors.js';
import { clinicNow } from '../lib/time.js';
import { cents, date, id, parse, z } from '../lib/validate.js';
import { createInvoice, drawer, editInvoice, recordPayment, reversePayments } from '../services/invoicing.js';

const lines = {
  items: z.array(z.object({
    description: z.string().trim().min(1, 'Describe each line item.').max(200),
    quantity: z.number({ error: 'Enter a quantity.' }).int('Use whole quantities.').min(1, 'Quantity must be at least 1.').max(999),
    unit_price_cents: cents,
  })).min(1, 'Add at least one line item.').max(50),
  discount_cents: cents.default(0),
};
const newInvoice = z.object({ visit_id: id('visit'), ...lines });
const payment = z.object({
  amount_cents: cents.min(1, 'Enter an amount.'),
  method: z.enum(['cash', 'card', 'transfer'], 'Choose how it was paid.'),
});
const listQuery = z.object({
  status: z.preprocess((v) => v || undefined, z.enum(['pending', 'partial', 'paid']).optional()),
  q: z.string().max(100).optional(),
});

export function billingRoutes({ events }) {
  const router = Router();
  const reply = async (req, res, invoiceId, status = 200) => {
    events.publish(req.clinic.id, 'billing');
    res.status(status).json(await req.store.billing.find(invoiceId));
  };
  router.get('/invoices', allow('billing:read'), async (req, res) => {
    res.json({ invoices: await req.store.billing.list(parse(listQuery, req.query)), unbilled: await req.store.visits.unbilled() });
  });
  router.get('/invoices/:id', allow('billing:read'), async (req, res) => {
    const invoice = await req.store.billing.find(req.params.id);
    if (!invoice) throw notFound('Invoice');
    res.json(invoice);
  });
  router.post('/invoices', allow('billing:write'), async (req, res) => {
    const input = parse(newInvoice, req.body);
    await reply(req, res, await createInvoice(req.store, req.clinic, { visitId: input.visit_id, items: input.items, discount: input.discount_cents }), 201);
  });
  router.put('/invoices/:id', allow('billing:write'), async (req, res) => {
    const input = parse(z.object(lines), req.body);
    await editInvoice(req.store, req.params.id, { items: input.items, discount: input.discount_cents });
    await reply(req, res, req.params.id);
  });
  router.post('/invoices/:id/payments', allow('billing:write'), async (req, res) => {
    const input = parse(payment, req.body);
    await recordPayment(req.store, req.clinic, req.params.id, { amount: input.amount_cents, method: input.method, userId: req.user.id });
    await reply(req, res, req.params.id);
  });
  router.post('/invoices/:id/reverse-payments', allow('billing:write'), async (req, res) => {
    await reversePayments(req.store, req.clinic, req.params.id, req.user.id);
    await reply(req, res, req.params.id);
  });
  router.get('/drawer', allow('billing:read'), async (req, res) => {
    const today = clinicNow(req.clinic.timezone).date;
    res.json({ today, ...(await drawer(req.store, parse(date, req.query.date ?? today))) });
  });
  return router;
}
