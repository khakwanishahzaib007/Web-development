/** Application shell: wires the engine client to the view components and owns UI state. */
(function (PS) {
  'use strict';
  const { h, clock, duration, span, integer, compact, percent, megabytes, download } = PS.dom;
  const { LEVELS, COLUMNS } = PS;
  const use = PS.createRuntime(PS.core);
  const { parseQuery, attributeFields } = use('query');
  const { createParser, detectFormat } = use('parsers');
  const $ = (id) => document.getElementById(id);

  // ================================================================ preferences

  const STORAGE_KEY = 'pulsestream.preferences.v1';
  const CHOICES = {
    theme: ['dark', 'light'], capacity: [50000, 100000, 250000], rate: [50, 200, 1000, 5000],
    method: ['both', 'zscore', 'iqr'], sensitivity: ['high', 'normal', 'low'], density: [24, 28, 36],
  };
  const DEFAULTS = { theme: 'dark', capacity: 100000, rate: 200, method: 'both', sensitivity: 'normal', density: 28, hidden: {}, saved: [], drawerWidth: 520 };

  /** Reads stored preferences, ignoring anything malformed or out of range. */
  function loadPreferences() {
    const prefs = structuredClone(DEFAULTS);
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
      for (const key in CHOICES) if (CHOICES[key].includes(stored[key])) prefs[key] = stored[key];
      if (Array.isArray(stored.saved)) prefs.saved = stored.saved.filter((q) => q && typeof q.text === 'string').map((q) => ({ text: q.text, regex: Boolean(q.regex) })).slice(0, 50);
      if (stored.hidden) for (const { key, required } of COLUMNS) if (!required && stored.hidden[key] === true) prefs.hidden[key] = true;
      if (stored.drawerWidth >= 320 && stored.drawerWidth <= 4000) prefs.drawerWidth = stored.drawerWidth;
    } catch { /* blocked or corrupt storage: use the defaults */ }
    return prefs;
  }
  function savePreferences() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch { /* private mode or full quota: preferences last for this visit only */ }
  }

  const prefs = loadPreferences();
  const detectorOptions = () => {
    const [zThreshold, iqrFactor] = { high: [2.2, 1], normal: [3, 1.5], low: [5, 3] }[prefs.sensitivity];
    return { method: prefs.method, zThreshold, iqrFactor };
  };

  // ================================================================ state

  const state = {
    text: '', regex: false, range: { type: 'all' }, sort: 'ts', descending: true,
    live: false, stats: null, view: { lo: 0, hi: 0 }, lastQuery: null, loading: false,
  };
  const client = new PS.EngineClient();

  // ================================================================ notifications and error boundary

  function notify(text, kind = '') {
    const toasts = $('toasts');
    if ([...toasts.children].some((toast) => toast.textContent === text)) return;
    const toast = h('div', { class: 'toast ' + kind }, text);
    toasts.append(toast);
    while (toasts.children.length > 4) toasts.firstChild.remove();
    setTimeout(() => toast.remove(), kind === 'error' ? 8000 : 4000);
  }
  /** Wraps an async UI action so a failure is reported instead of lost. */
  const guard = (action) => async (...args) => {
    try {
      return await action(...args);
    } catch (error) {
      notify(error.message, 'error');
      return undefined;
    }
  };
  window.addEventListener('error', (event) => {
    if (!event.message || event.message.startsWith('ResizeObserver loop')) return;
    notify('Something went wrong: ' + event.message, 'error');
  });
  window.addEventListener('unhandledrejection', (event) => {
    notify('Something went wrong: ' + ((event.reason && event.reason.message) || event.reason), 'error');
  });

  // ================================================================ components

  const table = new PS.VirtualTable($('table'), {
    fetchRows: (version, from, to) => client.request('rows', { version, from, to }),
    locate: (seq) => client.request('locate', { seq }),
    onOpen: (row) => inspector.open(row),
    onSort: (key) => {
      if (state.sort === key) state.descending = !state.descending;
      else {
        state.sort = key;
        state.descending = key !== 'service' && key !== 'message';
      }
      const reversedOnly = table.sort === key;
      table.setSort(state.sort, state.descending);
      if (!reversedOnly) runQuery();
    },
    onPin: (count) => {
      $('new-rows').hidden = count <= 0;
      $('new-rows').textContent = `${integer(count)} new event${count === 1 ? '' : 's'} ↑`;
    },
  });
  const timeline = new PS.Timeline($('timeline'), $('tooltip'), {
    onRange: (from, to) => setRange({ type: 'absolute', from, to }),
    onReset: () => setRange({ type: 'all' }),
    onAnomaly: (anomaly) => toggleAnomaly(anomaly),
  });
  const inspector = new PS.Inspector({
    element: $('drawer'),
    loadTrace: (traceId) => client.request('trace', { traceId }),
    onFilter: (text) => {
      setRange({ type: 'all' }, false);
      setQuery(text, false);
    },
    onSelect: (seq) => table.selectSeq(seq),
    onClose: () => $('table').focus({ preventScroll: true }),
    onResize: (width) => {
      prefs.drawerWidth = width;
      savePreferences();
    },
    notify,
  });

  // ================================================================ query execution

  let queryBusy = false;
  let queryAgain = false;

  /** Coalesces rapid changes: while one query runs, only the latest state is queued. */
  async function runQuery() {
    if (queryBusy) {
      queryAgain = true;
      return;
    }
    queryBusy = true;
    try {
      do {
        queryAgain = false;
        const { text, regex, range, sort } = state;
        if (validate()) continue; // re-checks queryAgain
        const result = await client.request('query', { text, regexMode: regex, range, sort });
        state.lastQuery = { ...result, live: state.live };
        $('t-query').textContent = result.ms.toFixed(1) + ' ms';
      } while (queryAgain);
      renderStatus();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      queryBusy = false;
    }
  }

  /** @returns the syntax error in the current query, or null */
  function validate() {
    let problem = null;
    try {
      parseQuery(state.text, { regexMode: state.regex });
    } catch (error) {
      problem = error;
    }
    $('query-box').classList.toggle('invalid', Boolean(problem));
    $('query').setAttribute('aria-invalid', String(Boolean(problem)));
    state.problem = problem;
    renderStatus();
    return problem;
  }

  function renderStatus() {
    const status = $('query-status');
    if (state.loading) return;
    if (state.problem) {
      const { message, pos = 0 } = state.problem;
      status.replaceChildren(h('span', { class: 'bad' }, `${message} (character ${pos + 1})`), ' Showing the previous results.');
      return;
    }
    if (!state.lastQuery) return;
    const matched = state.view.hi - state.view.lo;
    const { ms, scanned } = state.lastQuery;
    const parts = [`${integer(matched)} match${matched === 1 ? '' : 'es'}. ${ms.toFixed(1)} ms across ${integer(scanned)} records.`];
    const unknown = unknownFields();
    if (unknown.length) parts.push(h('span', { class: 'caution' }, ` No event has a field named “${unknown[0]}”.`));
    status.replaceChildren(...parts);
  }

  function unknownFields() {
    if (!state.stats || state.regex || !state.stats.extent) return [];
    const known = new Set(state.stats.attributes);
    return attributeFields(parseQuery(state.text)).filter((name) => !known.has(name) && !known.has(name.split('.')[0]));
  }

  function setQuery(text, regex = state.regex) {
    state.text = text;
    state.regex = regex;
    const input = $('query');
    if (input.value !== text) input.value = text;
    $('query-clear').hidden = !text;
    $('regex-toggle').setAttribute('aria-pressed', String(regex));
    runQuery();
  }

  function setRange(range, run = true) {
    state.range = range;
    const select = $('window');
    const custom = range.type === 'absolute';
    select.querySelector('[value=custom]').hidden = !custom;
    select.value = custom ? 'custom' : range.type === 'relative' ? String(range.ms) : 'all';
    const chip = $('range-chip');
    chip.hidden = !custom;
    if (custom) chip.textContent = `${clock(range.from)} – ${clock(range.to)} (${span(range.to - range.from)}) ✕`;
    renderAnomalies();
    if (run) {
      table.scrollToTop();
      runQuery();
    }
  }

  const isAnomalyActive = (a) => state.range.type === 'absolute' && state.range.from === a.from && state.range.to === a.to;
  function toggleAnomaly(anomaly) {
    setRange(isAnomalyActive(anomaly) ? { type: 'all' } : { type: 'absolute', from: anomaly.from, to: anomaly.to });
  }

  // ================================================================ rendering engine events

  const kpi = {};
  for (const [key, label, title] of [
    ['throughput', 'Throughput', 'Log events per second. Each event is one request or operation handled by a service'],
    ['errorRate', 'Error rate', 'Share of events with level ERROR or above, or status 5xx'],
    ['p50', 'P50 latency', 'Half of the events were faster than this'],
    ['p95', 'P95 latency', '95% of the events were faster than this'],
    ['p99', 'P99 latency', '99% of the events were faster than this'],
    ['anomalies', 'Anomalies', 'Latency spikes and error bursts found in the whole buffer'],
    ['buffer', 'Memory buffer', 'Ring buffer fill level and estimated memory. The oldest events are overwritten once it is full'],
  ]) {
    const value = h('b', {}, '–');
    kpi[key] = { value, tile: h('div', { class: 'kpi', title }, h('span', {}, label), value) };
    $('kpis').append(kpi[key].tile);
  }
  const meter = h('i', { style: 'transform:scaleX(0)' });
  kpi.buffer.tile.append(h('div', { class: 'meter' }, meter));

  const setKpi = (key, value, unit = '') => kpi[key].value.replaceChildren(value, unit ? h('small', {}, unit) : '');

  function renderStats(stats) {
    state.stats = stats;
    const { kpi: values } = stats;
    const splitUnit = (ms) => {
      const [value, unit = ''] = duration(ms).split(' ');
      return [value, unit];
    };
    setKpi('throughput', values ? (values.throughput < 1 ? String(Number(values.throughput.toPrecision(2))) : values.throughput < 100 ? values.throughput.toFixed(1) : integer(values.throughput)) : '–', 'req/s');
    setKpi('errorRate', values && values.matched ? percent(values.errorRate) : '–');
    kpi.errorRate.tile.classList.toggle('bad', Boolean(values) && values.errorRate >= 0.05);
    for (const key of ['p50', 'p95', 'p99']) setKpi(key, ...(values ? splitUnit(values[key]) : ['–']));
    setKpi('anomalies', String(stats.anomalies.length));
    timeline.setData(stats.timeline, stats.anomalies);
    if (stats.extent) {
      const showDate = clock(stats.extent[0], { date: true }).slice(0, 10) !== clock(stats.extent[1], { date: true }).slice(0, 10);
      if (table.showDate !== showDate) {
        table.showDate = showDate;
        table.setColumns(prefs.hidden);
        table.schedule();
      }
    }
    renderLegend(stats.timeline);
    renderAnomalies();
    renderStatus();
  }

  const legendCounts = LEVELS.map(() => document.createTextNode('0'));
  $('legend').append(
    ...LEVELS.map((name, level) => h('span', {}, h('i', { class: 'swatch l' + level }), name, h('span', { class: 'muted' }, legendCounts[level]))).reverse(),
    h('span', {}, h('i', { class: 'swatch line' }), 'p95 latency'),
    h('span', { class: 'muted' }, 'Drag to zoom, double-click to reset'),
  );
  function renderLegend(data) {
    const totals = LEVELS.map(() => 0);
    if (data) data.levels.forEach((n, i) => { totals[i % LEVELS.length] += n; });
    totals.forEach((n, level) => { legendCounts[level].data = compact(n); });
  }

  const unbroken = (text) => text.replace(/ /g, '\u00a0'); // wrap between facts, not inside them
  let anomalyKey = '';
  function renderAnomalies() {
    const anomalies = state.stats ? state.stats.anomalies.slice().sort((a, b) => b.from - a.from) : [];
    // Rebuilding only on change keeps focus and hover stable while live stats stream in.
    const key = JSON.stringify([anomalies, state.range, Boolean(state.stats && state.stats.extent)]);
    if (key === anomalyKey) return;
    anomalyKey = key;
    const focused = document.activeElement && document.activeElement.dataset.anomaly;
    $('anomaly-count').textContent = anomalies.length || '';
    if (!anomalies.length) {
      $('anomaly-list').replaceChildren(h('li', {}, h('p', {}, state.stats && state.stats.extent
        ? 'None found. Latency and error rates stay close to their rolling baseline.' : 'No data yet.')));
      return;
    }
    $('anomaly-list').replaceChildren(...anomalies.map((a) => {
      const latency = a.kind === 'latency';
      const value = latency ? duration : percent;
      return h('li', {}, h('button', {
        type: 'button', class: 'anomaly', 'aria-pressed': String(isAnomalyActive(a)), 'data-anomaly': a.id,
        title: 'Show only this time window', onclick: () => toggleAnomaly(a),
      },
        h('span', { class: 'mark ' + a.kind, 'aria-hidden': 'true' }, latency ? '▲' : '◆'),
        h('span', { class: 'what' }, latency ? 'Latency spike' : 'Error burst', a.service ? `, ${a.service}` : ''),
        h('span', { class: 'when' }, clock(a.from)),
        h('span', { class: 'detail' }, [latency ? 'p95 ' + value(a.peak) : value(a.peak), 'normally ' + value(a.baseline), span(a.to - a.from), 'z ' + a.z.toFixed(1)].map(unbroken).join(', '))));
    }));
    if (focused) {
      const again = $('anomaly-list').querySelector(`[data-anomaly="${focused}"]`);
      if (again) again.focus();
    }
  }

  function renderUpdate(message) {
    state.view = message;
    table.update(message);
    setKpi('buffer', integer(message.size), `of ${compact(message.capacity)}, about ${megabytes(message.bytes)}`);
    meter.style.transform = `scaleX(${message.size / message.capacity})`;
    if (state.live) renderStatus();
  }

  function renderEmptyState() {
    const hasData = state.view.size > 0;
    table.setEmptyMessage(...(state.loading ? ['Loading…'] : hasData
      ? [h('p', {}, 'No events match this query and time range.'), h('button', { type: 'button', class: 'btn', onclick: () => {
        setRange({ type: 'all' }, false);
        setQuery('', false);
      } }, 'Clear filters')]
      : [h('p', {}, 'The buffer is empty. Generate a dataset, go live, or drop a log file here.')]));
  }

  function setLoading(loading) {
    state.loading = loading;
    $('progress').hidden = !loading;
    $('cancel').hidden = !loading;
    renderEmptyState();
    if (!loading) renderStatus();
  }

  client
    .on('update', (message) => {
      renderUpdate(message);
      renderEmptyState();
    })
    .on('stats', renderStats)
    .on('progress', ({ label, done, records }) => {
      if (!state.loading) return;
      const percentDone = Math.min(100, Math.round(done * 100));
      $('progress').firstElementChild.style.transform = `scaleX(${done})`;
      $('progress').setAttribute('aria-valuenow', String(percentDone));
      $('query-status').textContent = `${label} ${percentDone}%, ${integer(records)} records`;
    })
    .on('live', ({ on }) => {
      state.live = on;
      $('live').setAttribute('aria-pressed', String(on));
      $('live').lastElementChild.textContent = on ? 'Pause' : 'Go live';
      $('inject').hidden = !on;
    })
    .on('anomaly', ({ anomaly }) => {
      notify(`${anomaly.kind === 'latency' ? '▲ Latency spike' : '◆ Error burst'} detected${anomaly.service ? ' in ' + anomaly.service : ''}`);
    })
    .on('failover', guard(async ({ reason }) => {
      $('t-engine').textContent = client.mode;
      setLoading(false);
      state.live = false;
      $('live').setAttribute('aria-pressed', 'false');
      $('live').lastElementChild.textContent = 'Go live';
      $('inject').hidden = true;
      inspector.close();
      table.view.version = -1;
      notify(`The worker stopped (${reason}). Its data is lost; continuing on the main thread.`, 'error');
      await configure();
      await runQuery();
    }));

  // ================================================================ data actions

  const configure = () => client.request('configure', { capacity: prefs.capacity, rate: prefs.rate, detector: detectorOptions() });

  async function load(type, payload) {
    inspector.close();
    table.clearSelection();
    setLoading(true);
    try {
      return await client.request(type, payload);
    } finally {
      setLoading(false);
    }
  }

  const generate = guard(async (count) => {
    setRange({ type: 'all' }, false);
    setQuery('', false);
    const result = await load('generate', { count });
    if (result.cancelled) return;
    if (result.retained < count) notify(`Generated ${integer(count)} events. The buffer keeps the newest ${integer(result.retained)}.`);
    await runQuery();
  });

  async function importData(payload) {
    const result = await load('import', payload);
    if (payload.mode !== 'append') {
      setRange({ type: 'all' }, false);
      setQuery('', false);
    }
    await runQuery();
    const notes = [`${result.cancelled ? 'Stopped after' : 'Loaded'} ${integer(result.records)} ${result.format.toUpperCase()} record${result.records === 1 ? '' : 's'}.`];
    if (result.retained < result.records) notes.push(`The buffer keeps the newest ${integer(result.retained)}.`);
    if (result.errors) notes.push(`Skipped ${integer(result.errors)} unreadable (first: ${result.firstError}).`);
    notify(notes.join(' '), result.errors ? 'error' : '');
    return result;
  }
  const importFile = guard((file) => importData({ file, name: file.name, mode: 'replace' }));

  const toggleLive = guard(async () => {
    if (state.loading) return;
    const starting = !state.live;
    const { extent } = state.stats || {};
    if (starting && state.range.type === 'absolute') setRange({ type: 'all' });
    // Old imported data next to live traffic would squeeze the live part into a single bar.
    if (starting && extent && Date.now() - extent[1] > 3600000) {
      setRange({ type: 'relative', ms: 300000 });
      notify('Showing the last 5 minutes. Your older data is still in the buffer under “All time”.');
    }
    await client.request('live', { on: starting });
  });

  const exportRows = guard(async (format) => {
    if (state.view.hi === state.view.lo) throw new Error('No events match the current filter, so there is nothing to export');
    const { blob, records } = await client.request('export', { format, descending: state.descending });
    await download(blob, `pulsestream-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.${format}`);
    notify(`Exported ${integer(records)} events as ${format.toUpperCase()}`);
  });

  // ================================================================ autocomplete

  const EXAMPLES = [
    ['level:ERROR service:payment-api latency>250', 'Slow payment failures'],
    ['status>=500 AND "timeout"', 'Timeouts returned as 5xx'],
    ['service:postgres-db latency>100', 'Slow database queries'],
    ['message:/deadlock|connection slots/i', 'Database contention'],
    ['level>=WARN -service:api-gateway', 'Problems below the gateway'],
  ];
  const FIELD_HINTS = {
    level: 'DEBUG to FATAL', service: 'service name', status: '503 or 5xx', latency: '>250, >1.5s', message: 'text or /regex/', trace: 'trace ID', ts: 'ISO time',
  };
  const completion = { items: [], index: -1 };

  function completionsAt(text, caret) {
    if (!text.trim()) {
      return prefs.saved.map((q) => ({ label: q.text, hint: 'saved', full: q.text, regex: q.regex }))
        .concat(EXAMPLES.map(([full, hint]) => ({ label: full, hint, full, regex: false }))).slice(0, 10);
    }
    if (state.regex) return [];
    const word = /[^\s()]*$/.exec(text.slice(0, caret))[0];
    if (!word || /^["'/]/.test(word)) return [];
    const make = (label, hint, insert, from) => ({ label, hint, insert, from: caret - from });
    const value = /^[-!]?([A-Za-z_@][\w.@-]*)(:|>=|<=|!=|=|>|<)(.*)$/.exec(word);
    if (value) {
      const [, field, , partial] = value;
      const pools = {
        level: LEVELS, service: state.stats ? state.stats.services : [], status: ['2xx', '4xx', '5xx', '401', '404', '500', '502', '503'],
      };
      return (pools[field.toLowerCase()] || [])
        .filter((v) => v.toLowerCase().startsWith(partial.toLowerCase()) && v !== partial)
        .map((v) => make(v, field, (/[\s()"]/.test(v) ? JSON.stringify(v) : v) + ' ', partial.length)).slice(0, 10);
    }
    const partial = word.replace(/^[-!]/, '');
    if (!partial) return [];
    const attributes = state.stats ? state.stats.attributes : [];
    const fields = Object.entries(FIELD_HINTS).concat(attributes.filter((name) => /^[A-Za-z_@][\w.@-]*$/.test(name)).map((name) => [name, 'attribute']));
    return fields.filter(([name]) => name.toLowerCase().startsWith(partial.toLowerCase()))
      .map(([name, hint]) => make(name, hint, name + ':', partial.length)).slice(0, 10);
  }

  function renderSuggestions() {
    const list = $('suggestions');
    const input = $('query');
    completion.items = document.activeElement === input ? completionsAt(input.value, input.selectionStart) : [];
    completion.index = -1;
    list.hidden = !completion.items.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    input.removeAttribute('aria-activedescendant');
    list.replaceChildren(...completion.items.map((item, i) => h('li', {
      role: 'option', id: 'suggestion-' + i, 'aria-selected': 'false',
      onpointerdown: (event) => {
        event.preventDefault(); // keep focus in the input
        accept(i);
      },
    }, h('span', {}, item.label), h('span', {}, item.hint))));
  }
  function hideSuggestions() {
    $('suggestions').hidden = true;
    completion.items = [];
    $('query').setAttribute('aria-expanded', 'false');
    $('query').removeAttribute('aria-activedescendant');
  }
  function moveSuggestion(step) {
    const n = completion.items.length;
    completion.index = (completion.index + step + n + (completion.index < 0 && step < 0 ? 1 : 0)) % n;
    [...$('suggestions').children].forEach((node, i) => node.setAttribute('aria-selected', String(i === completion.index)));
    $('suggestions').children[completion.index].scrollIntoView({ block: 'nearest' });
    $('query').setAttribute('aria-activedescendant', 'suggestion-' + completion.index);
  }
  function accept(index) {
    const item = completion.items[index];
    const input = $('query');
    if (item.full !== undefined) {
      setQuery(item.full, item.regex);
      hideSuggestions();
      return;
    }
    input.setRangeText(item.insert, item.from, input.selectionStart, 'end');
    setQuery(input.value);
    renderSuggestions();
  }

  // ================================================================ event wiring

  let typing = 0;
  $('query').addEventListener('input', () => {
    state.text = $('query').value;
    $('query-clear').hidden = !state.text;
    validate();
    renderSuggestions();
    clearTimeout(typing);
    typing = setTimeout(runQuery, 90);
  });
  $('query').addEventListener('focus', renderSuggestions);
  $('query').addEventListener('blur', hideSuggestions);
  $('query').addEventListener('keydown', (event) => {
    const open = completion.items.length > 0;
    if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      moveSuggestion(event.key === 'ArrowDown' ? 1 : -1);
    } else if (open && event.key === 'Tab' && !event.shiftKey && $('query').value) {
      event.preventDefault();
      accept(Math.max(0, completion.index));
    } else if (event.key === 'Enter') {
      if (open && completion.index >= 0) accept(completion.index);
      else {
        clearTimeout(typing);
        hideSuggestions();
        runQuery();
      }
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      if (open) hideSuggestions();
      else $('table').focus({ preventScroll: true });
    }
  });
  $('query-clear').addEventListener('click', () => {
    setQuery('');
    $('query').focus();
  });
  $('regex-toggle').addEventListener('click', () => setQuery(state.text, !state.regex));
  $('window').addEventListener('change', (event) => {
    if (event.target.value === 'custom') return;
    setRange(event.target.value === 'all' ? { type: 'all' } : { type: 'relative', ms: Number(event.target.value) });
  });
  $('range-chip').addEventListener('click', () => setRange({ type: 'all' }));
  $('new-rows').addEventListener('click', () => table.followNewest());
  $('live').addEventListener('click', toggleLive);
  $('inject').addEventListener('click', guard(async () => {
    const { service, seconds } = await client.request('inject', {});
    notify(`Degrading ${service} for ${seconds} seconds. The detector needs about 20 seconds of live baseline first.`);
  }));
  $('generate').addEventListener('click', () => generate(100000));
  $('cancel').addEventListener('click', guard(() => client.request('cancel')));
  $('upload').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (file) importFile(file);
  });

  // menus: native popovers, positioned under the button that opened them
  for (const trigger of document.querySelectorAll('[popovertarget]')) {
    const menu = $(trigger.getAttribute('popovertarget'));
    menu.addEventListener('toggle', (event) => {
      if (event.newState !== 'open') return;
      const box = trigger.getBoundingClientRect();
      menu.style.top = box.bottom + 5 + 'px';
      menu.style.left = Math.max(8, Math.min(box.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    });
  }
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-generate], [data-export]');
    if (!button) return;
    button.closest('[popover]').hidePopover();
    if (button.dataset.generate) generate(Number(button.dataset.generate));
    else exportRows(button.dataset.export);
  });

  // saved queries
  function renderSaved() {
    const entry = (text, regex, hint, onRemove) => h('div', { class: 'saved' },
      h('button', { type: 'button', title: hint || text, onclick: () => {
        $('saved-menu').hidePopover();
        setQuery(text, regex);
      } }, regex ? '.* ' + text : text),
      onRemove && h('button', { type: 'button', class: 'btn icon', 'aria-label': 'Delete saved query ' + text, onclick: onRemove }, '✕'));
    $('saved-list').replaceChildren(
      ...(prefs.saved.length ? [h('h3', {}, 'Saved')] : []),
      ...prefs.saved.map((q, i) => entry(q.text, q.regex, '', () => {
        prefs.saved.splice(i, 1);
        savePreferences();
        renderSaved();
      })),
      h('h3', {}, 'Examples'),
      ...EXAMPLES.map(([text, hint]) => entry(text, false, hint)),
    );
  }
  $('save-query').addEventListener('click', () => {
    const { text, regex } = state;
    if (!text.trim() || state.problem) notify(text.trim() ? 'Fix the query before saving it' : 'Type a query first', 'error');
    else if (prefs.saved.some((q) => q.text === text && q.regex === regex)) notify('This query is already saved');
    else {
      prefs.saved.unshift({ text, regex });
      prefs.saved.length = Math.min(prefs.saved.length, 50);
      savePreferences();
      renderSaved();
      notify('Query saved');
    }
  });

  // theme and settings
  function applyTheme() {
    document.documentElement.dataset.theme = prefs.theme;
    timeline.refreshTheme();
  }
  $('theme').addEventListener('click', () => {
    prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark';
    savePreferences();
    applyTheme();
  });
  const bindSetting = (id, key, apply) => {
    const select = $(id);
    select.value = String(prefs[key]);
    select.addEventListener('change', guard(async () => {
      prefs[key] = typeof DEFAULTS[key] === 'number' ? Number(select.value) : select.value;
      savePreferences();
      await apply();
    }));
  };
  bindSetting('set-capacity', 'capacity', configure);
  bindSetting('set-rate', 'rate', configure);
  bindSetting('set-method', 'method', configure);
  bindSetting('set-sensitivity', 'sensitivity', configure);
  bindSetting('set-density', 'density', () => table.setDensity(prefs.density));
  for (const { key, label, required } of COLUMNS) {
    const box = h('input', { type: 'checkbox', disabled: required });
    box.checked = !prefs.hidden[key];
    box.addEventListener('change', () => {
      if (box.checked) delete prefs.hidden[key];
      else prefs.hidden[key] = true;
      savePreferences();
      table.setColumns(prefs.hidden);
    });
    $('set-columns').append(h('label', {}, box, label));
  }
  $('clear-data').addEventListener('click', guard(async () => {
    $('settings-menu').hidePopover();
    inspector.close();
    await client.request('clear');
    notify('Buffer cleared');
  }));

  // paste dialog
  const PREVIEW_CHARS = 200000;
  let pasteTimer = 0;
  function inspectPaste() {
    const text = $('paste-text').value;
    let message = 'Nothing pasted yet.';
    let records = 0;
    if (text.trim()) {
      const sample = text.slice(0, PREVIEW_CHARS);
      const partial = sample.length < text.length;
      const format = detectFormat(sample);
      let first = null;
      const parser = createParser(format, (event) => { first = first || event; }, 'pasted');
      try {
        parser.push(sample);
        if (!partial) parser.end();
      } catch (error) {
        parser.stats.errors++;
        parser.stats.firstError = parser.stats.firstError || error.message;
      }
      ({ records } = parser.stats);
      const { errors, firstError } = parser.stats;
      message = `${format.toUpperCase()}: ${partial ? 'more than ' : ''}${integer(records)} record${records === 1 ? '' : 's'}`;
      if (errors) message += `, ${integer(errors)} unreadable (${firstError})`;
      if (first) message += `. First: ${LEVELS[first.level]} ${first.service}, “${first.message.slice(0, 80)}”`;
    }
    $('paste-status').textContent = message;
    $('paste-append').disabled = $('paste-replace').disabled = !records;
  }
  $('paste-text').addEventListener('input', () => {
    clearTimeout(pasteTimer);
    pasteTimer = setTimeout(inspectPaste, 120);
  });
  $('paste').addEventListener('click', () => {
    $('paste-dialog').showModal();
    $('paste-text').focus();
  });
  const submitPaste = (mode) => guard(async () => {
    const text = $('paste-text').value;
    $('paste-dialog').close();
    const result = await importData({ text, mode });
    $('paste-text').value = '';
    inspectPaste();
    if (result.records !== 1) return;
    await table.selectSeq(result.newestSeq);
    const row = await table.move(0);
    if (row) inspector.open(row);
  });
  $('paste-append').addEventListener('click', submitPaste('append'));
  $('paste-replace').addEventListener('click', submitPaste('replace'));

  // drag and drop anywhere
  let dragDepth = 0;
  const hasFiles = (event) => event.dataTransfer && [...event.dataTransfer.types].includes('Files');
  const endFileDrag = () => {
    dragDepth = 0;
    $('drop-overlay').hidden = true;
  };
  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    dragDepth++;
    $('drop-overlay').hidden = false;
  });
  window.addEventListener('dragleave', (event) => {
    if (hasFiles(event) && --dragDepth <= 0) endFileDrag();
  });
  window.addEventListener('dragover', (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    endFileDrag();
    const { files } = event.dataTransfer;
    if (files.length > 1) notify(`Loading ${files[0].name}. Drop one file at a time.`);
    if (files.length) importFile(files[0]);
  });

  // keyboard
  $('help').addEventListener('click', () => $('help-dialog').showModal());
  const moveSelection = guard(async (delta) => {
    const row = await table.move(delta);
    if (row && inspector.isOpen) inspector.open(row);
  });
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
    const { target } = event;
    if (target.matches('input, select, textarea')) return;
    const inTable = target === $('table') || target === document.body;
    const actions = {
      '/': () => { $('query').focus(); $('query').select(); },
      '?': () => $('help-dialog').showModal(),
      j: () => moveSelection(1),
      k: () => moveSelection(-1),
      g: () => table.scrollToTop(),
      G: () => table.scrollToEnd(),
      l: toggleLive,
      Escape: () => {
        if (document.querySelector('[popover]:popover-open')) return;
        if (inspector.isOpen) inspector.close();
        else if (state.range.type !== 'all') setRange({ type: 'all' });
      },
    };
    if (inTable) {
      actions.ArrowDown = actions.j;
      actions.ArrowUp = actions.k;
      actions.Enter = () => {
        const row = table.selectedRow;
        if (row) inspector.open(row);
      };
    }
    const action = Object.prototype.hasOwnProperty.call(actions, event.key) && actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  });

  // ================================================================ performance badge

  function startTelemetry() {
    let frames = 0;
    let since = performance.now();
    const loop = (time) => {
      frames++;
      if (time - since >= 500) {
        $('t-fps').textContent = String(Math.round((frames * 1000) / (time - since)));
        $('t-dom').textContent = `${table.renderedRows} / ${integer(state.view.hi - state.view.lo)} rows`;
        frames = 0;
        since = time;
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    document.addEventListener('visibilitychange', () => {
      frames = 0;
      since = performance.now();
    });
  }

  // ================================================================ start

  async function start() {
    applyTheme();
    table.setColumns(prefs.hidden);
    table.setDensity(prefs.density);
    table.setSort('ts', true);
    inspector.setWidth(prefs.drawerWidth);
    renderSaved();
    renderEmptyState();
    startTelemetry();
    const params = new URLSearchParams(location.search);
    await client.start({ allowWorker: params.get('worker') !== 'off' });
    $('t-engine').textContent = client.mode;
    await configure();
    await generate(100000);
  }
  guard(start)();
})(globalThis.PulseStream);
