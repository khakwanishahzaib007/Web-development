'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const use = require('./load-core.js');

const { RingBuffer } = use('ringBuffer');
const { parseQuery, compile, hasNestedQuantifier } = use('query');
const { quickselect, percentiles, MinHeap, niceWidth } = use('stats');
const { AnomalyDetector, RollingBaseline } = use('anomaly');
const { buildTrace } = use('trace');
const { createParser, detectFormat, parseTimestamp, toRecord, toCsvLine, CSV_HEADER } = use('parsers');
const { TrafficGenerator } = use('generator');
const { Engine, View } = use('engine');

const event = (over = {}) => ({
  ts: 0, level: 1, service: 'api', status: 200, latency: 10, message: 'ok', trace: '', span: '', parent: '', attrs: null, ...over,
});

// -------------------------------------------------------------------- ring buffer

test('ring buffer evicts oldest, stays bounded, and keeps sequence ids stable', () => {
  const ring = new RingBuffer(5);
  for (let i = 0; i < 13; i++) ring.push(event({ ts: i, message: 'm' + i }));
  assert.equal(ring.size, 5);
  assert.equal(ring.oldestSeq, 8);
  assert.equal(ring.read(7), null);
  assert.equal(ring.read(8).message, 'm8');
  assert.equal(ring.read(12).message, 'm12');
  assert.equal(ring.lowerBound(10), 10);
  assert.deepEqual(ring.extent(), [8, 12]);
});

test('ring buffer resize keeps the newest rows under the same ids', () => {
  const ring = new RingBuffer(7);
  for (let i = 0; i < 20; i++) ring.push(event({ ts: i, message: 'm' + i }));
  for (const capacity of [3, 11]) {
    const next = ring.resized(capacity);
    assert.equal(next.size, Math.min(7, capacity));
    assert.equal(next.read(19).message, 'm19');
    next.push(event({ ts: 20, message: 'm20' }));
    assert.equal(next.read(20).message, 'm20');
    assert.equal(next.read(next.oldestSeq).message, 'm' + next.oldestSeq);
  }
});

test('ring buffer payload accounting returns to steady state', () => {
  const ring = new RingBuffer(10);
  for (let i = 0; i < 10; i++) ring.push(event({ ts: i, message: 'x'.repeat(50) }));
  const before = ring.payloadBytes;
  for (let i = 0; i < 1000; i++) ring.push(event({ ts: 10 + i, message: 'x'.repeat(50) }));
  assert.equal(ring.payloadBytes, before);
});

test('monotonic flag recovers after disorder is evicted', () => {
  const ring = new RingBuffer(3);
  [5, 1, 2].forEach((ts) => ring.push(event({ ts })));
  assert.equal(ring.monotonic, false);
  assert.deepEqual(ring.extent(), [1, 5]);
  ring.push(event({ ts: 3 }));
  assert.equal(ring.monotonic, true);
});

// -------------------------------------------------------------------- query

const rows = [
  event({ level: 3, service: 'payment-api', status: 503, latency: 300, message: 'timeout contacting card network', attrs: { path: '/v1/orders/1', region: 'eu', n: 5 } }),
  event({ level: 1, service: 'payment-api', status: 200, latency: 100, message: 'charge ok' }),
  event({ level: 4, service: 'postgres-db', status: 0, latency: NaN, message: 'Deadlock detected', trace: 'abcdef123456' }),
  event({ level: 2, service: 'auth-service', status: 401, latency: 1500, message: 'login failed (bad password)', attrs: { http: { host: 'x' } } }),
];
function run(text, options) {
  const ring = new RingBuffer(rows.length);
  rows.forEach((row) => ring.push(row));
  const predicate = compile(parseQuery(text, options), ring);
  return rows.map((_, i) => i).filter((i) => !predicate || predicate(i));
}

