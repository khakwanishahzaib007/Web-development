import { h, icon, replace } from '../dom.js';

const FILES = [
  ['patients', 'Patients', 'Contact details, date of birth, allergies and medical alerts.'],
  ['appointments', 'Appointments', 'Every booking and walk-in, with its doctor, service, status and times.'],
  ['invoices', 'Invoices', 'What was charged, discounts, payments and what is still owed.'],
];
export function exportTab(body) {
  replace(body, h('section', { class: 'panel setup export' }, h('h2', null, 'Your data is yours'), h('p', { class: 'muted' }, 'Download it whenever you like, on any plan and after a plan has ended. The files open in Excel and Google Sheets.'),
    h('ul', null, FILES.map(([file, title, text]) => h('li', null, h('div', null, h('strong', null, title), h('p', { class: 'muted' }, text)), h('a', { class: 'btn', href: `/api/export/${file}.csv`, download: true, 'aria-label': `Download ${title.toLowerCase()}` }, icon('download'), 'Download')))),
    h('p', { class: 'small muted' }, 'Visit notes and prescriptions are not in these files. Print a prescription from the visit. Each download is recorded in the audit log. These files hold private patient details, so keep them somewhere safe.')));
}
