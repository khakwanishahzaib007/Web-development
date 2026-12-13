# CSV & JSON Data Explorer

A browser-only dashboard for exploring tabular data. Drop in a `.csv` or `.json` file (or load a built-in sample) and get detected column types, summary KPIs, an interactive chart builder and a searchable, sortable, paginated table. Nothing is uploaded to a server.

Built with **React 18 · TypeScript · Tailwind CSS · Recharts · PapaParse**. The whole app lives in a single file, [`src/App.tsx`](src/App.tsx), and builds to a single self-contained `dist/index.html`.

## Features

- **Upload & demo mode**: drag-and-drop (onto the drop zone or anywhere on the page) or browse for `.csv` / `.json`. Three seeded sample datasets: *E-Commerce Sales*, *SaaS Metrics* and *Website Traffic*.
- **Schema detection**: each column is typed as number, date, boolean or text. Numbers may include thousands separators, currency symbols, `%` and `(123)` accounting negatives. Zero-padded IDs such as ZIP codes stay text. `''`, `NA`, `N/A`, `null`, `NaN`, `none` and `-` count as missing.
- **Summary KPIs**: total rows, total columns (by type), missing values (count, % of cells, columns affected), and a total / average / range card for each numeric column.
- **Chart builder**: bar, line, area or pie chart; any column on X; a numeric column (or row count) on Y; sum / average / min / max / count aggregation; date grouping by month, quarter or year. Hover tooltips, compact axis labels, and **PNG (2×) / SVG export**. Text categories show the top 25 by value. Pie charts fold anything past 7 slices into "Other" and need Sum or Count.
- **Data table**: global search across all columns, click a header to sort ascending, descending or unsorted (missing values always sort last), 10/25/50 rows per page, and **export the filtered and sorted rows to CSV**.
- **Polish**: light/dark toggle (remembered; defaults to the OS setting), responsive from 360px up, and clear error states for malformed files: invalid JSON, a JSON shape that isn't an array of objects, unclosed CSV quotes, ragged rows, empty files, binary files (for example a renamed `.xlsx`) and files over 50 MB.

### Accepted JSON shapes

```json
[{ "name": "A", "value": 1 }, { "name": "B", "value": 2 }]
```

Also accepted: an object wrapping one array of records (`{ "data": [ … ] }`) and JSON Lines (one object per line). Nested objects are shown as JSON text.

## Getting started

Requires Node.js 18 or newer.

```bash
npm install
```

```bash
npm run dev
```

Then open the URL Vite prints (usually http://localhost:5173).

### Other scripts

| Command | What it does |
| --- | --- |
| `npm run build` | Type-checks, then bundles everything into one file, `dist/index.html` |
| `npm run preview` | Serves the production build locally |
| `npm run typecheck` | Runs TypeScript only |

The built `dist/index.html` has no external dependencies apart from the Geist web font, which falls back to the system font. You can open it straight from disk or host it anywhere static.

## Project layout

```
index.html          HTML shell; applies the saved theme before first paint
src/App.tsx         The entire app: parsing, type inference, aggregation, export, sample data, all components
src/index.css       Tailwind layers and light/dark colour tokens
tailwind.config.js  Maps the colour tokens to Tailwind classes
vite.config.ts      React + vite-plugin-singlefile (inlines JS and CSS into index.html)
```

`src/App.tsx` is organised in numbered sections: types → parsing & inference → aggregation → formatting & export → sample data → theme → UI primitives → feature components → app.

## Notes

- **Downloads inside Claude:** when the page runs as a Claude artifact, exports go through the artifact `downloads` capability, which asks the viewer to confirm each file. Opened anywhere else, the files download normally.
- Dates are compared by their wall-clock value. Time-zone offsets in ISO timestamps are ignored, so grouping never moves a row into a different day.
- Chart colours use a colour-blind-checked categorical palette, with separate light and dark steps.
