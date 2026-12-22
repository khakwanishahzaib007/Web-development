# PulseStream

A log, trace and telemetry explorer that runs entirely in the browser. It searches 100,000 events in milliseconds, streams live traffic through a fixed-size buffer, finds latency spikes and error bursts, and rebuilds distributed traces.

Vanilla JavaScript, HTML and CSS. No dependencies and no build step.

![PulseStream showing live traffic during a payment-api incident](docs/screenshot.png)

## Run it

Open `index.html` in a current browser. It is tested in Chromium and uses only standard web APIs, so Firefox and Safari should work too. It runs from `file://` and from any static host. It starts with 100,000 simulated events.

Things to try:

1. Click an anomaly to isolate its time window, then click a failed row to see its trace.
2. Search `level:ERROR service:payment-api latency>250`.
3. Press **Go live**, wait about 20 seconds, then press **Inject incident**.
4. Drop a JSON, NDJSON, CSV or plain text log on the page. Nothing is uploaded.

Add `?worker=off` to the address to run the engine on the main thread.

## Architecture

```
 Synthetic traffic ─┐            ┌──────────────── ENGINE (Web Worker, or main-thread fallback) ───────────────┐
 File chunks ───────┼─ parsers ─►│  RING BUFFER (columnar typed arrays, fixed capacity, O(1) overwrite-evict)  │
 Pasted payload ────┘            │      │ new rows          │ scan               │ closed time buckets          │
                                 │      ▼                   ▼                    ▼                              │
                                 │  incremental view ◄── query lexer→AST→     Z-score + IQR                     │
                                 │  (matching row ids)   compiled predicate   anomaly detector                  │
                                 └──────┬──────────── row windows, histogram, KPIs, anomalies ──────────────────┘
                                        ▼ postMessage (only visible rows cross the thread boundary)
        UI thread:  virtual table (recycled nodes) · canvas timeline · KPI strip · trace/payload drawer
```

| File | Responsibility |
|---|---|
| `js/core/runtime.js` | Module resolver, and the Blob source that boots the worker |
| `js/core/ring-buffer.js` | Columnar ring buffer with dictionary-encoded services |
| `js/core/query.js` | Lexer, parser, query compiler and regex safety check |
| `js/core/stats.js` | Quickselect percentiles, time bucketing, min-heap |
| `js/core/anomaly.js` | Rolling Z-score and IQR detector |
| `js/core/trace.js` | Span tree, self time and bottleneck |
| `js/core/parsers.js` | Chunked JSON, NDJSON, CSV and text parsers; exporters |
| `js/core/generator.js` | Synthetic service traffic with injected incidents |
| `js/core/engine.js` | Owns the data and answers messages |
| `js/ui/*` | Engine client, virtual table, timeline, inspector, app shell |

### Design decisions

- **The worker owns the data.** The UI asks for the rows it is about to show, so the main-thread heap stays near 10 MB whatever the buffer size.
- **One engine, two hosts.** Core modules are plain factory functions. The page turns their source into a Blob worker; if workers are blocked, it runs the same functions directly. This is also why the files are classic scripts: browsers refuse ES modules on `file://`.
- **Row ids are sequence numbers.** A row lives in slot `seq % capacity`, so eviction never rewrites an index.
- **Reading position is stable during live traffic.** Rows that arrive after you scroll away are held behind a "new events" button.

### Complexity

n = buffered rows, m = matching rows, v = visible rows.

| Operation | Time | Notes |
|---|---|---|
| Ingest and evict | O(1) per event | Overwrites one slot |
| Query | O(n · cost(q)) | Cheapest AND clause runs first; time bounds are found in O(log n) |
| Keeping a query live | O(new rows), amortised | The filter never re-runs on old rows |
| Sort by a column | O(m log m) | Reversing is O(1); time order needs no sort |
| Percentiles | O(m) expected | Quickselect |
| Anomaly check per bucket | O(b + W) | b = events in the bucket, W = 30 baseline buckets |
| Scroll frame | O(v) | Independent of n |
| Memory | O(capacity) | About 27 MB at 100,000 simulated events |

## Measured performance

Taken in a 4-core Linux container with headless Chromium and Node 22. Your numbers will differ; reproduce the engine figures with `node --expose-gc tests/bench.js`.

| Measurement | Result |
|---|---|
| Scrolling 100,000 rows | 60 FPS with 31 row elements in the page |
| Scrolling while ingesting about 5,000 events/s | 60 FPS |
| `level:ERROR service:payment-api latency>250` | 1.9 ms over 100,000 rows, 4.1 ms over 250,000 |
| Free-text search `timeout` | 5.2 ms over 100,000 rows, 12.8 ms over 250,000 |
| Generating 100,000 events | 0.3 s |
| Heap after 20 more buffer-fulls | 96 MB, from 94 MB when first full (benchmark data included) |

Detector results on simulated data, where the injected incidents are known: 60 of 60 found across 15 generated datasets, with no false alarms. In live-rate replays it found all 48 at 200 and 1,000 events/s, and 22 of 24 at 50 events/s. Real traffic is messier than this simulator, so expect to adjust the sensitivity.

## Query language

| Example | Meaning |
|---|---|
| `level:ERROR service:payment-api` | Adjacent terms must all match |
| `status>=500 AND "timeout"` | `AND`, `OR`, `NOT` and parentheses |
| `level>=WARN -service:api-gateway` | Levels are ordered; `-` excludes |
| `status:5xx latency>1.5s` | Status classes; units `us`, `ms`, `s`, `m` |
| `service:(auth* OR payment-api)` | Value groups and wildcards |
| `/dead.*lock/i`, `message:/^GET/` | Regular expressions |
| `path:/v1/orders* http.host:example.com` | Any payload attribute, including nested ones |

`AND`, `OR` and `NOT` must be upper case. The `.*` button treats the whole query as one regular expression.

## Accepted files

Common field names are recognised automatically, for example `timestamp`, `time` or `@timestamp`; `level` or `severity`; `latency_ms` or `duration`; `traceId` or `trace_id`. Everything else becomes a searchable attribute. Unreadable records are skipped and counted.

## Known limits

- If the worker crashes, the buffer is lost and the engine restarts on the main thread.
- The regex check rejects nested quantifiers such as `(a+)+`, but cannot recognise every slow pattern.
- Opening a trace scans the buffer: O(n), about a millisecond per 100,000 rows. An index would be faster but would cost memory on every event.
- Traces lose spans once they are evicted. Remaining spans are marked "detached".

## Tests

```bash
node --test tests/core.test.js
```
