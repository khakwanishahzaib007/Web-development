import { api } from '../api.js';
import { setupCard } from './welcome.js';
import { loadDirectory, openMove, openNewAppointment, openWalkIn } from '../components/appointment-forms.js';
import { openTimeOff } from '../components/time-off.js';
import { dayCalendar } from '../components/day-calendar.js';
import { openInvoiceForm } from '../components/invoice-form.js';
import { openReminder, reminderBadge } from '../components/reminder.js';
import { h, icon, replace } from '../dom.js';
import { addDays, clock, dayDate, instantClock, longDate, minutes, STATUS } from '../format.js';
import { go } from '../router.js';
import { can, clinic, live, me, state } from '../state.js';
import { busy, confirm, empty, openMenu, pill, report, segmented, toast } from '../ui.js';

const GROUPS = [
  ['in_consultation', 'In consultation'], ['checked_in', 'Waiting room'], ['scheduled', 'Still to arrive'], ['done', 'Finished'],
];
const waitLevel = (min) => (min >= 30 ? 'long' : min >= 15 ? 'medium' : 'short');

/** What a new clinic still needs before anyone can be booked. */
function setupPanel(doctors, services) {
  const step = (done, title, text, href, action) => h('li', { data: { done: String(done) } }, h('div', null, h('strong', null, title), h('p', { class: 'muted' }, done ? 'Done' : text)),
    !done && can('clinic:manage') && h('a', { class: 'btn', href }, action));
  return h('section', { class: 'panel setup' }, h('h1', null, `Set up ${clinic().name}`),
    h('p', { class: 'muted' }, can('clinic:manage') ? 'The queue and your booking page open once both of these are in place.' : 'The clinic’s owner needs to finish these before the queue opens.'),
    h('ul', null, step(doctors.length > 0, 'Add who sees patients', 'Invite a doctor, or mark yourself as seeing patients.', '/welcome?step=doctor', 'Add a doctor'),
      step(services.length > 0, 'Add your services', 'What you offer, how long it takes and what it costs.', '/welcome?step=service', 'Add a service')));
}

