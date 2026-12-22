/**
 * Promise-based client for the engine. Prefers a Blob-backed Web Worker (works on file:// too) and
 * falls back to running the same engine on this thread when workers are blocked or crash.
 */
(function (PS) {
  'use strict';
  const READY_TIMEOUT_MS = 4000;

  class EngineClient {
    constructor() {
      this.listeners = new Map();
      this.pending = new Map();
      this.nextId = 1;
      this.mode = '';
      this.worker = null;
    }

    on(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(listener);
      return this;
    }

    async start({ allowWorker = true } = {}) {
      if (allowWorker) {
        try {
          await this.#startWorker();
          return;
        } catch (error) {
          console.warn('Web Worker unavailable, using the main thread:', error.message);
        }
      }
      this.#startInline();
    }

    #startWorker() {
      return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(new Blob([PS.workerSource()], { type: 'text/javascript' }));
        let worker;
        try {
          worker = new Worker(url, { name: 'pulsestream-engine' });
        } catch (error) {
          URL.revokeObjectURL(url);
          reject(error);
          return;
        }
        const fail = (message) => {
          clearTimeout(timer);
          URL.revokeObjectURL(url);
          worker.terminate();
          reject(new Error(message));
        };
        const timer = setTimeout(() => fail('worker did not start in time'), READY_TIMEOUT_MS);
        worker.onerror = (event) => {
          event.preventDefault();
          fail(event.message || 'worker script was blocked');
        };
        worker.onmessage = () => {
          clearTimeout(timer);
          URL.revokeObjectURL(url);
          this.worker = worker;
          this.mode = 'worker';
          worker.onmessage = (event) => this.#receive(event.data);
          worker.onerror = (event) => {
            event.preventDefault();
            this.#failOver(event.message || 'unknown error');
          };
          resolve();
        };
      });
    }

    #startInline() {
      const { Engine } = PS.createRuntime(PS.core)('engine');
      const engine = new Engine((message) => queueMicrotask(() => this.#receive(message)));
      this.worker = { postMessage: (message) => engine.handle(message), terminate() {} };
      this.mode = 'main thread';
    }

    /** The worker owned the data, so a crash loses it. Restart on this thread and tell the app. */
    #failOver(reason) {
      this.worker.terminate();
      const pending = [...this.pending.values()];
      this.pending.clear();
      this.#startInline();
      pending.forEach(({ reject }) => reject(new Error('The engine restarted')));
      this.#emit('failover', { reason });
    }

    #receive(message) {
      if (message.type !== 'reply') {
        this.#emit(message.type, message);
        return;
      }
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      if (message.error !== undefined) request.reject(new Error(message.error));
      else request.resolve(message.result);
    }

    #emit(type, message) {
      (this.listeners.get(type) || []).forEach((listener) => listener(message));
    }

    request(type, payload = {}) {
      return new Promise((resolve, reject) => {
        const id = this.nextId++;
        this.pending.set(id, { resolve, reject });
        this.worker.postMessage({ id, type, ...payload });
      });
    }
  }

  PS.EngineClient = EngineClient;
})(globalThis.PulseStream);
