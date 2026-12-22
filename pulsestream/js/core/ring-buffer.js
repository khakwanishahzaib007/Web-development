/**
 * Fixed-capacity columnar ring buffer (struct of arrays).
 *
 * Every event gets a monotonically increasing sequence number and lives in slot `seq % capacity`.
 * A sequence number is therefore a stable row id: it is alive while `seq >= oldestSeq`, and the
 * index never has to be rewritten on eviction.
 */
(function (root) {
  'use strict';
  root.PulseStream.core.ringBuffer = function () {
    const LEVELS = ['DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'];
    const NUMERIC_BYTES_PER_SLOT = 8 + 4 + 2 + 2 + 1 + 4;
    const REFERENCE_BYTES_PER_SLOT = 5 * 8;
    const MAX_ATTRIBUTE_KEYS = 200;

    /** Interns repeated strings so filters compare small integers. */
    class Dictionary {
      constructor(limit = 65535) {
        this.limit = limit;
        this.values = [];
        this.ids = new Map();
      }
      intern(value) {
        let id = this.ids.get(value);
        if (id !== undefined) return id;
        if (this.values.length >= this.limit) return this.limit - 1;
        if (this.values.length === this.limit - 1) value = '(other)';
        id = this.values.length;
        this.values.push(value);
        this.ids.set(value, id);
        return id;
      }
    }

    class RingBuffer {
      constructor(capacity) {
        if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('capacity must be a positive integer');
        this.capacity = capacity;
        this.clear();
      }

      /** Drops every reference, so the previous dataset becomes collectable at once. */
      clear() {
        const n = this.capacity;
        this.ts = new Float64Array(n);
        this.latency = new Float32Array(n); // NaN = not recorded
        this.status = new Uint16Array(n); // 0 = not recorded
        this.service = new Uint16Array(n);
        this.level = new Uint8Array(n);
        this.bytes = new Uint32Array(n);
        this.message = new Array(n).fill('');
        this.trace = new Array(n).fill('');
        this.span = new Array(n).fill('');
        this.parent = new Array(n).fill('');
        this.attrs = new Array(n).fill(null);
        this.services = new Dictionary();
        this.attrKeys = new Set();
        this.total = 0;
        this.size = 0;
        this.head = 0;
        this.payloadBytes = 0;
        this.lastTs = -Infinity;
        this.lastDisorderSeq = -1;
      }

      get oldestSeq() {
        return this.total - this.size;
      }
      /** True when live rows are in timestamp order. Recovers once out-of-order rows are evicted. */
      get monotonic() {
        return this.lastDisorderSeq <= this.oldestSeq;
      }
      get estimatedBytes() {
        return this.capacity * (NUMERIC_BYTES_PER_SLOT + REFERENCE_BYTES_PER_SLOT) + this.payloadBytes;
      }
      slotOf(seq) {
        return seq % this.capacity;
      }
      has(seq) {
        return seq >= this.oldestSeq && seq < this.total;
      }

      /** O(1). Overwrites the oldest slot when full. */
      push(ev) {
        const i = this.head;
        if (this.size === this.capacity) this.payloadBytes -= this.bytes[i];
        else this.size++;

        this.ts[i] = ev.ts;
        this.latency[i] = ev.latency;
        this.status[i] = ev.status;
        this.service[i] = this.services.intern(ev.service);
        this.level[i] = ev.level;
        this.message[i] = ev.message;
        this.trace[i] = ev.trace;
        this.span[i] = ev.span;
        this.parent[i] = ev.parent;
        this.attrs[i] = ev.attrs;

        const bytes = this.#payloadSize(ev);
        this.bytes[i] = bytes;
        this.payloadBytes += bytes;

        if (ev.ts < this.lastTs) this.lastDisorderSeq = this.total;
        this.lastTs = ev.ts;
        this.total++;
        this.head = i + 1 === this.capacity ? 0 : i + 1;
      }

      #payloadSize(ev) {
        let bytes = 64 + ev.message.length + ev.trace.length + ev.span.length + ev.parent.length;
        if (ev.attrs) {
          for (const key in ev.attrs) {
            const value = ev.attrs[key];
            bytes += 8 + (typeof value === 'string' ? value.length : 8);
            if (this.attrKeys.size < MAX_ATTRIBUTE_KEYS) this.attrKeys.add(key);
          }
        }
        return bytes;
      }

      /** Oldest and newest timestamps. O(1) when ordered, O(n) otherwise. */
      extent() {
        if (!this.size) return null;
        if (this.monotonic) {
          return [this.ts[this.slotOf(this.oldestSeq)], this.ts[this.slotOf(this.total - 1)]];
        }
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < this.size; i++) {
          // Live slots are always 0..size-1, because the buffer only wraps once full.
          const t = this.ts[this.size === this.capacity ? i : this.slotOf(this.oldestSeq + i)];
          if (t < min) min = t;
          if (t > max) max = t;
        }
        return [min, max];
      }

      /** First sequence whose timestamp is >= t. Requires `monotonic`. O(log n). */
      lowerBound(t) {
        let lo = this.oldestSeq;
        let hi = this.total;
        while (lo < hi) {
          const mid = lo + Math.floor((hi - lo) / 2);
          if (this.ts[this.slotOf(mid)] < t) lo = mid + 1;
          else hi = mid;
        }
        return lo;
      }

      /** Materialises one row, or null if it has been evicted. */
      read(seq) {
        if (!this.has(seq)) return null;
        const i = this.slotOf(seq);
        return {
          seq,
          ts: this.ts[i],
          level: this.level[i],
          service: this.services.values[this.service[i]],
          status: this.status[i],
          latency: this.latency[i],
          message: this.message[i],
          trace: this.trace[i],
          span: this.span[i],
          parent: this.parent[i],
          attrs: this.attrs[i],
        };
      }

      /** Copy with a new capacity, keeping the newest rows and their sequence numbers. */
      resized(capacity) {
        const next = new RingBuffer(capacity);
        const keep = Math.min(this.size, capacity);
        next.total = this.total - keep;
        next.head = next.total % capacity;
        for (let seq = this.total - keep; seq < this.total; seq++) next.push(this.read(seq));
        return next;
      }
    }

    return { RingBuffer, Dictionary, LEVELS };
  };
})(globalThis);
