/** Numeric helpers: exact percentiles, time bucketing and a binary min-heap. */
(function (root) {
  'use strict';
  root.PulseStream.core.stats = function () {
    const SECOND = 1000, MINUTE = 60000, HOUR = 3600000, DAY = 86400000;
    const WIDTHS = [
      1, 2, 5, 10, 20, 50, 100, 200, 500,
      SECOND, 2 * SECOND, 5 * SECOND, 10 * SECOND, 15 * SECOND, 30 * SECOND,
      MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE,
      HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 30 * DAY, 90 * DAY, 365 * DAY,
    ];

    /** Smallest round bucket width that covers `span` in at most `target` buckets. */
    function niceWidth(span, target) {
      const raw = span / target;
      return WIDTHS.find((width) => width >= raw) || Math.ceil(raw / (365 * DAY)) * 365 * DAY;
    }

    /** Hoare quickselect with median-of-three pivots. Expected O(n), partially reorders `a`. */
    function quickselect(a, k, lo, hi) {
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const x = a[lo], y = a[mid], z = a[hi];
        const pivot = x < y ? (y < z ? y : x < z ? z : x) : (x < z ? x : y < z ? z : y);
        let i = lo, j = hi;
        while (i <= j) {
          while (a[i] < pivot) i++;
          while (a[j] > pivot) j--;
          if (i <= j) {
            const t = a[i]; a[i] = a[j]; a[j] = t;
            i++; j--;
          }
        }
        if (k <= j) hi = j;
        else if (k >= i) lo = i;
        else return a[k];
      }
      return a[k];
    }

    /** Nearest-rank percentiles for ascending `ps`, over a[lo, hi). NaN when empty. */
    function percentiles(a, lo, hi, ps) {
      const n = hi - lo;
      if (n <= 0) return ps.map(() => NaN);
      let from = lo;
      return ps.map((p) => {
        const k = lo + Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1));
        const value = quickselect(a, k, from, hi - 1);
        from = k; // everything left of k is already <= a[k]
        return value;
      });
    }

    class MinHeap {
      constructor(key) {
        this.key = key;
        this.items = [];
      }
      get size() {
        return this.items.length;
      }
      peek() {
        return this.items[0];
      }
      push(item) {
        const { items, key } = this;
        let i = items.length;
        items.push(item);
        while (i > 0) {
          const parent = (i - 1) >> 1;
          if (key(items[parent]) <= key(item)) break;
          items[i] = items[parent];
          i = parent;
        }
        items[i] = item;
      }
      pop() {
        const { items, key } = this;
        const top = items[0];
        const last = items.pop();
        const n = items.length;
        if (n) {
          let i = 0;
          for (;;) {
            let child = 2 * i + 1;
            if (child >= n) break;
            if (child + 1 < n && key(items[child + 1]) < key(items[child])) child++;
            if (key(items[child]) >= key(last)) break;
            items[i] = items[child];
            i = child;
          }
          items[i] = last;
        }
        return top;
      }
    }

    /**
     * Groups rows into aligned time buckets in O(n) with a counting sort, then takes an exact p95
     * per bucket. `forEachSlot` calls back with every slot to include.
     */
    function bucketize(ring, forEachSlot, from, to, width, levelCount) {
      const origin = Math.floor(from / width) * width;
      const count = Math.max(1, Math.floor((to - origin) / width) + 1);
      const levels = new Uint32Array(count * levelCount);
      const totals = new Uint32Array(count);
      const errors = new Uint32Array(count);
      const offsets = new Uint32Array(count + 1);
      const { ts, level, status, latency } = ring;

      forEachSlot((i) => {
        const b = Math.floor((ts[i] - origin) / width);
        if (b < 0 || b >= count) return;
        levels[b * levelCount + level[i]]++;
        totals[b]++;
        if (level[i] >= 3 || status[i] >= 500) errors[b]++;
        if (latency[i] === latency[i]) offsets[b + 1]++;
      });
      for (let b = 0; b < count; b++) offsets[b + 1] += offsets[b];

      const grouped = new Float32Array(offsets[count]);
      const cursor = offsets.slice(0, count);
      forEachSlot((i) => {
        const b = Math.floor((ts[i] - origin) / width);
        if (b < 0 || b >= count || latency[i] !== latency[i]) return;
        grouped[cursor[b]++] = latency[i];
      });
      const p95 = new Float32Array(count);
      for (let b = 0; b < count; b++) p95[b] = percentiles(grouped, offsets[b], offsets[b + 1], [0.95])[0];
      return { origin, width, count, levels, totals, errors, p95, latencies: grouped };
    }

    return { niceWidth, quickselect, percentiles, MinHeap, bucketize };
  };
})(globalThis);
