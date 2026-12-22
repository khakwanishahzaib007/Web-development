'use strict';
/** Reproduces the figures in the README: `node --expose-gc tests/bench.js` */
const use = require('./load-core.js');
const { Engine } = use('engine');
const { RingBuffer } = use('ringBuffer');
const { TrafficGenerator } = use('generator');

const QUERIES = ['level:ERROR service:payment-api latency>250', 'status>=500 AND "timeout"', 'timeout', '/dead.*lock|slots/i', 'path:/v1/orders* latency>100'];
const median = (values) => values.sort((a, b) => a - b)[values.length >> 1];
const heapMb = () => {
  global.gc();
  return (process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers) / 1048576;
};

async function main() {
  if (!global.gc) throw new Error('Run with: node --expose-gc tests/bench.js');
  for (const capacity of [100000, 250000]) {
    let result;
    const engine = new Engine((message) => { if (message.type === 'reply') ({ result } = message); });
    await engine.handle({ id: 1, type: 'configure', capacity });
    await engine.handle({ id: 2, type: 'generate', count: capacity });
    console.log(`\n${capacity.toLocaleString('en-US')} rows (generated in ${Math.round(result.ms)} ms)`);
    for (const text of QUERIES) {
      const times = [];
      for (let i = 0; i < 15; i++) {
        await engine.handle({ id: 3, type: 'query', text, regexMode: false, range: { type: 'all' }, sort: 'ts' });
        times.push(result.ms);
      }
      console.log(`  ${median(times).toFixed(1).padStart(6)} ms  ${text}  (${result.matched} matches)`);
    }
  }

  const events = [];
  const generator = new TrafficGenerator(1);
  for (let t = 0; events.length < 50000; t += 1000) generator.advance(t, t + 1000, 5000, (event) => events.push(event));
  const ring = new RingBuffer(100000);
  const fill = (n) => { for (let i = 0; i < n; i++) ring.push({ ...events[i % events.length], ts: ring.total, message: 'event ' + ring.total }); };
  fill(100000);
  const full = heapMb();
  const started = performance.now();
  fill(2000000);
  const seconds = (performance.now() - started) / 1000;
  console.log(`\nRing buffer: ${(2 / seconds).toFixed(1)}M pushes/s. Process heap ${full.toFixed(0)} MB (benchmark data included) when first full, ${heapMb().toFixed(0)} MB after 20 more buffer-fulls`);
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
