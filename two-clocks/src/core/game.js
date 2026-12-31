// The rules of the game, with no graphics. One player or two send the same actions here,
// and every screen draws the state that comes back.

import { YEARS, clues, missionOrder } from './story.js';

export const STOPPED = 11 * 60 + 47;
export const MEETING = 4 * 60 + 20;
const DAY = 12 * 60;

export function newGame() {
  return {
    mission: 'clock',
    finished: [],
    clocks: { 1926: STOPPED, 2026: STOPPED },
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
    case 'hint':
      return { ...state, hints: state.hints + 1 };
    default:
      return state;
  }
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
