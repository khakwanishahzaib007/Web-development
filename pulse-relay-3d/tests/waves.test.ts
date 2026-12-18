import { describe, expect, it } from 'vitest';
import { CORE_RADIUS, SPAWN_RADIUS } from '../src/game/config';
import { Rng } from '../src/game/rng';
import { buildWave, laneAltitude, lanePoint, waveScaling } from '../src/game/waves';

describe('wave scaling', () => {
  it('escalates monotonically across the 10 sectors', () => {
    for (let s = 2; s <= 10; s++) {
      const a = waveScaling(s - 1);
      const b = waveScaling(s);
      expect(b.count).toBeGreaterThan(a.count);
      expect(b.hpMult).toBeGreaterThan(a.hpMult);
      expect(b.speedMult).toBeGreaterThanOrEqual(a.speedMult);
      expect(b.laneCount).toBeGreaterThanOrEqual(a.laneCount);
    }
  });

  it('matches the tuned curve at key sectors', () => {
    expect(waveScaling(1)).toMatchObject({ count: 12, hpMult: 1, laneCount: 2, shielderShare: 0, splitterShare: 0, boss: false });
    const s10 = waveScaling(10);
    expect(s10.count).toBe(75);
    expect(s10.hpMult).toBeCloseTo(1 + 0.18 * 9 + 0.025 * 81);
    expect(s10.laneCount).toBe(6);
    expect(s10.boss).toBe(true);
    expect(waveScaling(5).boss).toBe(true);
  });

  it('introduces archetypes on schedule', () => {
    expect(waveScaling(2).shielderShare).toBe(0);
    expect(waveScaling(3).shielderShare).toBeGreaterThan(0);
    expect(waveScaling(3).splitterShare).toBe(0);
    expect(waveScaling(4).splitterShare).toBeGreaterThan(0);
    expect(waveScaling(30).shielderShare).toBeLessThanOrEqual(0.3);
  });

  it('keeps escalating in endless with an exponential HP term and caps counts', () => {
    expect(waveScaling(11).hpMult).toBeGreaterThan(waveScaling(10).hpMult * 1.09);
    expect(waveScaling(40).hpMult).toBeGreaterThan(waveScaling(20).hpMult * 5);
    expect(waveScaling(200).count).toBe(220);
    expect(waveScaling(200).speedMult).toBe(1.6);
  });
});

describe('wave composition', () => {
  it('is deterministic for a seed and sorted by time', () => {
    const a = buildWave(6, new Rng(42));
    const b = buildWave(6, new Rng(42));
    expect(a).toEqual(b);
    for (let i = 1; i < a.spawns.length; i++) expect(a.spawns[i].t).toBeGreaterThanOrEqual(a.spawns[i - 1].t);
    expect(a.spawns.every((s) => s.lane >= 0 && s.lane < a.lanes.length)).toBe(true);
  });

  it('adds exactly one warden on boss sectors', () => {
    expect(buildWave(5, new Rng(1)).spawns.filter((s) => s.kind === 'warden')).toHaveLength(1);
    expect(buildWave(4, new Rng(1)).spawns.filter((s) => s.kind === 'warden')).toHaveLength(0);
  });
});

describe('lane geometry', () => {
  it('starts high at the rim and descends into the beam band near the core', () => {
    const lane = { angle: 0.3, altitude: 8, curl: 0.9 };
    const start = lanePoint(lane, SPAWN_RADIUS);
    const end = lanePoint(lane, CORE_RADIUS);
    expect(start.y).toBeCloseTo(8, 1);
    expect(end.y).toBeCloseTo(1, 5);
    expect(Math.hypot(start.x, start.z)).toBeCloseTo(SPAWN_RADIUS);
    expect(laneAltitude(8, 9)).toBeLessThan(2.45);
  });
});
