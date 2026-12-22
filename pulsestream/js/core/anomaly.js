/**
 * Online anomaly detection over closed time buckets.
 *
 * Two signals are tracked: p95 latency (in log space, because latency is roughly log-normal) and
 * error rate. Each is compared with a rolling baseline of recent *normal* buckets using
 *   Z-score:  (x - mean) / stddev            sensitive, assumes a bell curve
 *   IQR:      x > Q3 + k * (Q3 - Q1)         robust to outliers already in the baseline
 * The default needs both to agree. Batch analysis replays history through the same online detector.
 */
(function (root) {
  'use strict';
  root.PulseStream.core.anomaly = function () {
    const DEFAULTS = { method: 'both', zThreshold: 3, iqrFactor: 1.5, window: 30, minHistory: 10, minEvents: 10 };

    /** Rolling mean/stddev in O(1) and quartiles from an ordered window in O(W). */
    class RollingBaseline {
      constructor(size) {
        this.size = size;
        this.queue = [];
        this.sorted = [];
        this.sum = 0;
        this.sumSquares = 0;
      }
      #index(x) {
        let lo = 0, hi = this.sorted.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (this.sorted[mid] < x) lo = mid + 1;
          else hi = mid;
        }
        return lo;
      }
      add(x) {
        if (this.queue.length === this.size) {
          const old = this.queue.shift();
          this.sorted.splice(this.#index(old), 1);
          this.sum -= old;
          this.sumSquares -= old * old;
        }
        this.queue.push(x);
        this.sorted.splice(this.#index(x), 0, x);
        this.sum += x;
        this.sumSquares += x * x;
      }
      get count() {
        return this.queue.length;
      }
      get mean() {
        return this.sum / this.count;
      }
      get stddev() {
        return Math.sqrt(Math.max(0, this.sumSquares / this.count - this.mean ** 2));
      }
      quantile(p) {
        const at = p * (this.count - 1);
        const lo = Math.floor(at);
        const hi = Math.ceil(at);
        return this.sorted[lo] + (this.sorted[hi] - this.sorted[lo]) * (at - lo);
      }
    }

    class SignalDetector {
      /** @param floor smallest stddev/IQR to assume, so a very flat baseline is not hypersensitive
       *  @param minEffect smallest absolute deviation worth reporting */
      constructor(options, floor, minEffect) {
        this.options = options;
        this.floor = floor;
        this.minEffect = minEffect;
        this.baseline = new RollingBaseline(options.window);
        this.streak = 0;
      }
      push(x) {
        const { method, zThreshold, iqrFactor, minHistory, window } = this.options;
        const { baseline } = this;
        let result = null;
        if (baseline.count >= minHistory) {
          const mean = baseline.mean;
          const z = (x - mean) / Math.max(baseline.stddev, this.floor);
          const q1 = baseline.quantile(0.25);
          const q3 = baseline.quantile(0.75);
          const fence = q3 + iqrFactor * Math.max(q3 - q1, this.floor);
          const byZ = z >= zThreshold;
          const byIqr = x > fence;
          const flagged = method === 'zscore' ? byZ : method === 'iqr' ? byIqr : byZ && byIqr;
          if (flagged && x - mean >= this.minEffect) result = { z, mean, fence };
        }
        this.streak = result ? this.streak + 1 : 0;
        // Anomalous values stay out of the baseline, so an incident cannot hide its own tail.
        // A shift lasting half the window is treated as the new normal.
        if (!result || this.streak > window / 2) baseline.add(x);
        return result;
      }
    }

    class AnomalyDetector {
      constructor(options = {}) {
        this.options = { ...DEFAULTS, ...options };
        this.latency = new SignalDetector(this.options, 0.06, Math.log(1.4));
        this.errors = new SignalDetector(this.options, 0.01, 0.05);
        this.open = { latency: null, errors: null };
      }

      /**
       * @param bucket {from, to, events, p95, errorRate}
       * @returns anomalies opened or extended by this bucket. Adjacent buckets extend one object.
       */
      push(bucket) {
        if (bucket.events < this.options.minEvents) return [];
        const touched = [];
        if (bucket.p95 > 0) {
          const hit = this.latency.push(Math.log(bucket.p95));
          this.#record('latency', bucket, hit, bucket.p95, hit && Math.exp(hit.mean), touched);
        }
        const hit = this.errors.push(bucket.errorRate);
        this.#record('errors', bucket, hit, bucket.errorRate, hit && hit.mean, touched);
        return touched;
      }

      #record(kind, bucket, hit, value, baseline, touched) {
        if (!hit) return;
        const width = bucket.to - bucket.from;
        let anomaly = this.open[kind];
        if (!anomaly || bucket.from - anomaly.to > width) {
          anomaly = { kind, from: bucket.from, to: bucket.to, peak: value, baseline, z: hit.z, service: '' };
          this.open[kind] = anomaly;
        } else {
          anomaly.to = bucket.to;
          if (value > anomaly.peak) {
            anomaly.peak = value;
            anomaly.z = hit.z;
          }
        }
        touched.push(anomaly);
      }
    }

    return { AnomalyDetector, RollingBaseline, DEFAULTS };
  };
})(globalThis);
