import { api, ApiError } from '../api.js';
import { forgetDirectory } from '../components/appointment-forms.js';
import { h, icon, replace } from '../dom.js';
import { clock, fromCents, money, toCents } from '../format.js';
import { currencies, timezones } from '../locale.js';
import { me } from '../state.js';
import { busy, clearErrors, confirm, empty, field, input, notice, openForm, openMenu, pill, report, select, showErrors, textarea, toast } from '../ui.js';
import { emailTab } from './email-settings.js';
import { remindersTab } from './reminder-settings.js';
import { securityTab } from './security.js';

const ROLES = [['doctor', 'Doctor'], ['receptionist', 'Reception'], ['owner', 'Owner']];
const ROLE = Object.fromEntries(ROLES);
const ROLE_HINT = {
  doctor: 'Sees patients and writes notes. No access to billing or performance.',
  receptionist: 'Runs the queue, bookings and billing. Cannot read clinical notes.',
  owner: 'Full access, including billing, performance and these settings.',
};
const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const TABS = [['staff', 'Staff'], ['services', 'Services'], ['clinic', 'Clinic'], ['reminders', 'Reminders'], ['email', 'Email'], ['security', 'Security']];
const check = (name, label, checked, props = {}) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked, ...props }), h('span', null, label));
const days = (list) => DAYS.filter(([n]) => list.split(',').includes(String(n))).map(([, d]) => d).join(', ');

export async function settingsView(root, { tab = 'staff' }) {
  if (!TABS.some(([key]) => key === tab)) throw new ApiError('Choose a section from Settings.', 404);
  const body = h('div');
  const actions = h('div', { class: 'actions' });
  replace(root, h('header', { class: 'page-head' }, h('h1', null, 'Settings'), actions),
    h('nav', { class: 'tabs', 'aria-label': 'Settings' }, TABS.map(([key, label]) => h('a', { href: `/settings/${key}`, 'aria-current': key === tab ? 'page' : null }, label))), body);
  await { staff: staffTab, services: servicesTab, clinic: clinicTab, reminders: remindersTab, email: emailTab, security: securityTab }[tab](body, actions);
  return { title: 'Settings' };
}

