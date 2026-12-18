import {
  ARC_NODE_DAMAGE_PER_POWER,
  BEAM_DPS_PER_POWER,
  BOLT_DAMAGE,
  PULSE_DAMAGE,
  PULSE_RADIUS,
  SHIELD_AURA_REDUCTION,
  TOWER_CAPACITY,
  TOWER_INTERVAL,
  TOWER_LEVEL_DAMAGE,
  TOWER_LEVEL_INTERVAL,
  TOWER_LEVEL_RANGE,
  TOWER_MAX_LEVEL,
  TOWER_RANGE,
  TOWER_UPGRADE_COSTS,
} from './config';
import type { DamageSource, Modifiers } from './types';

/** Shields soak some sources better than others: beams and arcs tear through them. */
export const SHIELD_EFFECTIVENESS: Record<DamageSource, number> = {
  bolt: 1,
  chain: 1.2,
  beam: 2,
  arc: 1.5,
  pulse: 1.25,
};

export interface Damageable {
  hp: number;
  shield: number;
}

export interface DamageResult {
  hpDamage: number;
  shieldDamage: number;
  shieldBroken: boolean;
}

/**
 * Applies damage in place. Shield absorbs first (scaled by source effectiveness), overflow carries
 * through to hull. A shielder aura reduces hull damage only.
 */
export function applyDamage(t: Damageable, amount: number, source: DamageSource, aura: boolean): DamageResult {
  if (amount <= 0) return { hpDamage: 0, shieldDamage: 0, shieldBroken: false };
  const mult = SHIELD_EFFECTIVENESS[source];
  let remaining = amount;
  let shieldDamage = 0;
  let shieldBroken = false;
  if (t.shield > 0) {
    const asShield = amount * mult;
    if (asShield < t.shield) {
      t.shield -= asShield;
      return { hpDamage: 0, shieldDamage: asShield, shieldBroken: false };
    }
    shieldDamage = t.shield;
    remaining = (asShield - t.shield) / mult;
    t.shield = 0;
    shieldBroken = true;
  }
  const hpDamage = Math.min(t.hp, remaining * (aura ? 1 - SHIELD_AURA_REDUCTION : 1));
  t.hp -= hpDamage;
  return { hpDamage, shieldDamage, shieldBroken };
}

export const boltDamage = (m: Modifiers, level = 0) => BOLT_DAMAGE * m.towerDamageMult * (1 + TOWER_LEVEL_DAMAGE * level);
export const towerCapacity = (m: Modifiers, level = 0) => TOWER_CAPACITY * m.towerCapacityMult * (1 + 0.2 * level);
export const towerInterval = (m: Modifiers, level = 0) => TOWER_INTERVAL * m.towerIntervalMult * Math.pow(TOWER_LEVEL_INTERVAL, level);
export const towerRange = (m: Modifiers, level = 0) => TOWER_RANGE * m.towerRangeMult * (1 + TOWER_LEVEL_RANGE * level);
export const towerUpgradeCost = (level: number) => (level < TOWER_MAX_LEVEL ? TOWER_UPGRADE_COSTS[level] : Infinity);
export const beamDps = (power: number) => power * BEAM_DPS_PER_POWER;
export const arcDamage = (power: number) => power * ARC_NODE_DAMAGE_PER_POWER;
export const pulseRadius = (m: Modifiers) => PULSE_RADIUS * m.pulseRadiusMult;
/** Pulse scales with sector so it stays relevant against late-game hull values. */
export const pulseDamage = (m: Modifiers, sector = 1) => PULSE_DAMAGE * m.pulseDamageMult * (1 + 0.3 * (Math.max(1, sector) - 1));
/** Linear falloff from full damage at centre to 40% at the rim. */
export const pulseFalloff = (dist: number, radius: number) => (dist >= radius ? 0 : 1 - 0.6 * (dist / radius));
export const chainDamage = (base: number, m: Modifiers, hop: number) => base * Math.pow(m.chainFalloff, hop);
