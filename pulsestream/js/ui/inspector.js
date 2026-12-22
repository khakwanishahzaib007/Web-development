/** Right-hand drawer: event summary, trace waterfall and payload viewer. */
(function (PS) {
  'use strict';
  const { h, clock, duration, copyText } = PS.dom;
  const LEVELS = PS.LEVELS;
  const { toRecord } = PS.createRuntime(PS.core)('parsers');
  const MAX_JSON_NODES = 5000;

  /** Highlights JSON by building DOM nodes, so payload text can never be parsed as markup. */
  function renderJson(value) {
    const root = h('code', {});
    let budget = MAX_JSON_NODES;
    const token = (type, text) => root.append(h('span', { class: 'j-' + type }, text));
    const walk = (node, indent) => {
      if (--budget < 0) {
        if (budget === -1) root.append('… truncated, use Raw for the full payload');
        return;
      }
      if (node === null) token('null', 'null');
      else if (typeof node === 'string') token('string', JSON.stringify(node));
      else if (typeof node !== 'object') token(typeof node, String(node));
      else {
        const isArray = Array.isArray(node);
        const entries = Object.entries(node);
        if (!entries.length) {
          root.append(isArray ? '[]' : '{}');
          return;
        }
        root.append(isArray ? '[\n' : '{\n');
        entries.forEach(([key, child], i) => {
          if (budget < 0) return;
          root.append('  '.repeat(indent + 1));
          if (!isArray) {
            token('key', JSON.stringify(key));
            root.append(': ');
          }
          walk(child, indent + 1);
          root.append(i < entries.length - 1 ? ',\n' : '\n');
        });
        root.append('  '.repeat(indent) + (isArray ? ']' : '}'));
      }
    };
    walk(value, 0);
    return root;
  }

  const shellQuote = (text) => "'" + String(text).replace(/'/g, "'\\''") + "'";

  /** @returns a cURL command, or null when the event is not an HTTP request */
  function toCurl(row) {
    const attrs = row.attrs || {};
    const path = attrs.path || attrs.url || attrs['http.url'];
    if (!path) return null;
    const method = String(attrs.method || attrs['http.method'] || 'GET').toUpperCase();
    const url = /^https?:\/\//.test(path) ? path : `https://${attrs.host || row.service + '.internal'}${String(path).startsWith('/') ? '' : '/'}${path}`;
    const parts = [`curl -X ${shellQuote(method)} ${shellQuote(url)}`, `-H ${shellQuote('Accept: application/json')}`];
    if (/^[0-9a-f]{32}$/.test(row.trace) && /^[0-9a-f]{16}$/.test(row.span)) {
      parts.push(`-H ${shellQuote(`traceparent: 00-${row.trace}-${row.span}-01`)}`);
    } else if (row.trace) parts.push(`-H ${shellQuote('X-Trace-Id: ' + row.trace)}`);
    if (attrs.body !== undefined) {
      const body = typeof attrs.body === 'string' ? attrs.body : JSON.stringify(attrs.body);
      parts.push(`-H ${shellQuote('Content-Type: application/json')}`, `--data ${shellQuote(body)}`);
    }
    return parts.join(' \\\n  ');
  }

  class Inspector {
    /** @param options { element, loadTrace(id), onFilter(text), onClose(), onResize(px), notify(text, kind), onSelect(seq) } */
    constructor(options) {
      this.options = options;
      this.element = options.element;
      this.row = null;
      this.raw = false;
      this.request = 0;
      this.trace = null;
      this.#build();
    }

    get isOpen() {
      return !this.element.hidden;
    }

    #build() {
      const button = (label, onclick, title) => h('button', { type: 'button', class: 'btn', onclick, title }, label);
      this.title = h('h2', {});
      this.facts = h('dl', { class: 'facts' });
      this.message = h('p', { class: 'message' });
      this.waterfall = h('div', { class: 'waterfall' });
      this.traceMeta = h('span', { class: 'muted' });
      this.traceFilter = button('Show logs of this trace', () => this.options.onFilter('trace:' + this.row.trace));
      this.traceSection = h('section', {}, h('header', {}, h('h3', {}, 'Trace'), this.traceMeta, this.traceFilter), this.waterfall);
      this.payload = h('pre', { tabindex: '0', 'aria-label': 'Event payload' });
      this.rawToggle = h('button', { type: 'button', class: 'btn', 'aria-pressed': 'false', onclick: () => {
        this.raw = !this.raw;
        this.#renderPayload();
      } }, 'Raw');
      this.curlButton = button('Copy as cURL', () => this.#copy(toCurl(this.row), 'cURL command'));
      const grip = h('div', { class: 'grip', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize inspector', tabindex: '0' });
      this.#enableResize(grip);
      this.element.append(
        grip,
        h('div', { class: 'drawer-head' }, this.title,
          h('button', { type: 'button', class: 'btn icon', 'aria-label': 'Close inspector', title: 'Close (Esc)', onclick: () => this.close() }, '✕')),
        h('div', { class: 'drawer-body' },
          this.message, this.facts, this.traceSection,
          h('section', {},
            h('header', {}, h('h3', {}, 'Payload'), h('span', { class: 'grow' }), this.rawToggle,
              button('Copy JSON', () => this.#copy(JSON.stringify(toRecord(this.row), null, 2), 'JSON')), this.curlButton),
            this.payload)),
      );
    }

    #enableResize(grip) {
      const set = (width) => {
        const clamped = Math.round(Math.min(window.innerWidth * 0.8, Math.max(320, width)));
        this.setWidth(clamped);
        return clamped;
      };
      grip.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        grip.setPointerCapture(event.pointerId);
        const move = (e) => set(window.innerWidth - e.clientX);
        const stop = () => {
          grip.removeEventListener('pointermove', move);
          this.options.onResize(this.element.offsetWidth);
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('lostpointercapture', stop, { once: true });
      });
      grip.addEventListener('keydown', (event) => {
        const step = { ArrowLeft: 24, ArrowRight: -24 }[event.key];
        if (!step) return;
        event.preventDefault();
        this.options.onResize(set(this.element.offsetWidth + step));
      });
    }

    setWidth(px) {
      this.element.style.setProperty('--drawer-width', px + 'px');
    }

    async #copy(text, label) {
      try {
        await copyText(text);
        this.options.notify(label + ' copied');
      } catch (error) {
        this.options.notify(error.message, 'error');
      }
    }

    close() {
      if (!this.isOpen) return;
      this.element.hidden = true;
      this.row = null;
      this.trace = null;
      this.request++;
      this.waterfall.replaceChildren();
      this.payload.replaceChildren();
      this.options.onClose();
    }

    async open(row) {
      const sameTrace = this.isOpen && this.trace && this.row && this.row.trace === row.trace;
      this.row = row;
      this.element.hidden = false;
      this.#renderSummary();
      this.#renderPayload();
      this.traceSection.hidden = !row.trace;
      if (!row.trace) {
        this.trace = null;
        return;
      }
      if (sameTrace && this.trace.spans.some((span) => span.row.seq === row.seq)) {
        this.#renderWaterfall();
        return;
      }
      const request = ++this.request;
      this.trace = null;
      this.traceMeta.textContent = 'loading…';
      this.waterfall.replaceChildren();
      try {
        const trace = await this.options.loadTrace(row.trace);
        if (request !== this.request) return;
        this.trace = trace;
        if (trace) this.#renderWaterfall();
        else this.traceMeta.textContent = 'no longer in the buffer';
      } catch (error) {
        if (request === this.request) this.traceMeta.textContent = 'could not be loaded: ' + error.message;
      }
    }

    #renderSummary() {
      const { row } = this;
      this.title.replaceChildren(h('span', { class: 'badge l' + row.level }, LEVELS[row.level]), row.service);
      this.message.textContent = row.message;
      const facts = [['Time', clock(row.ts, { ms: true, date: true })], ['Status', row.status || '–'], ['Latency', duration(row.latency)]];
      if (row.trace) facts.push(['Trace ID', row.trace]);
      if (row.span) facts.push(['Span ID', row.span]);
      this.facts.replaceChildren(...facts.flatMap(([name, value]) => [h('dt', {}, name), h('dd', {}, String(value))]));
      const curl = toCurl(row);
      this.curlButton.disabled = !curl;
      this.curlButton.title = curl ? 'Copy as a cURL command' : 'Not an HTTP request: the event has no path or url';
    }

    #renderPayload() {
      const record = toRecord(this.row);
      this.rawToggle.setAttribute('aria-pressed', String(this.raw));
      this.payload.classList.toggle('raw', this.raw);
      this.payload.replaceChildren(this.raw ? JSON.stringify(record) : renderJson(record));
      this.payload.scrollTop = 0;
    }

    #renderWaterfall() {
      const { trace, row } = this;
      const total = trace.duration || 1;
      const bottleneck = trace.spans.find((span) => span.id === trace.bottleneckId);
      this.traceMeta.textContent = `${trace.spans.length} span${trace.spans.length === 1 ? '' : 's'}, ${duration(trace.duration)}${trace.truncated ? ' (truncated)' : ''}`;

      const ruler = h('div', { class: 'ruler', 'aria-hidden': 'true' }, h('span', {}),
        h('div', {}, [0, 0.25, 0.5, 0.75, 1].map((f) => h('span', { style: `left:${f * 100}%` }, f ? duration(total * f) : '0'))));
      const bars = trace.spans.map((span) => {
        const left = (span.offset / total) * 100;
        const width = Math.max(0.4, (span.duration / total) * 100);
        const isBottleneck = span === bottleneck;
        const labelOutsideRight = left + width < 72;
        const detail = `${span.row.service}: ${span.row.message}\nStarts at +${duration(span.offset)}, takes ${duration(span.duration)}, self time ${duration(span.self)}`;
        return h('button', {
          type: 'button', title: detail, 'aria-current': span.row.seq === row.seq ? 'true' : undefined,
          class: `span${isBottleneck ? ' bottleneck' : ''}${span.row.level >= 3 ? ' failed' : ''}`,
          onclick: () => {
            this.options.onSelect(span.row.seq);
            this.open(span.row);
          },
        },
          h('span', { class: 'span-name', style: `padding-left:${Math.min(8, span.depth) * 12}px` },
            span.row.level >= 3 ? h('i', { class: 'fail-mark', 'aria-label': 'failed' }, '✕ ') : null,
            span.row.service, span.orphan ? h('em', { title: 'The parent span is not in the buffer' }, ' (detached)') : null),
          h('span', { class: 'track' },
            h('span', { class: 'bar', style: `left:${Math.min(99.6, left)}%;width:${Math.min(width, 100 - left)}%` }),
            h('span', { class: 'bar-label', style: labelOutsideRight ? `left:calc(${left + width}% + 6px)` : `right:calc(${100 - left}% + 6px)` }, duration(span.duration))),
        );
      });
      const note = bottleneck && h('p', { class: 'bottleneck-note' },
        h('i', { class: 'swatch' }), 'Bottleneck: ', h('b', {}, bottleneck.row.service),
        ` spent ${duration(bottleneck.self)} in its own work, ${Math.round((bottleneck.self / total) * 100)}% of the trace.`);
      this.waterfall.replaceChildren(ruler, ...bars, note || '');
    }
  }

  PS.Inspector = Inspector;
  PS.toCurl = toCurl;
})(globalThis.PulseStream);