/* ---------- staff ---------- */
/** Shown once: the server keeps only a hash of it. */
function showLink(person, { token, days: valid }, emailed) {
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

function staffForm(person, onSaved) {
  const role = select('role', ROLES, { value: person?.role ?? 'doctor' });
  const hint = h('p', { class: 'small muted' });
  const practises = check('practises', 'Sees patients', Boolean(person?.practises));
  const shift = (person?.work_days ?? '1,2,3,4,5').split(',');
  const daysError = h('p', { class: 'field-error', id: 'work-days-error', hidden: true });
  const hours = h('div', { class: 'form-grid span-2' }, field('Specialty', input('specialty', { value: person?.specialty }), { optional: true }), field('Credentials', input('credentials', { value: person?.credentials, placeholder: 'MBBS, FCPS. Reg. no. 12345' }), { optional: true, hint: 'Printed on prescriptions.' }),
    field('Starts at', input('work_start', { type: 'time', value: person?.work_start ?? '09:00' })), field('Finishes at', input('work_end', { type: 'time', value: person?.work_end ?? '17:00' })),
    h('fieldset', { class: 'field span-2' }, h('legend', { class: 'legend' }, 'Working days'), h('div', { class: 'day-picks' }, DAYS.map(([n, label], i) => h('label', { class: 'choice' },
      h('input', { type: 'checkbox', name: 'work_days', id: i ? null : 'work-days', value: n, checked: shift.includes(String(n)) }), h('span', null, label)))), daysError));
  const update = () => {
    hint.textContent = ROLE_HINT[role.value];
    practises.hidden = role.value !== 'owner';
    hours.hidden = !(role.value === 'doctor' || (role.value === 'owner' && practises.querySelector('input').checked));
  };
  role.addEventListener('change', update);
  practises.addEventListener('change', update);
  update();
  openForm({
    title: person ? `Edit ${person.full_name}` : 'Add staff', submit: person ? 'Save' : 'Create invitation',
    body: h('div', { class: 'form-grid' }, field('Full name', input('full_name', { value: person?.full_name, autofocus: true, placeholder: 'Dr. Ayesha Malik' }), { hint: 'As patients should see it.' }),
      field('Email', input('email', { type: 'email', value: person?.email }), { hint: 'They sign in with this.' }), h('div', { class: 'span-2 stack-sm' }, field('Role', role), hint, practises), hours),
    async onSubmit(form) {
      const value = (n) => form.elements[n].value;
      const payload = {
        full_name: value('full_name'), email: value('email'), role: role.value, practises: practises.querySelector('input').checked, specialty: value('specialty'), credentials: value('credentials'),
        work_start: value('work_start'), work_end: value('work_end'), work_days: [...form.querySelectorAll('[name=work_days]:checked')].map((el) => Number(el.value)),
      };
      const saved = person ? await api.put(`/admin/staff/${person.id}`, payload) : await api.post('/admin/staff', payload);
      forgetDirectory();
      onSaved(saved);
    },
  });
}

async function staffTab(body, actions) {
  const add = () => staffForm(null, ({ user, link, emailed }) => { load().catch(report); showLink(user, link, emailed); });
  replace(actions, h('button', { class: 'btn btn-primary', type: 'button', onClick: add }, icon('plus'), 'Add staff'));

  const edit = (p) => staffForm(p, () => {
    toast(`${p.full_name} is saved.`);
    if (p.id === me().id) dispatchEvent(new Event('session-changed')); else load().catch(report);
  });
  const setActive = async (p, active) => {
    await api.post(`/admin/staff/${p.id}/active`, { active });
    forgetDirectory();
    toast(active ? `${p.full_name} can sign in again.` : `${p.full_name} is deactivated and signed out.`);
    await load();
  };
  const clearTwoFactor = async (p) => {
    await api.post(`/admin/staff/${p.id}/clear-two-factor`);
    toast(`Two-factor is cleared for ${p.full_name}.`);
    await load();
  };
  const link = (p) => api.post(`/admin/staff/${p.id}/link`).then((l) => showLink(p, l, l.emailed)).catch(report);
  const menu = (p) => [
    { label: 'Edit', onSelect: () => edit(p) },
    ...(p.active && p.id !== me().id ? [
      { label: p.activated_at ? 'Create password reset link' : 'Create new invitation link', onSelect: () => link(p) },
      ...(p.two_factor ? [{ label: 'Clear two-factor sign-in', onSelect: () => confirm({ title: `Clear two-factor for ${p.full_name}?`, action: 'Clear two-factor', onConfirm: () => clearTwoFactor(p),
        text: 'Do this only if they have lost their phone and recovery codes, and you are sure it is them asking. They are signed out, and their password alone will let them in.' }) }] : []),
      { label: 'Deactivate', danger: true, onSelect: () => confirm({ title: `Deactivate ${p.full_name}?`, action: 'Deactivate', onConfirm: () => setActive(p, false),
        text: 'They are signed out at once and cannot sign in. Their notes, invoices and past appointments stay. You can reactivate them later.' }) }] : []),
    ...(p.active ? [] : [{ label: 'Reactivate', onSelect: () => setActive(p, true).catch(report) }]),
  ];
  async function load() {
    const { staff } = await api.get('/admin/staff');
    replace(body, h('div', { class: 'panel table-wrap' }, h('table', null, h('thead', null, h('tr', null, ['Name', 'Role', 'Working hours', 'Status'].map((t) => h('th', { scope: 'col' }, t)), h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Actions')))),
      h('tbody', null, staff.map((p) => h('tr', null,
        h('td', null, h('strong', null, p.full_name), p.id === me().id && h('span', { class: 'muted' }, ' (you)'), h('p', { class: 'small muted' }, p.email)),
        h('td', null, ROLE[p.role], p.practises ? h('p', { class: 'small muted' }, [p.role === 'owner' && 'Sees patients', p.specialty].filter(Boolean).join(', ')) : null),
        h('td', { class: 'num' }, p.practises ? [`${clock(p.work_start)} to ${clock(p.work_end)}`, h('p', { class: 'small muted' }, days(p.work_days))] : '–'),
        h('td', null, !p.active ? pill('completed', 'Deactivated') : p.activated_at ? pill('paid', 'Active') : pill('partial', 'Invited'), p.active && p.two_factor ? h('p', { class: 'small muted' }, 'Two-factor on') : null),
        h('td', { class: 'right' }, h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': `More for ${p.full_name}`, 'aria-haspopup': 'menu', onClick: (e) => openMenu(e.currentTarget, menu(p)) }, icon('more')))))))));
  }
  await load();
}

/* ---------- services ---------- */
async function servicesTab(body, actions) {
  let doctors = [];
  const save = (service) => openForm({
    title: service ? `Edit ${service.name}` : 'Add service', submit: service ? 'Save' : 'Add service',
    body: h('div', { class: 'form-grid' }, field('Name', input('name', { value: service?.name, autofocus: true, placeholder: 'General consultation' }), { span: true }),
      field('Length in minutes', input('duration_min', { type: 'number', min: 5, max: 480, step: 5, value: service?.duration_min ?? 15 })),
      field('Price', input('price_cents', { inputmode: 'decimal', value: service ? fromCents(service.price_cents) : '', placeholder: '0.00' })),
      field('Offered by', select('doctor_id', [['', 'Every doctor'], ...doctors.map((d) => [d.id, d.full_name])], { value: service?.doctor_id ?? '' }), { span: true }),
      h('div', { class: 'span-2' }, check('bookable', 'Patients can book this online', service ? Boolean(service.bookable) : true))),
    async onSubmit(form) {
      const f = form.elements;
      const price = toCents(f.price_cents.value);
      if (Number.isNaN(price)) throw new ApiError('', 400, { price_cents: 'Enter an amount, such as 65.00.' });
      const payload = { name: f.name.value, duration_min: Number(f.duration_min.value), price_cents: price, doctor_id: f.doctor_id.value, bookable: f.bookable.checked };
      await (service ? api.put(`/admin/services/${service.id}`, payload) : api.post('/admin/services', payload));
      forgetDirectory();
      toast(`${payload.name} is saved.`);
      await load();
    },
  });
  const setActive = async (s, active) => {
    try {
      await api.post(`/admin/services/${s.id}/active`, { active });
      forgetDirectory();
      toast(active ? `${s.name} can be booked again.` : `${s.name} is retired. Existing appointments keep it.`);
      await load();
    } catch (error) { report(error); }
  };
  replace(actions, h('button', { class: 'btn btn-primary', type: 'button', onClick: () => save() }, icon('plus'), 'Add service'));
  async function load() {
    const data = await api.get('/admin/services');
    doctors = data.doctors;
    const by = (s) => (s.doctor_id ? doctors.find((d) => d.id === s.doctor_id)?.full_name ?? 'Nobody at present' : 'Every doctor');
    replace(body, h('div', { class: 'panel table-wrap' }, data.services.length ? h('table', null, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Service'), h('th', { scope: 'col', class: 'right' }, 'Length'), h('th', { scope: 'col', class: 'right' }, 'Price'), h('th', { scope: 'col' }, 'Offered by'), h('th', { scope: 'col' }, 'Booking'), h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Actions')))),
      h('tbody', null, data.services.map((s) => h('tr', null, h('td', null, h('strong', null, s.name)), h('td', { class: 'num right nowrap' }, `${s.duration_min} min`), h('td', { class: 'num right' }, money(s.price_cents)), h('td', null, by(s)),
        h('td', null, !s.active ? pill('completed', 'Retired') : s.bookable ? 'Online and at the desk' : 'At the desk only'),
        h('td', { class: 'right' }, h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': `More for ${s.name}`, 'aria-haspopup': 'menu', onClick: (e) => openMenu(e.currentTarget, s.active
          ? [{ label: 'Edit', onSelect: () => save(s) }, { label: 'Retire service', danger: true, onSelect: () => setActive(s, false) }] : [{ label: 'Bring back', onSelect: () => setActive(s, true) }]) }, icon('more'))))))) : empty('No services yet', 'Add what you offer so patients can be booked.')));
  }
  await load();
}

/* ---------- clinic ---------- */
async function clinicTab(body) {
  const c = await api.get('/admin/clinic');
  const button = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save clinic');
  let logo = c.logo_url;
  const file = h('input', { type: 'file', name: 'logo_url', accept: 'image/png,image/jpeg,image/webp', class: 'input', onChange: async () => {
    if (!file.files[0]) return;
    try { logo = await shrinkLogo(file.files[0]); drawLogo(); } catch { toast('That file could not be read as an image. Use a PNG, JPEG or WebP.', { error: true }); }
    file.value = '';
  } });
  const preview = h('div', { class: 'logo-preview' });
  const drawLogo = () => replace(preview, logo ? [h('img', { src: logo, alt: 'Your logo' }), h('button', { class: 'btn', type: 'button', onClick: () => { logo = null; drawLogo(); } }, 'Remove logo')] : h('p', { class: 'muted small' }, 'No logo. Documents show the clinic’s name.'));
  drawLogo();
  const symbol = h('span');
  const showSymbol = () => { symbol.textContent = `Shown as ${new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.value, currencyDisplay: 'narrowSymbol' }).format(1250)}.${c.currency_locked ? ' Fixed once the first invoice exists.' : ''}`; };
  const currency = select('currency', currencies(), { value: c.currency, disabled: c.currency_locked });
  const form = h('form', { class: 'panel pad stack narrow-form', novalidate: true, onSubmit: (event) => {
    event.preventDefault();
    clearErrors(form);
    busy(button, async () => {
      try {
        const f = form.elements;
        await api.put('/admin/clinic', { name: f.name.value, phone: f.phone.value, address: f.address.value, timezone: f.timezone.value, currency: currency.value, brand_color: f.brand_color.value, footer_note: f.footer_note.value, logo_url: logo });
        toast('Clinic saved.');
        dispatchEvent(new Event('session-changed'));
      } catch (error) { showErrors(form, error); }
    });
  } }, notice(), field('Clinic name', input('name', { value: c.name })), h('div', { class: 'form-grid' }, field('Phone', input('phone', { type: 'tel', value: c.phone }), { optional: true }), field('Address', input('address', { value: c.address }), { optional: true }),
    field('Time zone', select('timezone', timezones(), { value: c.timezone })), field('Currency', currency, { hint: symbol })),
  h('h2', null, 'Prescriptions and receipts'),
  h('div', { class: 'form-grid' }, field('Logo', file, { hint: 'PNG, JPEG or WebP.' }), field('Accent colour', input('brand_color', { type: 'color', value: c.brand_color, class: 'input colour' })), h('div', { class: 'span-2' }, preview),
    field('Footer note', textarea('footer_note', { value: c.footer_note, rows: 2, maxlength: 300, placeholder: 'Printed at the foot of every document' }), { optional: true, span: true })),
  h('p', { class: 'small muted' }, 'Phone and address appear on your booking page, invoices and prescriptions.'),
  h('p', null, 'Booking page: ', h('a', { href: `/book/${c.slug}`, target: '_blank' }, `${location.host}/book/${c.slug}`)), button);
  currency.addEventListener('change', showSymbol);
  showSymbol();
  replace(body, form);
}

/** Prints sharply at 40 mm wide, and stays small enough to live in the clinic’s settings. */
async function shrinkLogo(file) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 560 / image.width, 280 / image.height);
  const canvas = h('canvas', { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) });
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = canvas.toDataURL('image/png');
  return png.length < 180_000 ? png : canvas.toDataURL('image/webp', 0.85);
}
