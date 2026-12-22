/**
 * Synthetic microservice traffic. Each request is simulated as a call tree, so parent durations
 * contain child durations and failures propagate upstream, as they do in a real system.
 */
(function (root) {
  'use strict';
  root.PulseStream.core.generator = function (use) {
    const { MinHeap } = use('stats');
    const INFO = 1, WARN = 2, ERROR = 3, FATAL = 4;

    function mulberry32(seed) {
      let a = seed >>> 0;
      return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    /** Effects per incident: latency multiplier and failure probability for the named service. */
    const INCIDENTS = {
      'db-slowdown': { service: 'postgres-db', slow: 14, fail: 0.02 },
      'payment-outage': { service: 'payment-api', slow: 3, fail: 0.75 },
      'cache-degraded': { service: 'redis-cache', slow: 90, fail: 0.12 },
      'auth-overload': { service: 'auth-service', slow: 9, fail: 0.3 },
    };
    const INCIDENT_NAMES = Object.keys(INCIDENTS);

    const FAILURES = {
      'postgres-db': ['canceling statement due to statement timeout', 'deadlock detected', 'remaining connection slots are reserved'],
      'redis-cache': ['connection timeout after 200ms', 'LOADING dataset in memory'],
      'payment-api': ['timeout contacting card network', 'circuit breaker open for acquirer', 'acquirer returned malformed response'],
      'auth-service': ['token signing key unavailable', 'timeout validating session'],
      'order-service': ['unhandled exception in order handler', 'worker pool exhausted'],
      'api-gateway': ['upstream connection reset'],
    };

    class TrafficGenerator {
      constructor(seed = 1) {
        this.random = mulberry32(seed);
        this.incidents = [];
        // Spans are created per trace but must be emitted in global time order across traces.
        this.pending = new MinHeap((event) => event.ts);
        this.spansPerTrace = this.#measureSpansPerTrace();
      }

      #measureSpansPerTrace() {
        const samples = 1500;
        for (let i = 0; i < samples; i++) this.#request(0);
        const average = this.pending.size / samples;
        this.pending.items.length = 0;
        return average;
      }

      // ---- random helpers
      #int(n) { return Math.floor(this.random() * n); }
      #pick(list) { return list[this.#int(list.length)]; }
      #hex(words) {
        const parts = [];
        for (let i = 0; i < words; i++) parts.push(Math.floor(this.random() * 4294967296).toString(16).padStart(8, '0'));
        return parts.join('');
      }
      #logNormal(median, sigma) {
        const u = 1 - this.random();
        return median * Math.exp(sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.random()));
      }
      #poisson(mean) {
        if (mean > 50) {
          return Math.max(0, Math.round(mean + Math.sqrt(mean) * Math.sqrt(-2 * Math.log(1 - this.random())) * Math.cos(2 * Math.PI * this.random())));
        }
        const limit = Math.exp(-mean);
        let k = 0;
        for (let p = this.random(); p > limit; p *= this.random()) k++;
        return k;
      }

      #incidentFor(service, t) {
        for (const incident of this.incidents) {
          if (t >= incident.from && t < incident.to && INCIDENTS[incident.type].service === service) return INCIDENTS[incident.type];
        }
        return null;
      }

      // ---- call-tree simulation

      /**
       * Runs one call and its children in sequence.
       * @param call { service, median, sigma, children, ok(span), status, attrs }
       */
      #run(call, start, trace, parent) {
        const incident = this.#incidentFor(call.service, start);
        const span = this.#hex(2);
        const own = this.#logNormal(call.median, call.sigma || 0.35) * (incident ? incident.slow : 1);
        let cursor = start + own * 0.45;
        let failedChild = null;
        for (const child of call.children || []) {
          const result = this.#run(child, cursor, trace, span);
          cursor = result.end;
          if (result.failed && !child.optional) {
            failedChild = result;
            break;
          }
        }
        const isStore = call.status === 0;
        const ownFailure = !failedChild && this.random() < (incident ? incident.fail : call.fail || 0.0012);
        const failed = Boolean(failedChild) || ownFailure;
        const error = failedChild ? failedChild.error : ownFailure ? this.#pick(FAILURES[call.service]) : '';
        const timedOut = error.includes('timeout');
        const end = cursor + own * (failedChild ? 0.15 : ownFailure && timedOut ? 5 : 0.55); // a timeout is a long wait
        const latency = end - start;

        let { status, level = INFO, message } = call;
        if (failedChild) {
          status = timedOut ? 504 : 502;
          level = ERROR;
          message = `${call.attrs.method || call.op} ${call.attrs.path || ''} failed: ${failedChild.service} ${error}`;
        } else if (ownFailure) {
          status = isStore ? 0 : this.random() < 0.6 ? 503 : 500;
          level = this.random() < 0.05 ? FATAL : ERROR;
          message = level === FATAL ? `${error}; process is shutting down` : error;
        } else if (latency > call.median * 12 && latency > 400 && level === INFO) {
          level = WARN;
          message = `slow operation: ${message}`;
        }
        const attrs = error ? { ...call.attrs, error } : call.attrs;
        this.pending.push({ ts: start, level, service: call.service, status, latency, message, trace, span, parent, attrs });
        return { end, failed, error, service: call.service };
      }

      #request(at) {
        const trace = this.#hex(4);
        const user = 'u_' + (1000 + this.#int(9000));
        const region = this.#pick(['eu-west-1', 'eu-west-1', 'us-east-1', 'ap-south-1']);
        const id = 10000 + this.#int(90000);
        const roll = this.random();

        const redis = (command, key, extra) => ({
          service: 'redis-cache', op: command, median: 0.9, sigma: 0.4, status: 0, optional: true, fail: 0.0004,
          message: `${command} ${key}${extra ? ' ' + extra : ''}`,
          attrs: { command, key },
        });
        const sql = (statement, table, rows, median) => ({
          service: 'postgres-db', op: statement.split(' ', 1)[0], median, sigma: 0.45, status: 0, fail: 0.0008,
          message: `${statement} rows=${rows}`,
          attrs: { statement, table, rows },
        });
        const http = (service, method, path, status, median, children, message, extra) => ({
          service, method, status, median, children, message,
          attrs: { method, path, region, userId: user, ...extra },
        });
        const session = (denied) => {
          const call = http('auth-service', 'POST', '/internal/session', denied ? 401 : 200, 6,
            [redis('GET', 'session:' + user, 'HIT')],
            denied ? `session rejected: token expired user=${user}` : `session validated user=${user}`);
          if (denied) call.level = WARN;
          return call;
        };

        const denied = this.random() < 0.012;
        let method = 'GET', path, status = 200, children, level;
        if (roll < 0.42) {
          path = `/v1/orders/${id}`;
          const hit = this.random() < 0.7;
          const missing = this.random() < 0.015;
          status = missing ? 404 : 200;
          const reads = [redis('GET', 'order:' + id, hit ? 'HIT' : 'MISS')];
          if (!hit || missing) reads.push(sql('SELECT * FROM orders WHERE id = $1', 'orders', missing ? 0 : 1, 9));
          const order = http('order-service', 'GET', path, status, 14, reads, missing ? `order ${id} not found` : `order ${id} loaded`, { orderId: id });
          if (missing) order.level = level = WARN;
          children = [session(denied), order];
        } else if (roll < 0.62) {
          method = 'POST'; path = '/v1/orders'; status = 201;
          const amount = (5 + this.random() * 400).toFixed(2);
          children = [session(denied), http('order-service', method, path, 201, 22, [
            sql('INSERT INTO orders (user_id, total) VALUES ($1, $2)', 'orders', 1, 12),
            http('payment-api', 'POST', '/v1/charges', 201, 85,
              [sql('INSERT INTO ledger (order_id, amount) VALUES ($1, $2)', 'ledger', 1, 10)],
              `charge authorised amount=${amount} EUR`, { amount: Number(amount), currency: 'EUR' }),
            redis('SET', 'order:' + id, 'EX 3600'),
          ], `order ${id} created total=${amount} EUR`, { orderId: id })];
        } else if (roll < 0.82) {
          path = '/v1/products?page=' + (1 + this.#int(40));
          const hit = this.random() < 0.85;
          children = [http('order-service', 'GET', path, 200, 9,
            hit ? [redis('GET', 'products:list', 'HIT')]
              : [redis('GET', 'products:list', 'MISS'), sql('SELECT * FROM products ORDER BY id LIMIT 50', 'products', 50, 18)],
            'product list served', { cache: hit ? 'hit' : 'miss' })];
        } else {
          method = 'POST'; path = '/v1/login';
          const bad = this.random() < 0.06;
          status = bad ? 401 : 200;
          const login = http('auth-service', method, path, status, 48,
            [sql('SELECT id, hash FROM users WHERE email = $1', 'users', 1, 7)].concat(bad ? [] : redis('SET', 'session:' + user, 'EX 86400')),
            bad ? `login failed: invalid credentials user=${user}` : `login succeeded user=${user}`);
          if (bad) login.level = level = WARN;
          children = [login];
        }
        if (denied && children[0].status === 401) {
          children.length = 1;
          status = 401;
          level = WARN;
        }
        const gateway = http('api-gateway', method, path, status, 5, children, `${method} ${path} ${status}`, { host: 'api.example.com' });
        if (level) gateway.level = level;
        this.#run(gateway, at, trace, '');
      }

      // ---- emission

      /** Simulates arrivals in [from, to) at `rate` events/s and emits every span that starts before `to`. */
      advance(from, to, rate, emit) {
        const wave = 1 + 0.25 * Math.sin((from / 60000) * 0.7) + 0.1 * Math.sin((from / 60000) * 2.9);
        const arrivals = this.#poisson(((to - from) / 1000) * (rate / this.spansPerTrace) * wave);
        for (let i = 0; i < arrivals; i++) this.#request(from + this.random() * (to - from));
        while (this.pending.size && this.pending.peek().ts < to) emit(this.pending.pop());
      }

      /** Emits spans of requests already in flight, whatever their start time. */
      flush(emit) {
        while (this.pending.size) emit(this.pending.pop());
      }

      addIncident(type, from, to) {
        const incident = { type: type || this.#pick(INCIDENT_NAMES), from, to };
        this.incidents = this.incidents.filter((other) => other.to > from - 60000);
        this.incidents.push(incident);
        return incident;
      }

      /** Incident starts spread evenly over a history window, one of each type in turn. */
      planHistory(from, to, count) {
        const gap = (to - from) / (count + 0.5);
        this.incidents = Array.from({ length: count }, (_, i) => {
          const start = from + gap * (i + 0.6 + this.random() * 0.4);
          return { type: INCIDENT_NAMES[i % INCIDENT_NAMES.length], from: start, to: start + gap * (0.05 + this.random() * 0.05) };
        });
      }

      clear() {
        this.pending.items.length = 0;
        this.incidents = [];
      }
    }

    return { TrafficGenerator, INCIDENTS, INCIDENT_NAMES };
  };
})(globalThis);
