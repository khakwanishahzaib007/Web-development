/**
 * Timeline canvas: stacked log volume by level above a p95 latency lane, sharing one time axis.
 * Drag to zoom, click a bar to zoom into it, click an anomaly band to isolate it.
 */
(function (PS) {
  'use strict';
  const { h, clock, duration, span, integer, compact, percent } = PS.dom;
  const LEVELS = PS.LEVELS;
  const { niceWidth } = PS.createRuntime(PS.core)('stats');
  const MARGIN = { left: 48, right: 10, top: 16, bottom: 20 };
  const LANE_GAP = 14;
  const LATENCY_LANE = 38;
  const DRAG_THRESHOLD = 4;
  const STACK = [4, 3, 2, 1, 0]; // most severe at the baseline, where it is easiest to compare

  class Timeline {
    /** @param options { onRange(from, to), onReset(), onAnomaly(anomaly) } */
    constructor(canvas, tooltip, options) {
      this.canvas = canvas;
      this.tooltip = tooltip;
      this.options = options;
      this.context = canvas.getContext('2d');
      this.data = null;
      this.anomalies = [];
      this.hover = -1;
      this.drag = null;
      this.frame = 0;
      this.refreshTheme();

      new ResizeObserver(() => this.schedule()).observe(canvas);
      canvas.addEventListener('pointerdown', (e) => this.#onDown(e));
      canvas.addEventListener('pointermove', (e) => this.#onMove(e));
      canvas.addEventListener('pointerup', (e) => this.#onUp(e));
      canvas.addEventListener('pointercancel', () => this.#endDrag());
      canvas.addEventListener('pointerleave', () => {
        if (!this.drag) this.#setHover(-1);
      });
      canvas.addEventListener('dblclick', () => options.onReset());
      canvas.addEventListener('keydown', (e) => this.#onKey(e));
      canvas.addEventListener('blur', () => this.#setHover(-1));
    }

    refreshTheme() {
      const style = getComputedStyle(document.documentElement);
      const read = (name) => style.getPropertyValue(name).trim();
      this.colors = {
        levels: LEVELS.map((name) => read('--' + name.toLowerCase())),
        surface: read('--surface'), text: read('--text-2'), faint: read('--text-3'), grid: read('--border'),
        line: read('--text-1'), latency: read('--warn'), errors: read('--error'), brush: read('--accent'),
      };
      this.font = '11px ' + read('--sans');
      this.schedule();
    }

    setData(timeline, anomalies) {
      this.data = timeline;
      this.anomalies = anomalies;
      this.schedule();
    }

    schedule() {
      if (!this.frame) this.frame = requestAnimationFrame(() => this.#draw());
    }

    // ---------------------------------------------------------------- geometry

    get #plot() {
      const width = this.canvas.clientWidth;
      const height = this.canvas.clientHeight;
      const bottom = height - MARGIN.bottom;
      return {
        left: MARGIN.left, right: width - MARGIN.right, width: Math.max(1, width - MARGIN.left - MARGIN.right),
        top: MARGIN.top, volumeBottom: bottom - LATENCY_LANE - LANE_GAP, latencyTop: bottom - LATENCY_LANE, bottom,
      };
    }
    get #domain() {
      const { origin, width, count } = this.data;
      return [origin, origin + width * count];
    }
    #x(t) {
      const { left, width } = this.#plot;
      const [from, to] = this.#domain;
      return left + ((t - from) / (to - from)) * width;
    }
    #time(x) {
      const { left, width } = this.#plot;
      const [from, to] = this.#domain;
      return from + (Math.min(1, Math.max(0, (x - left) / width))) * (to - from);
    }
    #bucketAt(x) {
      const { left, right } = this.#plot;
      if (!this.data || x < left || x > right) return -1;
      return Math.min(this.data.count - 1, Math.floor((this.#time(x) - this.data.origin) / this.data.width));
    }
    #anomalyAt(x, y) {
      if (!this.data || y > this.#plot.top) return null;
      return this.anomalies.find((a) => {
        const from = this.#x(a.from);
        const to = Math.max(this.#x(a.to), from);
        return x >= from - 7 && x <= to + 7;
      }) || null;
    }

    // ---------------------------------------------------------------- drawing

    #draw() {
      this.frame = 0;
      const { canvas, context: c, data, colors } = this;
      const ratio = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!width || !height) return;
      const pixelWidth = Math.round(width * ratio);
      const pixelHeight = Math.round(height * ratio);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      c.clearRect(0, 0, width, height);
      c.font = this.font;
      if (!data) return;
      const plot = this.#plot;

      this.#drawAxes(plot, width);
      this.#drawAnomalyBands(plot);
      this.#drawVolume(plot);
      this.#drawLatency(plot);
      this.#drawAnomalyMarkers(plot);

      if (this.hover >= 0 && !this.drag) {
        const x = Math.round(this.#x(data.origin + (this.hover + 0.5) * data.width)) + 0.5;
        c.strokeStyle = colors.faint;
        c.beginPath();
        c.moveTo(x, plot.top);
        c.lineTo(x, plot.bottom);
        c.stroke();
      }
      if (this.drag && this.drag.moved) {
        const x = Math.min(this.drag.start, this.drag.current);
        const w = Math.abs(this.drag.start - this.drag.current);
        c.fillStyle = colors.brush;
        c.globalAlpha = 0.16;
        c.fillRect(x, plot.top, w, plot.bottom - plot.top);
        c.globalAlpha = 1;
        c.fillRect(x, plot.top, 1, plot.bottom - plot.top);
        c.fillRect(x + w, plot.top, 1, plot.bottom - plot.top);
      }
    }

    #drawAxes(plot, width) {
      const { context: c, data, colors } = this;
      let peak = 1;
      for (const n of data.totals) peak = Math.max(peak, n);
      let latencyPeak = 0;
      for (const n of data.p95) if (n > latencyPeak) latencyPeak = n;
      this.peak = peak;
      this.latencyPeak = latencyPeak || 1;

      c.strokeStyle = colors.grid;
      c.lineWidth = 1;
      c.fillStyle = colors.faint;
      c.textAlign = 'right';
      c.textBaseline = 'middle';
      const line = (y) => {
        c.beginPath();
        c.moveTo(plot.left, Math.round(y) + 0.5);
        c.lineTo(plot.right, Math.round(y) + 0.5);
        c.stroke();
      };
      line(plot.top);
      c.fillText(compact(peak), plot.left - 6, plot.top + 1);
      line(plot.volumeBottom);
      c.fillText('0', plot.left - 6, plot.volumeBottom);
      line(plot.bottom);
      c.fillText(latencyPeak ? duration(latencyPeak) : '–', plot.left - 6, plot.latencyTop + 3);
      c.fillText('p95', plot.left - 6, plot.bottom - 7);

      c.textBaseline = 'top';
      const [from, to] = this.#domain;
      c.textAlign = 'center';
      const step = niceWidth(to - from, Math.max(2, Math.floor(plot.width / 110)));
      const zone = new Date(from).getTimezoneOffset() * 60000; // align ticks to local, not UTC, round times
      const longSpan = to - from > 86400000;
      for (let t = Math.ceil((from - zone) / step) * step + zone; t <= to; t += step) {
        const x = this.#x(t);
        const text = longSpan ? clock(t, { date: true }).slice(5, 16) : step >= 60000 ? clock(t).slice(0, 5) : clock(t, { ms: step < 1000 });
        const half = c.measureText(text).width / 2;
        if (x - half < plot.left - 20 || x + half > width) continue;
        c.beginPath();
        c.moveTo(Math.round(x) + 0.5, plot.bottom);
        c.lineTo(Math.round(x) + 0.5, plot.bottom + 4);
        c.stroke();
        c.fillText(text, x, plot.bottom + 7);
      }
    }

    #drawVolume(plot) {
      const { context: c, data, colors } = this;
      const slot = plot.width / data.count;
      const gap = slot >= 6 ? 2 : slot >= 3 ? 1 : 0;
      const barWidth = Math.max(1, slot - gap);
      const scale = (plot.volumeBottom - plot.top) / this.peak;
      for (let b = 0; b < data.count; b++) {
        if (!data.totals[b]) continue;
        const x = plot.left + b * slot + gap / 2;
        let y = plot.volumeBottom;
        c.globalAlpha = this.hover === b ? 1 : 0.88;
        for (const level of STACK) {
          const n = data.levels[b * LEVELS.length + level];
          if (!n) continue;
          const barHeight = Math.max(level >= 3 ? 1.5 : 0.5, n * scale); // a single error must stay visible
          c.fillStyle = colors.levels[level];
          c.fillRect(x, y - barHeight, barWidth, barHeight);
          y -= barHeight;
        }
      }
      c.globalAlpha = 1;
    }

    #drawLatency(plot) {
      const { context: c, data, colors } = this;
      const slot = plot.width / data.count;
      const height = plot.bottom - plot.latencyTop;
      const point = (b) => [plot.left + (b + 0.5) * slot, plot.bottom - (data.p95[b] / this.latencyPeak) * (height - 3)];
      c.strokeStyle = colors.line;
      c.lineWidth = 1.5;
      c.lineJoin = 'round';
      c.beginPath();
      let drawing = false;
      for (let b = 0; b < data.count; b++) {
        if (!(data.p95[b] >= 0)) {
          drawing = false;
          continue;
        }
        const [x, y] = point(b);
        if (drawing) c.lineTo(x, y);
        else {
          c.moveTo(x, y);
          if (!(data.p95[b + 1] >= 0)) { // a lone bucket has no line to belong to: draw a dot
            c.fillStyle = colors.line;
            c.fillRect(x - 1.5, y - 1.5, 3, 3);
          }
        }
        drawing = true;
      }
      c.stroke();
      c.lineWidth = 1;
      if (this.hover >= 0 && data.p95[this.hover] >= 0) {
        const [x, y] = point(this.hover);
        c.fillStyle = colors.line;
        c.beginPath();
        c.arc(x, y, 3.5, 0, Math.PI * 2);
        c.fill();
      }
    }

    #visibleAnomalies() {
      const [from, to] = this.#domain;
      return this.anomalies.filter((a) => a.to > from && a.from < to);
    }

    #drawAnomalyBands(plot) {
      const { context: c, colors } = this;
      for (const a of this.#visibleAnomalies()) {
        const from = Math.max(plot.left, this.#x(a.from));
        const to = Math.min(plot.right, this.#x(a.to));
        c.fillStyle = a.kind === 'latency' ? colors.latency : colors.errors;
        c.globalAlpha = 0.14;
        c.fillRect(from, plot.top, Math.max(2, to - from), plot.bottom - plot.top);
        c.globalAlpha = 1;
      }
    }

    /** Shape as well as colour tells the two kinds apart: triangle = latency, diamond = errors. */
    #drawAnomalyMarkers(plot) {
      const { context: c, colors } = this;
      for (const a of this.#visibleAnomalies()) {
        const middle = (this.#x(a.from) + this.#x(a.to)) / 2;
        const x = Math.min(plot.right, Math.max(plot.left, middle)) + (a.kind === 'latency' ? -4 : 4);
        const y = 8;
        c.fillStyle = a.kind === 'latency' ? colors.latency : colors.errors;
        c.strokeStyle = colors.surface;
        c.beginPath();
        if (a.kind === 'latency') {
          c.moveTo(x, y - 5); c.lineTo(x + 5, y + 4); c.lineTo(x - 5, y + 4);
        } else {
          c.moveTo(x, y - 5); c.lineTo(x + 5, y); c.lineTo(x, y + 5); c.lineTo(x - 5, y);
        }
        c.closePath();
        c.fill();
        c.stroke();
      }
    }

    // ---------------------------------------------------------------- interaction

    #position(event) {
      const box = this.canvas.getBoundingClientRect();
      return [event.clientX - box.left, event.clientY - box.top];
    }

    #onDown(event) {
      if (event.button !== 0 || !this.data) return;
      const [x, y] = this.#position(event);
      const { left, right } = this.#plot;
      this.drag = { start: Math.min(right, Math.max(left, x)), current: x, y, moved: false };
      this.canvas.setPointerCapture(event.pointerId);
    }

    #onMove(event) {
      if (!this.data) return;
      const [x, y] = this.#position(event);
      if (this.drag) {
        const { left, right } = this.#plot;
        this.drag.current = Math.min(right, Math.max(left, x));
        if (Math.abs(this.drag.current - this.drag.start) > DRAG_THRESHOLD) this.drag.moved = true;
        if (this.drag.moved) this.#showBrushTooltip();
        this.schedule();
        return;
      }
      this.canvas.style.cursor = this.#anomalyAt(x, y) ? 'pointer' : 'crosshair';
      this.#setHover(this.#bucketAt(x));
    }

    #onUp(event) {
      const { drag } = this;
      if (!drag) return;
      const [x, y] = this.#position(event);
      this.#endDrag();
      if (drag.moved) {
        const a = this.#time(drag.start);
        const b = this.#time(drag.current);
        this.options.onRange(Math.min(a, b), Math.max(a, b));
        return;
      }
      if (event.detail > 1) return; // second click of a double-click resets instead
      const anomaly = this.#anomalyAt(x, y);
      if (anomaly) this.options.onAnomaly(anomaly);
    }

    #endDrag() {
      this.drag = null;
      this.#setHover(-1);
      this.schedule();
    }

    #onKey(event) {
      if (!this.data) return;
      const { count, origin, width } = this.data;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const step = event.key === 'ArrowLeft' ? -1 : 1;
        this.#setHover(this.hover < 0 ? (step > 0 ? 0 : count - 1) : Math.min(count - 1, Math.max(0, this.hover + step)));
      } else if (event.key === 'Enter' && this.hover >= 0) {
        this.options.onRange(origin + this.hover * width, origin + (this.hover + 1) * width);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }

    #setHover(bucket) {
      if (bucket !== this.hover) this.schedule();
      this.hover = bucket;
      if (bucket < 0) {
        this.tooltip.hidden = true;
        return;
      }
      const { origin, width, levels, totals, errors, p95 } = this.data;
      const from = origin + bucket * width;
      const lines = STACK.map((level) => [level, levels[bucket * LEVELS.length + level]]).filter(([, n]) => n);
      const inside = this.anomalies.filter((a) => a.from < from + width && a.to > from);
      this.tooltip.replaceChildren(
        h('div', { class: 'tip-title' }, `${clock(from, { ms: width < 1000 })} – ${clock(from + width, { ms: width < 1000 })}`),
        ...lines.map(([level, n]) => h('div', { class: 'tip-row' }, h('i', { class: 'swatch l' + level }), LEVELS[level], h('b', {}, integer(n)))),
        h('div', { class: 'tip-row tip-rule' }, 'Error rate', h('b', {}, totals[bucket] ? percent(errors[bucket] / totals[bucket]) : '–')),
        h('div', { class: 'tip-row' }, 'p95 latency', h('b', {}, duration(p95[bucket]))),
        ...inside.map((a) => h('div', { class: 'tip-anomaly' }, `${a.kind === 'latency' ? '▲ Latency spike' : '◆ Error burst'} ${a.service}`)),
      );
      this.#placeTooltip(this.#x(from + width / 2));
    }

    #showBrushTooltip() {
      const a = this.#time(Math.min(this.drag.start, this.drag.current));
      const b = this.#time(Math.max(this.drag.start, this.drag.current));
      this.tooltip.replaceChildren(h('div', { class: 'tip-title' }, `${clock(a)} – ${clock(b)}`), h('div', {}, span(b - a)));
      this.#placeTooltip(this.drag.current);
    }

    #placeTooltip(x) {
      const { tooltip, canvas } = this;
      tooltip.hidden = false;
      const width = tooltip.offsetWidth;
      const left = x + 14 + width > canvas.clientWidth ? x - width - 14 : x + 14;
      tooltip.style.transform = `translate(${Math.max(0, left)}px, ${MARGIN.top}px)`;
    }
  }

  PS.Timeline = Timeline;
})(globalThis.PulseStream);
