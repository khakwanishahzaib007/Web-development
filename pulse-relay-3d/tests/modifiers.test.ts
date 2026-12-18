import { describe, expect, it } from 'vitest';
import { applyDamage, boltDamage, chainDamage, pulseDamage, pulseFalloff, towerInterval, towerUpgradeCost } from '../src/game/combat';
import { BOLT_DAMAGE, SHIELD_AURA_REDUCTION, TOWER_INTERVAL } from '../src/game/config';
import { Rng } from '../src/game/rng';
import { mergeBest } from '../src/game/storage';
import { DEFAULT_MODIFIERS, UPGRADES, computeModifiers, drawDraft } from '../src/game/upgrades';

describe('upgrade modifiers', () => {
  it('defaults are identity', () => {
    expect(computeModifiers({})).toEqual(DEFAULT_MODIFIERS);
  });

  it('stacks multiplicatively and additively as designed', () => {
    const m = computeModifiers({ capacitor: 2, haste: 3, chainArcs: 2, ricochet: 1, beamFocus: 1, prismLattice: 2, salvage: 3 });
    expect(m.towerDamageMult).toBeCloseTo(1.44);
    expect(m.towerCapacityMult).toBeCloseTo(1.7);
    expect(m.towerIntervalMult).toBeCloseTo(0.88 ** 3);
    expect(m.pulseRateMult).toBeCloseTo(1.75);
    expect(m.chainTargets).toBe(2);
    expect(m.ricochets).toBe(1);
    expect(m.beamPowerMult).toBeCloseTo(1.18);
    expect(m.splitterRatio).toBeCloseTo(0.85);
    expect(m.refundRatio).toBe(1);
  });

  it('clamps levels to each upgrade max', () => {
    const m = computeModifiers({ diagonalEmitters: 5, chainArcs: 99 });
    expect(m.diagonalEmitters).toBe(true);
    expect(m.chainTargets).toBe(3);
  });

  it('feeds through to combat numbers', () => {
    const m = computeModifiers({ capacitor: 1, haste: 1 });
    expect(boltDamage(m)).toBeCloseTo(BOLT_DAMAGE * 1.2);
    expect(boltDamage(m, 2)).toBeCloseTo(BOLT_DAMAGE * 1.2 * 1.7);
    expect(towerInterval(m)).toBeCloseTo(TOWER_INTERVAL * 0.88);
    expect(chainDamage(10, m, 2)).toBeCloseTo(3.6);
    expect(pulseDamage(m, 1)).toBeLessThan(pulseDamage(m, 6));
    expect(towerUpgradeCost(0)).toBe(60);
    expect(towerUpgradeCost(99)).toBe(Infinity);
  });
});

describe('draft', () => {
  it('offers 3 distinct cards and is seed-deterministic', () => {
    const a = drawDraft(new Rng(7), {});
    expect(new Set(a).size).toBe(3);
    expect(drawDraft(new Rng(7), {})).toEqual(a);
  });

  it('never offers maxed upgrades and shrinks when the pool runs dry', () => {
    const almostAll = Object.fromEntries(UPGRADES.map((u) => [u.id, u.maxLevel]));
    delete (almostAll as Record<string, number>).optics;
    expect(drawDraft(new Rng(3), almostAll)).toEqual(['optics']);
    const maxed = Object.fromEntries(UPGRADES.map((u) => [u.id, u.maxLevel]));
    expect(drawDraft(new Rng(3), maxed)).toEqual([]);
  });

  it('weights rarity: epics are rarer than commons over many draws', () => {
    const rng = new Rng(99);
    let epic = 0, common = 0;
    for (let i = 0; i < 2000; i++) {
      const [first] = drawDraft(rng, {}, 1);
      const r = UPGRADES.find((u) => u.id === first)!.rarity;
      if (r === 'epic') epic++;
      if (r === 'common') common++;
    }
    expect(common).toBeGreaterThan(epic * 10);
  });
});

describe('damage pipeline', () => {
  it('damages hull directly without shields', () => {
    const t = { hp: 20, shield: 0 };
    expect(applyDamage(t, 8, 'bolt', false).hpDamage).toBe(8);
    expect(t.hp).toBe(12);
  });

  it('shields absorb first, scaled by source effectiveness, and overflow carries over', () => {
    const t = { hp: 20, shield: 10 };
    const r = applyDamage(t, 4, 'beam', false); // beam is 2x vs shields
    expect(r.shieldDamage).toBe(8);
    expect(t.shield).toBe(2);
    const r2 = applyDamage(t, 6, 'bolt', false);
    expect(r2.shieldBroken).toBe(true);
    expect(t.shield).toBe(0);
    expect(r2.hpDamage).toBeCloseTo(4);
    expect(t.hp).toBeCloseTo(16);
  });

  it('shielder aura reduces hull damage only', () => {
    const t = { hp: 100, shield: 0 };
    applyDamage(t, 10, 'bolt', true);
    expect(t.hp).toBeCloseTo(100 - 10 * (1 - SHIELD_AURA_REDUCTION));
  });

  it('never deals more than remaining hp and ignores non-positive damage', () => {
    const t = { hp: 3, shield: 0 };
    expect(applyDamage(t, 50, 'pulse', false).hpDamage).toBe(3);
    expect(applyDamage({ hp: 5, shield: 5 }, 0, 'bolt', false)).toEqual({ hpDamage: 0, shieldDamage: 0, shieldBroken: false });
  });

  it('pulse falls off to 40% at the rim and 0 outside', () => {
    expect(pulseFalloff(0, 5)).toBe(1);
    expect(pulseFalloff(4.999, 5)).toBeCloseTo(0.4, 2);
    expect(pulseFalloff(5, 5)).toBe(0);
  });
});

describe('best-run persistence merge', () => {
  it('keeps maxima, counts runs and victories', () => {
    const prev = { bestSector: 4, bestScore: 900, bestKills: 50, bestEndlessSector: 0, runs: 2, victories: 0 };
    const run = { kills: 80, score: 700, sectorReached: 7, relaysBuilt: 5, pulsesFired: 1, damageDealt: 1, coreDamageTaken: 1, time: 1, endless: false };
    expect(mergeBest(prev, run, false)).toEqual({ bestSector: 7, bestScore: 900, bestKills: 80, bestEndlessSector: 0, runs: 3, victories: 0 });
    expect(mergeBest(prev, { ...run, endless: true, sectorReached: 14 }, false, false)).toMatchObject({ bestSector: 10, bestEndlessSector: 14, runs: 2 });
  });
});
