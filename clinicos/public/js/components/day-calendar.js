import { h, icon } from '../dom.js';
import { clock, STATUS, toMinutes, toTime } from '../format.js';

const PX_PER_MIN = 1.8; // a 15-minute visit is then tall enough to read and to tap

/** Side-by-side lanes for appointments that overlap in time. */
export function layoutLanes(appointments) {
  const placed = [];
  let cluster = [];
  let clusterEnd = -1;
  const close = () => { const lanes = Math.max(0, ...cluster.map((c) => c.lane + 1)); cluster.forEach((c) => { c.lanes = lanes; }); cluster = []; };
  for (const a of [...appointments].sort((x, y) => x.start_time.localeCompare(y.start_time))) {
    const start = toMinutes(a.start_time);
    const end = start + Math.max(a.duration_min, 15);
    if (start >= clusterEnd) close();
    const taken = new Set(cluster.filter((c) => c.end > start).map((c) => c.lane));
    let lane = 0;
    while (taken.has(lane)) lane += 1;
    const item = { a, start, end, lane, lanes: 1 };
    cluster.push(item);
    placed.push(item);
    clusterEnd = Math.max(clusterEnd, end);
  }
  close();
  return placed;
}

/** One column per doctor. Clicking an empty stretch starts a booking there. */
export function dayCalendar({ doctors: current, appointments, timeOff = [], nowTime, onPick, onOpen, onRemind }) {
  // Someone who has left keeps a column on days they had appointments.
  const left = new Map(appointments.filter((a) => !current.some((d) => d.id === a.doctor_id)).map((a) => [a.doctor_id, { id: a.doctor_id, full_name: a.doctor_name, left: true }]));
  const doctors = [...current, ...left.values()];
  const shown = appointments.filter((a) => a.status !== 'cancelled');
  const starts = [...current.map((d) => toMinutes(d.work_start)), ...shown.map((a) => toMinutes(a.start_time))];
  const ends = [...current.map((d) => toMinutes(d.work_end)), ...shown.map((a) => toMinutes(a.start_time) + a.duration_min)];
  const from = Math.floor(Math.min(...starts) / 60) * 60;
  const to = Math.min(1440, Math.ceil(Math.max(...ends) / 60) * 60);
  const y = (min) => `${(min - from) * PX_PER_MIN}px`;
  const hours = Array.from({ length: (to - from) / 60 }, (_, i) => from + i * 60);

  const column = (doctor) => {
    const own = shown.filter((a) => a.doctor_id === doctor.id);
    const away = timeOff.filter((o) => !o.doctor_id || o.doctor_id === doctor.id).map((o) => {
      const [start, end] = [Math.max(from, o.start_time ? toMinutes(o.start_time) : 0), Math.min(to, o.end_time ? toMinutes(o.end_time) : 1440)];
      return end > start && h('div', { class: 'cal-away', style: { top: y(start), height: `${(end - start) * PX_PER_MIN}px` } }, h('span', null, o.doctor_id ? 'Away' : 'Clinic closed', o.note && `: ${o.note}`));
    });
    return h('div', { class: 'cal-col', onClick: (event) => {
      if (doctor.left || event.target.closest('.cal-item')) return;
      const offset = event.clientY - event.currentTarget.getBoundingClientRect().top;
      onPick({ doctorId: doctor.id, time: toTime(Math.min(1425, from + Math.floor(offset / PX_PER_MIN / 15) * 15)) });
    } }, away, layoutLanes(own).map(({ a, start, end, lane, lanes }) => h('div', {
      class: 'cal-item', data: { status: a.status },
      title: `${clock(a.start_time)} ${a.patient_name}, ${a.service_name} (${STATUS[a.status]})`,
      style: { top: y(start), height: `${(end - start) * PX_PER_MIN - 2}px`, left: `${(lane / lanes) * 100}%`, width: `calc(${100 / lanes}% - 3px)` },
    }, h('button', { type: 'button', class: 'cal-open', 'aria-haspopup': 'menu', onClick: (event) => onOpen(a, event.currentTarget) }, h('span', { class: 'cal-name' }, a.patient_name), h('span', { class: 'cal-meta num' }, clock(a.start_time)), h('span', { class: 'sr-only' }, `, ${a.service_name}, ${STATUS[a.status]}`)),
    ['scheduled', 'no_show'].includes(a.status) && h('button', { type: 'button', class: `cal-remind${a.reminded_at ? ' is-done' : ''}`, title: a.reminded_at ? 'Reminder sent. Send another' : 'Send reminder', 'aria-label': `${a.reminded_at ? 'Reminder sent. Send another to' : 'Send reminder to'} ${a.patient_name}`, onClick: () => onRemind(a) }, icon(a.reminded_at ? 'check' : 'message')))));
  };
  const now = nowTime === undefined ? null : toMinutes(nowTime);
  return h('div', { class: 'calendar', style: { '--cols': doctors.length } },
    h('div', { class: 'cal-head' }, h('span'), doctors.map((d) => h('div', { class: 'cal-doctor' }, d.full_name))),
    h('div', { class: 'cal-body', style: { height: y(to), '--hour': `${60 * PX_PER_MIN}px` } },
      h('div', { class: 'cal-hours num' }, hours.map((m) => h('span', { style: { top: y(m) } }, clock(toTime(m))))),
      doctors.map(column),
      now !== null && now >= from && now <= to && h('div', { class: 'cal-now', style: { top: y(now) } })));
}
