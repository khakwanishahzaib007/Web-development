import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

// A graphics card may answer pow( x, y ) with "not a number" when x is below zero. The glow then spreads
// that over the whole picture. At the rim of a shape x can slip below zero, so it always needs a guard.
test('no shader asks for the power of a number that could be below zero', () => {
  const folder = new URL('../src/world/', import.meta.url);
  const open = [];
  for (const file of readdirSync(folder)) {
    readFileSync(new URL(file, folder), 'utf8').split('\n').forEach((line, i) => {
      for (const { index } of line.matchAll(/(?<![.\w])pow\(/g)) {
        const base = line.slice(index + 4).trim();
        if (!/^(max|abs|clamp|length)\(/.test(base)) open.push(`${file}:${i + 1} pow( ${base.slice(0, 40)}`);
      }
    });
  }
  assert.deepEqual(open, []);
});
