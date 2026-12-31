import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { levels } from '../src/world/sound.js';

const inside = { year: '1926', open: 0, out: 0, woken: false, elm: false };

test('the fire burns only in 1926 and the empty house sighs only in 2026', () => {
  assert.ok(levels(inside).fire > 0 && levels(inside).house === 0);
  const later = levels({ ...inside, year: '2026' });
  assert.ok(later.fire === 0 && later.house > 0);
});

test('an open window lets the rain in, and leaning out puts you in it', () => {
  const [shut, open, out] = [inside, { ...inside, open: 1 }, { ...inside, open: 1, out: 1 }].map(levels);
  assert.equal(shut.rain_near + shut.rain_out + shut.wind, 0);
  assert.ok(open.rain_near > 0 && open.rain_in < shut.rain_in);
  assert.ok(out.rain_out > open.rain_near && out.rain_in === 0);
});

test('the stopped clock of 1926 is silent until both clocks are woken', () => {
  assert.equal(levels(inside).tick, 0);
  assert.ok(levels({ ...inside, woken: true }).tick > levels({ ...inside, year: '2026' }).tick);
});

test('every sound the game asks for exists', () => {
  const words = ['../src/world/sound.js', '../src/main.js'].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  const lists = [...words.matchAll(/const (?:LOOPS|SHORT|VOICES) = \[([^\]]+)\]/g)].flatMap((m) => m[1].match(/'(\w+)'/g));
  const asked = [...words.matchAll(/(?:once|say)\(\s*'(\w+)'/g)].map((m) => `'${m[1]}'`);
  const all = new Set([...lists, ...asked].map((n) => n.slice(1, -1)));
  assert.ok(all.size > 25);
  for (const name of [...all, 'music_1926', 'music_2026', 'music_end']) assert.ok(existsSync(new URL(`../public/sound/${name}.mp3`, import.meta.url)), name);
  for (const n of asked) assert.ok(lists.includes(n), `${n} is never loaded`);
});
