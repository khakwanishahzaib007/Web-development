import { api } from '../api.js';
import { h, icon, replace } from '../dom.js';
import { mrn } from '../format.js';
import { field, input, select, textarea, uid } from '../ui.js';

/** Free-text tags (allergies, flags) typed one after another. */
export function tagInput(name, values = [], placeholder = '') {
  const tags = [...values];
  const entry = h('input', { id: uid('tags'), name, class: 'tag-entry', placeholder, autocomplete: 'off' });
  const box = h('div', { class: 'input tag-input', onClick: (e) => { if (e.target === box) entry.focus(); } });
  const draw = () => replace(box, tags.map((tag, i) => h('span', { class: 'tag' }, tag,
    h('button', { type: 'button', 'aria-label': `Remove ${tag}`, onClick: () => { tags.splice(i, 1); draw(); entry.focus(); } }, icon('close')))), entry);
  const commit = () => {
    const value = entry.value.trim().replace(/,$/, '');
    if (value && !tags.some((t) => t.toLowerCase() === value.toLowerCase())) tags.push(value);
    entry.value = '';
    draw();
  };
  entry.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ',') && entry.value.trim()) { event.preventDefault(); commit(); entry.focus(); }
    if (event.key === 'Backspace' && !entry.value && tags.length) { tags.pop(); draw(); entry.focus(); }
  });
  draw();
  return { el: box, id: entry.id, values: () => { if (entry.value.trim()) commit(); return [...tags]; } };
}
const tagField = (label, tags, hint) => h('div', { class: 'field span-2' }, h('label', { for: tags.id }, label), tags.el, h('p', { class: 'small muted' }, hint));

/** The full record form. `values()` returns what the API expects. */
export function patientFields(patient = {}) {
  const allergies = tagInput('allergies', patient.allergies);
  const flags = tagInput('flags', patient.flags);
  const el = h('div', { class: 'form-grid' },
    field('Full name', input('full_name', { value: patient.full_name, autofocus: true }), { span: true }),
    field('Phone', input('phone', { type: 'tel', value: patient.phone })),
    field('Email', input('email', { type: 'email', value: patient.email }), { optional: true }),
    field('Date of birth', input('dob', { type: 'date', value: patient.dob, max: new Date().toISOString().slice(0, 10) }), { optional: true }),
    field('Sex', select('sex', [['', 'Not recorded'], ['female', 'Female'], ['male', 'Male'], ['other', 'Other']], { value: patient.sex ?? '' })),
    field('Blood group', select('blood_group', [['', 'Not recorded'], ...['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((g) => [g, g.replace('-', '−')])], { value: patient.blood_group ?? '' })),
    field('Address', input('address', { value: patient.address }), { optional: true }),
    tagField('Allergies', allergies, 'Press Enter after each one.'),
    tagField('Flags', flags, 'Conditions or needs staff should see first, such as “On warfarin”.'),
    h('label', { class: 'check span-2' }, h('input', { type: 'checkbox', name: 'reminders', checked: patient.reminders ?? true }), h('span', null, 'Email appointment reminders')));
  const value = (name) => el.querySelector(`[name="${name}"]`).value;
  return { el, values: () => ({
    ...Object.fromEntries(['full_name', 'phone', 'email', 'dob', 'sex', 'blood_group', 'address'].map((n) => [n, value(n)])),
    allergies: allergies.values(), flags: flags.values(), reminders: el.querySelector('[name=reminders]').checked,
  }) };
}

/** Finds an existing patient or takes the details of a new one. */
export function patientPicker(preset) {
  let selected = preset ?? null;
  let creating = null;
  let results = [];
  let active = -1;
  let request = 0;
  let timer;
  const root = h('div', { class: 'picker' });
  const listId = uid('list');

  function drawSelected() {
    replace(root, h('div', { class: 'picked' },
      h('div', null, h('strong', null, selected.full_name), h('p', { class: 'small muted num' }, `${mrn(selected.mrn)}, ${selected.phone}`)),
      h('button', { class: 'btn', type: 'button', onClick: () => { selected = null; drawSearch(); root.querySelector('input').focus(); } }, 'Change')));
  }
  function drawNew(name) {
    const allergies = tagInput('allergies');
    creating = { allergies };
    replace(root, h('div', { class: 'form-grid' },
      field('Full name', input('full_name', { value: name })), field('Phone', input('phone', { type: 'tel' })),
      field('Date of birth', input('dob', { type: 'date' }), { optional: true }),
      h('div', { class: 'field' }, h('label', { for: allergies.id }, 'Allergies ', h('span', { class: 'optional' }, '(optional)')), allergies.el)),
    h('button', { class: 'btn btn-quiet', type: 'button', onClick: () => { creating = null; drawSearch(); root.querySelector('input').focus(); } }, 'Search existing patients instead'));
    root.querySelector(`[name="${name ? 'phone' : 'full_name'}"]`).focus();
  }
  function drawSearch() {
    const list = h('ul', { class: 'results', role: 'listbox', id: listId, 'aria-label': 'Matching patients' });
    const search = input('patient_id', { placeholder: 'Name, phone or ID', role: 'combobox', 'aria-controls': listId, 'aria-expanded': 'false', autofocus: true });
    const choose = (i) => { if (i < results.length) { selected = results[i]; drawSelected(); } else drawNew(/\d/.test(search.value) ? '' : search.value.trim()); };
    const highlight = () => {
      [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
      if (list.children[active]) search.setAttribute('aria-activedescendant', list.children[active].id);
      else search.removeAttribute('aria-activedescendant');
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    };
    const drawResults = () => {
      replace(list, results.map((p, i) => h('li', { role: 'option', id: `${listId}-${i}`, onClick: () => choose(i) },
        h('strong', null, p.full_name), h('span', { class: 'small muted num' }, `${mrn(p.mrn)}, ${p.phone}`))),
      h('li', { role: 'option', id: `${listId}-new`, class: 'add-new', onClick: () => choose(results.length) }, icon('plus'), 'Add a new patient'));
      search.setAttribute('aria-expanded', 'true');
      active = results.length ? 0 : -1;
      highlight();
    };
    search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const mine = ++request;
        try {
          const { rows } = await api.get('/patients', { q: search.value, limit: 5 });
          if (mine === request && search.isConnected) { results = rows; drawResults(); }
        } catch { /* the next keystroke retries; submitting reports the error */ }
      }, 120);
    });
    search.addEventListener('keydown', (event) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step) { event.preventDefault(); active = Math.max(0, Math.min(list.children.length - 1, active + step)); highlight(); }
      if (event.key === 'Enter') { event.preventDefault(); if (active >= 0) choose(active); }
    });
    results = [];
    replace(root, field('Patient', search), list,);
    replace(list, h('li', { role: 'option', id: `${listId}-new`, class: 'add-new', onClick: () => choose(0) }, icon('plus'), 'Add a new patient'));
    active = -1;
  }
  if (selected) drawSelected(); else drawSearch();
  return {
    el: root,
    values() {
      if (creating) {
        const get = (n) => root.querySelector(`[name="${n}"]`).value;
        return { new_patient: { full_name: get('full_name'), phone: get('phone'), dob: get('dob'), allergies: creating.allergies.values() } };
      }
      return { patient_id: selected?.id };
    },
  };
}
