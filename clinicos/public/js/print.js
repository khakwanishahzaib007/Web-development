import { api } from './api.js';
import { h, icon, replace } from './dom.js';
import { age, invoiceNo, money, mrn, setCurrency, shortDate } from './format.js';
import { HEADINGS, toUrdu } from './urdu.js';

const root = document.getElementById('document');
const [, , kind, id] = location.pathname.split('/');
const METHOD = { cash: 'Cash', card: 'Card', transfer: 'Bank transfer' };

/** WCAG contrast against white. A pale accent still draws lines, but text falls back to ink. */
function contrastOnWhite(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
const letterhead = (c) => h('header', { class: 'letterhead' }, h('div', { class: 'identity' }, c.logo_url && h('img', { src: c.logo_url, alt: '' }), h('h1', null, c.name)),
  h('div', { class: 'contact' }, c.address && h('p', null, c.address), c.phone && h('p', null, c.phone)));
const parties = (patient, doctor, seen) => h('section', { class: 'parties' },
  h('div', null, h('h3', null, 'Patient'), h('strong', null, patient.full_name), h('p', null, [mrn(patient.mrn), patient.dob && `${age(patient.dob)} years`, patient.sex && patient.sex[0].toUpperCase() + patient.sex.slice(1)].filter(Boolean).join(', ')), h('p', null, patient.phone)),
  h('div', null, h('h3', null, seen), h('strong', null, doctor.full_name), doctor.specialty && h('p', null, doctor.specialty), doctor.credentials && h('p', null, doctor.credentials)));
const footnote = (c) => c.footer_note && h('p', { class: 'footnote' }, c.footer_note);

const PATIENT_FIELDS = ['frequency', 'duration', 'instructions'];
/** How to take each medicine, in Urdu. Words without a translation stay as the doctor wrote them. */
const urduSection = (d) => h('section', { class: 'urdu', dir: 'rtl', lang: 'ur' }, h('h3', null, HEADINGS.title),
  h('table', null, h('thead', null, h('tr', null, ['medicine', ...PATIENT_FIELDS].map((f) => h('th', { scope: 'col' }, HEADINGS[f])))),
    h('tbody', null, d.medicines.map((m) => h('tr', null, h('td', null, h('bdi', { class: 'latin medicine', dir: 'ltr', lang: 'en' }, [m.drug, m.dose].filter(Boolean).join(' '))),
      PATIENT_FIELDS.map((f) => { const urdu = m[f] && toUrdu(f, m[f]); return h('td', null, urdu || (m[f] && h('bdi', { class: 'latin', dir: 'ltr', lang: 'en' }, m[f]))); }))))),
  d.visit.follow_up_on && h('p', null, h('strong', null, `${HEADINGS.next}: `), new Date(`${d.visit.follow_up_on}T12:00:00`).toLocaleDateString('ur-PK-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' })));
const untranslated = (d) => [...new Set(d.medicines.flatMap((m) => PATIENT_FIELDS.filter((f) => m[f] && !toUrdu(f, m[f])).map((f) => m[f])))];

