// The rules of the game, with no graphics. One player or two send the same actions here,
// and every screen draws the state that comes back.

import { YEARS, clues, missionOrder, missions } from './story.js';

export const STOPPED = 11 * 60 + 47;
export const MEETING = 4 * 60 + 20;
export const BEDS = ['desk', 'fire'];              // the two flower beds, named after what stands by their window
const DAY = 12 * 60;

export function newGame() {
  return {
    mission: 'clock',
    finished: [],
    clocks: { 1926: STOPPED, 2026: STOPPED },
    seed: null,                                    // null until it is found, then 'held', then the bed it is in
    found: [],
    hints: 0,
  };
}

const wrap = (minutes) => ((Math.round(minutes) % DAY) + DAY) % DAY;

/** Returns the next state. An action that changes nothing returns the same object. */
export function play(state, action) {
  switch (action.type) {
    case 'find': {
      if (!clues[action.clue] || state.found.includes(action.clue)) return state;
      return { ...state, found: [...state.found, action.clue] };
    }
    case 'setClock': {
      if (!YEARS.includes(String(action.year)) || !Number.isFinite(action.minutes)) return state;
      if (state.mission !== 'clock') return state; // once awake, the clocks keep their own time
      const minutes = wrap(action.minutes);
      if (state.clocks[action.year] === minutes) return state;
      return { ...state, clocks: { ...state.clocks, [action.year]: minutes } };
    }
    case 'releaseClock': {
      // Checked when the hand is let go, so sweeping past the answer does not solve it.
      if (state.mission !== 'clock' || !clocksAgree(state)) return state;
      return finish(state);
    }
    case 'takeSeed':
      if (state.mission !== 'seed' || state.seed) return state;
      return step(state, { seed: 'held', found: [...state.found, 'seed'] });
    case 'plant':
      if (state.mission !== 'seed' || state.seed !== 'held' || !BEDS.includes(action.bed)) return state;
      return step(state, { seed: action.bed });
    case 'digUp':
      if (state.mission !== 'seed' || state.seed !== 'desk') return state;     // by the warm wall it has taken root
      return step(state, { seed: 'held' });
    case 'openTin':
      if (state.mission !== 'seed' || state.seed !== 'fire') return state;
      return finish({ ...state, found: [...state.found, 'lowerHalf'] });
    case 'hint':
      return { ...state, hints: state.hints + 1 };
    default:
      return state;
  }
}

const step = (state, change) => ({ ...state, ...change, hints: 0 });

/** What to do now, and the hints for it. */
export function guide({ mission, seed }) {
  const { steps } = missions[mission];
  return steps ? steps[{ null: 'seek', held: 'plant', desk: 'frozen', fire: 'climb' }[seed]] : missions[mission];
}

/** Both clocks show the hour the girls met, give or take the width of a hand. */
export function clocksAgree({ clocks }) {
  return YEARS.every((year) => Math.abs(clocks[year] - MEETING) <= 1);
}

function finish(state) {
  const next = missionOrder[missionOrder.indexOf(state.mission) + 1];
  return {
    ...state,
    finished: [...state.finished, state.mission],
    mission: next,
    hints: 0,
    clocks: { 1926: MEETING, 2026: MEETING },
  };
}

/** Angles in radians, clockwise from twelve. */
export function handAngles(minutes) {
  return { hour: (minutes / DAY) * Math.PI * 2, minute: ((minutes % 60) / 60) * Math.PI * 2 };
}

/** Turning the minute hand carries the hour with it, forwards or backwards, as on a real clock. */
export function turnMinuteHand(minutes, angle) {
  const target = (((angle / (Math.PI * 2)) * 60) % 60 + 60) % 60;
  let step = target - (minutes % 60);
  if (step > 30) step -= 60;
  if (step < -30) step += 60;
  return wrap(minutes + step);
}

export function readTime(minutes) {
  const m = wrap(minutes);
  return `${Math.floor(m / 60) || 12}:${String(m % 60).padStart(2, '0')}`;
}
