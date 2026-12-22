/**
 * Incremental parsers. Each accepts arbitrary text chunks through push() and emits normalised
 * events, so a file never has to be held in memory as one string or one object graph.
 */
(function (root) {
  'use strict';
  root.PulseStream.core.parsers = function (use) {
    const { LEVELS } = use('ringBuffer');
    const { parseDuration } = use('query');

    const ALIASES = {
      ts: ['timestamp', '@timestamp', 'ts', 'time', 'datetime', 'date'],
      level: ['level', 'severity', 'lvl', 'log.level', 'loglevel'],
      service: ['service', 'service.name', 'service_name', 'serviceName', 'app', 'logger', 'source'],
      status: ['status', 'statusCode', 'status_code', 'http.status_code', 'http_status'],
      latency: ['latency_ms', 'latency', 'latencyMs', 'duration_ms', 'duration', 'durationMs', 'responseTime', 'response_time', 'elapsed'],
      message: ['message', 'msg', 'log', 'text', 'event'],
      trace: ['traceId', 'trace_id', 'trace.id', 'traceID', 'traceid'],
      span: ['spanId', 'span_id', 'span.id', 'spanID', 'spanid'],
      parent: ['parentSpanId', 'parent_span_id', 'parentId', 'parent_id', 'parent.id', 'parentid'],
    };
    const LEVEL_NAMES = {
      TRACE: 0, VERBOSE: 0, DEBUG: 0, INFO: 1, INFORMATION: 1, NOTICE: 1, WARN: 2, WARNING: 2,
      ERROR: 3, ERR: 3, SEVERE: 3, FATAL: 4, CRITICAL: 4, CRIT: 4, PANIC: 4, ALERT: 4, EMERG: 4, EMERGENCY: 4,
    };
    const MAX_RECORD_CHARS = 8 * 1024 * 1024;

    /** Epoch s/ms/us/ns or any Date-parseable string, keeping sub-millisecond digits. NaN if invalid. */
    function parseTimestamp(value) {
      if (typeof value === 'number' || (typeof value === 'string' && /^\s*\d{9,}(\.\d+)?\s*$/.test(value))) {
        const n = Number(value);
        if (!(n > 0)) return NaN;
        if (n < 1e11) return n * 1000;
        if (n < 1e14) return n;
        return n < 1e17 ? n / 1000 : n / 1e6;
      }
      if (typeof value !== 'string') return NaN;
      const ms = Date.parse(value);
      const fraction = /:\d\d\.\d{3}(\d+)/.exec(value);
      return fraction ? ms + Number('0.' + fraction[1]) : ms;
    }

    function parseLevel(value) {
      if (typeof value === 'number') return Math.min(4, Math.max(0, Math.floor(value / 10) - 2)); // pino: 30 = info
      const known = LEVEL_NAMES[String(value).trim().toUpperCase()];
      return known === undefined ? -1 : known;
    }

    /** Maps a loose record to the canonical event shape. Unrecognised keys become attributes. */
    function createNormalizer(fallbackService) {
      let previousTs = NaN;
      return function normalize(record) {
        const used = new Set();
        const take = (field) => {
          for (const key of ALIASES[field]) {
            const value = record[key];
            if (value !== undefined && value !== null && value !== '' && Object.prototype.hasOwnProperty.call(record, key)) {
              used.add(key);
              return value;
            }
          }
          return undefined;
        };
        const toText = (value) => (value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value));

        let ts = parseTimestamp(take('ts'));
        if (Number.isNaN(ts)) ts = Number.isNaN(previousTs) ? Date.now() : previousTs;
        previousTs = ts;

        const statusNumber = Number(take('status'));
        const status = statusNumber > 0 && statusNumber < 65536 ? Math.floor(statusNumber) : 0;
        const rawLatency = take('latency');
        const latency = typeof rawLatency === 'number' ? rawLatency : rawLatency === undefined ? NaN : parseDuration(toText(rawLatency));
        const rawLevel = take('level');
        let level = rawLevel === undefined ? -1 : parseLevel(rawLevel);
        if (level < 0) level = status >= 500 ? 3 : status >= 400 ? 2 : 1;

        const event = {
          ts, level, status, latency,
          service: toText(take('service')) || fallbackService,
          message: toText(take('message')),
          trace: toText(take('trace')),
          span: toText(take('span')),
          parent: toText(take('parent')),
          attrs: null,
        };
        for (const key of Object.keys(record)) {
          if (used.has(key) || key === '__proto__' || record[key] === '' || record[key] === undefined) continue;
          (event.attrs || (event.attrs = {}))[key] = record[key];
        }
        if (!event.message) event.message = event.attrs ? JSON.stringify(event.attrs).slice(0, 500) : '(no message)';
        return event;
      };
    }

    // ---------------------------------------------------------------- framing

    const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

    /** Splits on newlines across chunk boundaries. */
    class LineSplitter {
      constructor(onLine) {
        this.onLine = onLine;
        this.rest = '';
      }
      push(chunk) {
        const text = this.rest + chunk;
        let start = 0;
        for (let end = text.indexOf('\n'); end !== -1; end = text.indexOf('\n', start)) {
          this.onLine(text.charCodeAt(end - 1) === 13 && end > start ? text.slice(start, end - 1) : text.slice(start, end));
          start = end + 1;
        }
        this.rest = text.slice(start);
      }
      end() {
        if (this.rest) this.onLine(this.rest);
        this.rest = '';
      }
    }

    class NdjsonParser {
      constructor(sink) {
        this.lines = new LineSplitter((line) => {
          if (!line.trim()) return;
          try {
            const value = JSON.parse(line);
            if (isObject(value)) sink.record(value);
            else sink.error('Line is not a JSON object');
          } catch (error) {
            sink.error(error.message);
          }
        });
      }
      push(chunk) { this.lines.push(chunk); }
      end() { this.lines.end(); }
    }

    /**
     * Frames objects inside a JSON array (or concatenated / pretty-printed objects) by tracking
     * nesting depth, then hands one object at a time to JSON.parse.
     */
    class JsonParser {
      constructor(sink) {
        this.sink = sink;
        this.buffer = '';
        this.scan = 0;
        this.start = -1;
        this.depth = 0;
        this.inString = false;
        this.escaped = false;
        this.stray = false;
      }
      push(chunk) {
        this.buffer += chunk;
        const { buffer } = this;
        let i = this.scan;
        for (; i < buffer.length; i++) {
          const c = buffer.charCodeAt(i);
          if (this.inString) {
            if (this.escaped) this.escaped = false;
            else if (c === 92) this.escaped = true;
            else if (c === 34) this.inString = false;
          } else if (c === 34) {
            if (this.depth > 0) this.inString = true;
            else this.stray = true;
          } else if (c === 123) {
            if (this.depth++ === 0) this.start = i;
          } else if (c === 125) {
            if (this.depth === 0) this.stray = true;
            else if (--this.depth === 0) {
              this.#emit(buffer.slice(this.start, i + 1));
              this.start = -1;
            }
          } else if (this.depth === 0 && c !== 91 && c !== 93 && c !== 44 && c > 32 && c !== 0xfeff) this.stray = true;
        }
        const keepFrom = this.start === -1 ? buffer.length : this.start;
        this.buffer = buffer.slice(keepFrom);
        this.scan = buffer.length - keepFrom;
        if (this.start !== -1) this.start = 0;
        if (this.buffer.length > MAX_RECORD_CHARS * 8) throw new Error('A single JSON object exceeds 64 MB. Convert the file to NDJSON');
      }
      #emit(text) {
        let value;
        try {
          value = JSON.parse(text);
        } catch (error) {
          this.sink.error(error.message);
          return;
        }
        // Unwrap API envelopes such as {"logs": [...]}.
        const lists = Object.values(value).filter((v) => Array.isArray(v) && v.length && v.every(isObject));
        const looksLikeEvent = ALIASES.message.concat(ALIASES.ts).some((key) => key in value);
        if (lists.length === 1 && !looksLikeEvent) lists[0].forEach((item) => this.sink.record(item));
        else this.sink.record(value);
      }
      end() {
        if (this.depth > 0) this.sink.error('Input ends inside an unfinished JSON object');
        else if (this.stray) this.sink.error('Skipped text that is not a JSON object');
        this.buffer = '';
      }
    }

    /** RFC 4180 state machine: quoted fields, doubled quotes, embedded newlines, any chunking. */
    class CsvParser {
      constructor(sink) {
        this.sink = sink;
        this.header = null;
        this.delimiter = '';
        this.field = '';
        this.row = [];
        this.quoted = false;
        this.pendingQuote = false;
        this.pending = '';
      }
      push(chunk) {
        if (!this.delimiter) {
          this.pending += chunk;
          if (!this.pending.includes('\n') && this.pending.length < 65536) return;
          chunk = this.pending.replace(/^\uFEFF/, '');
          this.pending = '';
          this.delimiter = sniffDelimiter(chunk);
        }
        const { delimiter } = this;
        let start = 0;
        for (let i = 0; i < chunk.length; i++) {
          const c = chunk[i];
          if (this.pendingQuote) {
            this.pendingQuote = false;
            if (c === '"') {
              this.field += '"';
              start = i + 1;
              continue;
            }
            this.quoted = false;
            start = i;
          }
          if (this.quoted) {
            if (c === '"') {
              this.field += chunk.slice(start, i);
              this.pendingQuote = true;
              start = i + 1;
            }
          } else if (c === '"' && this.field === '' && start === i) {
            this.quoted = true;
            start = i + 1;
          } else if (c === delimiter || c === '\n') {
            this.field += chunk.slice(start, i);
            this.row.push(this.field);
            this.field = '';
            start = i + 1;
            if (c === '\n') this.#endRow();
          }
        }
        if (!this.pendingQuote) this.field += chunk.slice(start);
        if (this.field.length > MAX_RECORD_CHARS) throw new Error('A CSV field exceeds 8 MB. Check for an unclosed quote');
      }
      #endRow() {
        const { row } = this;
        this.row = [];
        row[row.length - 1] = row[row.length - 1].replace(/\r$/, '');
        if (row.length === 1 && row[0].trim() === '') return;
        if (!this.header) {
          this.header = row.map((name, i) => name.trim() || 'column_' + (i + 1));
          return;
        }
        if (row.length !== this.header.length) {
          this.sink.error(`Expected ${this.header.length} columns, found ${row.length}`);
          return;
        }
        const record = {};
        for (let i = 0; i < row.length; i++) {
          const key = this.header[i];
          if (key === 'attributes' && row[i][0] === '{') {
            try {
              Object.assign(record, JSON.parse(row[i]));
              continue;
            } catch { /* not our export format: keep the column as text */ }
          }
          if (key !== '__proto__') record[key] = row[i];
        }
        this.sink.record(record);
      }
      end() {
        if (this.pending) this.push('\n');
        if (this.quoted && !this.pendingQuote) this.sink.error('Input ends inside a quoted field');
        else if (this.field !== '' || this.row.length) {
          this.row.push(this.field);
          this.#endRow();
        }
      }
    }

    /** Plain log lines: extracts a leading timestamp and the first level keyword. */
    class TextParser {
      constructor(sink) {
        this.lines = new LineSplitter((line) => {
          if (!line.trim()) return;
          const stamp = /\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?/.exec(line);
          const level = /\b(TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|FATAL|CRITICAL|PANIC)\b/i.exec(line);
          sink.record({
            timestamp: stamp ? stamp[0].replace(',', '.').replace(' ', 'T') : undefined,
            level: level ? level[1] : undefined,
            message: line,
          });
        });
      }
      push(chunk) { this.lines.push(chunk); }
      end() { this.lines.end(); }
    }

    function sniffDelimiter(text) {
      const line = text.split('\n', 1)[0];
      return [',', '\t', ';', '|'].map((d) => [d, line.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    }

    /** @returns {'json'|'ndjson'|'csv'|'text'} decided from content, with the extension as a hint */
    function detectFormat(sample, fileName = '') {
      const text = sample.replace(/^\uFEFF/, '').trimStart();
      const extension = (/\.(\w+)$/.exec(fileName) || [])[1];
      if (text[0] === '[' && /^\[\s*(\{|\]|$)/.test(text)) return 'json';
      if (text[0] === '{') {
        const end = text.indexOf('\n');
        try {
          JSON.parse(end === -1 ? text : text.slice(0, end));
          return end === -1 ? 'json' : 'ndjson';
        } catch {
          return /^(ndjson|jsonl)$/i.test(extension) ? 'ndjson' : 'json';
        }
      }
      if (/^(csv|tsv)$/i.test(extension)) return 'csv';
      const header = text.split('\n', 1)[0].split(sniffDelimiter(text)).map((s) => s.trim().replace(/^"|"$/g, '').toLowerCase());
      const known = new Set(Object.values(ALIASES).flat().map((s) => s.toLowerCase()));
      return header.length > 1 && header.some((name) => known.has(name)) ? 'csv' : 'text';
    }

    /** @param onEvent receives canonical events */
    function createParser(format, onEvent, fallbackService = 'imported') {
      const normalize = createNormalizer(fallbackService);
      const stats = { records: 0, errors: 0, firstError: '' };
      const sink = {
        record(record) {
          stats.records++;
          onEvent(normalize(record));
        },
        error(message) {
          if (!stats.errors++) stats.firstError = message;
        },
      };
      const Parser = { json: JsonParser, ndjson: NdjsonParser, csv: CsvParser, text: TextParser }[format];
      if (!Parser) throw new Error('Unsupported format: ' + format);
      const parser = new Parser(sink);
      return { stats, push: (chunk) => parser.push(chunk), end: () => parser.end() };
    }

    // ---------------------------------------------------------------- serialisation

    /** ISO 8601 with microseconds, so trace offsets survive an export/import round trip. */
    function formatTimestamp(ts) {
      const micros = Math.round(ts * 1000);
      const ms = Math.floor(micros / 1000);
      return new Date(ms).toISOString().slice(0, -1) + String(micros - ms * 1000).padStart(3, '0') + 'Z';
    }

    function toRecord(row) {
      const record = { timestamp: formatTimestamp(row.ts), level: LEVELS[row.level], service: row.service };
      if (row.status) record.status = row.status;
      if (row.latency === row.latency) record.latency_ms = Math.round(row.latency * 1000) / 1000;
      record.message = row.message;
      if (row.trace) record.traceId = row.trace;
      if (row.span) record.spanId = row.span;
      if (row.parent) record.parentSpanId = row.parent;
      return row.attrs ? { ...record, ...row.attrs } : record;
    }

    const CSV_COLUMNS = ['timestamp', 'level', 'service', 'status', 'latency_ms', 'message', 'traceId', 'spanId', 'parentSpanId'];

    function csvCell(value) {
      if (value === undefined || value === null) return '';
      let text = String(value);
      // Stops spreadsheets from executing log content as a formula.
      if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
      return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
    }

    function toCsvLine(row) {
      const record = toRecord({ ...row, attrs: null });
      const cells = CSV_COLUMNS.map((name) => csvCell(record[name]));
      cells.push(row.attrs ? csvCell(JSON.stringify(row.attrs)) : '');
      return cells.join(',');
    }

    return {
      createParser, detectFormat, parseTimestamp, formatTimestamp, toRecord, toCsvLine,
      CSV_HEADER: CSV_COLUMNS.concat('attributes').join(','),
    };
  };
})(globalThis);
