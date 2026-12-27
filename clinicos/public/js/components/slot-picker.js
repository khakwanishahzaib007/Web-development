import { api } from '../api.js';
import { h, replace } from '../dom.js';
import { addDays, clock, longDate } from '../format.js';
import { input, uid } from '../ui.js';

/**
 * A date and its free times. `query` returns the doctor and service in question
 * (plus `moving`, an appointment whose own time counts as free).
 */
export function slotPicker({ today, date: startDate, time, query }) {
  const date = input('date', { type: 'date', value: startDate && startDate >= today ? startDate : today, min: today, max: addDays(today, 365) });
  const group = uid('slot');
  // One shared error slot: the radios change, the field does not.
  const times = h('div', { class: 'slots', role: 'radiogroup', 'aria-label': 'Time' });
  const error = h('p', { class: 'field-error', role: 'alert', hidden: true });
  let chosen = time;
  let request = 0;
  let searchAhead = time ? 0 : 7; // on opening, skip days that are already full or over

  async function refresh() {
    const own = ++request;
    const wanted = query();
    if (!date.value || !wanted.service_id) return;
    let slots;
    try { ({ slots } = await api.get('/slots', { ...wanted, date: date.value })); } catch (problem) {
      if (own === request) replace(times, h('p', { class: 'field-error span-all' }, problem.message));
      return;
    }
    if (own !== request) return;
    if (!slots.length && searchAhead > 0) {
      searchAhead -= 1;
      date.value = addDays(date.value, 1);
      refresh();
      return;
    }
    searchAhead = 0;
    if (!slots.includes(chosen)) chosen = undefined;
    replace(times, slots.length ? slots.map((t) => h('label', { class: 'choice' },
      h('input', { type: 'radio', name: group, value: t, checked: t === chosen, onChange: () => { chosen = t; error.hidden = true; } }), h('span', { class: 'num' }, clock(t))))
      : h('p', { class: 'muted span-all' }, `No free times with this doctor on ${longDate(date.value)}. Try another day.`));
  }
  date.addEventListener('change', () => { searchAhead = 0; refresh(); });

  return {
    date, refresh,
    times: h('div', { class: 'field span-2' }, h('span', { class: 'legend' }, 'Time'), times, error),
    /** The chosen date and time, or null after asking for one. */
    value() {
      if (chosen) return { date: date.value, time: chosen };
      error.textContent = 'Choose a time.';
      error.hidden = false;
      return null;
    },
  };
}
