import { api } from '../api.js';
import { openInvoiceForm, openPaymentForm } from '../components/invoice-form.js';
import { openReminder } from '../components/reminder.js';
import { h, icon, replace } from '../dom.js';
import { instantClock, invoiceNo, money, mrn, plural, shortDate, STATUS } from '../format.js';
import { go } from '../router.js';
import { clinic, live } from '../state.js';
import { confirm, empty, input, pill, printLink, report, segmented, toast } from '../ui.js';

const METHOD = { cash: 'Cash', card: 'Card', transfer: 'Bank transfer' };

export async function billingView(root) {
  let status = '';
  let timer;
  let request = 0;
  const search = input('q', { type: 'search', placeholder: 'Patient or invoice number', 'aria-label': 'Search invoices' });
  const date = input('date', { type: 'date', 'aria-label': 'Drawer date' });
  const unbilled = h('section', { class: 'panel', hidden: true });
  const table = h('div');
  const till = h('div', { class: 'pad' });

  replace(root, h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'Billing'))),
    h('div', { class: 'billing' },
      h('div', { class: 'stack' }, unbilled, h('section', { class: 'panel', 'aria-labelledby': 'inv' },
        h('div', { class: 'panel-title invoice-bar' }, h('h2', { id: 'inv' }, 'Invoices'), search,
          segmented('Invoice status', [['', 'All'], ['pending', 'Pending'], ['partial', 'Partial'], ['paid', 'Paid']], status, (v) => { status = v; loadInvoices(); })), table)),
      h('aside', null, h('section', { class: 'panel', 'aria-labelledby': 'till' }, h('div', { class: 'panel-title' }, h('h2', { id: 'till' }, 'Cash drawer'), date), till))));

  async function loadInvoices() {
    const mine = ++request;
    try {
      const data = await api.get('/billing/invoices', { status, q: search.value });
      if (mine !== request) return;
      unbilled.hidden = !data.unbilled.length;
      replace(unbilled, h('h2', { class: 'panel-title' }, 'Ready to invoice', h('span', { class: 'muted num' }, ` ${data.unbilled.length}`)), h('ul', { class: 'unbilled' }, data.unbilled.map((v) => h('li', null,
        h('div', null, h('strong', null, v.patient_name), h('p', { class: 'small muted' }, `${v.service_name ?? 'Visit'} with ${v.doctor_name}, ${shortDate(v.visit_date)}`)),
        h('button', { class: 'btn btn-primary', type: 'button', onClick: () => openInvoiceForm({ visit: v, onDone: (i) => go(`/billing/${i.id}`) }).catch(report) }, 'Create invoice')))));
      replace(table, data.invoices.length ? h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Invoice'), h('th', { scope: 'col' }, 'Patient'), h('th', { scope: 'col' }, 'Date'), h('th', { scope: 'col', class: 'right' }, 'Total'), h('th', { scope: 'col', class: 'right' }, 'Balance'), h('th', { scope: 'col' }, 'Status'), h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Print')))),
        h('tbody', null, data.invoices.map((i) => h('tr', { class: 'row-link', onClick: (e) => { if (!e.target.closest('a')) go(`/billing/${i.id}`); } },
          h('td', { class: 'num nowrap' }, h('a', { class: 'name', href: `/billing/${i.id}` }, invoiceNo(i.number))), h('td', null, i.patient_name), h('td', { class: 'num nowrap' }, shortDate(i.issued_on)),
          h('td', { class: 'num right' }, money(i.total_cents)), h('td', { class: 'num right' }, money(i.total_cents - i.paid_cents)), h('td', null, pill(i.status, STATUS[i.status])),
          h('td', { class: 'right' }, h('a', { class: 'btn btn-quiet btn-icon', href: `/print/invoice/${i.id}`, target: '_blank', rel: 'noopener', title: 'Print receipt', 'aria-label': `Print receipt ${invoiceNo(i.number)}` }, icon('print')))))))) : empty('No invoices here', 'Change the filter, or create one from a finished visit.'));
    } catch (error) { report(error); }
  }
  async function loadDrawer() {
    try {
      const d = await api.get('/billing/drawer', { date: date.value });
      date.value = d.date;
      date.max = d.today;
      replace(till, h('p', { class: 'till-total num' }, money(d.collected_cents)), h('p', { class: 'muted' }, d.date === d.today ? 'Collected today' : 'Collected that day'),
        h('dl', { class: 'facts till' }, Object.entries(METHOD).map(([k, label]) => [h('dt', null, label), h('dd', { class: 'num' }, money(d.by_method[k]))]),
          h('dt', { class: 'rule' }, `Billed (${plural(d.billed.invoices, 'invoice')})`), h('dd', { class: 'num rule' }, money(d.billed.total_cents)), h('dt', null, 'Still owed on those'), h('dd', { class: 'num' }, money(d.billed.outstanding_cents))),
        h('h3', { class: 'till-heading' }, 'Payments'), d.payments.length ? h('ul', { class: 'till-list' }, d.payments.map((p) => h('li', null,
          h('div', null, h('a', { href: `/billing/${p.invoice_id}` }, p.patient_name), h('p', { class: 'small muted' }, `${p.amount_cents < 0 ? 'Reversed, ' : ''}${METHOD[p.method]}, ${instantClock(p.created_at, clinic().timezone)}`)), h('span', { class: 'num' }, money(p.amount_cents))))) : h('p', { class: 'muted' }, 'No payments on this day.'));
    } catch (error) { report(error); }
  }
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(loadInvoices, 150); });
  date.addEventListener('change', loadDrawer);
  const load = () => Promise.all([loadInvoices(), loadDrawer()]);
  await load();
  const off = live.on(['billing', 'queue'], load);
  return { title: 'Billing', keys: { '/': () => search.focus() }, destroy() { off(); clearTimeout(timer); } };
}