test('query semantics', () => {
  const cases = {
    '': [0, 1, 2, 3],
    'level:ERROR service:payment-api latency>250': [0],
    'status>=500 AND "timeout"': [0],
    'level>=ERROR': [0, 2],
    'level:(ERROR OR FATAL)': [0, 2],
    'level:error OR level:warn latency>1.5s': [0],
    'level:error OR level:warn latency>=1.5s': [0, 3],
    '(level:error OR level:warn) latency>1s': [3],
    'service:pay*': [0, 1],
    'NOT service:payment-api': [2, 3],
    '-service:payment-api -level:FATAL': [3],
    '!level:info': [0, 2, 3],
    'status:5xx': [0],
    'status!=200': [0, 2, 3],
    'status<500': [1, 3],
    'latency<99999': [0, 1, 3],
    'latency > 250': [0, 3],
    'latency:>250': [0, 3],
    '/DEADLOCK|charge/i': [1, 2],
    '/deadlock/': [],
    'message:/^charge/': [1],
    'message:"bad password"': [3],
    'path:/v1/orders/1': [0],
    'path:/v1/*': [0],
    'n>4': [0],
    'http.host:x': [3],
    'trace:ABCDEF123456': [2],
    'abcdef12': [2],
    'payment': [0, 1],
    '"(bad"': [3],
    'level:error || level:warn && status:401': [0, 3],
  };
  for (const [text, expected] of Object.entries(cases)) assert.deepEqual(run(text), expected, text);
});

test('regex mode treats the whole input as a pattern', () => {
  assert.deepEqual(run('time.ut|dead', { regexMode: true }), [0, 2]);
  assert.deepEqual(run('/dead/', { regexMode: true }), []);
  assert.deepEqual(run('/dead/gi', { regexMode: true }), [2]);
});

test('query errors carry a position', () => {
  const bad = ['level:BOGUS', 'latency>abc', 'status:', '(level:INFO', 'level:INFO)', '"open', '/open', 'a AND', 'OR a', 'NOT', '()', 'service>3', '/(a+)+$/', '/(/', 'level:(service:x)', 'level: ERROR'];
  for (const text of bad) {
    assert.throws(() => parseQuery(text), (error) => error.name === 'QueryError' && Number.isInteger(error.pos) && error.end > error.pos, text);
  }
});

test('nested quantifier guard', () => {
  for (const source of ['(a+)+', '(a*)*b', '((ab)+c)*', '(x{2,})+']) assert.equal(hasNestedQuantifier(source), true, source);
  for (const source of ['(ab)+', 'a+b+', '(a+)b', '[(+]+', '\\(a+\\)+', '(a{2}){3}']) assert.equal(hasNestedQuantifier(source), false, source);
});

// -------------------------------------------------------------------- stats

test('percentiles match a full sort', () => {
  const { random } = new TrafficGenerator(7);
  for (let round = 0; round < 50; round++) {
    const n = 1 + Math.floor(random() * 500);
    const values = Float32Array.from({ length: n }, () => Math.floor(random() * 40));
    const sorted = values.slice().sort();
    const expected = [0.5, 0.95, 0.99].map((p) => sorted[Math.ceil(p * n) - 1]);
    assert.deepEqual(percentiles(values.slice(), 0, n, [0.5, 0.95, 0.99]), expected);
    assert.equal(quickselect(values.slice(), 0, 0, n - 1), sorted[0]);
  }
  assert.ok(Number.isNaN(percentiles([], 0, 0, [0.5])[0]));
});

test('min-heap pops in order', () => {
  const { random } = new TrafficGenerator(3);
  const heap = new MinHeap((x) => x);
  const values = Array.from({ length: 500 }, () => random());
  values.forEach((value) => heap.push(value));
  assert.deepEqual(values.map(() => heap.pop()), values.slice().sort((a, b) => a - b));
});

test('niceWidth never exceeds the bucket target', () => {
  for (const span of [1, 999, 3.6e6, 86400000 * 400, 86400000 * 365 * 5000]) assert.ok(span / niceWidth(span, 120) <= 120);
});

