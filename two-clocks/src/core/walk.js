// Finding a way across the room, around the furniture. Distances in metres; x and z lie on the floor.

const CELL = 0.1;
export const BODY = 0.22;                       // how close you can get to things

export function makeFloor({ minX, maxX, minZ, maxZ }, solids) {
  const free = (x, z) =>
    x > minX + BODY && x < maxX - BODY && z > minZ + BODY && z < maxZ - BODY &&
    !solids.some(([x0, x1, z0, z1]) => x > x0 - BODY && x < x1 + BODY && z > z0 - BODY && z < z1 + BODY);
  const cols = Math.round((maxX - minX) / CELL) + 1;
  const rows = Math.round((maxZ - minZ) / CELL) + 1;
  const point = (i) => ({ x: minX + (i % cols) * CELL, z: minZ + Math.floor(i / cols) * CELL });
  const open = Array.from({ length: cols * rows }, (_, i) => { const p = point(i); return free(p.x, p.z); });

  /** The open cell nearest to a point, so a tap on a chair walks up to the chair. */
  function nearest(x, z) {
    let best = -1;
    let least = Infinity;
    for (let i = 0; i < open.length; i++) {
      if (!open[i]) continue;
      const p = point(i);
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < least) { least = d; best = i; }
    }
    return best;
  }

  /** True when nothing stands between two points. */
  function clear(a, b) {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (CELL / 2));
    for (let s = 1; s < steps; s++) if (!free(a.x + ((b.x - a.x) * s) / steps, a.z + ((b.z - a.z) * s) / steps)) return false;
    return true;
  }

  /** Points to walk through, in order, ending as near to the target as possible. */
  function path(from, to) {
    const start = nearest(from.x, from.z);
    const goal = nearest(to.x, to.z);
    if (start < 0 || goal < 0) return [];
    const came = new Int32Array(open.length).fill(-1);
    const cost = new Float32Array(open.length).fill(Infinity);
    const end = point(goal);
    const guess = (i) => { const p = point(i); return Math.hypot(p.x - end.x, p.z - end.z); };
    const queue = new Map([[start, guess(start)]]);
    cost[start] = 0;
    while (queue.size) {
      let at = -1;
      let least = Infinity;
      for (const [i, f] of queue) if (f < least) { least = f; at = i; }
      if (at === goal) break;
      queue.delete(at);
      const c = at % cols;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const n = at + dz * cols + dx;
        if ((!dx && !dz) || c + dx < 0 || c + dx >= cols || n < 0 || n >= open.length || !open[n]) continue;
        if (dx && dz && (!open[at + dx] || !open[at + dz * cols])) continue;      // no cutting corners
        const next = cost[at] + Math.hypot(dx, dz) * CELL;
        if (next < cost[n] - 1e-6) { cost[n] = next; came[n] = at; queue.set(n, next + guess(n)); }
      }
    }
    if (goal !== start && came[goal] < 0) return [];
    const cells = [];
    for (let i = goal; i >= 0; i = came[i]) cells.unshift(point(i));
    const wanted = free(to.x, to.z) && clear(end, to) ? { x: to.x, z: to.z } : end;
    cells[cells.length - 1] = wanted;
    const result = [];                             // straighten: skip every point that can be seen past
    let here = free(from.x, from.z) ? { x: from.x, z: from.z } : cells[0];
    for (let i = 0; i < cells.length;) {
      let far = i;
      for (let j = cells.length - 1; j > i; j--) if (clear(here, cells[j])) { far = j; break; }
      here = cells[far];
      result.push(here);
      i = far + 1;
    }
    return result;
  }

  return { free, path };
}
