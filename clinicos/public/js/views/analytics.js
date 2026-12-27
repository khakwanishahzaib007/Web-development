import { api } from '../api.js';
import { h, replace } from '../dom.js';
import { dayMonth, longDate, minutes, money, plural, shortDate, units } from '../format.js';
import { live } from '../state.js';
import { input, report } from '../ui.js';

const percent = (v) => `${Math.round(v * 100)}%`;

/** Rounds an axis up to 1, 2, 2.5 or 5 times a power of ten. */
function niceMax(value) {
  if (value <= 0) return 10000;
  const unit = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 2.5, 5, 10].map((m) => m * unit).find((m) => m >= value);
}
function revenueChart(days, selected) {
  const max = niceMax(Math.max(...days.map((d) => d.total_cents)));
  const tip = h('div', { class: 'chart-tip', hidden: true });
  const show = (bar, d) => {
    replace(tip, h('strong', { class: 'num' }, money(d.total_cents)), h('span', null, longDate(d.date)));
    tip.hidden = false;
    const x = bar.offsetLeft + bar.offsetWidth / 2;
    tip.style.left = `${Math.max(tip.offsetWidth / 2, Math.min(plot.offsetWidth - tip.offsetWidth / 2, x))}px`;
  };
  const label = (f) => money(max * f).replace(/[.,]00$/, '');
  const plot = h('div', { class: 'chart-plot', onPointerleave: () => { tip.hidden = true; } },
    [1, 0.5, 0].map((f) => h('div', { class: 'chart-grid', style: { bottom: `${f * 100}%` } }, h('span', { class: 'num' }, label(f)))),
    h('div', { class: 'chart-bars' }, days.map((d) => h('div', { class: 'chart-col', tabindex: 0, role: 'img', 'aria-label': `${longDate(d.date)}: ${money(d.total_cents)}`,
      onPointerenter: (e) => show(e.currentTarget, d), onFocus: (e) => show(e.currentTarget, d), onBlur: () => { tip.hidden = true; } },
    h('div', { class: `chart-bar${d.date === selected ? ' is-selected' : ''}`, style: { height: `${(Math.max(0, d.total_cents) / max) * 100}%` } })))), tip);
  return h('div', { class: 'chart', style: { '--label': String(Math.max(label(1).length, label(0.5).length)) } }, plot, h('div', { class: 'chart-axis small muted', 'aria-hidden': 'true' }, days.map((d, i) => h('span', null, (days.length - 1 - i) % 3 === 0 ? dayMonth(d.date) : ''))));
}

export async function analyticsView(root) {
  const date = input('date', { type: 'date', 'aria-label': 'Day to show' });
  const body = h('div', { class: 'stack' });
  const heading = h('p', { class: 'muted' });
  replace(root, h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'Clinic performance'), heading), h('div', { class: 'actions' }, date)), body);
  const stat = (label, value, note) => h('div', { class: 'stat' }, h('dt', null, label), h('dd', { class: 'stat-value num' }, value), h('dd', { class: 'small muted' }, note));

  async function load() {
    try {
      const a = await api.get('/analytics', { date: date.value });
      date.value = a.date;
      date.max = a.today;
      heading.textContent = a.date === a.today ? `Today, ${longDate(a.date)}` : longDate(a.date);
      const two = a.revenue_by_day.reduce((s, d) => s + d.total_cents, 0);
      replace(body,
        h('dl', { class: 'panel stats', style: { '--longest': String(Math.max(8, money(a.revenue_cents).length)) } },
          stat(a.date === a.today ? 'Today’s revenue' : 'Revenue', money(a.revenue_cents), `${money(a.billed_cents)} billed, ${money(a.outstanding_cents)} still owed`),
          stat('Patients', a.patients, `${plural(a.walk_ins, 'walk-in')}, ${a.still_expected} still to arrive`),
          stat('No-show rate', a.no_show_rate === null ? '–' : percent(a.no_show_rate), a.bookings_due ? `${a.no_shows} of ${plural(a.bookings_due, 'booking')} due so far` : 'No bookings due yet'),
          stat('Average wait', a.average_wait_min === null ? '–' : minutes(a.average_wait_min), a.waits_counted ? `Across ${plural(a.waits_counted, 'consultation')}` : 'No consultations started yet')),
        a.low_stock && h('section', { class: 'panel pad low-card' }, h('div', { class: 'section-head' }, h('h2', null, 'Low stock alerts'), h('p', { class: 'small muted' }, `As of now. ${a.expiring_items ? `${plural(a.expiring_items, 'item')} expiring within 30 days or already expired.` : 'Nothing is about to expire.'}`)),
          a.low_stock.length ? h('ul', { class: 'low-list' }, a.low_stock.slice(0, 6).map((i) => h('li', null, h('span', null, i.name), h('span', { class: 'num' }, h('strong', null, units(i.quantity, i.unit)), ` left, reorder at ${i.reorder_level}`)))) : h('p', { class: 'muted' }, 'Everything is above its reorder level.'),
          h('p', null, h('a', { href: a.low_stock.length ? '/inventory?show=low' : '/inventory' }, a.low_stock.length ? 'See low stock in inventory' : 'Open inventory'))),
        h('section', { class: 'panel pad' }, h('div', { class: 'section-head' }, h('h2', null, 'Doctor utilisation'), h('p', { class: 'small muted' }, 'Time in consultation as a share of the doctor’s working day.')),
          h('div', { class: 'table-wrap' }, h('table', { class: 'util' }, h('thead', null, h('tr', null, ['Doctor', 'Utilisation'].map((t) => h('th', { scope: 'col' }, t)), ['Patients', 'Average wait', 'Collected'].map((t) => h('th', { scope: 'col', class: 'right' }, t)))),
            h('tbody', null, a.doctors.map((d) => h('tr', null, h('td', null, h('strong', null, d.full_name), h('p', { class: 'small muted' }, d.specialty)),
              h('td', { class: 'util-cell' }, d.utilisation === null ? h('span', { class: 'muted' }, 'Not working') : [h('div', { class: 'util-line' }, h('strong', { class: 'num' }, percent(d.utilisation)), h('span', { class: 'small muted num' }, `${minutes(d.consult_min)} of ${minutes(d.shift_min)}`)), h('div', { class: 'meter' }, h('div', { style: { width: percent(d.utilisation) } }))]),
              h('td', { class: 'num right' }, d.patients), h('td', { class: 'num right' }, d.average_wait_min === null ? '–' : minutes(d.average_wait_min)), h('td', { class: 'num right' }, money(d.collected_cents)))))))),
        h('section', { class: 'panel pad' }, h('div', { class: 'section-head' }, h('h2', null, 'Revenue collected, last 14 days'), h('p', { class: 'small muted num' }, `${money(two)} in total`)), revenueChart(a.revenue_by_day, a.date),
          h('details', null, h('summary', null, 'Show as a table'), h('table', { class: 'narrow' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Day'), h('th', { scope: 'col', class: 'right' }, 'Collected'))), h('tbody', null, a.revenue_by_day.map((d) => h('tr', null, h('td', null, shortDate(d.date)), h('td', { class: 'num right' }, money(d.total_cents)))))))));
    } catch (error) { report(error); }
  }
  date.addEventListener('change', load);
  await load();
  let pending;
  const off = live.on(['queue', 'billing', 'inventory'], () => { clearTimeout(pending); pending = setTimeout(load, 200); });
  return { title: 'Performance', destroy() { off(); clearTimeout(pending); } };
}