// -------------------------------------------------------------------- anomaly detection

test('rolling baseline matches direct computation', () => {
  const { random } = new TrafficGenerator(5);
  const baseline = new RollingBaseline(30);
  const all = [];
  for (let i = 0; i < 500; i++) {
    const x = random() * 10;
    all.push(x);
    baseline.add(x);
  }
  const window = all.slice(-30).sort((a, b) => a - b);
  const mean = window.reduce((a, b) => a + b) / 30;
  assert.ok(Math.abs(baseline.mean - mean) < 1e-9);
  assert.ok(Math.abs(baseline.stddev - Math.sqrt(window.reduce((s, x) => s + (x - mean) ** 2, 0) / 30)) < 1e-9);
  assert.ok(Math.abs(baseline.quantile(0.5) - (window[14] + window[15]) / 2) < 1e-12);
});

test('detector flags a spike once, as one window, and ignores steady noise', () => {
  for (const method of ['both', 'zscore', 'iqr']) {
    const detector = new AnomalyDetector({ method });
    const found = new Set();
    for (let i = 0; i < 100; i++) {
      const spike = i >= 60 && i < 64;
      const bucket = { from: i, to: i + 1, events: 100, p95: spike ? 900 : 100 + (i % 7) * 3, errorRate: spike ? 0.4 : 0.01 };
      detector.push(bucket).forEach((anomaly) => found.add(anomaly));
    }
    const summary = [...found].map((a) => [a.kind, a.from, a.to]);
    assert.deepEqual(summary, [['latency', 60, 64], ['errors', 60, 64]], method);
  }
});

test('detector accepts a sustained shift as the new normal', () => {
  const detector = new AnomalyDetector();
  let last = 0;
  for (let i = 0; i < 200; i++) {
    if (detector.push({ from: i, to: i + 1, events: 100, p95: i < 50 ? 100 : 400, errorRate: 0 }).length) last = i;
  }
  assert.ok(last >= 50 && last < 100, 'stopped flagging at ' + last);
});

// -------------------------------------------------------------------- traces

test('trace: self time, overlap, orphans and cycles', () => {
  const span = (id, parent, ts, latency) => event({ span: id, parent, ts, latency });
  const trace = buildTrace([span('a', '', 0, 100), span('b', 'a', 10, 40), span('c', 'a', 30, 40), span('d', 'c', 35, 30)]);
  assert.deepEqual(trace.spans.map((s) => [s.id, s.depth, s.offset, s.self]), [['a', 0, 0, 40], ['b', 1, 10, 40], ['c', 1, 30, 10], ['d', 2, 35, 30]]);
  assert.equal(trace.duration, 100);
  assert.equal(buildTrace([span('x', 'gone', 0, 5)]).spans[0].orphan, true);
  assert.equal(buildTrace([span('p', 'q', 0, 5), span('q', 'p', 1, 5)]).spans.length, 2);
});

// -------------------------------------------------------------------- parsers

function parseAll(text, format, chunkSize) {
  const out = [];
  const parser = createParser(format, (e) => out.push(e));
  for (let i = 0; i < text.length; i += chunkSize) parser.push(text.slice(i, i + chunkSize));
  parser.end();
  return { out, stats: parser.stats };
}
const plain = (e) => JSON.stringify(e);

