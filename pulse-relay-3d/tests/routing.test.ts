import { describe, expect, it } from 'vitest';
import { CELL, DEFLECTOR_EFFICIENCY } from '../src/game/config';
import { TOWER_PADS, dirFromVector, isCoreCell, isDeckCell, rotateDir } from '../src/game/grid';
import { bestOrientation, routeBeams, type RouteInput } from '../src/game/routing';

const towers = TOWER_PADS.map((t) => ({ cx: t.cx, cz: t.cz, active: t.unlockSector <= 1 }));
const base = (over: Partial<RouteInput> = {}): RouteInput => ({ relays: [], towers, basePower: 10, splitterRatio: 0.55, diagonalEmitters: false, ...over });

describe('grid helpers', () => {
  it('snaps vectors to 8 directions and rotates with wraparound', () => {
    expect(dirFromVector(1, 0)).toBe(0);
    expect(dirFromVector(1, 1)).toBe(1);
    expect(dirFromVector(0, -3)).toBe(6);
    expect(dirFromVector(-1, 0.1)).toBe(4);
    expect(rotateDir(7, 1)).toBe(0);
    expect(rotateDir(0, -1)).toBe(7);
  });
  it('classifies core and deck cells', () => {
    expect(isCoreCell(0, 0)).toBe(true);
    expect(isCoreCell(1, 1)).toBe(true);
    expect(isCoreCell(2, 0)).toBe(false);
    expect(isDeckCell(6, 0)).toBe(true);
    expect(isDeckCell(6, 6)).toBe(false);
    expect(isDeckCell(7, 0)).toBe(false);
  });
});

describe('beam routing', () => {
  it('emits 4 cardinal beams that pass out of the core and leave the deck', () => {
    const r = routeBeams(base());
    expect(r.segments).toHaveLength(4);
    expect(r.poweredTowers).toBe(0);
    for (const s of r.segments) {
      expect(Math.hypot(s.x0, s.z0)).toBeLessThan(2);
      expect(Math.hypot(s.x1, s.z1)).toBeGreaterThan(12);
      expect(s.power).toBe(10);
    }
  });

  it('opens 4 extra diagonal beams with the Octo-Emitter', () => {
    const r = routeBeams(base({ diagonalEmitters: true }));
    expect(r.segments).toHaveLength(8);
  });

  it('a deflector bends a beam onto a tower with efficiency loss', () => {
    const r = routeBeams(base({ relays: [{ cx: 5, cz: 0, kind: 'deflector', dir: 2 }] }));
    expect(r.towerPower[0]).toBeCloseTo(10 * DEFLECTOR_EFFICIENCY);
    expect(r.relayPower[0]).toBe(10);
    expect(r.poweredTowers).toBe(1);
    const bent = r.segments.find((s) => s.x0 === 5 * CELL && s.z0 === 0);
    expect(bent).toBeDefined();
    expect(bent!.x1).toBe(5 * CELL);
    expect(bent!.z1).toBe(2 * CELL);
  });

  it('the pinwheel layout powers all four starting towers', () => {
    const r = routeBeams(
      base({
        relays: [
          { cx: 5, cz: 0, kind: 'deflector', dir: 2 },
          { cx: 0, cz: 5, kind: 'deflector', dir: 4 },
          { cx: -5, cz: 0, kind: 'deflector', dir: 6 },
          { cx: 0, cz: -5, kind: 'deflector', dir: 0 },
        ],
      }),
    );
    expect(r.poweredTowers).toBe(4);
  });

  it('a splitter forks into two ±45° branches at the splitter ratio', () => {
    const r = routeBeams(base({ relays: [{ cx: 0, cz: 3, kind: 'splitter', dir: 2 }], splitterRatio: 0.55 }));
    const branches = r.segments.filter((s) => s.x0 === 0 && s.z0 === 3 * CELL);
    expect(branches).toHaveLength(2);
    for (const b of branches) expect(b.power).toBeCloseTo(5.5);
    // dir 3 branch runs (-1,+1): (0,3)->(-1,4)->(-2,5) which is tower T2's pad.
    expect(r.towerPower[1]).toBeCloseTo(5.5);
  });

  it('arc nodes pass 80% of the beam straight along their facing', () => {
    const r = routeBeams(base({ relays: [{ cx: 3, cz: 0, kind: 'arc', dir: 0 }] }));
    const out = r.segments.find((s) => s.x0 === 3 * CELL && s.z0 === 0);
    expect(out!.power).toBeCloseTo(8);
  });

  it('beams fired back into the core are absorbed', () => {
    const r = routeBeams(base({ relays: [{ cx: 4, cz: 0, kind: 'deflector', dir: 4 }] }));
    const back = r.segments.find((s) => s.x0 === 4 * CELL);
    expect(back).toBeDefined();
    expect(Math.hypot(back!.x1, back!.z1)).toBeLessThan(3);
  });

  it('terminates on relay loops (ping-pong deflectors) and merges duplicate paths', () => {
    const r = routeBeams(
      base({
        relays: [
          { cx: 3, cz: 0, kind: 'deflector', dir: 2 },
          { cx: 3, cz: 2, kind: 'deflector', dir: 6 },
        ],
      }),
    );
    expect(r.segments.length).toBeLessThan(160);
    const keys = new Set(r.segments.map((s) => `${s.x0.toFixed(2)},${s.z0.toFixed(2)},${s.x1.toFixed(2)},${s.z1.toFixed(2)}`));
    expect(keys.size).toBe(r.segments.length);
    // Power is conserved as merged totals, never runaway.
    expect(r.relayPower[0]).toBeLessThan(10 * 4);
  });

  it('inactive tower pads do not absorb beams', () => {
    const r = routeBeams(base({ diagonalEmitters: true }));
    // T5 (4,4) is inactive at sector 1, so the diagonal beam runs past it.
    expect(r.towerPower[4]).toBe(0);
    const t = towers.map((x, i) => (i === 4 ? { ...x, active: true } : x));
    expect(routeBeams(base({ diagonalEmitters: true, towers: t })).towerPower[4]).toBe(10);
  });

  it('snap assist picks the orientation that powers a tower', () => {
    expect(bestOrientation(base(), 5, 0, 'deflector')).toBe(2);
    expect(bestOrientation(base(), 0, -5, 'deflector')).toBe(0);
    expect(bestOrientation(base(), 3, 3, 'deflector')).toBeNull();
  });
});
