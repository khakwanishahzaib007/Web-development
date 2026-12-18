import { CORE_RADIUS, SPAWN_RADIUS, TOTAL_SECTORS } from './config';
import { Rng } from './rng';
import type { EnemyKind, LaneDef, SpawnEntry, WaveSpec } from './types';

export interface EnemyDef {
  hp: number;
  shield: number;
  speed: number;
  radius: number;
  coreDamage: number;
  scrap: number;
  score: number;
}

export const ENEMY_DEFS: Record<EnemyKind, EnemyDef> = {
  drifter: { hp: 16, shield: 0, speed: 2.4, radius: 0.55, coreDamage: 6, scrap: 4, score: 10 },
  shielder: { hp: 26, shield: 30, speed: 1.8, radius: 0.75, coreDamage: 10, scrap: 8, score: 25 },
  splitter: { hp: 22, shield: 0, speed: 2.1, radius: 0.65, coreDamage: 8, scrap: 6, score: 20 },
  shard: { hp: 6, shield: 0, speed: 3.4, radius: 0.35, coreDamage: 3, scrap: 1, score: 4 },
  warden: { hp: 620, shield: 220, speed: 0.85, radius: 1.6, coreDamage: 45, scrap: 60, score: 500 },
};

export interface WaveScaling {
  count: number;
  hpMult: number;
  speedMult: number;
  laneCount: number;
  shielderShare: number;
  splitterShare: number;
  duration: number;
  boss: boolean;
}

/** Pure difficulty curve. Endless sectors (> 10) keep escalating with an extra exponential HP term. */
export function waveScaling(sector: number): WaveScaling {
  const s = Math.max(1, Math.floor(sector));
  const k = s - 1;
  const endlessExtra = s > TOTAL_SECTORS ? Math.pow(1.09, s - TOTAL_SECTORS) : 1;
  return {
    count: Math.min(220, Math.round(8 + 3.2 * s + 0.35 * s * s)),
    hpMult: (1 + 0.18 * k + 0.025 * k * k) * endlessExtra,
    speedMult: Math.min(1.6, 1 + 0.035 * k),
    laneCount: Math.min(6, 1 + Math.ceil(s / 2)),
    shielderShare: s >= 3 ? Math.min(0.3, 0.06 * (s - 2)) : 0,
    splitterShare: s >= 4 ? Math.min(0.3, 0.06 * (s - 3)) : 0,
    duration: Math.min(60, 18 + 1.6 * s),
    boss: s % 5 === 0,
  };
}

export function buildWave(sector: number, rng: Rng): WaveSpec {
  const sc = waveScaling(sector);
  const lanes: LaneDef[] = [];
  const base = rng.range(0, Math.PI * 2);
  for (let i = 0; i < sc.laneCount; i++) {
    const spread = (Math.PI * 2) / sc.laneCount;
    lanes.push({
      angle: base + i * spread + rng.range(-0.25, 0.25) * spread,
      altitude: rng.range(4, 10),
      curl: (rng.chance(0.5) ? 1 : -1) * rng.range(0.35, 1.35),
    });
  }

  const spawns: SpawnEntry[] = [];
  for (let i = 0; i < sc.count; i++) {
    const roll = rng.next();
    let kind: EnemyKind = 'drifter';
    if (roll < sc.shielderShare) kind = 'shielder';
    else if (roll < sc.shielderShare + sc.splitterShare) kind = 'splitter';
    // Spawns arrive in loose bursts so lanes read as coordinated pushes.
    const burst = Math.floor(i / 4);
    const bursts = Math.ceil(sc.count / 4);
    const t = (burst / Math.max(1, bursts)) * sc.duration + (i % 4) * 0.35 + rng.range(0, 0.25);
    spawns.push({ t, kind, lane: rng.int(0, sc.laneCount - 1), offset: rng.range(-1, 1) });
  }
  if (sc.boss) spawns.push({ t: sc.duration * 0.45, kind: 'warden', lane: 0, offset: 0 });
  spawns.sort((a, b) => a.t - b.t);

  return {
    sector,
    hpMult: sc.hpMult,
    speedMult: sc.speedMult,
    lanes,
    spawns,
    boss: sc.boss,
    prepTime: sector === 1 ? 9 : 5,
  };
}

/** Normalised progress along a lane: 1 at spawn radius, 0 at the core shell. */
export function laneU(r: number): number {
  return Math.max(0, Math.min(1, (r - CORE_RADIUS) / (SPAWN_RADIUS - CORE_RADIUS)));
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Altitude profile: high at the rim, descending into the beam band over the inner deck. */
export function laneAltitude(alt: number, r: number): number {
  return 1.0 + (alt - 1.0) * smoothstep(0.18, 0.95, laneU(r));
}

export function laneTheta(angle0: number, curl: number, offset: number, r: number): number {
  return angle0 + curl * (1 - laneU(r)) + offset / Math.max(r, 1);
}

export function lanePoint(lane: LaneDef, r: number, offset = 0): { x: number; y: number; z: number } {
  const th = laneTheta(lane.angle, lane.curl, offset, r);
  return { x: Math.cos(th) * r, y: laneAltitude(lane.altitude, r), z: Math.sin(th) * r };
}
