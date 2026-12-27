import { Router } from 'express';
import { allow } from '../auth.js';
import { toCsv } from '../lib/csv.js';
import { notFound } from '../lib/errors.js';
import { clinicNow } from '../lib/time.js';

const mrn = (r) => `P-${r.mrn}`;
const list = (json) => JSON.parse(json).join('; ');
const amount = (cents) => (cents / 100).toFixed(2);
const yes = (value) => (value ? 'Yes' : 'No');

/** Each file: its rows, and what its columns are called. Open to every plan, and to one that has ended: the data is the clinic's. */
const FILES = {
  patients: {
    rows: (store) => store.dataExport.patients(),
    columns: () => ({
      'Patient number': mrn, 'Full name': (p) => p.full_name, Phone: (p) => p.phone, Email: (p) => p.email, 'Date of birth': (p) => p.dob, Sex: (p) => p.sex,
      'Blood group': (p) => p.blood_group, Address: (p) => p.address, Allergies: (p) => list(p.allergies), 'Medical alerts': (p) => list(p.flags),
      'Email reminders': (p) => yes(p.reminders), 'Added by': (p) => (p.source === 'online' ? 'Online booking' : 'Staff'), 'Added on': (p, local) => local(p.created_at),
    }),
  },
  appointments: {
    rows: (store) => store.dataExport.appointments(),
    columns: () => ({
      Date: (a) => a.appt_date, Time: (a) => a.start_time, Minutes: (a) => a.duration_min, 'Patient number': mrn, Patient: (a) => a.patient_name,
      Doctor: (a) => a.doctor_name, Service: (a) => a.service_name, Status: (a) => a.status.replaceAll('_', ' '), 'Booked through': (a) => ({ staff: 'Staff', walk_in: 'Walk-in', online: 'Online' })[a.source],
      Token: (a) => a.token, Reason: (a) => a.reason, 'Checked in': (a, local) => local(a.checked_in_at), 'Consultation started': (a, local) => local(a.consult_started_at), Completed: (a, local) => local(a.completed_at),
    }),
  },
  invoices: {
    async rows(store) {
      const items = new Map();
      for (const item of await store.dataExport.invoiceItems()) items.set(item.invoice_id, [...(items.get(item.invoice_id) ?? []), item]);
      return (await store.dataExport.invoices()).map((i) => ({ ...i, items: items.get(i.id) ?? [] }));
    },
    columns: (clinic) => ({
      'Invoice number': (i) => `INV-${String(i.number).padStart(4, '0')}`, 'Issued on': (i) => i.issued_on, 'Patient number': mrn, Patient: (i) => i.patient_name, Doctor: (i) => i.doctor_name, 'Visit date': (i) => i.visit_date,
      Items: (i) => i.items.map((x) => (x.quantity > 1 ? `${x.description} x ${x.quantity}` : x.description)).join('; '),
      Currency: () => clinic.currency, Subtotal: (i) => amount(i.subtotal_cents), Discount: (i) => amount(i.discount_cents), Total: (i) => amount(i.total_cents), Paid: (i) => amount(i.paid_cents), Balance: (i) => amount(i.total_cents - i.paid_cents), Status: (i) => i.status,
    }),
  },
};

export function exportRoutes() {
  const router = Router();
  router.get('/:file.csv', allow('clinic:manage'), async (req, res) => {
    const name = req.params.file;
    if (!Object.hasOwn(FILES, name)) throw notFound('Export');
    const local = (iso) => { if (!iso) return ''; const { date, time } = clinicNow(req.clinic.timezone, new Date(iso)); return `${date} ${time}`; };
    const rows = await FILES[name].rows(req.store);
    const columns = Object.fromEntries(Object.entries(FILES[name].columns(req.clinic)).map(([heading, read]) => [heading, (row) => read(row, local)]));
    // Recorded first. If that fails, nothing leaves.
    await req.recorded('data.export', async () => {}, () => ({ subject: name, detail: `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`, metadata: { file: name, rows: rows.length } }));
    res.attachment(`${req.clinic.slug}-${name}-${clinicNow(req.clinic.timezone).date}.csv`).type('text/csv').send(toCsv(columns, rows));
  });
  return router;
}
