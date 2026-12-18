import { Rng } from './rng';
import type { Modifiers, Rarity, UpgradeId } from './types';

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  tag: string;
  rarity: Rarity;
  maxLevel: number;
  describe: (nextLevel: number) => string;
  apply: (m: Modifiers, level: number) => void;
}

export const DEFAULT_MODIFIERS: Readonly<Modifiers> = Object.freeze({
  chainTargets: 0,
  chainFalloff: 0.6,
  towerDamageMult: 1,
  towerCapacityMult: 1,
  ricochets: 0,
  towerIntervalMult: 1,
  pulseRateMult: 1,
  beamPowerMult: 1,
  coreMaxBonus: 0,
  scrapMult: 1,
  refundRatio: 0.7,
  pulseRadiusMult: 1,
  pulseDamageMult: 1,
  splitterRatio: 0.55,
  arcTargets: 2,
  arcRangeMult: 1,
  towerRangeMult: 1,
  diagonalEmitters: false,
});

export const UPGRADES: readonly UpgradeDef[] = [
  {
    id: 'chainArcs', name: 'Chain Arcs', tag: 'TOWER', rarity: 'rare', maxLevel: 3,
    describe: (l) => `Tower bolts arc to ${l} extra nearby target${l > 1 ? 's' : ''} at 60% damage.`,
    apply: (m, l) => { m.chainTargets += l; },
  },
  {
    id: 'capacitor', name: 'Capacitor Overcharge', tag: 'TOWER', rarity: 'common', maxLevel: 4,
    describe: () => 'Tower bolt damage +20% and charge capacity +35%.',
    apply: (m, l) => { m.towerDamageMult *= Math.pow(1.2, l); m.towerCapacityMult *= 1 + 0.35 * l; },
  },
  {
    id: 'ricochet', name: 'Ricochet Angles', tag: 'TOWER', rarity: 'rare', maxLevel: 3,
    describe: (l) => `Bolts ricochet to a new target ${l} time${l > 1 ? 's' : ''} (75% damage per bounce).`,
    apply: (m, l) => { m.ricochets += l; },
  },
  {
    id: 'haste', name: 'Cooldown Haste', tag: 'SYSTEM', rarity: 'common', maxLevel: 4,
    describe: () => 'Tower fire interval −12% and pulse burst recharge +25%.',
    apply: (m, l) => { m.towerIntervalMult *= Math.pow(0.88, l); m.pulseRateMult *= 1 + 0.25 * l; },
  },
  {
    id: 'beamFocus', name: 'Beam Focus', tag: 'BEAM', rarity: 'common', maxLevel: 5,
    describe: () => 'Core beam power +18%: more beam damage and faster tower charge.',
    apply: (m, l) => { m.beamPowerMult *= Math.pow(1.18, l); },
  },
  {
    id: 'hardenedCore', name: 'Hardened Core', tag: 'CORE', rarity: 'common', maxLevel: 3,
    describe: () => 'Core max integrity +25 and immediately repair 35.',
    apply: (m, l) => { m.coreMaxBonus += 25 * l; },
  },
  {
    id: 'salvage', name: 'Salvage Protocol', tag: 'ECON', rarity: 'common', maxLevel: 3,
    describe: () => 'Scrap from kills +25% and relay recycle refund +10%.',
    apply: (m, l) => { m.scrapMult *= 1 + 0.25 * l; m.refundRatio = Math.min(1, m.refundRatio + 0.1 * l); },
  },
  {
    id: 'pulseAmp', name: 'Pulse Amplifier', tag: 'PULSE', rarity: 'rare', maxLevel: 3,
    describe: () => 'Pulse burst radius +20% and damage +35%.',
    apply: (m, l) => { m.pulseRadiusMult *= Math.pow(1.2, l); m.pulseDamageMult *= Math.pow(1.35, l); },
  },
  {
    id: 'prismLattice', name: 'Prism Lattice', tag: 'BEAM', rarity: 'rare', maxLevel: 2,
    describe: () => 'Splitter branches carry +15% more of the incoming beam each.',
    apply: (m, l) => { m.splitterRatio = Math.min(0.95, m.splitterRatio + 0.15 * l); },
  },
  {
    id: 'arcCapacity', name: 'Arc Capacitance', tag: 'RELAY', rarity: 'rare', maxLevel: 3,
    describe: () => 'Arc Nodes strike +1 target with +20% range.',
    apply: (m, l) => { m.arcTargets += l; m.arcRangeMult *= Math.pow(1.2, l); },
  },
  {
    id: 'optics', name: 'Long-Range Optics', tag: 'TOWER', rarity: 'common', maxLevel: 3,
    describe: () => 'Tower targeting range +15%.',
    apply: (m, l) => { m.towerRangeMult *= Math.pow(1.15, l); },
  },
  {
    id: 'diagonalEmitters', name: 'Octo-Emitter', tag: 'CORE', rarity: 'epic', maxLevel: 1,
    describe: () => 'The core opens 4 diagonal emitters: 8 beams at full power.',
    apply: (m, l) => { if (l > 0) m.diagonalEmitters = true; },
  },
];

export const UPGRADE_BY_ID: Record<UpgradeId, UpgradeDef> = Object.fromEntries(
  UPGRADES.map((u) => [u.id, u]),
) as Record<UpgradeId, UpgradeDef>;

export type UpgradeLevels = Partial<Record<UpgradeId, number>>;

export function computeModifiers(levels: UpgradeLevels): Modifiers {
  const m: Modifiers = { ...DEFAULT_MODIFIERS };
  for (const def of UPGRADES) {
    const l = Math.min(def.maxLevel, levels[def.id] ?? 0);
    if (l > 0) def.apply(m, l);
  }
  return m;
}

const RARITY_WEIGHT: Record<Rarity, number> = { common: 6, rare: 3, epic: 1 };

/** Draw `count` distinct, non-maxed upgrades, rarity-weighted, without replacement. */
export function drawDraft(rng: Rng, levels: UpgradeLevels, count = 3): UpgradeId[] {
  const pool = UPGRADES.filter((u) => (levels[u.id] ?? 0) < u.maxLevel);
  const out: UpgradeId[] = [];
  while (out.length < count && pool.length) {
    const total = pool.reduce((s, u) => s + RARITY_WEIGHT[u.rarity], 0);
    let roll = rng.next() * total;
    let idx = 0;
    for (; idx < pool.length; idx++) {
      roll -= RARITY_WEIGHT[pool[idx].rarity];
      if (roll <= 0) break;
    }
    idx = Math.min(idx, pool.length - 1);
    out.push(pool[idx].id);
    pool.splice(idx, 1);
  }
  return out;
}