export async function invoiceView(root, { id }) {
  let invoice;
  const show = (next) => { invoice = next; paint(); };
  const document_ = () => h('article', { class: 'invoice-doc' },
    h('header', null, h('div', null, h('h2', null, clinic().name), h('p', { class: 'muted' }, [clinic().address, clinic().phone].filter(Boolean).join(', '))), h('div', { class: 'right' }, h('p', { class: 'num' }, h('strong', null, invoiceNo(invoice.number))), h('p', { class: 'muted num' }, shortDate(invoice.issued_on)))),
    h('p', null, h('span', { class: 'muted' }, 'Billed to '), h('a', { href: `/patients/${invoice.patient_id}` }, invoice.patient_name), `, ${mrn(invoice.patient_mrn)}`),
    h('p', { class: 'muted' }, `Visit on ${shortDate(invoice.visit_date)} with ${invoice.doctor_name}`),
    h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Description'), h('th', { scope: 'col', class: 'right' }, 'Quantity'), h('th', { scope: 'col', class: 'right' }, 'Unit price'), h('th', { scope: 'col', class: 'right' }, 'Amount'))),
      h('tbody', null, invoice.items.map((i) => h('tr', null, h('td', null, i.description), h('td', { class: 'num right' }, i.quantity), h('td', { class: 'num right' }, money(i.unit_price_cents)), h('td', { class: 'num right' }, money(i.quantity * i.unit_price_cents))))))),
    h('dl', { class: 'totals' }, h('dt', null, 'Subtotal'), h('dd', { class: 'num' }, money(invoice.subtotal_cents)),
      invoice.discount_cents > 0 && [h('dt', null, 'Discount'), h('dd', { class: 'num' }, money(-invoice.discount_cents))],
      h('dt', { class: 'grand' }, 'Total'), h('dd', { class: 'num grand' }, money(invoice.total_cents)), h('dt', null, 'Paid'), h('dd', { class: 'num' }, money(invoice.paid_cents)),
      h('dt', null, h('strong', null, 'Balance due')), h('dd', { class: 'num' }, h('strong', null, money(invoice.total_cents - invoice.paid_cents)))));

  function paint() {
    const { status } = invoice;
    const askReverse = () => confirm({ title: 'Set back to pending?', action: 'Reverse payments', text: `This records ${money(-invoice.paid_cents)} in today’s cash drawer to offset the payments received. The original entries stay on file.`,
      onConfirm: async () => { show(await api.post(`/billing/invoices/${id}/reverse-payments`)); toast('Payments reversed. The invoice is pending.'); } });
    const pay = (full) => openPaymentForm(invoice, { full, onDone: show });
    replace(root,
      h('header', { class: 'page-head' }, h('div', null, h('a', { class: 'back', href: '/billing' }, icon('left'), 'Billing'), h('div', { class: 'title-row' }, h('h1', null, invoiceNo(invoice.number)), pill(status, STATUS[status]))),
        h('div', { class: 'actions' }, printLink('invoice', invoice.id, 'Print receipt'),
          invoice.paid_cents < invoice.total_cents && h('button', { class: 'btn', type: 'button', onClick: () => openReminder({ patient: invoice.patient_id, template: 'balance' }).catch(report) }, icon('message'), 'Send reminder'),
          invoice.paid_cents === 0 && h('button', { class: 'btn', type: 'button', onClick: () => openInvoiceForm({ invoice, onDone: show }).catch(report) }, 'Edit'),
          invoice.paid_cents > 0 && h('button', { class: 'btn', type: 'button', onClick: askReverse }, 'Set to pending'),
          status !== 'paid' && h('button', { class: 'btn', type: 'button', onClick: () => pay(false) }, 'Part payment'), status !== 'paid' && h('button', { class: 'btn btn-primary', type: 'button', onClick: () => pay(true) }, 'Mark as paid'))),
      h('div', { class: 'billing' }, h('section', { class: 'panel pad' }, document_()), h('aside', null, h('section', { class: 'panel pad' }, h('h2', null, 'Payments'), invoice.payments.length ? h('ul', { class: 'till-list' }, invoice.payments.map((p) => h('li', null,
        h('div', null, p.amount_cents < 0 ? 'Reversal, ' : '', METHOD[p.method], h('p', { class: 'small muted' }, `${shortDate(p.paid_on)}, ${p.received_by_name}`)), h('span', { class: 'num' }, money(p.amount_cents))))) : h('p', { class: 'muted' }, 'Nothing received yet.')))));
  }
  show(await api.get(`/billing/invoices/${id}`));
  return { title: invoiceNo(invoice.number), destroy: live.on(['billing'], async () => { try { show(await api.get(`/billing/invoices/${id}`)); } catch (error) { report(error); } }) };
}
