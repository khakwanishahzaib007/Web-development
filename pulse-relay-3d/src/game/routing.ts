import {
  ARC_PASS_EFFICIENCY,
  CELL,
  DEFLECTOR_EFFICIENCY,
  MAX_BEAM_DEPTH,
  MAX_SEGMENTS,
  MIN_BEAM_POWER,
} from './config';
import { CARDINALS, DIAGONALS, DIR_STEPS, cellKey, isCoreCell, isDeckCell, rotateDir } from './grid';
import type { BeamSegment, Dir, RelayKind } from './types';

export interface RouteRelay {
  cx: number;
  cz: number;
  kind: RelayKind;
  dir: Dir;
}

export interface RouteTower {
  cx: number;
  cz: number;
  active: boolean;
}

export interface RouteInput {
  relays: readonly RouteRelay[];
  towers: readonly RouteTower[];
  basePower: number;
  splitterRatio: number;
  diagonalEmitters: boolean;
}

export interface RouteResult {
  segments: BeamSegment[];
  /** Total power arriving at each tower, indexed like input.towers. */
  towerPower: number[];
  /** Total power arriving at each relay, indexed like input.relays. */
  relayPower: number[];
  /** Total length of beam on the deck (world units). */
  totalLength: number;
  poweredTowers: number;
}

const CORE_EMIT_OFFSET = 1.7;
const MAX_STATE_VISITS = 3;

interface Ray {
  cx: number;
  cz: number;
  /** World start point of the beam (may differ from cell centre for core emitters). */
  x: number;
  z: number;
  dir: Dir;
  power: number;
  depth: number;
  fromCore: boolean;
}

/**
 * Deterministic grid beam tracer. Beams march cell-by-cell along one of 8 directions; relays
 * redirect / split / pass them, active towers absorb them, the core swallows returning beams.
 * Termination is guaranteed by a depth cap, per-state visit cap, power floor and segment cap.
 */
export function routeBeams(input: RouteInput): RouteResult {
  const relayIndex = new Map<string, number>();
  input.relays.forEach((r, i) => relayIndex.set(cellKey(r.cx, r.cz), i));
  const towerIndex = new Map<string, number>();
  input.towers.forEach((t, i) => {
    if (t.active) towerIndex.set(cellKey(t.cx, t.cz), i);
  });

  const towerPower = new Array<number>(input.towers.length).fill(0);
  const relayPower = new Array<number>(input.relays.length).fill(0);
  const raw: BeamSegment[] = [];
  const visits = new Map<string, number>();

  const queue: Ray[] = [];
  const emitters = input.diagonalEmitters ? [...CARDINALS, ...DIAGONALS] : CARDINALS;
  for (const d of emitters) {
    const [sx, sz] = DIR_STEPS[d];
    const n = Math.hypot(sx, sz);
    queue.push({ cx: 0, cz: 0, x: (sx / n) * CORE_EMIT_OFFSET, z: (sz / n) * CORE_EMIT_OFFSET, dir: d, power: input.basePower, depth: 0, fromCore: true });
  }

  const emit = (cx: number, cz: number, dir: Dir, power: number, depth: number) => {
    if (power < MIN_BEAM_POWER || depth > MAX_BEAM_DEPTH) return;
    const key = `${cx},${cz},${dir}`;
    const v = visits.get(key) ?? 0;
    if (v >= MAX_STATE_VISITS) return;
    visits.set(key, v + 1);
    queue.push({ cx, cz, x: cx * CELL, z: cz * CELL, dir, power, depth, fromCore: false });
  };

  while (queue.length && raw.length < MAX_SEGMENTS) {
    const ray = queue.shift()!;
    const [sx, sz] = DIR_STEPS[ray.dir];
    let cx = ray.cx;
    let cz = ray.cz;
    let endX = ray.x;
    let endZ = ray.z;
    for (let step = 0; step < 64; step++) {
      const nx = cx + sx;
      const nz = cz + sz;
      if (!isDeckCell(nx, nz)) {
        // Beam leaves the deck: terminate half a cell past the last valid cell.
        endX = (cx + sx * 0.5) * CELL;
        endZ = (cz + sz * 0.5) * CELL;
        break;
      }
      cx = nx;
      cz = nz;
      endX = cx * CELL;
      endZ = cz * CELL;
      if (isCoreCell(cx, cz)) {
        // Emitter rays pass out through the core shell; returning beams are absorbed by it.
        if (ray.fromCore) continue;
        break;
      }
      const key = cellKey(cx, cz);
      const ti = towerIndex.get(key);
      if (ti !== undefined) {
        towerPower[ti] += ray.power;
        break;
      }
      const ri = relayIndex.get(key);
      if (ri !== undefined) {
        const relay = input.relays[ri];
        relayPower[ri] += ray.power;
        const d = ray.depth + 1;
        if (relay.kind === 'deflector') {
          emit(cx, cz, relay.dir, ray.power * DEFLECTOR_EFFICIENCY, d);
        } else if (relay.kind === 'splitter') {
          emit(cx, cz, rotateDir(relay.dir, 1), ray.power * input.splitterRatio, d);
          emit(cx, cz, rotateDir(relay.dir, -1), ray.power * input.splitterRatio, d);
        } else {
          emit(cx, cz, relay.dir, ray.power * ARC_PASS_EFFICIENCY, d);
        }
        break;
      }
    }
    if (Math.hypot(endX - ray.x, endZ - ray.z) > 1e-3) {
      raw.push({ x0: ray.x, z0: ray.z, x1: endX, z1: endZ, power: ray.power, depth: ray.depth });
    }
  }

  // Merge coincident segments (beams sharing a path) by summing power.
  const merged = new Map<string, BeamSegment>();
  for (const s of raw) {
    const k = `${s.x0.toFixed(2)},${s.z0.toFixed(2)},${s.x1.toFixed(2)},${s.z1.toFixed(2)}`;
    const m = merged.get(k);
    if (m) {
      m.power += s.power;
      m.depth = Math.min(m.depth, s.depth);
    } else merged.set(k, { ...s });
  }
  const segments = [...merged.values()];
  let totalLength = 0;
  for (const s of segments) totalLength += Math.hypot(s.x1 - s.x0, s.z1 - s.z0);
  return {
    segments,
    towerPower,
    relayPower,
    totalLength,
    poweredTowers: towerPower.filter((p) => p > 0).length,
  };
}

/**
 * Snap assist: given a hypothetical relay at a cell, choose the orientation that powers the most
 * towers (ties broken by total tower power). Returns null when no orientation powers anything new.
 */
export function bestOrientation(base: RouteInput, cx: number, cz: number, kind: RelayKind): Dir | null {
  const baseline = routeBeams(base);
  let best: Dir | null = null;
  let bestScore = baseline.poweredTowers * 1000 + baseline.towerPower.reduce((a, b) => a + b, 0);
  for (let d = 0 as Dir; d < 8; d = (d + 1) as Dir) {
    const res = routeBeams({ ...base, relays: [...base.relays, { cx, cz, kind, dir: d }] });
    const score = res.poweredTowers * 1000 + res.towerPower.reduce((a, b) => a + b, 0);
    if (score > bestScore + 1e-6) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}
