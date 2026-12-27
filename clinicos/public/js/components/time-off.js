import { api } from '../api.js';
import { h, icon, replace } from '../dom.js';
import { clock, longDate, plural, shortDate } from '../format.js';
import { can, me } from '../state.js';
import { busy, empty, field, input, openForm, report, select, toast, uid } from '../ui.js';
import { loadDirectory, openMove } from './appointment-forms.js';

const days = (o) => (o.start_date === o.end_date ? longDate(o.start_date) : `${shortDate(o.start_date)} to ${shortDate(o.end_date)}`);
export const hoursAway = (o) => (o.start_time ? `${clock(o.start_time)} to ${clock(o.end_time)}` : 'All day');

async function addTimeOff(today, date, onAdded) {
  const { doctors } = await loadDirectory();
  const everyone = can('schedule:manage');
  const who = select('doctor_id', everyone ? [...doctors.map((d) => [d.id, d.full_name]), ['', 'Whole clinic closed']] : [[me().id, me().full_name]]);
  const first = input('start_date', { type: 'date', min: today, value: date });
  const last = input('end_date', { type: 'date', min: today, value: date });
  first.addEventListener('change', () => { if (last.value < first.value) last.value = first.value; });
  const allDay = h('input', { type: 'checkbox', checked: true });
  const hours = h('div', { class: 'form-grid span-2', hidden: true }, field('From', input('start_time', { type: 'time' })), field('Until', input('end_time', { type: 'time' })));
  allDay.addEventListener('change', () => { hours.hidden = allDay.checked; });
  openForm({
    title: 'Add time off', submit: 'Add time off',
    body: h('div', { class: 'form-grid' }, h('div', { class: 'span-2' }, field('Who is away', who)), field('First day', first), field('Last day', last),
      h('label', { class: 'check span-2' }, allDay, h('span', null, 'All day')), hours, field('Note', input('note', { maxlength: 120, placeholder: 'Holiday, conference, public holiday' }), { optional: true, span: true })),
    async onSubmit(form) {
      const f = form.elements;
      const { affected } = await api.post('/time-off', {
        doctor_id: who.value, start_date: first.value, end_date: last.value, note: f.note.value,
        start_time: allDay.checked ? null : f.start_time.value, end_time: allDay.checked ? null : f.end_time.value,
      });
      toast(affected.length ? `Time off added. ${plural(affected.length, 'booked patient')} ${affected.length === 1 ? 'needs' : 'need'} another time.` : 'Time off added.');
      await onAdded();
    },
  });
}

/** Who is away from now on, and which booked patients that leaves without an appointment. */
export async function openTimeOff({ today, date }) {
  const titleId = uid('dialog');
  const list = h('div');
  const load = async () => {
    const { time_off: entries } = await api.get('/time-off');
    replace(list, entries.length ? h('ul', { class: 'away-list' }, entries.map((o) => h('li', null,
      h('div', { class: 'away-row' }, h('div', null, h('strong', null, o.doctor_name ?? 'Whole clinic closed'), h('p', { class: 'small muted' }, `${days(o)}, ${hoursAway(o).toLowerCase()}${o.note ? `. ${o.note}` : ''}`)),
        o.can_remove && h('button', { class: 'btn', type: 'button', 'aria-label': `Remove time off for ${o.doctor_name ?? 'the whole clinic'}, ${days(o)}`, onClick: (e) => busy(e.currentTarget, async () => {
          try { await api.post(`/time-off/${o.id}/remove`); toast('Time off removed.'); await load(); } catch (error) { report(error); }
        }) }, 'Remove')),
      o.affected.length > 0 && h('div', { class: 'away-affected' }, h('p', { class: 'small' }, h('strong', null, `${plural(o.affected.length, 'booked patient')} to move or cancel`)),
        h('ul', null, o.affected.map((a) => h('li', { class: 'away-row' }, h('span', null, `${a.patient_name}, `, h('span', { class: 'num' }, `${shortDate(a.appt_date)} at ${clock(a.start_time)}`)),
          h('button', { class: 'btn', type: 'button', onClick: () => openMove(a.id, a.appt_date, { onDone: () => load().catch(report) }).catch(report) }, 'Move')))))))) : empty('Nobody is away', 'Add holidays and other time off so nobody can be booked then.'));
  };
  const add = h('button', { class: 'btn btn-primary', type: 'button', onClick: () => addTimeOff(today, date, load).catch(report) }, icon('plus'), 'Add time off');
  const dialog = h('dialog', { class: 'wide', 'aria-labelledby': titleId }, h('header', { class: 'dialog-head' }, h('h2', { id: titleId }, 'Time off'), h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': 'Close', onClick: () => dialog.close() }, icon('close'))),
    h('div', { class: 'dialog-body' }, list), h('footer', { class: 'dialog-foot' }, (can('schedule:manage') || can('clinical:write')) && add));
  dialog.addEventListener('close', () => dialog.remove());
  await load();
  document.body.append(dialog);
  dialog.showModal();
}
