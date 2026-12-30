import { api } from '../api.js';
import { openMove, openNewAppointment, openWalkIn } from '../components/appointment-forms.js';
import { openReminder } from '../components/reminder.js';
import { openInvoiceForm } from '../components/invoice-form.js';
import { patientFields } from '../components/patient-fields.js';
import { prescriptionList } from '../components/prescription-builder.js';
import { h, icon, replace } from '../dom.js';
import { age, clock, invoiceNo, money, mrn, plural, shortDate, STATUS } from '../format.js';
import { go } from '../router.js';
import { can, clinic, live, me } from '../state.js';
import { empty, openForm, pill, printLink, report, toast } from '../ui.js';

const KIND = { appointment: 'Appointment reminder', follow_up: 'Follow-up visit', balance: 'Pending balance', missed: 'Missed appointment' };

/** Allergies are never hidden: "none recorded" is said out loud. */
export const alerts = (patient) => h('div', { class: 'alerts' },
  patient.allergies.length ? h('p', { class: 'alert-allergy' }, icon('alert'), h('span', null, h('strong', null, 'Allergic to '), patient.allergies.join(', '))) : h('p', { class: 'muted' }, 'No allergies recorded'),
  patient.flags.length > 0 && h('div', { class: 'chips' }, patient.flags.map((f) => h('span', { class: 'chip' }, f))));

