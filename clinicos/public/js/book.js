import { api } from './api.js';
import { h, replace } from './dom.js';
import { addDays, clock, longDate, money, setCurrency } from './format.js';
import { busy, clearErrors, field, input, notice, showErrors, textarea } from './ui.js';

let sentTo = null;
const slug = decodeURIComponent(location.pathname.split('/')[2]);
const root = document.getElementById('book');
const base = `/public/${encodeURIComponent(slug)}`;
const picked = { doctor: null, service: null, date: null, time: null };
let page;
let dayChosen = false; // until the patient picks a day, open on the first one with space

const step = (title, body) => h('section', { class: 'step' }, h('h2', null, title), body);
const weekdayOf = (date) => String(new Date(`${date}T00:00:00Z`).getUTCDay());

function radios(name, options, current, onPick, className) {
  return h('div', { class: className, role: 'radiogroup' }, options.map(({ value, label, disabled }) => h('label', { class: 'choice' },
    h('input', { type: 'radio', name, value, checked: value === current, disabled, onChange: () => onPick(value) }), h('span', null, label))));
}

const services = h('div');
const days = h('div');
const times = h('div', { 'aria-live': 'polite' });
const details = h('div');
const summary = h('p', { class: 'summary', role: 'status' });

function drawServices() {
  const offered = page.services.filter((s) => !s.doctor_id || s.doctor_id === picked.doctor.id);
  if (!offered.includes(picked.service)) picked.service = null;
  replace(services, step('What do you need?', radios('service', offered.map((s) => ({
    value: s.id, label: [h('strong', null, s.name), h('span', { class: 'meta' }, `${s.duration_min} min, ${money(s.price_cents)}`)],
  })), picked.service?.id, (id) => { picked.service = offered.find((s) => s.id === id); drawDays(); }, 'cards')));
  if (picked.service) drawDays(); else [days, times, details].forEach((el) => el.replaceChildren());
  drawSummary();
}
function drawDays() {
  const all = Array.from({ length: page.window_days + 1 }, (_, i) => addDays(page.today, i)).filter((d) => picked.doctor.work_days.split(',').includes(weekdayOf(d)));
  if (!all.includes(picked.date)) picked.date = all[0];
  const label = (d) => {
    const at = new Date(`${d}T12:00:00`);
    return [h('span', { class: 'meta' }, d === page.today ? 'Today' : at.toLocaleDateString(undefined, { weekday: 'short' })), h('strong', null, at.getDate()), h('span', { class: 'meta' }, at.toLocaleDateString(undefined, { month: 'short' }))];
  };
  replace(days, step('Which day?', radios('date', all.map((d) => ({ value: d, label: label(d) })), picked.date, (d) => { picked.date = d; dayChosen = true; drawTimes(); }, 'days')));
  drawTimes();
}
let request = 0;
async function drawTimes() {
  const mine = ++request;
  picked.time = null;
  details.replaceChildren();
  drawSummary();
  try {
    const { slots } = await api.get(`${base}/slots`, { doctor_id: picked.doctor.id, service_id: picked.service.id, date: picked.date });
    if (mine !== request) return;
    if (!slots.length && !dayChosen) {
      const next = days.querySelector('input:checked').closest('.choice').nextElementSibling?.querySelector('input');
      if (next) { next.checked = true; picked.date = next.value; drawTimes(); return; }
    }
    replace(times, step('What time?', slots.length
      ? radios('time', slots.map((t) => ({ value: t, label: clock(t) })), null, (t) => { picked.time = t; drawDetails(); drawSummary(); }, 'slots')
      : h('p', null, `${picked.doctor.full_name} has no free times on ${longDate(picked.date)}. Pick another day.`)));
  } catch (error) { if (mine === request) replace(times, h('p', { class: 'notice' }, error.message)); }
}
function drawDetails() {
  if (details.children.length) return; // keep what was typed when only the time changes
  const button = h('button', { class: 'btn btn-primary book-button', type: 'submit' }, 'Book appointment');
  const form = h('form', { class: 'form-grid', novalidate: true, onSubmit: (event) => {
    event.preventDefault();
    clearErrors(form);
    busy(button, async () => {
      const value = (n) => form.elements[n].value;
      try {
        await api.post(`${base}/book`, { doctor_id: picked.doctor.id, service_id: picked.service.id, date: picked.date, time: picked.time,
          full_name: value('full_name'), phone: value('phone'), email: value('email'), reason: value('reason') });
        sentTo = page.sends_email ? value('email').trim() : null;
        drawDone();
      } catch (error) {
        if (error.status === 409) { await drawTimes(); replace(times, h('p', { class: 'notice', role: 'alert' }, error.message), ...times.childNodes); times.scrollIntoView({ block: 'center' }); } else showErrors(form, error);
      }
    });
  } }, h('div', { class: 'span-2' }, notice()),
  field('Full name', input('full_name', { autocomplete: 'name' })), field('Phone', input('phone', { type: 'tel', autocomplete: 'tel' })),
  field('Email', input('email', { type: 'email', autocomplete: 'email' }), { optional: true, span: true, hint: page.sends_email ? 'For a confirmation and a reminder.' : null }),
  field('Reason for your visit', textarea('reason', { maxlength: 300, rows: 2 }), { optional: true, span: true, hint: 'A few words help the doctor prepare.' }), h('div', { class: 'span-2' }, button));
  replace(details, step('Your details', form));
}
function drawSummary() {
  const parts = [picked.service?.name, picked.doctor && `with ${picked.doctor.full_name}`, picked.date && picked.service && longDate(picked.date), picked.time && `at ${clock(picked.time)}`].filter(Boolean);
  summary.textContent = picked.service ? parts.join(' ') : '';
  summary.hidden = !picked.service;
}
function drawDone() {
  const heading = h('h1', { tabindex: -1 }, 'You are booked in');
  replace(root, h('section', { class: 'done' }, h('div', { class: 'stub' }, h('span', null, longDate(picked.date)), h('strong', { class: 'num' }, clock(picked.time))), heading,
    h('p', null, `${picked.service.name} with ${picked.doctor.full_name} at ${page.clinic.name}.`),
    h('p', { class: 'muted' }, `Check in at reception when you arrive${page.clinic.address ? `, at ${page.clinic.address}` : ''}. You will get your queue number there.`),
    sentTo && h('p', { class: 'muted' }, `We are sending a confirmation to ${sentTo}. You can cancel from there.`),
    page.clinic.phone && h('p', { class: 'muted' }, 'Need to change it? Call ', h('a', { href: `tel:${page.clinic.phone.replace(/[^\d+]/g, '')}` }, page.clinic.phone), '.')));
  heading.focus();
  scrollTo(0, 0);
}

