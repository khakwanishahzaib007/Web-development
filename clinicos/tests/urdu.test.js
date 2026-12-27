import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { INSTRUCTIONS, toUrdu } from '../public/js/urdu.js';

test('known dosage phrases have Urdu, and numbers survive exactly', () => {
  assert.equal(toUrdu('frequency', 'Twice daily'), 'دن میں دو بار');
  assert.equal(toUrdu('frequency', ' every 8  hours. '), 'ہر 8 گھنٹے بعد');
  assert.equal(toUrdu('frequency', 'Every 6 hours if needed'), 'ہر 6 گھنٹے بعد، صرف ضرورت پڑنے پر');
  assert.deepEqual(['1 week', '2 weeks', '90 days'].map((d) => toUrdu('duration', d)), ['1 ہفتہ', '2 ہفتے', '90 دن']);
  assert.match(toUrdu('instructions', 'No more than 4 g in 24 hours'), /24 .* 4 /);
});

test('anything not known word for word is left to the doctor, never half translated', () => {
  for (const [kind, text] of [['frequency', 'Twice daily except Friday'], ['frequency', 'Not twice daily'], ['frequency', 'constructor'], ['duration', '5 to 7 days'], ['duration', '7'],
    ['instructions', 'Do not take with food'], ['instructions', 'Take with food and stop if dizzy'], ['instructions', 'toString']]) assert.equal(toUrdu(kind, text), null, text);
  assert.equal(toUrdu('instructions', 'ناشتے کے بعد'), 'ناشتے کے بعد', 'typed Urdu is kept as it is');
});

test('every suggestion in the prescription form can be printed in Urdu', () => {
  const source = readFileSync(new URL('../public/js/components/prescription-builder.js', import.meta.url), 'utf8');
  const listed = (name) => JSON.parse(new RegExp(`const ${name} = (\\[.*?\\]);`).exec(source)[1].replaceAll("'", '"'));
  for (const text of listed('FREQUENCIES')) assert.ok(toUrdu('frequency', text), text);
  for (const text of listed('DURATIONS')) assert.ok(toUrdu('duration', text), text);
  for (const text of INSTRUCTIONS) assert.ok(toUrdu('instructions', text), text);
});
