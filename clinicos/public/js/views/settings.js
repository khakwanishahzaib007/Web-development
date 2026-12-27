import { api, ApiError } from '../api.js';
import { forgetDirectory } from '../components/appointment-forms.js';
import { check, DAYS, practiceFields, profileFields, serviceFields, showLink } from '../components/setup-fields.js';
import { h, icon, replace } from '../dom.js';
import { clock, money } from '../format.js';
import { me } from '../state.js';
import { busy, clearErrors, confirm, empty, field, input, notice, openForm, openMenu, pill, report, select, showErrors, textarea, toast } from '../ui.js';
import { emailTab } from './email-settings.js';
import { remindersTab } from './reminder-settings.js';
import { exportTab } from './export.js';
import { planTab } from './plan.js';
import { auditTab, securityTab } from './security.js';

const ROLES = [['doctor', 'Doctor'], ['receptionist', 'Reception'], ['owner', 'Owner']];
const ROLE = Object.fromEntries(ROLES);
const ROLE_HINT = {
  doctor: 'Sees patients and writes notes. No access to billing or performance.',
  receptionist: 'Runs the queue, bookings and billing. Cannot read clinical notes.',
  owner: 'Full access, including billing, performance and these settings.',
};
const TABS = [['staff', 'Staff'], ['services', 'Services'], ['clinic', 'Clinic'], ['reminders', 'Reminders'], ['email', 'Email'], ['security', 'Security'], ['audit', 'Audit log'], ['plan', 'Billing and plan'], ['export', 'Export']];
const days = (list) => DAYS.filter(([n]) => list.split(',').includes(String(n))).map(([, d]) => d).join(', ');

export async function settingsView(root, { tab = 'staff' }) {
  if (!TABS.some(([key]) => key === tab)) throw new ApiError('Choose a section from Settings.', 404);
  const body = h('div');
  const actions = h('div', { class: 'actions' });
  replace(root, h('header', { class: 'page-head' }, h('h1', null, 'Settings'), actions),
    h('nav', { class: 'tabs', 'aria-label': 'Settings' }, TABS.map(([key, label]) => h('a', { href: `/settings/${key}`, 'aria-current': key === tab ? 'page' : null }, label))), body);
  await { staff: staffTab, services: servicesTab, clinic: clinicTab, reminders: remindersTab, email: emailTab, security: securityTab, audit: auditTab, plan: planTab, export: exportTab }[tab](body, actions);
  // On a phone the later sections start off the edge of the screen.
  return { title: 'Settings', shown: () => root.querySelector('.tabs [aria-current]').scrollIntoView({ inline: 'center', block: 'nearest' }) };
}

/* ---------- staff ---------- */
function staffForm(person, onSaved) {
  const role = select('role', ROLES, { value: person?.role ?? 'doctor' });
  const hint = h('p', { class: 'small muted' });
  const practises = check('practises', 'Sees patients', Boolean(person?.practises));
  const practice = practiceFields(person);
  const hours = practice.el;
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
        full_name: value('full_name'), email: value('email'), role: role.value, practises: practises.querySelector('input').checked, ...practice.read(),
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
  const save = (service) => {
    const fields = serviceFields(service, doctors);
    openForm({
      title: service ? `Edit ${service.name}` : 'Add service', submit: service ? 'Save' : 'Add service', body: fields.el,
      async onSubmit() {
        const payload = fields.read();
        await (service ? api.put(`/admin/services/${service.id}`, payload) : api.post('/admin/services', payload));
        forgetDirectory();
        toast(`${payload.name} is saved.`);
        await load();
      },
    });
  };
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
  const branded = c.branding_included;
  const button = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save clinic');
  let logo = c.logo_url;
  const file = h('input', { type: 'file', name: 'logo_url', accept: 'image/png,image/jpeg,image/webp', class: 'input', disabled: !branded, onChange: async () => {
    if (!file.files[0]) return;
    try { logo = await shrinkLogo(file.files[0]); drawLogo(); } catch { toast('That file could not be read as an image. Use a PNG, JPEG or WebP.', { error: true }); }
    file.value = '';
  } });
  const preview = h('div', { class: 'logo-preview' });
  const drawLogo = () => replace(preview, logo ? [h('img', { src: logo, alt: 'Your logo' }), h('button', { class: 'btn', type: 'button', onClick: () => { logo = null; drawLogo(); } }, 'Remove logo')] : h('p', { class: 'muted small' }, 'No logo. Documents show the clinic’s name.'));
  drawLogo();
  const profile = profileFields(c);
  const form = h('form', { class: 'panel pad stack narrow-form', novalidate: true, onSubmit: (event) => {
    event.preventDefault();
    clearErrors(form);
    busy(button, async () => {
      try {
        const f = form.elements;
        await api.put('/admin/clinic', { ...profile.read(), brand_color: f.brand_color.value, footer_note: f.footer_note.value, logo_url: logo });
        toast('Clinic saved.');
        dispatchEvent(new Event('session-changed'));
      } catch (error) { showErrors(form, error); }
    });
  } }, notice(), profile.el,
  h('h2', null, 'Prescriptions and receipts'),
  !branded && h('p', { class: 'info' }, 'Your own logo and accent colour are part of the Pro plan. Until then, documents use the standard look. ', h('a', { href: '/settings/plan' }, 'See plans')),
  h('div', { class: 'form-grid' }, field('Logo', file, { hint: 'PNG, JPEG or WebP.' }), field('Accent colour', input('brand_color', { type: 'color', value: c.brand_color, class: 'input colour', disabled: !branded })), h('div', { class: 'span-2' }, preview),
    field('Footer note', textarea('footer_note', { value: c.footer_note, rows: 2, maxlength: 300, placeholder: 'Printed at the foot of every document' }), { optional: true, span: true })),
  h('p', { class: 'small muted' }, 'Phone and address appear on your booking page, invoices and prescriptions.'),
  h('p', null, 'Booking page: ', h('a', { href: `/book/${c.slug}`, target: '_blank' }, `${location.host}/book/${c.slug}`)), button);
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
