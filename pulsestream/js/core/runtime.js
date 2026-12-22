/**
 * Runtime: a tiny dependency resolver shared by the UI thread, the Web Worker and Node tests.
 *
 * Browsers refuse both ES modules and `new Worker('file.js')` on file:// pages. Every core module is
 * therefore a self-contained factory function. The UI thread serialises those factories into a Blob
 * to boot the worker, so the worker and the main-thread fallback run exactly the same source.
 */
(function (root) {
  'use strict';
  const PS = root.PulseStream || (root.PulseStream = {});
  PS.core = PS.core || {};

  /** @returns {(name: string) => any} memoised module resolver */
  PS.createRuntime = function createRuntime(factories) {
    const cache = Object.create(null);
    return function use(name) {
      if (!(name in cache)) {
        if (!factories[name]) throw new Error('Unknown core module: ' + name);
        cache[name] = factories[name](use);
      }
      return cache[name];
    };
  };

  /** Source text of a standalone worker containing every registered core module. */
  PS.workerSource = function workerSource() {
    const modules = Object.keys(PS.core)
      .map((name) => JSON.stringify(name) + ': ' + PS.core[name].toString())
      .join(',\n');
    return `'use strict';
const use = (${PS.createRuntime.toString()})({${modules}});
const engine = new (use('engine').Engine)((message, transfer) => self.postMessage(message, transfer || []));
self.onmessage = (event) => engine.handle(event.data);
self.postMessage({ type: 'ready' });`;
  };
})(globalThis);
