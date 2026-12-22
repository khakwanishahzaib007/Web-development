/** Rebuilds a distributed trace from flat rows and finds its bottleneck. */
(function (root) {
  'use strict';
  root.PulseStream.core.trace = function () {
    /** Length of the union of [start, end) intervals clipped to [lo, hi). O(k log k). */
    function coveredTime(intervals, lo, hi) {
      const sorted = intervals.slice().sort((a, b) => a[0] - b[0]);
      let covered = 0;
      let edge = lo;
      for (const [start, end] of sorted) {
        const from = Math.max(start, edge);
        const to = Math.min(end, hi);
        if (to > from) {
          covered += to - from;
          edge = to;
        }
      }
      return covered;
    }

    /**
     * Tolerates missing parents (evicted or never sent), duplicate span ids and parent cycles.
     * The bottleneck is the span with the most self time: its duration minus time spent in children.
     */
    function buildTrace(rows) {
      const spans = new Map();
      rows.forEach((row, index) => {
        const id = row.span || 'row-' + index;
        const duration = row.latency > 0 ? row.latency : 0;
        const existing = spans.get(id);
        if (existing) {
          existing.logs++;
          if (duration > existing.duration) Object.assign(existing, { row, start: row.ts, duration });
          return;
        }
        spans.set(id, { id, row, start: row.ts, duration, logs: 1, children: [], depth: 0, orphan: false });
      });

      const roots = [];
      for (const span of spans.values()) {
        const parent = span.row.parent && spans.get(span.row.parent);
        if (parent && parent !== span) parent.children.push(span);
        else {
          span.orphan = Boolean(span.row.parent);
          roots.push(span);
        }
      }

      const ordered = [];
      const visited = new Set();
      const byStart = (a, b) => a.start - b.start;
      const visit = (from) => {
        const stack = [[from, 0]];
        while (stack.length) {
          const [span, depth] = stack.pop();
          if (visited.has(span)) continue;
          visited.add(span);
          span.depth = depth;
          ordered.push(span);
          span.children.sort(byStart);
          for (let i = span.children.length - 1; i >= 0; i--) stack.push([span.children[i], depth + 1]);
        }
      };
      roots.sort(byStart).forEach(visit);
      for (const span of spans.values()) {
        if (visited.has(span)) continue; // only reachable through a parent cycle
        span.orphan = true;
        visit(span);
      }

      let start = Infinity;
      let end = -Infinity;
      let bottleneck = null;
      for (const span of ordered) {
        start = Math.min(start, span.start);
        end = Math.max(end, span.start + span.duration);
        span.self = span.duration - coveredTime(
          span.children.map((child) => [child.start, child.start + child.duration]),
          span.start,
          span.start + span.duration,
        );
        if (!bottleneck || span.self > bottleneck.self) bottleneck = span;
      }
      return {
        start,
        duration: Math.max(0, end - start),
        bottleneckId: ordered.length > 1 && bottleneck.self > 0 ? bottleneck.id : null,
        spans: ordered.map((span) => ({
          id: span.id,
          row: span.row,
          depth: span.depth,
          offset: span.start - start,
          duration: span.duration,
          self: span.self,
          logs: span.logs,
          orphan: span.orphan,
        })),
      };
    }

    return { buildTrace, coveredTime };
  };
})(globalThis);
