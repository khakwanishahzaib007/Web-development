import { h, icon } from '../dom.js';
import { shortDate, age, mrn } from '../format.js';
import { clinic } from '../state.js';
import { input, printNode, uid } from '../ui.js';

const DRUGS = ['Amlodipine', 'Amoxicillin', 'Atorvastatin', 'Azithromycin', 'Cetirizine', 'Chlorhexidine mouthwash', 'Clindamycin', 'Ibuprofen', 'Lisinopril', 'Losartan', 'Metformin', 'Metronidazole', 'Mometasone nasal spray', 'Naproxen', 'Omeprazole', 'Paracetamol', 'Prednisolone', 'Salbutamol inhaler', 'Sertraline', 'Sodium fluoride toothpaste'];
const FREQUENCIES = ['Once daily', 'Twice daily', 'Three times daily', 'Every 4 hours', 'Every 6 hours', 'Every 8 hours', 'At bedtime', 'If needed'];
const DURATIONS = ['3 days', '5 days', '7 days', '10 days', '14 days', '30 days', '90 days'];

export function prescriptionBuilder(items, onChange) {
  const ids = { drug: uid('drugs'), frequency: uid('freq'), duration: uid('dur') };
  const rows = h('ol', { class: 'rx-rows' });
  const cell = (label, name, value, props) => h('label', { class: `rx-${name}` }, h('span', { class: 'small muted' }, label), input(name, { value, ...props }));
  function add(item = {}) {
    const row = h('li', { class: 'rx-row' },
      cell('Medicine', 'drug', item.drug, { list: ids.drug }), cell('Dose', 'dose', item.dose, { placeholder: '500 mg' }),
      cell('Frequency', 'frequency', item.frequency, { list: ids.frequency }), cell('Duration', 'duration', item.duration, { list: ids.duration }),
      cell('Instructions', 'instructions', item.instructions, { placeholder: 'Take with food' }),
      h('button', { class: 'btn btn-quiet btn-icon rx-remove', type: 'button', 'aria-label': 'Remove medicine', onClick: () => { row.remove(); onChange(); } }, icon('close')));
    rows.append(row);
    return row;
  }
  items.forEach(add);
  const list = (id, values) => h('datalist', { id }, values.map((v) => h('option', { value: v })));
  return {
    el: h('div', { class: 'stack' }, rows, h('button', { class: 'btn', type: 'button', onClick: () => { add().querySelector('input').focus(); onChange(); } }, icon('plus'), 'Add medicine'),
      list(ids.drug, DRUGS), list(ids.frequency, FREQUENCIES), list(ids.duration, DURATIONS)),
    /** Lines left completely blank are dropped. */
    values: () => [...rows.children].map((row) => Object.fromEntries(['drug', 'dose', 'frequency', 'duration', 'instructions']
      .map((n) => [n, row.querySelector(`[name="${n}"]`).value.trim()]))).filter((item) => Object.values(item).some(Boolean)),
  };
}

export const prescriptionList = (items) => h('ul', { class: 'rx-list' }, items.map((p) => h('li', null,
  h('strong', null, [p.drug, p.dose].filter(Boolean).join(' ')), h('span', null, [p.frequency, p.duration && `for ${p.duration}`].filter(Boolean).join(' ')),
  p.instructions && h('span', { class: 'muted' }, p.instructions))));

export function printPrescription(visit, patient) {
  const { name, address, phone } = clinic();
  printNode(h('article', { class: 'print-page' },
    h('header', null, h('h1', null, name), h('p', null, [address, phone].filter(Boolean).join(', '))),
    h('h2', null, 'Prescription'),
    h('p', null, h('strong', null, patient.full_name), `, ${mrn(patient.mrn)}${patient.dob ? `, age ${age(patient.dob)}` : ''}`),
    h('p', null, shortDate(visit.visit_date)),
    patient.allergies.length > 0 && h('p', null, h('strong', null, 'Allergies: '), patient.allergies.join(', ')),
    prescriptionList(visit.prescriptions),
    h('footer', null, h('p', { class: 'signature' }, visit.doctor_name), h('p', null, visit.doctor_specialty))));
}
