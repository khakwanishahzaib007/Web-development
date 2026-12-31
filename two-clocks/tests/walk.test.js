import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFloor } from '../src/core/walk.js';

const box = { minX: -2, maxX: 2, minZ: -2, maxZ: 2 };
const wall = [[-0.2, 0.2, -2, 1]];                 // leaves a gap at the far end

const passes = (floor, from, points) => {
  let a = from;
  for (const b of points) {
    for (let s = 0; s <= 40; s++) {
      const x = a.x + ((b.x - a.x) * s) / 40;
      const z = a.z + ((b.z - a.z) * s) / 40;
      if (!floor.free(x, z)) return false;
    }
    a = b;
  }
  return true;
};

test('an open floor is crossed in one straight line', () => {
  const floor = makeFloor(box, []);
  assert.deepEqual(floor.path({ x: -1, z: 0 }, { x: 1, z: 0.33 }), [{ x: 1, z: 0.33 }]);
});

test('the way leads around furniture and never through it', () => {
  const floor = makeFloor(box, wall);
  const from = { x: -1, z: -1 };
  const way = floor.path(from, { x: 1, z: -1 });
  assert.ok(way.length > 1);
  assert.deepEqual(way.at(-1), { x: 1, z: -1 });
  assert.ok(passes(floor, from, way));
});

test('a tap on furniture walks up to it', () => {
  const floor = makeFloor(box, wall);
  const end = floor.path({ x: -1.5, z: -1 }, { x: -0.1, z: -1 }).at(-1);
  assert.ok(floor.free(end.x, end.z));
  assert.ok(end.x < 0 && end.x > -0.7);
});

test('a place that cannot be reached gives no way at all', () => {
  const floor = makeFloor(box, [[-0.2, 0.2, -2, 2]]);
  assert.deepEqual(floor.path({ x: -1, z: 0 }, { x: 1, z: 0 }), []);
});
