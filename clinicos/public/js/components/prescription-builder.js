import { h, icon } from '../dom.js';
import { input, uid } from '../ui.js';

const DRUGS = ['Amlodipine', 'Amoxicillin', 'Atorvastatin', 'Azithromycin', 'Cetirizine', 'Chlorhexidine mouthwash', 'Clindamycin', 'Ibuprofen', 'Lisinopril', 'Losartan', 'Metformin', 'Metronidazole', 'Mometasone nasal spray', 'Naproxen', 'Omeprazole', 'Paracetamol', 'Prednisolone', 'Salbutamol inhaler', 'Sertraline', 'Sodium fluoride toothpaste'];
const FREQUENCIES = ['Once daily', 'Twice daily', 'Three times daily', 'Four times daily', 'Every 4 hours', 'Every 6 hours', 'Every 8 hours', 'At bedtime', 'If needed'];
const INSTRUCTIONS = ['Take with food', 'Take after food', 'Take before food', 'Take on an empty stomach', 'Take with plenty of water', 'Take at the same time each morning', 'Finish the full course', 'Shake well before use', 'Rinse your mouth, do not swallow', 'May cause drowsiness, do not drive', 'For external use only'];
const DURATIONS = ['3 days', '5 days', '7 days', '10 days', '14 days', '30 days', '90 days'];

export function prescriptionBuilder(items, onChange) {
  const ids = { drug: uid('drugs'), frequency: uid('freq'), duration: uid('dur'), instructions: uid('how') };
  const rows = h('ol', { class: 'rx-rows' });
  const cell = (label, name, value, props) => h('label', { class: `rx-${name}` }, h('span', { class: 'small muted' }, label), input(name, { value, ...props }));
  function add(item = {}) {
    const row = h('li', { class: 'rx-row' },
      cell('Medicine', 'drug', item.drug, { list: ids.drug }), cell('Dose', 'dose', item.dose, { placeholder: '500 mg' }),
      cell('Frequency', 'frequency', item.frequency, { list: ids.frequency }), cell('Duration', 'duration', item.duration, { list: ids.duration }),
      cell('Instructions', 'instructions', item.instructions, { list: ids.instructions, placeholder: 'Take with food' }),
      h('button', { class: 'btn btn-quiet btn-icon rx-remove', type: 'button', 'aria-label': 'Remove medicine', onClick: () => { row.remove(); onChange(); } }, icon('close')));
    rows.append(row);
    return row;
  }
  items.forEach(add);
  const list = (id, values) => h('datalist', { id }, values.map((v) => h('option', { value: v })));
  return {
    el: h('div', { class: 'stack' }, rows, h('button', { class: 'btn', type: 'button', onClick: () => { add().querySelector('input').focus(); onChange(); } }, icon('plus'), 'Add medicine'),
      list(ids.drug, DRUGS), list(ids.frequency, FREQUENCIES), list(ids.duration, DURATIONS), list(ids.instructions, INSTRUCTIONS)),
    /** Lines left completely blank are dropped. */
    values: () => [...rows.children].map((row) => Object.fromEntries(['drug', 'dose', 'frequency', 'duration', 'instructions']
      .map((n) => [n, row.querySelector(`[name="${n}"]`).value.trim()]))).filter((item) => Object.values(item).some(Boolean)),
  };
}

export const prescriptionList = (items) => h('ul', { class: 'rx-list' }, items.map((p) => h('li', null,
  h('strong', null, [p.drug, p.dose].filter(Boolean).join(' ')), h('span', null, [p.frequency, p.duration && `for ${p.duration}`].filter(Boolean).join(' ')),
  p.instructions && h('span', { class: 'muted' }, p.instructions))));
