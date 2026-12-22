/**
 * Engine: owns all data and does all heavy work. It only talks through messages, so it runs
 * unchanged inside a Web Worker or, when workers are blocked, on the UI thread.
 *
 * Requests:  { id, type, ...payload }  ->  { type: 'reply', id, result } or { type: 'reply', id, error }
 * Events:    update | stats | progress | live | anomaly
 */
(function (root) {
  'use strict';
  root.PulseStream.core.engine = function (use) {
    const { RingBuffer, LEVELS } = use('ringBuffer');
    const { parseQuery, compile } = use('query');
    const { niceWidth, percentiles, bucketize } = use('stats');
    const { AnomalyDetector } = use('anomaly');
    const { buildTrace } = use('trace');
    const { createParser, detectFormat, toRecord, toCsvLine, CSV_HEADER } = use('parsers');
    const { TrafficGenerator, INCIDENTS } = use('generator');

    const TICK_MS = 100;
    const STATS_MS = 500;
    const RESORT_MS = 1000;
    const SLICE_MS = 10; // longest uninterrupted stretch of a bulk job
    const FILE_CHUNK_BYTES = 512 * 1024;
    const TAIL_ROWS = 80;
    const TIMELINE_BUCKETS = 120;
    const HISTORY_BUCKETS = 240;
    const HISTORY_RATE = 28; // events per second in generated datasets: 100k is about one hour
    const LIVE_BUCKET_MS = 2000;
    const MAX_TRACE_ROWS = 1000;

    const now = () => performance.now();
    const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

    /**
     * Ordered list of matching sequence numbers. Ordinals are absolute positions that survive both
     * appends and front eviction, so the UI can cache rows by ordinal while streaming.
     */
    class View {
      constructor() {
        this.version = 0;
        this.reset(new Float64Array(1024), 0, false);
      }
      reset(seqs, count, sorted) {
        this.seqs = seqs;
        this.base = 0;
        this.lo = 0;
        this.hi = count;
        this.sorted = sorted;
        this.version++;
      }
      at(ordinal) {
        return this.seqs[ordinal - this.base];
      }
      get length() {
        return this.hi - this.lo;
      }
      /** Amortised O(1): compacts when at least half the array is dead, otherwise doubles. */
      append(seq) {
        if (this.hi - this.base === this.seqs.length) {
          const live = this.seqs.subarray(this.lo - this.base, this.hi - this.base);
          if (live.length <= this.seqs.length / 2) this.seqs.copyWithin(0, this.lo - this.base, this.hi - this.base);
          else {
            const grown = new Float64Array(this.seqs.length * 2);
            grown.set(live);
            this.seqs = grown;
          }
          this.base = this.lo;
        }
        this.seqs[this.hi++ - this.base] = seq;
      }
    }

    class Engine {
      constructor(post) {
        this.post = post;
        this.ring = new RingBuffer(100000);
        this.view = new View();
        this.query = { text: '', regexMode: false, range: { type: 'all' }, sort: 'ts' };
        this.predicate = null;
        this.detectorOptions = {};
        this.anomalies = [];
        this.nextAnomalyId = 1;
        this.generator = new TrafficGenerator((Date.now() ^ 0x9e3779b9) >>> 0);
        this.live = { on: false, rate: 200, timer: 0, clock: 0, nextIncident: 0, detector: null, bucket: null };
        this.job = 0;
        this.loading = false;
        this.lastStats = 0;
        this.lastResort = 0;
      }

      // ================================================================ message handling

      async handle({ id, type, ...payload }) {
        try {
          const handler = this['on_' + type];
          if (!handler) throw new Error('Unknown request: ' + type);
          const result = await handler.call(this, payload);
          this.post({ type: 'reply', id, result });
        } catch (error) {
          this.post({ type: 'reply', id, error: error && error.message ? error.message : String(error) });
        }
      }

      on_configure({ capacity, detector, rate }) {
        if (detector) this.detectorOptions = detector;
        if (rate) this.live.rate = rate;
        if (capacity && capacity !== this.ring.capacity) {
          this.ring = this.ring.resized(capacity);
          this.#recompile();
          this.#refresh();
        } else if (detector && this.ring.size) {
          this.#analyseHistory();
          if (this.live.on) this.#resetLiveDetector();
          this.#postStats();
        }
      }

      on_query({ text, regexMode, range, sort }) {
        this.query = { text, regexMode, range, sort };
        this.#recompile();
        const started = now();
        this.#rebuildView();
        const ms = now() - started;
        this.#postUpdate();
        this.#postStats();
        return { version: this.view.version, matched: this.view.length, scanned: this.ring.size, ms };
      }

      on_rows({ version, from, to }) {
        const { view, ring } = this;
        if (version !== view.version) return { version: view.version, from, rows: null };
        const rows = [];
        const start = Math.max(from, view.lo);
        for (let ordinal = start; ordinal < Math.min(to, view.hi); ordinal++) {
          rows.push(ring.read(view.at(ordinal)) || { seq: view.at(ordinal), evicted: true });
        }
        return { version, from: start, rows };
      }

      /** Position of a row in the current view, or -1. */
      on_locate({ seq }) {
        const { view } = this;
        if (view.sorted) {
          for (let o = view.lo; o < view.hi; o++) if (view.at(o) === seq) return { version: view.version, ordinal: o };
        } else {
          let lo = view.lo, hi = view.hi;
          while (lo < hi) {
            const mid = lo + ((hi - lo) >> 1);
            if (view.at(mid) < seq) lo = mid + 1;
            else hi = mid;
          }
          if (lo < view.hi && view.at(lo) === seq) return { version: view.version, ordinal: lo };
        }
        return { version: view.version, ordinal: -1 };
      }

      on_trace({ traceId }) {
        const { ring } = this;
        const rows = [];
        let truncated = false;
        for (let seq = ring.oldestSeq; seq < ring.total; seq++) {
          if (ring.trace[ring.slotOf(seq)] !== traceId) continue;
          if (rows.length === MAX_TRACE_ROWS) {
            truncated = true;
            break;
          }
          rows.push(ring.read(seq));
        }
        return rows.length ? { ...buildTrace(rows), truncated } : null;
      }

      on_clear() {
        this.job++;
        this.loading = false;
        this.#setLive(false);
        this.#resetData();
        this.#refresh();
      }

      on_cancel() {
        this.job++;
      }

      on_live({ on }) {
        this.#setLive(on);
      }

      on_inject({ kind }) {
        if (!this.live.on) throw new Error('Start the live stream first');
        const incident = this.generator.addIncident(kind, this.live.clock, this.live.clock + 10000);
        this.live.nextIncident = this.live.clock + 45000;
        return { type: incident.type, service: INCIDENTS[incident.type].service, seconds: 10 };
      }

      // ================================================================ querying

      #recompile() {
        const { text, regexMode } = this.query;
        this.predicate = compile(parseQuery(text, { regexMode }), this.ring);
      }

      #timeBounds() {
        const { range } = this.query;
        if (range.type === 'absolute') return [range.from, range.to];
        if (range.type === 'relative') {
          const extent = this.ring.extent();
          if (extent) return [extent[1] - range.ms, Infinity];
        }
        return [-Infinity, Infinity];
      }

      /** Full scan. O(n), or O(log n + rows in range) when the buffer is time ordered. */
      #rebuildView() {
        const { ring, predicate } = this;
        const [from, to] = this.#timeBounds();
        const ordered = ring.monotonic;
        const bounded = from !== -Infinity || to !== Infinity;
        let seq = ring.oldestSeq;
        let end = ring.total;
        if (bounded && ordered) {
          seq = ring.lowerBound(from);
          end = to === Infinity ? end : ring.lowerBound(to);
        }
        const checkTime = bounded && !ordered;
        const out = new Float64Array(Math.max(1024, end - seq));
        let count = 0;
        let slot = ring.slotOf(seq);
        for (; seq < end; seq++) {
          const t = ring.ts[slot];
          if ((!checkTime || (t >= from && t < to)) && (!predicate || predicate(slot))) out[count++] = seq;
          if (++slot === ring.capacity) slot = 0;
        }
        const needsSort = this.query.sort !== 'ts' || !ordered;
        this.view.reset(needsSort ? this.#sorted(out, count) : out, count, needsSort);
      }

      /**
       * Ascending order by the sort column, ties by arrival. Numeric columns pack (key, position)
       * into one double, so the native typed-array sort runs without a comparator callback.
       */
      #sorted(seqs, count) {
        const { ring } = this;
        const { sort } = this.query;
        const slot = (i) => ring.slotOf(seqs[i]);
        const pack = (keyOf) => {
          const packed = new Float64Array(count);
          for (let i = 0; i < count; i++) packed[i] = keyOf(slot(i)) * count + i;
          packed.sort();
          return packed.map((value) => seqs[value % count]);
        };
        if (sort === 'level') return pack((i) => ring.level[i]);
        if (sort === 'status') return pack((i) => ring.status[i]);
        if (sort === 'latency') {
          return pack((i) => (ring.latency[i] === ring.latency[i] ? Math.min(2 ** 34, Math.round(Math.max(0, ring.latency[i]) * 1000)) + 1 : 0));
        }
        if (sort === 'service') {
          const names = ring.services.values;
          const rank = new Uint32Array(names.length);
          names.map((_, id) => id).sort((a, b) => (names[a] < names[b] ? -1 : 1)).forEach((id, r) => { rank[id] = r; });
          return pack((i) => rank[ring.service[i]]);
        }
        const column = sort === 'message' ? ring.message : ring.ts;
        const order = Uint32Array.from({ length: count }, (_, i) => i).sort((a, b) => {
          const x = column[slot(a)], y = column[slot(b)];
          return x < y ? -1 : x > y ? 1 : a - b;
        });
        return Float64Array.from(order, (i) => seqs[i]);
      }

      /** Applies the active filter to newly pushed rows only, then drops evicted ones. */
      #extendView(fromSeq) {
        const { ring, view, predicate } = this;
        if (view.sorted || (this.query.range.type !== 'all' && !ring.monotonic)) return;
        const [from, to] = this.#timeBounds();
        for (let seq = Math.max(fromSeq, ring.oldestSeq); seq < ring.total; seq++) {
          const slot = ring.slotOf(seq);
          const t = ring.ts[slot];
          if (t >= from && t < to && (!predicate || predicate(slot))) view.append(seq);
        }
        const oldest = ring.oldestSeq;
        while (view.lo < view.hi) {
          const seq = view.at(view.lo);
          if (seq >= oldest && ring.ts[ring.slotOf(seq)] >= from) break;
          view.lo++;
        }
      }

      #refresh() {
        this.#rebuildView();
        this.#postUpdate();
        this.#postStats();
      }

      // ================================================================ outgoing state

      #postUpdate() {
        const { view, ring } = this;
        const from = Math.max(view.lo, view.hi - TAIL_ROWS);
        const tail = [];
        for (let ordinal = from; ordinal < view.hi; ordinal++) tail.push(ring.read(view.at(ordinal)));
        this.post({
          type: 'update', version: view.version, lo: view.lo, hi: view.hi, sorted: view.sorted,
          size: ring.size, capacity: ring.capacity, total: ring.total, bytes: ring.estimatedBytes, tailFrom: from, tail,
        });
      }

      #postStats() {
        this.lastStats = now();
        const { ring, view } = this;
        const extent = ring.extent();
        if (extent) {
          this.anomalies = this.anomalies.filter((anomaly) => anomaly.to >= extent[0]);
        }
        const base = {
          type: 'stats', version: view.version, anomalies: this.anomalies.map((anomaly) => ({ ...anomaly })),
          services: ring.services.values.slice(0, 200), attributes: [...ring.attrKeys], extent,
        };
        if (!extent) {
          this.post({ ...base, timeline: null, kpi: null });
          return;
        }
        let [from, to] = this.#timeBounds();
        from = Math.max(from, this.query.range.type === 'absolute' ? from : extent[0]);
        to = to === Infinity ? extent[1] : to - 0.001;
        const width = niceWidth(Math.max(1, to - from), TIMELINE_BUCKETS);
        const oldest = ring.oldestSeq;
        const timeline = bucketize(ring, (visit) => {
          for (let ordinal = view.lo; ordinal < view.hi; ordinal++) {
            const seq = view.at(ordinal);
            if (seq >= oldest) visit(ring.slotOf(seq));
          }
        }, from, to, width, LEVELS.length);

        const { latencies } = timeline;
        delete timeline.latencies;
        const [p50, p95, p99] = percentiles(latencies, 0, latencies.length, [0.5, 0.95, 0.99]);
        const errors = timeline.errors.reduce((sum, n) => sum + n, 0);
        const kpi = {
          matched: view.length, errors, p50, p95, p99,
          errorRate: view.length ? errors / view.length : 0,
          throughput: this.#throughput(from, to),
        };
        this.post({ ...base, timeline: { ...timeline, from, to }, kpi });
      }

      /** While live: rate over the last 10 s. Otherwise: average over the visible time range. */
      #throughput(from, to) {
        const { ring, view } = this;
        if (this.live.on && !view.sorted && this.query.range.type !== 'absolute') {
          const since = this.live.clock - 10000;
          let count = 0;
          for (let ordinal = view.hi - 1; ordinal >= view.lo && ring.ts[ring.slotOf(view.at(ordinal))] >= since; ordinal--) count++;
          return count / Math.min(10, Math.max(1, (this.live.clock - this.live.startedAt) / 1000));
        }
        return view.length / Math.max(1, (to - from) / 1000);
      }

      // ================================================================ bulk loading

      #resetData() {
        this.ring.clear();
        this.anomalies = [];
        this.generator.clear();
        this.#recompile();
        this.view.reset(new Float64Array(1024), 0, false);
      }

      #finishLoad() {
        this.loading = false;
        this.#analyseHistory();
        this.#refresh();
        this.lastResort = now();
        if (this.live.on) this.#startClock();
      }

      async on_generate({ count }) {
        const job = ++this.job;
        const started = now();
        this.loading = true;
        this.#resetData();
        this.#postUpdate();
        const { ring, generator } = this;
        const span = (count / HISTORY_RATE) * 1000;
        const end = Date.now();
        let clock = end - span;
        generator.planHistory(clock, end, 4);
        const step = Math.max(200, span / 4000);
        let slice = now();
        let made = 0;
        const emit = (event) => {
          if (made < count) {
            ring.push(event);
            made++;
          }
        };
        while (made < count) {
          // Self-correcting rate: aims to emit the last event just before `end`, never in the future.
          const needed = ((count - made) * 1000) / Math.max(step, end - 15000 - clock);
          const rate = Math.min(HISTORY_RATE * 1.4, Math.max(HISTORY_RATE * 0.7, needed));
          generator.advance(clock, clock + step, rate, emit);
          clock += step;
          if (now() - slice > SLICE_MS) {
            this.post({ type: 'progress', label: 'Generating', done: made / count, records: made });
            await pause();
            if (job !== this.job) return { cancelled: true };
            slice = now();
          }
        }
        generator.clear();
        this.#finishLoad();
        const result = { source: 'generated', records: count, retained: ring.size, ms: now() - started };
        return result;
      }

      /** Parses a File in fixed-size slices, or a pasted string. Existing data survives a total failure. */
      async on_import({ file, text, name = '', mode = 'replace' }) {
        const job = ++this.job;
        const started = now();
        this.loading = true;
        const { ring } = this;
        const isFile = Boolean(file);
        const decoder = new TextDecoder('utf-8');
        const size = isFile ? file.size : text.length;
        let cleared = mode === 'append';
        let batch = [];
        let parser = null;
        let format = '';
        let offset = 0;
        let cancelled = false;

        const commit = () => {
          if (!batch.length) return;
          if (!cleared) {
            this.#setLive(false);
            this.#resetData();
            this.#postUpdate();
            cleared = true;
          }
          for (const event of batch) ring.push(event);
          batch = [];
        };
        const onEvent = (event) => {
          batch.push(event);
        };

        try {
          while (offset < size) {
            let chunk;
            if (isFile) {
              const bytes = await file.slice(offset, offset + FILE_CHUNK_BYTES).arrayBuffer();
              offset += bytes.byteLength;
              chunk = decoder.decode(bytes, { stream: offset < size });
            } else {
              chunk = text.slice(offset, offset + FILE_CHUNK_BYTES);
              offset += chunk.length;
            }
            if (!parser) {
              format = detectFormat(chunk, name);
              parser = createParser(format, onEvent, isFile ? 'imported' : 'pasted');
            }
            parser.push(chunk);
            commit();
            this.post({ type: 'progress', label: 'Parsing', done: offset / size, records: parser.stats.records });
            await pause();
            if (job !== this.job) {
              cancelled = true;
              break;
            }
          }
          if (parser && !cancelled) parser.end();
          commit();
        } finally {
          // A newer job owns the state now; only the current or explicitly cancelled job may finish.
          if (job === this.job || (cancelled && this.job === job + 1)) this.#finishLoad();
        }
        const stats = parser ? parser.stats : { records: 0, errors: 0, firstError: '' };
        if (!stats.records) {
          throw new Error(stats.firstError ? `No records found: ${stats.firstError}` : 'No records found. The input is empty');
        }
        const result = {
          source: name || 'pasted payload', format, cancelled, ...stats,
          retained: Math.min(stats.records, ring.size), newestSeq: ring.total - 1, ms: now() - started,
        };
        return result;
      }

      // ================================================================ live simulation

      #setLive(on) {
        const { live } = this;
        if (on === live.on) return;
        live.on = on;
        clearInterval(live.timer);
        if (on) {
          this.#startClock();
          live.timer = setInterval(() => this.#tick(), TICK_MS);
        } else {
          this.generator.clear();
        }
        this.post({ type: 'live', on });
        if (!this.loading) this.#postStats();
      }

      #startClock() {
        const { live, ring } = this;
        live.clock = Math.max(Date.now(), ring.size ? ring.lastTs : 0);
        live.startedAt = live.clock;
        live.nextIncident = live.clock + 35000;
        this.#resetLiveDetector();
      }

      #resetLiveDetector() {
        this.live.detector = new AnomalyDetector(this.detectorOptions);
        this.live.bucket = null;
      }

      #tick() {
        if (this.loading) return;
        const { live, ring, generator } = this;
        const wall = Date.now();
        if (wall <= live.clock) return;
        // After a throttled or suspended tab, resume from now instead of replaying the whole gap.
        const from = Math.max(live.clock, wall - 2000);
        if (from >= live.nextIncident) {
          generator.addIncident(null, from, from + 8000 + Math.random() * 4000);
          live.nextIncident = from + 45000 + Math.random() * 30000;
        }
        const firstNew = ring.total;
        generator.advance(from, wall, live.rate, (event) => {
          if (event.ts < ring.lastTs) event.ts = ring.lastTs; // spans that were in flight across a gap
          ring.push(event);
          this.#observeLive(event);
        });
        live.clock = wall;
        this.#extendView(firstNew);

        if (this.view.sorted && now() - this.lastResort > RESORT_MS) {
          this.lastResort = now();
          this.#refresh();
          return;
        }
        this.#postUpdate();
        if (now() - this.lastStats > STATS_MS) this.#postStats();
      }

      // ================================================================ anomaly detection

      /** Replays the whole buffer through a fresh detector. */
      #analyseHistory() {
        this.anomalies = [];
        const { ring } = this;
        const extent = ring.extent();
        if (!extent || extent[1] - extent[0] < 20) return;
        const width = niceWidth(extent[1] - extent[0], HISTORY_BUCKETS);
        const all = (visit) => {
          for (let seq = ring.oldestSeq; seq < ring.total; seq++) visit(ring.slotOf(seq));
        };
        const buckets = bucketize(ring, all, extent[0], extent[1], width, LEVELS.length);
        const detector = new AnomalyDetector(this.detectorOptions);
        for (let b = 0; b < buckets.count; b++) {
          const from = buckets.origin + b * width;
          this.#recordAnomalies(detector.push({
            from, to: from + width, events: buckets.totals[b], p95: buckets.p95[b],
            errorRate: buckets.totals[b] ? buckets.errors[b] / buckets.totals[b] : 0,
          }));
        }
        this.anomalies.forEach((anomaly) => this.#attribute(anomaly));
      }

      /** Accumulates live events and hands each closed bucket to the online detector exactly once. */
      #observeLive(event) {
        const { live } = this;
        const from = Math.floor(event.ts / LIVE_BUCKET_MS) * LIVE_BUCKET_MS;
        if (!live.bucket || live.bucket.from !== from) {
          if (live.bucket) this.#closeLiveBucket(live.bucket);
          live.bucket = { from, events: 0, errors: 0, latencies: [] };
        }
        live.bucket.events++;
        if (event.level >= 3 || event.status >= 500) live.bucket.errors++;
        if (event.latency === event.latency) live.bucket.latencies.push(event.latency);
      }

      #closeLiveBucket({ from, events, errors, latencies }) {
        const touched = this.live.detector.push({
          from, to: from + LIVE_BUCKET_MS, events, errorRate: errors / events,
          p95: percentiles(latencies, 0, latencies.length, [0.95])[0],
        });
        for (const anomaly of touched) {
          const isNew = !anomaly.id;
          this.#recordAnomalies([anomaly]);
          this.#attribute(anomaly);
          if (isNew) this.post({ type: 'anomaly', anomaly: { ...anomaly } });
        }
      }

      #recordAnomalies(touched) {
        for (const anomaly of touched) {
          if (anomaly.id) continue;
          anomaly.id = this.nextAnomalyId++;
          this.anomalies.push(anomaly);
        }
      }

      #scanRange(from, to, visit) {
        const { ring } = this;
        const ordered = ring.monotonic;
        const end = ordered ? ring.lowerBound(to) : ring.total;
        for (let seq = ordered ? ring.lowerBound(from) : ring.oldestSeq; seq < end; seq++) {
          const slot = ring.slotOf(seq);
          if (ordered || (ring.ts[slot] >= from && ring.ts[slot] < to)) visit(slot);
        }
      }

      /**
       * Names the likeliest culprit. Errors: the service that originated most failures (502/504 only
       * relay a downstream failure). Latency: the service whose mean grew most against the preceding period.
       */
      #attribute(anomaly) {
        const { ring } = this;
        const services = ring.services.values.length;
        const { from, to } = anomaly;
        if (anomaly.kind === 'errors') {
          const origin = new Uint32Array(services);
          const any = new Uint32Array(services);
          this.#scanRange(from, to, (i) => {
            if (ring.level[i] < 3 && ring.status[i] < 500) return;
            any[ring.service[i]]++;
            if (ring.status[i] !== 502 && ring.status[i] !== 504) origin[ring.service[i]]++;
          });
          const counts = origin.some((n) => n > 0) ? origin : any;
          anomaly.service = ring.services.values[counts.indexOf(Math.max(...counts))] || '';
          return;
        }
        const totals = (a, b) => {
          const sum = new Float64Array(services);
          const n = new Uint32Array(services);
          this.#scanRange(a, b, (i) => {
            if (ring.latency[i] !== ring.latency[i]) return;
            sum[ring.service[i]] += ring.latency[i];
            n[ring.service[i]]++;
          });
          return { sum, n };
        };
        const during = totals(from, to);
        const before = totals(from - Math.max(20000, (to - from) * 5), from);
        let best = 0;
        for (let s = 0; s < services; s++) {
          if (during.n[s] < 3 || before.n[s] < 3) continue;
          const ratio = during.sum[s] / during.n[s] / Math.max(0.01, before.sum[s] / before.n[s]);
          if (ratio > best) {
            best = ratio;
            anomaly.service = ring.services.values[s];
          }
        }
      }

      // ================================================================ export

      async on_export({ format, descending }) {
        const { view, ring } = this;
        const seqs = view.seqs.slice(view.lo - view.base, view.hi - view.base);
        if (descending) seqs.reverse();
        const parts = [format === 'csv' ? CSV_HEADER + '\n' : '[\n'];
        let written = 0;
        for (let start = 0; start < seqs.length; start += 2000) {
          const lines = [];
          for (const seq of seqs.subarray(start, start + 2000)) {
            const row = ring.read(seq);
            if (!row) continue; // evicted while exporting
            lines.push(format === 'csv' ? toCsvLine(row) + '\n' : (written ? ',\n' : '') + JSON.stringify(toRecord(row)));
            written++;
          }
          parts.push(lines.join(''));
          await pause();
        }
        if (format !== 'csv') parts.push('\n]\n');
        return { blob: new Blob(parts, { type: format === 'csv' ? 'text/csv' : 'application/json' }), records: written };
      }
    }

    return { Engine, View };
  };
})(globalThis);