test('parsers give the same result for every chunk size', () => {
  const records = [
    { timestamp: '2026-01-02T03:04:05.678901Z', level: 'warn', service: 'a', message: 'quote " brace } , comma', latency: '1.5s', nested: { a: [1, { b: 2 }] } },
    { ts: 1767323045, severity: 'ERROR', msg: 'line\nbreak \\', status: '503' },
  ];
  const inputs = {
    json: '[' + records.map((r) => JSON.stringify(r, null, 2)).join(',\n') + ']',
    ndjson: records.map((r) => JSON.stringify(r)).join('\r\n'),
    csv: 'timestamp,level,message,latency_ms\r\n2026-01-02T03:04:05Z,INFO,"a ""quoted"", multi\nline",12\n2026-01-02T03:04:06Z,ERROR,plain,\n',
  };
  for (const [format, text] of Object.entries(inputs)) {
    assert.equal(detectFormat(text), format);
    const whole = parseAll(text, format, text.length);
    assert.equal(whole.stats.records, 2, format);
    assert.equal(whole.stats.errors, 0, format + whole.stats.firstError);
    for (const size of [1, 2, 3, 7, 50]) assert.deepEqual(parseAll(text, format, size).out.map(plain), whole.out.map(plain), `${format}/${size}`);
  }
  const [first, second] = parseAll(inputs.json, 'json', 9).out;
  assert.equal(first.latency, 1500);
  assert.equal(first.ts, Date.parse('2026-01-02T03:04:05.678Z') + 0.901);
  assert.deepEqual([second.status, second.level, second.ts], [503, 3, 1767323045000]);
  const csv = parseAll(inputs.csv, 'csv', 4).out;
  assert.equal(csv[0].message, 'a "quoted", multi\nline');
  assert.ok(Number.isNaN(csv[1].latency));
});

test('parsers survive malformed input', () => {
  assert.deepEqual(parseAll('{"message":"a"}\n{bad\n{"message":"b"}', 'ndjson', 5).stats.errors, 1);
  assert.equal(parseAll('[{"message":"a"}, {"message":', 'json', 4).stats.errors, 1);
  assert.equal(parseAll('a,b\n1,2,3\n4,5\n', 'csv', 3).stats.errors, 1);
  assert.equal(parseAll('{"logs":[{"message":"x"},{"message":"y"}]}', 'json', 6).stats.records, 2);
  assert.equal(detectFormat('2026-01-02 10:00:00 ERROR boom'), 'text');
  assert.equal(parseAll('2026-01-02 10:00:00 ERROR boom', 'text', 8).out[0].level, 3);
  assert.equal(parseAll('{"message":"a","__proto__":{"x":1}}', 'ndjson', 99).out[0].attrs, null);
});

test('timestamps in every epoch unit', () => {
  const ms = 1767323045123;
  for (const value of [ms / 1000, ms, ms * 1000, String(ms)]) assert.ok(Math.abs(parseTimestamp(value) - ms) < 1, String(value));
  assert.ok(Math.abs(parseTimestamp('1767323045123000000') - ms) < 1);
});

test('export round trips through the importer', () => {
  const original = event({ ts: 1767323045123.25, level: 3, message: 'a, "b"\nc', trace: 't1', span: 's1', parent: 'p1', latency: 1.25, attrs: { path: '/x', deep: { y: 1 } } });
  const row = { ...original };
  const json = parseAll('[' + JSON.stringify(toRecord(row)) + ']', 'json', 11).out[0];
  const csv = parseAll(CSV_HEADER + '\n' + toCsvLine(row) + '\n', 'csv', 11).out[0];
  assert.deepEqual(json, original);
  assert.deepEqual(csv, original);
  assert.ok(toCsvLine({ ...row, message: '=HYPERLINK("x")' }).includes(`'=HYPERLINK`));
});

// -------------------------------------------------------------------- engine

function createEngine() {
  const messages = [];
  const engine = new Engine((message) => messages.push(message));
  let id = 0;
  return {
    engine,
    last: (type) => messages.filter((m) => m.type === type).at(-1),
    async call(type, payload) {
      const mine = ++id;
      await engine.handle({ id: mine, type, ...payload });
      const reply = messages.find((m) => m.type === 'reply' && m.id === mine);
      if (reply.error) throw new Error(reply.error);
      return reply.result;
    },
  };
}
const allTime = { regexMode: false, range: { type: 'all' }, sort: 'ts' };