function prescription(d, { urdu }) {
  return { title: `Prescription ${mrn(d.patient.mrn)} ${d.visit.date}`, back: null, content: [letterhead(d.clinic),
    h('div', { class: 'doc-title' }, h('div', null, h('h2', null, 'Prescription'), h('p', null, shortDate(d.visit.date)))), parties(d.patient, d.doctor, 'Prescribed by'),
    d.patient.allergies.length ? h('p', { class: 'allergies' }, h('strong', null, 'Allergic to '), d.patient.allergies.join(', ')) : h('p', { class: 'no-allergies' }, 'No allergies recorded'),
    d.medicines.length ? h('table', null, h('thead', null, h('tr', null, ['Medicine', 'Dosage', 'Frequency', 'Duration', 'Notes'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', null, d.medicines.map((m) => h('tr', null, h('td', { class: 'medicine' }, m.drug), h('td', null, m.dose ?? ''), h('td', null, m.frequency ?? ''), h('td', null, m.duration ?? ''), h('td', { dir: 'auto' }, m.instructions ?? ''))))) : h('p', null, 'No medicines were prescribed at this visit.'),
    d.visit.follow_up_on && h('p', { class: 'follow-up' }, h('strong', null, 'Next visit: '), shortDate(d.visit.follow_up_on)),
    urdu && d.medicines.length > 0 && urduSection(d),
    h('footer', { class: 'close' }, h('div', { class: 'signature' }, h('strong', null, d.doctor.full_name), h('p', null, 'Signature')), footnote(d.clinic))] };
}
function receipt(d) {
  const i = d.invoice;
  const line = (label, value, className) => [h('dt', { class: className }, label), h('dd', { class: `num ${className ?? ''}` }, value)];
  return { title: `Receipt ${invoiceNo(i.number)}`, content: [letterhead(d.clinic),
    h('div', { class: 'doc-title' }, h('div', null, h('h2', null, i.status === 'paid' ? 'Receipt' : 'Invoice'), h('p', { class: 'num' }, `${invoiceNo(i.number)}, ${shortDate(i.issued_on)}`)),
      h('p', { class: 'stamp', data: { status: i.status } }, i.status.toUpperCase())), parties(d.patient, d.doctor, `Seen on ${shortDate(i.visit_date)} by`),
    h('table', null, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Description'), h('th', { scope: 'col', class: 'right' }, 'Quantity'), h('th', { scope: 'col', class: 'right' }, 'Unit price'), h('th', { scope: 'col', class: 'right' }, 'Amount'))),
      h('tbody', null, d.items.map((x) => h('tr', null, h('td', null, x.description), h('td', { class: 'num right' }, x.quantity), h('td', { class: 'num right' }, money(x.unit_price_cents)), h('td', { class: 'num right' }, money(x.quantity * x.unit_price_cents)))))),
    h('dl', { class: 'sums' }, line('Subtotal', money(i.subtotal_cents)), i.discount_cents > 0 && line('Discount', money(-i.discount_cents)), line('Total', money(i.total_cents), 'total'), line('Paid', money(i.paid_cents)), line(h('strong', null, 'Balance due'), h('strong', null, money(i.total_cents - i.paid_cents)))),
    d.payments.length > 0 && h('section', { class: 'payments' }, h('h3', null, 'Payments'), d.payments.map((p) => h('p', { class: 'num' }, `${shortDate(p.paid_on)}, ${p.amount_cents < 0 ? 'reversed, ' : ''}${METHOD[p.method]}: ${money(p.amount_cents)}`))),
    h('footer', { class: 'close' }, footnote(d.clinic))] };
}

/** Shrinks a long document a little so it stays on one page. Past 70% it runs on instead of becoming unreadable. */
function fitToPage(fit) {
  const mm = fit.ownerDocument.defaultView.innerWidth && (() => { const probe = h('div', { style: { height: '100mm', position: 'absolute' } }); document.body.append(probe); const px = probe.offsetHeight / 100; probe.remove(); return px; })();
  const page = 268 * mm;
  fit.style.minHeight = '0';
  let scale = 1;
  while (fit.getBoundingClientRect().height > page && scale > 0.7) { scale -= 0.02; fit.style.zoom = String(scale); }
  // zoom also scales the minimum height, so undo that to keep the footer at the foot of the page.
  fit.style.minHeight = `${267 / scale}mm`;
}

async function draw() {
  const build = { prescription, invoice: receipt }[kind];
  if (!build) throw Object.assign(new Error('There is no document at this address.'), { status: 404 });
  const data = await api.get(`/print/${kind}/${encodeURIComponent(id)}`);
  setCurrency(data.clinic.currency);
  document.documentElement.style.setProperty('--accent', data.clinic.brand_color);
  document.documentElement.style.setProperty('--accent-text', contrastOnWhite(data.clinic.brand_color) >= 4.5 ? data.clinic.brand_color : '#13211d');
  const button = h('button', { class: 'btn btn-primary', type: 'button', onClick: () => window.print() }, icon('print'), 'Print or save as PDF');
  const stage = h('div', { class: 'stage' });
  const notice = h('p', { class: 'tools-notice', role: 'status', hidden: true });
  const offersUrdu = kind === 'prescription' && data.medicines.length > 0;
  let urdu = offersUrdu && (localStorage.getItem('clinicos.rx-urdu') ?? String(data.clinic.urdu)) === 'true';
  const paint = async () => {
    const { title, content } = build(data, { urdu });
    document.title = title; // becomes the suggested file name
    const fit = h('div', { class: 'fit' }, content);
    replace(stage, h('main', { class: 'sheet' }, fit));
    const missing = urdu ? untranslated(data) : [];
    notice.hidden = !missing.length;
    notice.textContent = `Not translated, so shown in English: ${missing.map((t) => `“${t}”`).join(', ')}. You can type Urdu in the prescription yourself.`;
    await Promise.all([document.fonts.ready, ...[...fit.querySelectorAll('img')].map((img) => img.decode().catch(() => img.remove()))]);
    fitToPage(fit);
  };
  const choice = offersUrdu && h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: urdu, onChange: (e) => {
    urdu = e.currentTarget.checked;
    localStorage.setItem('clinicos.rx-urdu', String(urdu)); // this computer's choice from now on
    paint();
  } }), h('span', null, 'Add Urdu instructions'));
  replace(root, h('div', { class: 'tools' }, button, choice, h('button', { class: 'btn', type: 'button', onClick: () => window.close() }, 'Close'), notice), stage);
  await paint();
  document.documentElement.dataset.ready = 'true';
  button.focus();
}
draw().catch((error) => {
  document.title = 'Document unavailable';
  replace(root, h('section', { class: 'problem' }, h('h1', null, 'This document could not be opened'), h('p', null, error.status === 401 ? 'Sign in to ClinicOS in this browser, then open it again.' : error.message), h('a', { class: 'btn', href: '/today' }, 'Go to ClinicOS')));
});
