import test from 'node:test';
import assert from 'node:assert/strict';
import { MEETING, STOPPED, clocksAgree, guide, handAngles, newGame, play, readTime, turnMinuteHand } from '../src/core/game.js';
import { clues, missionOrder, missions } from '../src/core/story.js';

const set = (s, year, minutes) => play(s, { type: 'setClock', year, minutes });
const release = (s) => play(s, { type: 'releaseClock' });

test('both clocks start stopped at 11:47', () => {
  const s = newGame();
  assert.equal(readTime(s.clocks[1926]), '11:47');
  assert.equal(readTime(s.clocks[2026]), '11:47');
  assert.equal(s.clocks[1926], STOPPED);
});

test('one clock alone does not finish the mission', () => {
  const s = release(set(newGame(), 1926, MEETING));
  assert.equal(s.mission, 'clock');
});

test('the same wrong time in both years does not finish the mission', () => {
  let s = newGame();
  for (const y of [1926, 2026]) s = set(s, y, 200);
  assert.equal(release(s).mission, 'clock');
});

test('both clocks at twenty past four finish it, in either order', () => {
  for (const order of [[1926, 2026], [2026, 1926]]) {
    let s = newGame();
    for (const y of order) s = set(s, y, MEETING);
    s = release(s);
    assert.equal(s.mission, 'seed');
    assert.deepEqual(s.finished, ['clock']);
  }
});

test('sweeping past the answer does not finish it until the hand is let go', () => {
  let s = set(set(newGame(), 1926, MEETING), 2026, MEETING);
  assert.ok(clocksAgree(s));
  assert.equal(s.mission, 'clock');
});

test('a minute out still counts, two do not', () => {
  const at = (d) => release(set(set(newGame(), 1926, MEETING), 2026, MEETING + d)).mission;
  assert.equal(at(1), 'seed');
  assert.equal(at(-1), 'seed');
  assert.equal(at(2), 'clock');
});

test('the clocks cannot be changed after the mission', () => {
  const s = release(set(set(newGame(), 1926, MEETING), 2026, MEETING));
  assert.equal(set(s, 1926, 0), s);
});

test('nonsense from the network is ignored', () => {
  const s = newGame();
  assert.equal(set(s, 1999, 10), s);
  assert.equal(set(s, 1926, NaN), s);
  assert.equal(play(s, { type: 'find', clue: 'nothing' }), s);
  assert.equal(play(s, { type: 'explode' }), s);
});

test('a clue is written in the journal once', () => {
  let s = play(newGame(), { type: 'find', clue: 'note' });
  assert.equal(play(s, { type: 'find', clue: 'note' }), s);
  assert.deepEqual(s.found, ['note']);
});

test('the minute hand carries the hour across twelve, both ways', () => {
  const angle = (m) => (m / 60) * Math.PI * 2;
  assert.equal(readTime(turnMinuteHand(3 * 60 + 55, angle(5))), '4:05');
  assert.equal(readTime(turnMinuteHand(4 * 60 + 5, angle(55))), '3:55');
  assert.equal(readTime(turnMinuteHand(11 * 60 + 58, angle(2))), '12:02');
  assert.equal(readTime(turnMinuteHand(1, angle(59))), '11:59');
});

test('the hour hand points a third of the way past four at 4:20', () => {
  const { hour, minute } = handAngles(MEETING);
  assert.ok(Math.abs(hour - ((4 + 1 / 3) / 12) * Math.PI * 2) < 1e-9);
  assert.ok(Math.abs(minute - Math.PI * 2 / 3) < 1e-9);
});

// ---------- Mission 2 ----------

const awake = () => release(set(set(newGame(), 1926, MEETING), 2026, MEETING));
const doAll = (s, ...actions) => actions.reduce((now, [type, more]) => play(now, { type, ...more }), s);

test('the seed cannot be touched before the clocks are awake', () => {
  const s = newGame();
  assert.equal(play(s, { type: 'takeSeed' }), s);
  assert.equal(play({ ...s, seed: 'held' }, { type: 'plant', bed: 'fire' }).seed, 'held');
});

test('a seed must be found before it is planted, and only fits a real bed', () => {
  const s = awake();
  assert.equal(play(s, { type: 'plant', bed: 'fire' }), s);
  const held = play(s, { type: 'takeSeed' });
  assert.equal(held.seed, 'held');
  assert.ok(held.found.includes('seed'));
  assert.equal(play(held, { type: 'plant', bed: 'roof' }), held);
  assert.equal(play(held, { type: 'takeSeed' }), held);
});

test('in the frozen bed nothing grows, and the seed can be dug up and tried again', () => {
  let s = doAll(awake(), ['takeSeed'], ['plant', { bed: 'desk' }]);
  assert.equal(s.seed, 'desk');
  assert.equal(play(s, { type: 'openTin' }), s);
  s = play(s, { type: 'digUp' });
  assert.equal(s.seed, 'held');
  assert.equal(play(s, { type: 'plant', bed: 'fire' }).seed, 'fire');
});

test('once it has taken root by the warm wall it stays', () => {
  const s = doAll(awake(), ['takeSeed'], ['plant', { bed: 'fire' }]);
  assert.equal(play(s, { type: 'digUp' }), s);
  assert.equal(play(s, { type: 'plant', bed: 'desk' }), s);
});

test('opening the tin finishes the mission and keeps the tree', () => {
  const s = doAll(awake(), ['takeSeed'], ['plant', { bed: 'fire' }], ['openTin']);
  assert.deepEqual(s.finished, ['clock', 'seed']);
  assert.equal(s.mission, 'letter');
  assert.equal(s.seed, 'fire');
  assert.ok(s.found.includes('lowerHalf'));
  assert.equal(play(s, { type: 'openTin' }), s);
});

test('the goal follows the story, and hints start again with each new goal', () => {
  let s = awake();
  const goals = [guide(s).goal];
  for (const [type, more] of [['takeSeed'], ['plant', { bed: 'desk' }], ['digUp'], ['plant', { bed: 'fire' }], ['openTin']]) {
    s = play(play(s, { type: 'hint' }), { type, ...more });
    assert.equal(s.hints, 0, type);
    goals.push(guide(s).goal);
  }
  const [seek, plant, wrong, again, climb, next] = goals;
  assert.equal(plant, again);
  assert.equal(new Set([seek, plant, wrong, climb, next]).size, 5);
});

test('every mission and clue has its words', () => {
  for (const id of missionOrder) {
    const m = missions[id];
    assert.ok(m.title && m.number, id);
    for (const part of m.steps ? Object.values(m.steps) : [m]) assert.ok(part.goal && Array.isArray(part.hints), id);
  }
  for (const [id, c] of Object.entries(clues)) assert.ok(c.title && c.body && c.year, id);
});