try {
  page = await api.get(base);
  setCurrency(page.clinic.currency);
  document.title = `Book an appointment | ${page.clinic.name}`;
  const open = page.open && page.doctors.some((d) => page.services.some((s) => !s.doctor_id || s.doctor_id === d.id));
  if (!open) throw Object.assign(new Error(page.clinic.phone ? `Call ${page.clinic.name} on ${page.clinic.phone} to book.` : `Contact ${page.clinic.name} directly to book.`), { status: 503 });
  replace(root, page.public_demo && h('p', { class: 'demo-note' }, 'This is a demo, not a real clinic. Do not enter real details.'), h('header', { class: 'book-head' }, h('p', { class: 'clinic' }, page.clinic.name), h('h1', null, 'Book an appointment'),
    h('p', { class: 'muted' }, [page.clinic.address, page.clinic.phone].filter(Boolean).join(', '))),
  step('Who would you like to see?', radios('doctor', page.doctors.map((d) => ({ value: d.id, label: [h('strong', null, d.full_name), h('span', { class: 'meta' }, d.specialty)] })), null,
    (id) => { picked.doctor = page.doctors.find((d) => d.id === id); drawServices(); }, 'cards')), services, days, times, details, summary);
  drawSummary();
} catch (error) {
  replace(root, h('section', { class: 'done' }, h('h1', null, error.status === 404 ? 'We could not find that clinic' : 'Booking is unavailable'), h('p', { class: 'muted' }, error.status === 404 ? 'Check the link, or call your clinic for the right one.' : error.message)));
}
