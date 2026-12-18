import { CELL, CORE_CELL_RADIUS, DECK_RADIUS, GRID_HALF } from './config';
import type { Cell, Dir } from './types';

/** Unit grid steps for the 8 beam directions (cx, cz). */
export const DIR_STEPS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

export const CARDINALS: Dir[] = [0, 2, 4, 6];
export const DIAGONALS: Dir[] = [1, 3, 5, 7];

export function rotateDir(d: Dir, steps: number): Dir {
  return ((((d + steps) % 8) + 8) % 8) as Dir;
}

export function dirAngle(d: Dir): number {
  return (d * Math.PI) / 4;
}

/** Snap a world-space XZ vector to the nearest of the 8 directions. */
export function dirFromVector(dx: number, dz: number): Dir {
  const a = Math.atan2(dz, dx);
  return ((Math.round(a / (Math.PI / 4)) + 8) % 8) as Dir;
}

export function cellToWorld(cx: number, cz: number): { x: number; z: number } {
  return { x: cx * CELL, z: cz * CELL };
}

export function worldToCell(x: number, z: number): Cell {
  return { cx: Math.round(x / CELL), cz: Math.round(z / CELL) };
}

export function cellKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function isCoreCell(cx: number, cz: number): boolean {
  return Math.hypot(cx, cz) * CELL < CORE_CELL_RADIUS;
}

export function isDeckCell(cx: number, cz: number): boolean {
  if (Math.abs(cx) > GRID_HALF || Math.abs(cz) > GRID_HALF) return false;
  return Math.hypot(cx, cz) * CELL <= DECK_RADIUS - CELL * 0.2;
}

/** All cells a relay could ever occupy (deck minus core). */
export function buildableCells(): Cell[] {
  const out: Cell[] = [];
  for (let cz = -GRID_HALF; cz <= GRID_HALF; cz++) {
    for (let cx = -GRID_HALF; cx <= GRID_HALF; cx++) {
      if (isDeckCell(cx, cz) && !isCoreCell(cx, cz)) out.push({ cx, cz });
    }
  }
  return out;
}

/** Fixed tower pad cells. The last two come online in later sectors. */
export const TOWER_PADS: ReadonlyArray<{ cx: number; cz: number; unlockSector: number }> = [
  { cx: 5, cz: 2, unlockSector: 1 },
  { cx: -2, cz: 5, unlockSector: 1 },
  { cx: -5, cz: -2, unlockSector: 1 },
  { cx: 2, cz: -5, unlockSector: 1 },
  { cx: 4, cz: 4, unlockSector: 4 },
  { cx: -4, cz: -4, unlockSector: 7 },
];

export function isTowerPad(cx: number, cz: number): boolean {
  return TOWER_PADS.some((t) => t.cx === cx && t.cz === cz);
}

export function distPointSegmentXZ(px: number, pz: number, x0: number, z0: number, x1: number, z1: number): number {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len2 = dx * dx + dz * dz;
  let t = len2 > 1e-9 ? ((px - x0) * dx + (pz - z0) * dz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = x0 + dx * t - px;
  const qz = z0 + dz * t - pz;
  return Math.sqrt(qx * qx + qz * qz);
}
