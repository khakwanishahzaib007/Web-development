import { api } from '../api.js';
import { h, replace } from '../dom.js';
import { mrn, plural, shortDate } from '../format.js';
import { clinic, me } from '../state.js';
import { dataTable, empty, field, report, select, toast } from '../ui.js';

const ACTIONS = {
  'patient.view': 'Opened patient record', 'patient.create': 'Added patient', 'patient.update': 'Edited patient',
  'visit.view': 'Opened visit notes', 'visit.update': 'Edited visit notes',
  'time_off.add': 'Added time off', 'time_off.remove': 'Removed time off',
  'appointment.book': 'Booked appointment', 'appointment.move': 'Moved appointment', 'appointment.walk_in': 'Checked in walk-in', 'appointment.status': 'Moved in queue',
  'invoice.view': 'Opened invoice', 'invoice.create': 'Created invoice', 'invoice.update': 'Edited invoice', 'invoice.payment': 'Recorded payment', 'invoice.reverse': 'Reversed payments',
  'account.sign_in': 'Signed in', 'account.sign_out': 'Signed out', 'account.sign_in_failed': 'Failed sign-in', 'account.paused': 'Account paused after failed sign-ins',
  'account.password_changed': 'Changed password', 'account.password_reset': 'Reset password by link', 'account.reset_requested': 'Asked for a password reset', 'account.email_confirmed': 'Confirmed email', 'account.joined': 'Accepted invitation',
  'account.two_factor_on': 'Turned on two-factor', 'account.two_factor_off': 'Turned off two-factor', 'account.recovery_code_used': 'Used a recovery code',
  'staff.invite': 'Invited staff', 'staff.update': 'Edited staff', 'staff.link': 'Created sign-in link', 'staff.deactivate': 'Deactivated staff', 'staff.reactivate': 'Reactivated staff', 'staff.two_factor_cleared': 'Cleared two-factor',
  'service.create': 'Added service', 'service.update': 'Edited service', 'service.retire': 'Retired service', 'service.restore': 'Brought back service',
  'visit.print': 'Printed prescription', 'invoice.print': 'Printed receipt', 'reminder.open': 'Opened a reminder', 'reminder.sent': 'Marked a reminder as sent', 'clinic.reminders': 'Edited reminder wording',
  'inventory.create': 'Added stock item', 'inventory.update': 'Edited stock item', 'inventory.restock': 'Restocked', 'inventory.usage': 'Deducted stock', 'inventory.adjustment': 'Corrected stock count', 'inventory.remove': 'Removed stock item', 'inventory.restore': 'Brought back stock item',
  'prescription.create': 'Wrote prescription', 'prescription.update': 'Edited prescription', 'prescription.remove': 'Removed prescription', 'data.export': 'Exported data', 'clinic.plan': 'Changed plan',
  'clinic.registered': 'Registered clinic', 'clinic.update': 'Edited clinic details', 'clinic.email': 'Edited email settings', 'clinic.two_factor_policy': 'Changed two-factor rule',
};
const GROUPS = [['', 'Everything'], ['sensitive', 'Sensitive actions'], ['patient', 'Patient records'], ['visit', 'Visit notes'], ['prescription', 'Prescriptions'], ['appointment', 'Appointments'], ['time_off', 'Time off'], ['invoice', 'Billing'], ['account', 'Sign-ins and passwords'], ['inventory', 'Inventory'], ['reminder', 'Reminders'], ['staff', 'Staff'], ['service', 'Services'], ['clinic', 'Clinic settings'], ['data', 'Exports']];
const WORDS = { scheduled: 'Scheduled', checked_in: 'Checked in', in_consultation: 'In consultation', completed: 'Completed', no_show: 'No-show', cancelled: 'Cancelled',
  full_name: 'name', dob: 'date of birth', blood_group: 'blood group', follow_up_on: 'follow-up date', prescriptions: 'prescription', work_start: 'start time', work_end: 'finish time', work_days: 'working days',
  practises: 'sees patients', price_cents: 'price', duration_min: 'length', doctor_id: 'offered by', bookable: 'online booking', brand_color: 'accent colour', footer_note: 'footer note', logo_url: 'logo', reorder_level: 'reorder level', unit_cost: 'unit cost', expiry_date: 'expiry date', sku: 'code', reminders: 'email reminders', email_confirmations: 'confirmations', email_reminders: 'reminders', reminder_hours: 'reminder time', timezone: 'time zone' };
