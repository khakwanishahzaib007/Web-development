import { api } from '../api.js';
import { patientFields } from '../components/patient-fields.js';
import { h, icon, replace } from '../dom.js';
import { age, mrn, plural, shortDate } from '../format.js';
import { go } from '../router.js';
import { empty, input, openForm, report, toast } from '../ui.js';

const PAGE = 50;

export async function patientsView(root) {
  const params = new URLSearchParams(location.search);
  const search = input('q', { type: 'search', placeholder: 'Search by name, phone or ID', 'aria-label': 'Search patients', value: params.get('q') ?? '' });
  const count = h('p', { class: 'muted', role: 'status' });
  const results = h('div', { class: 'panel' });
  let rows = [];
  let total = 0;
  let request = 0;
  let timer;

  const create = () => {
    const fields = patientFields();
    openForm({ title: 'New patient', submit: 'Add patient', wide: true, body: fields.el, async onSubmit() {
      const patient = await api.post('/patients', fields.values());
      toast(`${patient.full_name} is added as ${mrn(patient.mrn)}.`);
      go(`/patients/${patient.id}`);
    } });
  };
  replace(root,
    h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'Patients'), count), h('div', { class: 'actions' }, h('button', { class: 'btn btn-primary', type: 'button', onClick: create }, icon('plus'), 'New patient'))),
    h('div', { class: 'toolbar' }, search), results);

  function draw() {
    const q = search.value.trim();
    count.textContent = q ? `${plural(total, 'match', 'matches')} for “${q}”` : plural(total, 'patient');
    if (!rows.length) {
      replace(results, q ? empty(`Nobody matches “${q}”`, 'Check the spelling, or search by phone number or ID.') : empty('No patients yet', 'Add your first patient to start their record.'));
      return;
    }
    replace(results, h('div', { class: 'table-wrap' }, h('table', null,
      h('thead', null, h('tr', null, ['Patient', 'ID', 'Phone', 'Age', 'Allergies and flags', 'Last visit'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', null, rows.map((p) => h('tr', { class: 'row-link', onClick: (e) => { if (!e.target.closest('a')) go(`/patients/${p.id}`); } },
        h('td', null, h('a', { class: 'name', href: `/patients/${p.id}` }, p.full_name)), h('td', { class: 'num' }, mrn(p.mrn)), h('td', { class: 'num nowrap' }, p.phone),
        h('td', { class: 'num' }, p.dob ? age(p.dob) : '–'),
        h('td', null, h('div', { class: 'chips' }, p.allergies.map((a) => h('span', { class: 'chip chip-danger' }, a)), p.flags.map((f) => h('span', { class: 'chip' }, f)))),
        h('td', { class: 'num nowrap' }, p.last_visit ? shortDate(p.last_visit) : h('span', { class: 'muted' }, 'None yet'))))))),
    rows.length < total && h('div', { class: 'more' }, h('button', { class: 'btn', type: 'button', onClick: () => load(true) }, `Show ${Math.min(PAGE, total - rows.length)} more`)));
  }
  async function load(append = false) {
    const mine = ++request;
    try {
      const page = await api.get('/patients', { q: search.value, limit: PAGE, offset: append ? rows.length : 0 });
      if (mine !== request) return;
      rows = append ? [...rows, ...page.rows] : page.rows;
      total = page.total;
      draw();
    } catch (error) { report(error); }
  }
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      history.replaceState(null, '', search.value ? `/patients?q=${encodeURIComponent(search.value)}` : '/patients');
      load();
    }, 150);
  });
  search.addEventListener('keydown', (event) => { if (event.key === 'Enter' && rows.length === 1) go(`/patients/${rows[0].id}`); });
  await load();
  return { title: 'Patients', shown: () => search.focus(), keys: { '/': () => search.focus() }, destroy: () => clearTimeout(timer) };
}