export async function todayView(root) {
  const { doctors, services } = await loadDirectory();
  if (!doctors.length || !services.length) {
    replace(root, setupPanel(doctors, services));
    return { title: 'Today', keys: { n() {}, w() {} } };
  }
  let queue = [];
  let day = { date: null, today: null, appointments: [] };
  let calendarDate = null;
  let skew = 0; // server clock minus this device's clock
  let who = doctors.some((d) => d.id === me().id) ? me().id : 'all';

  const setup = state.session.onboarding && can('clinic:manage') ? await setupCard() : null;
  const summary = h('p', { class: 'muted' });
  const title = h('h1');
  const list = h('div', { class: 'queue-list' });
  const calendar = h('div', { class: 'cal-scroll' });
  const dateLabel = h('span', { class: 'cal-date', 'aria-live': 'polite' });
  const backToToday = h('button', { class: 'btn btn-quiet', type: 'button', onClick: () => showDay(day.today) }, 'Today');
  const visible = (rows) => rows.filter((a) => who === 'all' || a.doctor_id === who);
  const since = (iso) => Math.max(0, (Date.now() + skew - Date.parse(iso)) / 60000);

  replace(root, setup,
    h('header', { class: 'page-head' }, h('div', null, title, summary), h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', title: 'Shortcut: N', onClick: newAppointment }, icon('plus'), 'New appointment'),
      h('button', { class: 'btn btn-primary', type: 'button', title: 'Shortcut: W', onClick: () => openWalkIn().catch(report) }, icon('walkin'), 'Walk-in check-in'))),
    h('div', { class: 'toolbar' }, segmented('Show doctor', [['all', 'All doctors'], ...doctors.map((d) => [d.id, d.full_name])], who, (value) => { who = value; draw(); })),
    h('div', { class: 'split' },
      h('section', { class: 'panel', 'aria-labelledby': 'queue-title' }, h('h2', { id: 'queue-title', class: 'panel-title' }, 'Queue'), list),
      h('section', { class: 'panel', 'aria-label': 'Calendar' },
        h('div', { class: 'panel-title cal-bar' }, h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': 'Previous day', onClick: () => showDay(addDays(calendarDate, -1)) }, icon('left')),
          h('h2', null, dateLabel), h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': 'Next day', onClick: () => showDay(addDays(calendarDate, 1)) }, icon('right')), backToToday,
          h('button', { class: 'btn', type: 'button', onClick: () => openTimeOff({ today: day.today, date: calendarDate < day.today ? day.today : calendarDate }).catch(report) }, 'Time off')), calendar)));

  function newAppointment() { openNewAppointment({ date: calendarDate, onDone: (a) => showDay(a.appt_date) }).catch(report); }

  async function move(a, status, button) {
    await busy(button, async () => {
      try {
        const updated = await api.post(`/appointments/${a.id}/status`, { status });
        if (status === 'in_consultation' && a.doctor_id === me().id) { go(`/visits/${updated.visit_id}`); return; }
        toast({
          checked_in: `${a.patient_name} is in the waiting room with token ${updated.token}.`, in_consultation: `${a.patient_name} is with ${a.doctor_name}.`,
          completed: `${a.patient_name}’s visit is complete.`, no_show: `${a.patient_name} is marked as a no-show.`,
          scheduled: `${a.patient_name}’s check-in was undone.`, cancelled: `${a.patient_name}’s appointment is cancelled.`,
        }[status]);
      } catch (error) { report(error); }
      await load();
    });
  }
  const askCancel = (a) => confirm({
    title: 'Cancel this appointment?', text: `${a.patient_name} will be removed from the queue. To see them later you will need to book again.`,
    action: 'Cancel appointment', onConfirm: () => move(a, 'cancelled'),
  });

  const remind = (a) => openReminder({ appointment: a.id }).catch(report);

  function primaryAction(a) {
    const act = (label, status, primary = true) => h('button', { class: `btn ${primary ? 'btn-primary' : ''}`, type: 'button', data: { row: a.id }, onClick: (e) => move(a, status, e.currentTarget) }, label);
    if (a.status === 'scheduled') return act('Check in', 'checked_in', false);
    if (a.status === 'checked_in') return act('Start consultation', 'in_consultation');
    if (a.status === 'in_consultation') {
      return a.doctor_id === me().id ? h('a', { class: 'btn btn-primary', href: `/visits/${a.visit_id}`, data: { row: a.id } }, 'Open notes') : act('Complete', 'completed', false);
    }
    if (a.status === 'no_show') return act('Arrived late', 'checked_in', false);
    if (a.status === 'completed' && can('billing:write')) {
      if (a.invoice_id) return h('a', { class: 'btn', href: `/billing/${a.invoice_id}`, data: { row: a.id } }, 'View invoice');
      if (a.visit_id) return h('button', { class: 'btn', type: 'button', data: { row: a.id }, onClick: () => openInvoiceForm({ visit: { ...a, id: a.visit_id }, onDone: (i) => go(`/billing/${i.id}`) }).catch(report) }, 'Create invoice');
    }
    return h('a', { class: 'btn', href: `/patients/${a.patient_id}`, data: { row: a.id } }, 'View patient');
  }
  function moreActions(a) {
    const items = [{ label: 'Open patient record', onSelect: () => go(`/patients/${a.patient_id}`) }, { label: 'Send reminder', onSelect: () => remind(a) }];
    if (a.status === 'scheduled' || (a.status === 'no_show' && a.source !== 'walk_in')) {
      items.push({ label: a.status === 'no_show' ? 'Book another time' : 'Move appointment', onSelect: () => openMove(a.id, a.appt_date, { onDone: (moved) => showDay(moved.appt_date) }).catch(report) });
    }
    if (a.status === 'scheduled' && a.appt_date <= day.today) items.push({ label: 'Mark as no-show', onSelect: () => move(a, 'no_show') });
    if (a.status === 'scheduled') items.push({ label: 'Cancel appointment', danger: true, onSelect: () => askCancel(a) });
    if (a.status === 'checked_in') {
      if (a.source !== 'walk_in') items.push({ label: 'Undo check-in', onSelect: () => move(a, 'scheduled') });
      items.push({ label: 'Left without being seen', danger: true, onSelect: () => askCancel(a) });
    }
    if (a.status === 'in_consultation') {
      if (a.doctor_id === me().id) items.push({ label: 'Complete visit', onSelect: () => move(a, 'completed') });
      items.push({ label: 'Send back to waiting room', onSelect: () => move(a, 'checked_in') });
    }
    if (a.status === 'completed' && can('clinical:read')) items.push({ label: 'Print prescription', onSelect: () => window.open(`/print/prescription/${a.visit_id}`, '_blank', 'noopener') });
    if (a.status === 'completed' && a.invoice_id && can('billing:read')) items.push({ label: 'Print receipt', onSelect: () => window.open(`/print/invoice/${a.invoice_id}`, '_blank', 'noopener') });
    if (a.status === 'completed') items.push({ label: 'Reopen consultation', onSelect: () => move(a, 'in_consultation') });
    return items;
  }
  function timing(a) {
    if (a.status === 'checked_in') {
      const waited = since(a.checked_in_at);
      return h('span', { class: 'wait num', data: { level: waitLevel(waited), since: a.checked_in_at }, title: `Checked in at ${instantClock(a.checked_in_at, clinic().timezone)}` }, `${minutes(waited)} wait`);
    }
    if (a.status === 'in_consultation') return h('span', { class: 'wait num', data: { level: 'with', since: a.consult_started_at } }, `${minutes(since(a.consult_started_at))} in`);
    if (a.status === 'scheduled') return a.start_time < nowTime() ? h('span', { class: 'wait', data: { level: 'medium' } }, 'Late') : null;
    return pill(a.status, STATUS[a.status]);
  }
  const nowTime = () => new Date(Date.now() + skew).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: clinic().timezone });

  function row(a) {
    return h('li', { class: 'queue-row', data: { status: a.status } },
      h('span', { class: 'ticket', data: { status: a.status } }, a.token ? h('span', null, h('span', { class: 'sr-only' }, 'Token '), a.token) : a.status === 'scheduled' ? clock(a.start_time).replace(/\s?[AP]M/i, '') : '–'),
      h('div', { class: 'queue-who' }, h('div', { class: 'flagged' }, h('a', { class: 'name', href: `/patients/${a.patient_id}` }, a.patient_name), timing(a)),
        h('p', { class: 'small muted' }, who === 'all' && doctors.length > 1 ? `${a.service_name} with ${a.doctor_name}` : a.service_name, a.source === 'walk_in' ? ', walk-in' : a.source === 'online' ? ', booked online' : ''),
        a.patient_allergies.length > 0 && h('p', { class: 'small allergy' }, icon('alert'), `Allergic to ${a.patient_allergies.join(', ')}`),
        a.reminded_at && h('p', { title: `At ${instantClock(a.reminded_at, clinic().timezone)}` }, reminderBadge())),
      h('div', { class: 'queue-act' },
        // Only while there is a visit to remind about. For anyone else it stays in the menu.
        ['scheduled', 'no_show'].includes(a.status) && h('button', { class: 'btn btn-quiet btn-icon', type: 'button', title: 'Send reminder', 'aria-label': `Send reminder to ${a.patient_name}`, onClick: () => remind(a) }, icon('message')),
        primaryAction(a),
        h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': `More for ${a.patient_name}`, 'aria-haspopup': 'menu', onClick: (e) => openMenu(e.currentTarget, moreActions(a)) }, icon('more'))));
  }

  function draw() {
    const rows = visible(queue).filter((a) => a.status !== 'cancelled');
    const of = (key) => rows.filter((a) => (key === 'done' ? ['completed', 'no_show'].includes(a.status) : a.status === key))
      .sort((a, b) => (key === 'scheduled' ? a.start_time.localeCompare(b.start_time) : (a.token ?? 1e9) - (b.token ?? 1e9)));
    const waiting = of('checked_in');
    summary.textContent = `${waiting.length} waiting, ${of('in_consultation').length} in consultation, ${of('scheduled').length} still to arrive`;
    // Redrawing must not steal the keyboard position from someone working down the list.
    const focused = document.activeElement?.dataset.row;
    replace(list, rows.length ? GROUPS.map(([key, label]) => {
      const group = of(key);
      if (!group.length && key !== 'checked_in') return null;
      return h('section', null, h('h3', { class: 'group-title' }, label, h('span', { class: 'muted num' }, ` ${group.length}`)),
        group.length ? h('ul', null, group.map(row)) : h('p', { class: 'muted group-empty' }, 'Nobody is waiting.'));
    }) : empty('No appointments today', 'Check in a walk-in or book an appointment to start the queue.'));
    if (focused) list.querySelector(`[data-row="${focused}"]`)?.focus();

    const isToday = calendarDate === day.today;
    dateLabel.textContent = dayDate(calendarDate);
    backToToday.hidden = isToday;
    const top = calendar.scrollTop;
    replace(calendar, dayCalendar({
      doctors: doctors.filter((d) => who === 'all' || d.id === who), appointments: visible(day.appointments), timeOff: day.time_off, nowTime: isToday ? nowTime() : undefined,
      onPick: ({ doctorId, time }) => {
        if (calendarDate < day.today) { toast('That day has passed. Choose a later date to book.', { error: true }); return; }
        openNewAppointment({ doctorId, time, date: calendarDate, onDone: (a) => showDay(a.appt_date) }).catch(report);
      },
      onRemind: remind,
      onOpen: (a, anchor) => openMenu(anchor, moreActions(a)),
    }));
    calendar.scrollTop = top;
  }

  let request = 0;
  async function load() {
    const mine = ++request;
    try {
      const today = await api.get('/appointments');
      const other = calendarDate && calendarDate !== today.today ? await api.get('/appointments', { date: calendarDate }) : today;
      if (mine !== request) return;
      skew = Date.parse(today.now) - Date.now();
      queue = today.appointments;
      day = other;
      calendarDate ??= today.today;
      title.textContent = longDate(today.today);
      draw();
    } catch (error) { report(error); }
  }
  function showDay(date) { calendarDate = date; return load(); }

  await load();
  /** Opens the calendar where the action is. */
  const shown = () => {
    const target = calendar.querySelector('.cal-now') ?? calendar.querySelector('.cal-item');
    if (target) calendar.scrollTop = Math.max(0, target.offsetTop - 160);
  };
  const off = live.on(['queue', 'billing'], load);
  const tick = setInterval(() => {
    for (const badge of list.querySelectorAll('[data-since]')) {
      const m = since(badge.dataset.since);
      const consulting = badge.dataset.level === 'with';
      badge.textContent = `${minutes(m)} ${consulting ? 'in' : 'wait'}`;
      if (!consulting) badge.dataset.level = waitLevel(m);
    }
  }, 10_000);
  const step = (by) => {
    const actions = [...list.querySelectorAll('[data-row]')];
    const at = actions.indexOf(document.activeElement);
    const next = actions[at < 0 ? 0 : Math.max(0, Math.min(actions.length - 1, at + by))];
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  };
  return { title: 'Today', shown, keys: { j: () => step(1), k: () => step(-1), n: newAppointment }, destroy() { off(); clearInterval(tick); } };
}