const describe = (entry) => {
  if (!entry.detail) return '';
  if (entry.action === 'appointment.status') return entry.detail.split(' > ').map((s) => WORDS[s] ?? s).join(' to ');
  if (entry.action === 'clinic.email' || (entry.action.endsWith('.update') && !/^(invoice|prescription)/.test(entry.action))) return `Changed ${entry.detail.split(', ').map((f) => WORDS[f] ?? f).join(', ')}`;
  return entry.detail;
};

/** A visit is known by its date. */
const subject = (text) => (/^\d{4}-\d{2}-\d{2}$/.test(text ?? '') ? shortDate(text) : text);

export async function securityTab(body) {
  const [{ require_two_factor }, { staff }] = await Promise.all([api.get('/admin/security'), api.get('/admin/staff')]);

  const policy = h('input', { type: 'checkbox', checked: require_two_factor, onChange: async () => {
    try {
      await api.put('/admin/security', { require_two_factor: policy.checked });
      toast(policy.checked ? 'Everyone now needs two-factor sign-in.' : 'Two-factor sign-in is optional.');
    } catch (error) { policy.checked = !policy.checked; report(error); }
  } });
  const without = staff.filter((s) => s.active && !s.two_factor);
  if (!me().two_factor && !require_two_factor) policy.disabled = true;
  replace(body, h('section', { class: 'panel pad' }, h('h2', null, 'Two-factor sign-in'), h('label', { class: 'check' }, policy, h('span', null, 'Require it for everyone at this clinic')),
    h('p', { class: 'small muted' }, me().two_factor ? (without.length ? `Not set up yet: ${without.map((s) => s.full_name).join(', ')}. They will be asked to when this is on.` : 'Everyone has it set up.') : 'Turn it on for yourself first, from the menu under your name.')));
}

export async function auditTab(body) {
  let patient = new URLSearchParams(location.search).get('patient');
  const [{ staff }, about] = await Promise.all([api.get('/admin/staff'), patient ? api.get(`/patients/${patient}`).catch(() => { patient = null; return null; }) : null]);
  const actor = select('actor', [['', 'Anyone'], ...staff.map((s) => [s.id, s.full_name])]);
  const group = select('group', GROUPS);
  const list = h('div');
  const seal = h('p', { class: 'small', role: 'status' }, h('span', { class: 'muted' }, 'Checking the log…'));
  const when = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: clinic().timezone });

  let entries = [];
  let request = 0;
  async function load(append = false) {
    const mine = ++request;
    try {
      const page = await api.get('/admin/audit', { actor: actor.value, group: group.value, patient, before: append ? entries.at(-1).seq : undefined });
      if (mine !== request) return;
      entries = append ? [...entries, ...page.entries] : page.entries;
      replace(list, entries.length ? dataTable(
        [{ label: 'When', num: true, nowrap: true, phone: 'plain' }, { label: 'Who', phone: 'plain' }, { label: 'What', phone: 'title' }, { label: 'Details', phone: 'wide' }, { label: 'From', num: true, className: 'small muted' }],
        entries.map((e) => ({ cells: [when(e.at), e.actor_name,
          [h('strong', null, ACTIONS[e.action] ?? e.action), (e.patient_name || e.subject) && h('p', { class: 'small' }, e.patient_name && h('a', { href: `/patients/${e.patient_id}` }, e.patient_name), e.patient_name && e.subject ? ', ' : '', subject(e.subject))],
          describe(e), e.ip?.replace(/^::ffff:/, '') ?? '–'] }))) : empty('Nothing recorded for this filter', 'Choose another person or kind of activity.'),
      page.more && h('div', { class: 'more' }, h('button', { class: 'btn', type: 'button', onClick: () => load(true) }, 'Show older entries')));
    } catch (error) { report(error); }
  }
  actor.addEventListener('change', () => load());
  group.addEventListener('change', () => load());
  replace(body, h('div', { class: 'stack' },
    h('section', { class: 'panel', 'aria-labelledby': 'audit-title' }, h('div', { class: 'pad audit-head' }, h('div', null, h('h2', { id: 'audit-title' }, about ? `Activity on ${about.patient.full_name}, ${mrn(about.patient.mrn)}` : 'Audit log'), seal,
      about && h('p', null, h('a', { href: '/settings/audit' }, 'Show the whole log'))), h('div', { class: 'audit-filters' }, field('Who', actor), field('Kind of activity', group))), list)));
  await load();
  api.get('/admin/audit/verify').then((v) => replace(seal, v.ok
    ? h('span', { class: 'muted' }, `${plural(v.entries, 'entry', 'entries')} in the whole log, none altered.`)
    : h('strong', { class: 'field-error' }, `Entry ${v.broken_at} was altered or removed. Contact whoever runs your server before relying on this log.`)), report);
}