export async function patientView(root, { id }) {
  let data;
  const paint = () => {
    const { patient: p, visits, upcoming, balance_cents: balance, reminders } = data;
    const remind = (template) => openReminder({ patient: p.id, template }).catch(report);
    const reload = () => load().catch(report);
    const edit = () => {
      const fields = patientFields(p);
      openForm({ title: 'Edit patient', submit: 'Save patient', wide: true, body: fields.el, async onSubmit() {
        await api.put(`/patients/${p.id}`, fields.values());
        toast('Patient saved.');
        await load();
      } });
    };
    const fact = (label, value) => [h('dt', null, label), h('dd', { class: value ? '' : 'muted' }, value || 'Not recorded')];
    const active = visits.find((v) => v.appointment_status === 'in_consultation' && v.doctor_id === me().id);

    const visitCard = (v) => h('li', { class: 'visit' }, h('div', { class: 'visit-date num' }, shortDate(v.visit_date)),
      h('article', null, h('header', null, h('div', null, h('h3', null, v.diagnosis || v.reason || v.service_name || 'Visit'),
        h('p', { class: 'small muted' }, [v.service_name, v.doctor_name].filter(Boolean).join(' with '))),
      v.appointment_status === 'in_consultation' && pill('in_consultation', STATUS.in_consultation)),
      v.diagnosis && v.reason && h('p', null, h('span', { class: 'muted' }, 'Came in for: '), v.reason),
      v.notes ? h('p', { class: 'notes' }, v.notes) : !v.redacted && h('p', { class: 'muted' }, 'No notes written yet.'),
      v.prescriptions?.length > 0 && h('div', { class: 'rx-block' }, h('h4', null, 'Prescription'), prescriptionList(v.prescriptions)),
      v.follow_up_on && h('p', { class: 'small' }, h('span', { class: 'muted' }, 'Follow up on '), shortDate(v.follow_up_on), ' ', h('button', { class: 'text-btn', type: 'button', onClick: () => remind('follow_up') }, 'Send reminder')),
      h('div', { class: 'visit-actions' },
        can('clinical:write') && v.doctor_id === me().id && h('a', { class: 'btn', href: `/visits/${v.id}` }, v.notes ? 'Edit notes' : 'Write notes'),
        can('clinical:read') && (v.appointment_status === 'completed' || v.prescriptions?.length > 0) && printLink('prescription', v.id, 'Print prescription'),
        can('billing:read') && (v.invoice_id
          ? h('a', { class: 'btn', href: `/billing/${v.invoice_id}` }, invoiceNo(v.invoice_number), pill(v.invoice_status, STATUS[v.invoice_status]))
          : h('button', { class: 'btn', type: 'button', onClick: () => openInvoiceForm({ visit: v, onDone: (i) => go(`/billing/${i.id}`) }).catch(report) }, 'Create invoice')))));

    replace(root,
      h('header', { class: 'page-head' }, h('div', null, h('a', { class: 'back', href: '/patients' }, icon('left'), 'Patients'), h('h1', null, p.full_name),
        h('p', { class: 'muted num' }, [mrn(p.mrn), p.dob && `${age(p.dob)} years old`, p.sex && p.sex[0].toUpperCase() + p.sex.slice(1)].filter(Boolean).join(', '))),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onClick: edit }, 'Edit patient'),
        h('button', { class: 'btn', type: 'button', onClick: () => remind() }, icon('message'), 'Send reminder'),
        h('button', { class: 'btn', type: 'button', onClick: () => openNewAppointment({ patient: p, onDone: reload }).catch(report) }, 'New appointment'),
        active ? h('a', { class: 'btn btn-primary', href: `/visits/${active.id}` }, 'Continue consultation')
          : h('button', { class: 'btn btn-primary', type: 'button', onClick: () => openWalkIn({ patient: p, onDone: reload }).catch(report) }, 'Check in now'))),
      h('div', { class: 'profile' },
        h('aside', { class: 'stack' }, h('section', { class: 'panel pad' }, h('h2', null, 'Allergies and flags'), alerts(p)),
          h('section', { class: 'panel pad' }, h('h2', null, 'Details'), h('dl', { class: 'facts' },
            fact('Phone', p.phone), fact('Email', p.email && [p.email.split('@')[0], h('wbr'), `@${p.email.split('@')[1]}`, !p.reminders && ' (no reminders)']), fact('Date of birth', p.dob && shortDate(p.dob)), fact('Blood group', p.blood_group?.replace('-', '−')), fact('Address', p.address)),
            can('clinic:manage') && h('p', { class: 'record-log' }, h('a', { href: `/settings/audit?patient=${p.id}` }, 'Who opened this record'))),
          balance > 0 && h('section', { class: 'panel pad' }, h('h2', null, 'Balance due'), h('p', { class: 'balance num' }, money(balance)), h('button', { class: 'btn', type: 'button', onClick: () => remind('balance') }, icon('message'), 'Remind about balance')),
          upcoming.length > 0 && h('section', { class: 'panel pad' }, h('h2', null, 'Upcoming'), h('ul', { class: 'stack-sm' }, upcoming.map((a) => h('li', null,
            h('p', null, h('strong', { class: 'num' }, `${shortDate(a.appt_date)}, ${clock(a.start_time)}`)), h('p', { class: 'small muted' }, `${a.service_name} with ${a.doctor_name}`), a.status !== 'scheduled' ? pill(a.status, STATUS[a.status])
              : h('button', { class: 'text-btn', type: 'button', onClick: () => openMove(a.id, a.appt_date, { onDone: reload }).catch(report) }, 'Move'))))),
          reminders.length > 0 && h('section', { class: 'panel pad' }, h('h2', null, 'Reminders'), h('ul', { class: 'stack-sm' }, reminders.slice(0, 5).map((m) => h('li', null, h('p', null, KIND[m.template_name]), h('p', { class: 'small muted' }, `${m.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'}, ${m.status === 'sent' ? 'sent' : 'opened'} ${new Date(m.created_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: clinic().timezone })}`)))))),
        h('section', { class: 'panel pad', 'aria-labelledby': 'history' }, h('h2', { id: 'history' }, 'Visit history', h('span', { class: 'muted' }, ` ${plural(visits.length, 'visit')}`)),
          !can('clinical:read') && visits.length > 0 && h('p', { class: 'small muted' }, 'Notes and prescriptions are visible to doctors and the owner.'),
          visits.length ? h('ol', { class: 'timeline' }, visits.map(visitCard)) : empty('No visits yet', 'Visits appear here once a consultation starts.'))));
  };
  async function load() { data = await api.get(`/patients/${id}`); paint(); }
  await load();
  return { title: data.patient.full_name, destroy: live.on(['queue', 'visits', 'billing'], () => load().catch(report)) };
}
