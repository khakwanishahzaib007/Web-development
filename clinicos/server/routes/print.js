import { Router } from 'express';
import { allow } from '../auth.js';
import { notFound } from '../lib/errors.js';
import { hasFeature } from '../services/plans.js';

const STANDARD_COLOUR = '#0b5d4b';

/** What the printable documents show, and nothing more. */
export function printRoutes() {
  const router = Router();
  const header = async (req) => {
    const { logo_url } = await req.store.staff.branding();
    const { name, address, phone, currency, brand_color, footer_note } = req.clinic;
    const own = await hasFeature(req.store, 'branding'); // kept while a plan does not include it, but not printed
    return { name, address, phone, currency, brand_color: own ? brand_color : STANDARD_COLOUR, footer_note, logo_url: own ? logo_url : null };
  };
  const doctor = async (req, visit) => {
    const { full_name, specialty, credentials } = await req.store.staff.findAny(visit.doctor_id);
    return { full_name, specialty, credentials };
  };
  const person = ({ full_name, mrn, dob, sex, phone }) => ({ full_name, mrn, dob, sex, phone });

  router.get('/prescription/:id', allow('clinical:read'), async (req, res) => {
    const visit = await req.store.visits.find(req.params.id);
    if (!visit) throw notFound('Visit');
    const patient = await req.store.patients.find(visit.patient_id);
    await req.viewed('visit.print', { patient_id: patient.id, subject: visit.visit_date });
    res.json({
      clinic: await header(req), doctor: await doctor(req, visit), patient: { ...person(patient), allergies: patient.allergies },
      visit: { date: visit.visit_date, follow_up_on: visit.follow_up_on },
      medicines: visit.prescriptions.map(({ drug, dose, frequency, duration, instructions }) => ({ drug, dose, frequency, duration, instructions })),
    });
  });
  router.get('/invoice/:id', allow('billing:read'), async (req, res) => {
    const invoice = await req.store.billing.find(req.params.id);
    if (!invoice) throw notFound('Invoice');
    const visit = await req.store.visits.find(invoice.visit_id);
    const { number, issued_on, subtotal_cents, discount_cents, total_cents, paid_cents, status, visit_date } = invoice;
    await req.viewed('invoice.print', { patient_id: invoice.patient_id, subject: `INV-${String(number).padStart(4, '0')}` });
    res.json({
      clinic: await header(req), doctor: await doctor(req, visit), patient: person(await req.store.patients.find(invoice.patient_id)),
      invoice: { number, issued_on, subtotal_cents, discount_cents, total_cents, paid_cents, status, visit_date },
      items: invoice.items.map(({ description, quantity, unit_price_cents }) => ({ description, quantity, unit_price_cents })),
      payments: invoice.payments.map(({ paid_on, method, amount_cents }) => ({ paid_on, method, amount_cents })),
    });
  });
  return router;
}