test('view append compacts and grows without losing ordinals', () => {
  const view = new View();
  for (let i = 0; i < 5000; i++) {
    view.append(i * 3);
    if (view.length > 700) view.lo++;
  }
  for (let o = view.lo; o < view.hi; o++) assert.equal(view.at(o), o * 3);
  assert.ok(view.seqs.length <= 2048);
});

test('engine: generate, query, sort, detect injected incidents, trace', async () => {
  const { call, last } = createEngine();
  const loaded = await call('generate', { count: 60000 });
  assert.equal(loaded.retained, 60000);
  const { anomalies, kpi, extent } = last('stats');
  assert.ok(extent[1] <= Date.now() + 1000, 'history must not run into the future');
  assert.ok(kpi.p50 < kpi.p95 && kpi.p95 < kpi.p99);
  const culprits = new Set(anomalies.map((a) => a.service));
  for (const service of ['postgres-db', 'payment-api', 'auth-service']) assert.ok(culprits.has(service), 'missed ' + service);
  assert.ok(anomalies.length <= 10, 'too noisy: ' + anomalies.length);

  const result = await call('query', { ...allTime, text: 'level:ERROR latency>100', sort: 'latency' });
  const { version, rows: found } = await call('rows', { version: result.version, from: 0, to: result.matched });
  assert.equal(version, result.version);
  assert.equal(found.length, result.matched);
  assert.ok(found.every((r, i) => r.level === 3 && r.latency > 100 && (!i || r.latency >= found[i - 1].latency - 0.001)));
  assert.equal((await call('locate', { seq: found[5].seq })).ordinal, 5);

  const trace = await call('trace', { traceId: found[0].trace });
  assert.ok(trace.spans.length > 1);
  assert.equal(trace.spans[0].row.service, 'api-gateway');
  assert.equal(trace.spans.filter((s) => s.orphan).length, 0);
});

test('engine: failed import keeps existing data, good import replaces it, out-of-order input is sorted', async () => {
  const { call, last } = createEngine();
  await call('import', { text: '[{"ts":3000000000000,"message":"c"},{"ts":1000000000000,"message":"a"},{"ts":2000000000000,"message":"b"}]' });
  await call('query', { ...allTime, text: '' });
  assert.deepEqual(last('update').tail.map((r) => r.message), ['a', 'b', 'c']);
  await assert.rejects(call('import', { text: '[]' }), /No records/);
  assert.equal(last('update').size, 3);
  await call('import', { text: 'message\nx\n', name: 'a.csv' });
  assert.equal(last('update').size, 1);
});

test('engine: incremental live view equals a full rescan', async () => {
  const { call, last, engine } = createEngine();
  await call('configure', { capacity: 1000, rate: 5000 });
  const text = 'service:redis-cache OR level>=WARN';
  await call('query', { ...allTime, text });
  await call('live', { on: true });
  await new Promise((resolve) => setTimeout(resolve, 900));
  await call('live', { on: false });
  assert.ok(engine.ring.total > 2000, 'buffer must have wrapped');
  const live = last('update');
  const liveSeqs = Array.from({ length: live.hi - live.lo }, (_, i) => engine.view.at(live.lo + i));
  await call('query', { ...allTime, text });
  const full = last('update');
  assert.deepEqual(liveSeqs, Array.from({ length: full.hi }, (_, i) => engine.view.at(i)));
});

test('engine: export matches the filter', async () => {
  const { call } = createEngine();
  await call('generate', { count: 5000 });
  const { matched } = await call('query', { ...allTime, text: 'service:postgres-db' });
  const json = await call('export', { format: 'json', descending: true });
  const records = JSON.parse(await json.blob.text());
  assert.equal(records.length, matched);
  assert.ok(records[0].timestamp >= records.at(-1).timestamp);
  const csv = await call('export', { format: 'csv' });
  assert.equal((await csv.blob.text()).trim().split('\n').length, matched + 1);
});
