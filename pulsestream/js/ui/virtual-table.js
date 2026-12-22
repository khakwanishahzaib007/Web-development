/**
 * Virtualised log table.
 *
 * Only the rows in the viewport plus an overscan exist in the DOM. A row's node is chosen by
 * `ordinal % poolSize`, so scrolling by one row rewrites one node, and rows arriving at the top of
 * a live stream just move existing nodes with a transform.
 *
 * Ordinals (see View in engine.js) are stable while streaming. `pin` counts rows that arrived
 * after the user scrolled away; they are held back so the content being read does not move.
 */
(function (PS) {
  'use strict';
  const { h, clock, duration, integer } = PS.dom;
  const LEVELS = ['DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'];
  const OVERSCAN = 6;
  const FETCH_MARGIN = 80; // rows loaded beyond the viewport on each side
  const MAX_LOOKAHEAD = 1500; // extra rows loaded in the scroll direction during a fast fling
  const CACHE_LIMIT = 8000;
  const HEADER_HEIGHT = 32;

  const COLUMNS = [
    { key: 'ts', label: 'Timestamp', width: '116px' },
    { key: 'level', label: 'Level', width: '78px' },
    { key: 'service', label: 'Service', width: '132px' },
    { key: 'status', label: 'Status', width: '68px' },
    { key: 'latency', label: 'Latency', width: '88px', numeric: true },
    { key: 'message', label: 'Message', width: 'minmax(280px, 1fr)', required: true },
  ];

  class VirtualTable {
    /** @param options { fetchRows(version, from, to), onOpen(row), onSort(key), onPin(count), onSelect } */
    constructor(container, options) {
      this.options = options;
      this.container = container;
      this.rowHeight = 28;
      this.showDate = false;
      this.view = { version: -1, lo: 0, hi: 0, sorted: false };
      this.descending = true;
      this.sort = 'ts';
      this.pin = 0;
      this.cache = new Map();
      this.pool = [];
      this.inflight = null;
      this.frame = 0;
      this.lastFirst = 0;
      this.selected = { seq: -1, ordinal: -1 };

      this.header = h('div', { class: 'row head', role: 'row', 'aria-rowindex': '1' });
      this.headCells = COLUMNS.map((column) => {
        const button = h('button', { type: 'button', class: 'sort', title: 'Sort by ' + column.label.toLowerCase(), onclick: () => options.onSort(column.key) },
          column.label, h('span', { class: 'arrow', 'aria-hidden': 'true' }));
        const cell = h('div', { class: 'cell c-' + column.key, role: 'columnheader' }, button);
        this.header.append(cell);
        return cell;
      });
      this.body = h('div', { class: 'rows', role: 'rowgroup' });
      this.empty = h('div', { class: 'empty', hidden: true });
      container.append(this.header, this.body, this.empty);
      container.addEventListener('scroll', () => this.schedule(), { passive: true });
      this.body.addEventListener('click', (event) => {
        const node = event.target.closest('.row');
        if (node && node.row && !node.row.evicted) {
          this.#select(node.row.seq, node.ordinal);
          options.onOpen(node.row);
        }
      });
      this.resizeObserver = new ResizeObserver(() => this.schedule());
      this.resizeObserver.observe(container);
      this.setColumns({});
    }

    get count() {
      return Math.max(0, this.view.hi - this.view.lo - this.pin);
    }
    get renderedRows() {
      return this.pool.reduce((n, node) => n + (node.hidden ? 0 : 1), 0);
    }
    #ordinalAt(index) {
      return this.descending ? this.view.hi - this.pin - 1 - index : this.view.lo + index;
    }
    #indexOf(ordinal) {
      return this.descending ? this.view.hi - this.pin - 1 - ordinal : ordinal - this.view.lo;
    }

    // ---------------------------------------------------------------- state changes

    setColumns(hidden) {
      const template = COLUMNS.filter((column) => !hidden[column.key]).map((column) => (column.key === 'ts' && this.showDate ? '196px' : column.width)).join(' ');
      this.container.style.setProperty('--columns', template);
      for (const column of COLUMNS) this.container.classList.toggle('hide-' + column.key, Boolean(hidden[column.key]));
    }

    setDensity(rowHeight) {
      const anchor = this.container.scrollTop / this.rowHeight;
      this.rowHeight = rowHeight;
      this.container.style.setProperty('--row-height', rowHeight + 'px');
      this.#resizeBody();
      this.container.scrollTop = anchor * rowHeight;
      this.schedule();
    }

    setSort(key, descending) {
      this.sort = key;
      this.descending = descending;
      this.pin = 0;
      this.options.onPin(0);
      this.container.scrollTop = 0;
      this.headCells.forEach((cell, i) => {
        const active = COLUMNS[i].key === key;
        if (active) cell.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
        else cell.removeAttribute('aria-sort');
      });
      this.schedule();
    }

    /** Applies an engine update. `tail` holds the newest rows, so following a stream never flickers. */
    update(message) {
      const previous = this.view;
      const sameVersion = message.version === previous.version;
      if (message.version < previous.version) return;
      this.view = { version: message.version, lo: message.lo, hi: message.hi, sorted: message.sorted };

      if (!sameVersion) {
        this.cache.clear();
        this.inflight = null;
        if (this.pin) this.#setPin(0);
        this.selected.ordinal = -1;
        if (this.selected.seq >= 0) this.#relocate();
      } else if (this.descending && this.container.scrollTop > 0) {
        this.#setPin(this.pin + message.hi - previous.hi);
      } else if (!this.descending) {
        const { container } = this;
        const atEnd = container.scrollTop + container.clientHeight >= container.scrollHeight - this.rowHeight;
        const evicted = message.lo - previous.lo;
        this.#resizeBody();
        if (atEnd && previous.hi > previous.lo) container.scrollTop = container.scrollHeight;
        else if (evicted) container.scrollTop -= evicted * this.rowHeight;
      }
      message.tail.forEach((row, i) => {
        if (row) this.cache.set(message.tailFrom + i, row);
      });
      this.#resizeBody();
      if (this.pin && !this.count) this.#setPin(0);
      this.schedule();
    }

    #setPin(pin) {
      if (pin === this.pin) return;
      this.pin = pin;
      this.options.onPin(pin);
    }

    followNewest() {
      this.#setPin(0);
      this.container.scrollTop = 0;
      this.schedule();
    }

    scrollToTop() {
      if (this.descending) this.followNewest();
      else this.container.scrollTop = 0;
    }

    scrollToEnd() {
      this.container.scrollTop = this.container.scrollHeight;
    }

    setEmptyMessage(...content) {
      this.empty.replaceChildren(...content);
    }

    #resizeBody() {
      const height = this.count * this.rowHeight + 'px';
      if (this.body.style.height !== height) this.body.style.height = height;
      this.container.setAttribute('aria-rowcount', String(this.count + 1));
    }

    // ---------------------------------------------------------------- rendering

    schedule() {
      if (!this.frame) this.frame = requestAnimationFrame(() => this.#render());
    }

    #render() {
      this.frame = 0;
      const { container, rowHeight, pool } = this;
      if (this.pin && container.scrollTop <= 0) this.#setPin(0);
      this.#resizeBody();
      const { count } = this;
      this.empty.hidden = count > 0;

      const visible = Math.ceil(Math.max(0, container.clientHeight - HEADER_HEIGHT) / rowHeight) + 1;
      const poolSize = visible + OVERSCAN * 2;
      while (pool.length < poolSize) pool.push(this.#createRow());
      while (pool.length > poolSize) pool.pop().remove();

      const first = Math.max(0, Math.min(count - visible, Math.floor(container.scrollTop / rowHeight)) - OVERSCAN);
      const last = Math.min(count, first + poolSize);
      const used = new Set();
      let missing = false;
      for (let index = first; index < last; index++) {
        const ordinal = this.#ordinalAt(index);
        const node = pool[ordinal % poolSize];
        used.add(node);
        const row = this.cache.get(ordinal);
        if (!row) missing = true;
        this.#fill(node, row, ordinal, index);
      }
      for (const node of pool) if (!used.has(node) && !node.hidden) node.hidden = true;

      // Load before rows are needed: scale the lookahead with speed, in the direction of travel.
      const step = first - this.lastFirst;
      this.lastFirst = first;
      const lookahead = Math.min(MAX_LOOKAHEAD, Math.abs(step) * 6);
      const above = FETCH_MARGIN + (step < 0 ? lookahead : 0);
      const below = FETCH_MARGIN + (step > 0 ? lookahead : 0);
      const isLoaded = (index) => index < 0 || index >= count || this.cache.has(this.#ordinalAt(index));
      if (missing || !isLoaded(first - (above >> 1)) || !isLoaded(last + (below >> 1))) {
        const a = this.#ordinalAt(Math.max(0, first - above));
        const b = this.#ordinalAt(Math.min(count, last + below) - 1);
        this.#fetch(Math.min(a, b), Math.max(a, b) + 1);
      }
    }

    #createRow() {
      const node = h('div', { class: 'row', role: 'row', hidden: true });
      node.cells = {};
      for (const { key } of COLUMNS) {
        const text = document.createTextNode('');
        node.cells[key] = text;
        node.append(h('div', { class: 'cell c-' + key, role: 'gridcell' }, text));
      }
      this.body.append(node);
      return node;
    }

    #fill(node, row, ordinal, index) {
      if (node.hidden) node.hidden = false;
      if (node.index !== index || node.height !== this.rowHeight) {
        node.index = index;
        node.height = this.rowHeight;
        node.style.transform = `translateY(${index * this.rowHeight}px)`;
        node.setAttribute('aria-rowindex', String(index + 2));
      }
      node.ordinal = ordinal;
      if (node.row !== row || node.showDate !== this.showDate) {
        node.row = row;
        node.showDate = this.showDate;
        const { cells } = node;
        if (!row || row.evicted) {
          for (const key in cells) cells[key].data = '';
          if (row) cells.message.data = 'evicted from buffer';
          node.className = row ? 'row evicted' : 'row loading';
        } else {
          cells.ts.data = clock(row.ts, { ms: true, date: this.showDate });
          cells.level.data = LEVELS[row.level];
          cells.service.data = row.service;
          cells.status.data = row.status || '–';
          cells.latency.data = duration(row.latency);
          cells.message.data = row.message.length > 600 ? row.message.slice(0, 600) + '…' : row.message;
          node.className = `row l${row.level} s${Math.floor(row.status / 100)}${row.latency >= 1000 ? ' slow' : ''}`;
        }
      }
      const isSelected = Boolean(row) && row.seq === this.selected.seq;
      if (node.isSelected !== isSelected) {
        node.isSelected = isSelected;
        node.setAttribute('aria-selected', String(isSelected));
      }
    }

    /** One request in flight at a time. The render after it lands asks for whatever is missing by then. */
    async #fetch(from, to) {
      if (this.inflight || to <= from) return;
      const { version } = this.view;
      const request = { version };
      this.inflight = request;
      try {
        const reply = await this.options.fetchRows(version, from, to);
        if (this.inflight !== request) return;
        if (reply.rows) {
          if (this.cache.size > CACHE_LIMIT) this.cache.clear();
          reply.rows.forEach((row, i) => this.cache.set(reply.from + i, row));
        }
      } catch (error) {
        console.warn('Row request failed:', error.message);
        if (this.inflight === request) this.inflight = null;
        return;
      }
      this.inflight = null;
      this.schedule();
    }

    // ---------------------------------------------------------------- selection

    #select(seq, ordinal) {
      this.selected = { seq, ordinal };
      this.schedule();
    }

    clearSelection() {
      this.#select(-1, -1);
    }

    async selectSeq(seq) {
      this.selected = { seq, ordinal: -1 };
      await this.#relocate();
      if (this.selected.ordinal >= 0) this.#reveal(this.#indexOf(this.selected.ordinal));
      this.schedule();
    }

    async #relocate() {
      const { seq } = this.selected;
      try {
        const { version, ordinal } = await this.options.locate(seq);
        if (version === this.view.version && this.selected.seq === seq) this.selected.ordinal = ordinal;
      } catch { /* engine restarted: the selection is gone */ }
    }

    #reveal(index) {
      const { container, rowHeight } = this;
      const top = index * rowHeight;
      const viewHeight = container.clientHeight - HEADER_HEIGHT;
      if (top < container.scrollTop) container.scrollTop = top;
      else if (top + rowHeight > container.scrollTop + viewHeight) container.scrollTop = top + rowHeight - viewHeight;
    }

    /** Moves the selection by `delta` rows and returns the newly selected row. */
    async move(delta) {
      const { count, container, rowHeight } = this;
      if (!count) return null;
      const { ordinal } = this.selected;
      let index = this.#indexOf(ordinal);
      if (ordinal < this.view.lo || index < 0 || index >= count) index = Math.ceil(container.scrollTop / rowHeight);
      else index = Math.min(count - 1, Math.max(0, index + delta));
      const target = this.#ordinalAt(index);
      let row = this.cache.get(target);
      if (!row) {
        const reply = await this.options.fetchRows(this.view.version, target, target + 1);
        row = reply.rows && reply.rows[0];
      }
      if (!row || row.evicted) return null;
      this.cache.set(target, row);
      this.#select(row.seq, target);
      this.#reveal(this.#indexOf(target));
      return row;
    }

    get selectedRow() {
      const row = this.cache.get(this.selected.ordinal);
      return row && row.seq === this.selected.seq ? row : null;
    }
  }

  PS.VirtualTable = VirtualTable;
  PS.COLUMNS = COLUMNS;
  PS.LEVELS = LEVELS;
  PS.formatCount = integer;
})(globalThis.PulseStream);
