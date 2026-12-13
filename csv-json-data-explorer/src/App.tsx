/**
 * CSV & JSON Data Explorer — the whole app in one file.
 *
 * Sections (in order):
 *   1. Types
 *   2. Parsing & type inference (CSV via PapaParse, JSON / JSON Lines)
 *   3. Aggregation for charts
 *   4. Formatting, export & download helpers
 *   5. Sample datasets (seeded, deterministic)
 *   6. Theme
 *   7. UI primitives & icons
 *   8. Feature components (upload, KPIs, schema, chart builder, table)
 *   9. App + mount
 */
import {
  StrictMode, useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState,
  type ButtonHTMLAttributes, type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import Papa from 'papaparse';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import './index.css';

/* ======================================================================== */
/* 1. Types                                                                 */
/* ======================================================================== */

type ColType = 'number' | 'date' | 'boolean' | 'string';
type CellValue = string | number | boolean | null;
type Row = Record<string, CellValue>;

interface Column {
  name: string;
  type: ColType;
  missing: number;
  unique: number;
  sum?: number;
  mean?: number;
  min?: number;
  max?: number;
  /** For date columns: earliest / latest original strings. */
  first?: string;
  last?: string;
}

type ChartType = 'bar' | 'line' | 'area' | 'pie';
type Agg = 'sum' | 'avg' | 'min' | 'max' | 'count';
type Grain = 'raw' | 'month' | 'quarter' | 'year';
const COUNT = '__count__';

interface ChartConfig { type: ChartType; x: string; y: string; agg: Agg; grain: Grain }

interface Dataset {
  id: number;
  name: string;
  fileBase: string;
  isSample: boolean;
  rows: Row[];
  columns: Column[];
  warnings: string[];
  chart?: Partial<ChartConfig>;
}

class DataError extends Error {
  constructor(public title: string, message: string, public hint?: string) { super(message); }
}

/* ======================================================================== */
/* 2. Parsing & type inference                                              */
/* ======================================================================== */

const MAX_BYTES = 50 * 1024 * 1024;
const MISSING_TOKENS = new Set(['', 'na', 'n/a', 'null', 'nan', 'none', 'undefined', '-']);

function isMissing(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === 'number') return Number.isNaN(v);
  if (typeof v === 'string') return MISSING_TOKENS.has(v.trim().toLowerCase());
  return false;
}

/** Accepts 1,234.5 · $12 · -3e4 · 45% · (120) accounting negatives. Rejects zero-padded ids like 02134. */
function parseNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.+\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
  s = s.replace(/^([-+]?)\s*[$€£¥]\s*/, '$1');
  if (s.endsWith('%')) s = s.slice(0, -1).trim();
  if (!/\d/.test(s) || !/^[-+]?(\d{1,3}(,\d{3})+|\d*)(\.\d+)?(e[-+]?\d+)?$/i.test(s)) return null;
  if (/^[-+]?0\d/.test(s)) return null;
  const n = Number(s.replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

function parseBool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (s === 'true' || s === 'yes') return true;
  if (s === 'false' || s === 'no') return false;
  return null;
}

const RE_ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const RE_YM = /^(\d{4})-(\d{1,2})$/;
const RE_SLASH = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/;
const RE_NAMED = /^(?:[A-Za-z]{3,9},?\s+)?(?:[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\.?,?\s+\d{4})$/;
const dateCache = new Map<string, number | null>();

/** Parses a date-like string to a UTC timestamp of its wall-clock date/time (time zones are ignored). */
function parseDate(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  const hit = dateCache.get(s);
  if (hit !== undefined) return hit;
  let ts: number | null = null;
  const valid = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1000 && y <= 9999;
  let m: RegExpMatchArray | null;
  if ((m = s.match(RE_ISO))) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    if (valid(y, mo, d)) ts = Date.UTC(y, mo - 1, d, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  } else if ((m = s.match(RE_YM))) {
    if (valid(+m[1], +m[2], 1)) ts = Date.UTC(+m[1], +m[2] - 1, 1);
  } else if ((m = s.match(RE_SLASH))) {
    let [a, b] = [+m[1], +m[2]];
    if (a > 12 && b <= 12) [a, b] = [b, a]; // day-first when unambiguous
    if (valid(+m[3], a, b)) ts = Date.UTC(+m[3], a - 1, b);
  } else if (RE_NAMED.test(s)) {
    const d = new Date(s.replace(/(\d)(st|nd|rd|th)/, '$1'));
    if (!Number.isNaN(d.getTime())) ts = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  }
  if (dateCache.size > 200_000) dateCache.clear();
  dateCache.set(s, ts);
  return ts;
}

function inferType(values: unknown[]): ColType {
  if (values.length === 0) return 'string';
  if (values.every((v) => parseBool(v) !== null)) return 'boolean';
  if (values.every((v) => parseNumber(v) !== null)) return 'number';
  if (values.every((v) => parseDate(v) !== null)) return 'date';
  return 'string';
}

function coerce(v: unknown, type: ColType): CellValue {
  if (isMissing(v)) return null;
  switch (type) {
    case 'number': return parseNumber(v);
    case 'boolean': return parseBool(v);
    case 'date': return String(v).trim();
    default: return typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}

let datasetSeq = 0;

function buildDataset(
  name: string, records: Record<string, unknown>[], headers: string[], warnings: string[],
  opts: { isSample?: boolean; fileBase?: string; chart?: Partial<ChartConfig> } = {},
): Dataset {
  const columns: Column[] = headers.map((h) => {
    const present = records.map((r) => r[h]).filter((v) => !isMissing(v));
    return { name: h, type: inferType(present), missing: records.length - present.length, unique: 0 };
  });
  const rows: Row[] = records.map((r) => {
    const out: Row = {};
    for (const c of columns) out[c.name] = coerce(r[c.name], c.type);
    return out;
  });
  for (const c of columns) {
    const seen = new Set<CellValue>();
    let sum = 0, n = 0, min = Infinity, max = -Infinity, firstTs = Infinity, lastTs = -Infinity;
    for (const r of rows) {
      const v = r[c.name];
      if (v === null) continue;
      if (seen.size <= 100_000) seen.add(v);
      if (c.type === 'number') {
        const x = v as number;
        sum += x; n++; if (x < min) min = x; if (x > max) max = x;
      } else if (c.type === 'date') {
        const t = parseDate(v)!;
        if (t < firstTs) { firstTs = t; c.first = v as string; }
        if (t > lastTs) { lastTs = t; c.last = v as string; }
      }
    }
    c.unique = seen.size;
    if (c.type === 'number' && n > 0) Object.assign(c, { sum, mean: sum / n, min, max });
  }
  return {
    id: ++datasetSeq, name, fileBase: opts.fileBase ?? slugify(name), isSample: !!opts.isSample,
    rows, columns, warnings, chart: opts.chart,
  };
}

function parseCsvText(text: string): { records: Record<string, unknown>[]; headers: string[]; warnings: string[] } {
  const res = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h, i) => h.replace(/^﻿/, '').trim() || `column_${i + 1}`,
  });
  const headers = (res.meta.fields ?? []).filter((f) => f !== '__parsed_extra');
  if (headers.length === 0) throw new DataError('No header row', 'The file has no header row to name the columns.', 'The first line of a CSV should list the column names, separated by commas.');
  if (res.data.length === 0) throw new DataError('No data rows', `Found the header (${headers.slice(0, 5).join(', ')}${headers.length > 5 ? '…' : ''}) but no rows below it.`);
  const warnings: string[] = [];
  const badRows = new Set(res.errors.filter((e) => e.row !== undefined).map((e) => e.row));
  const quoteErrors = res.errors.filter((e) => e.type === 'Quotes').length;
  const unclosed = res.errors.find((e) => e.code === 'MissingQuotes');
  if (unclosed) {
    throw new DataError(
      'This CSV looks malformed',
      'A quoted field is opened but never closed, so the rest of the file can’t be split into cells.',
      'Find the stray double quote (") on that line and close or remove it.',
    );
  }
  if (badRows.size > Math.max(5, res.data.length * 0.25)) {
    throw new DataError(
      'This CSV looks malformed',
      `${badRows.size.toLocaleString()} of ${res.data.length.toLocaleString()} rows have the wrong number of fields or broken quotes.`,
      quoteErrors ? 'Check for a quote (") that opens a field but never closes.' : 'Check that every row uses the same delimiter and the same number of columns.',
    );
  }
  if (badRows.size) warnings.push(`${badRows.size.toLocaleString()} row${badRows.size === 1 ? '' : 's'} had too many or too few fields; missing cells were left empty and extra cells dropped.`);
  const records = res.data.map((r) => { const { __parsed_extra: _x, ...rest } = r as Record<string, unknown>; return rest; });
  return { records, headers, warnings };
}

function parseJsonText(text: string): { records: Record<string, unknown>[]; headers: string[]; warnings: string[] } {
  const warnings: string[] = [];
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    // Fall back to JSON Lines (one object per line).
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const parsed = lines.map((l) => { try { return JSON.parse(l); } catch { return undefined; } });
    if (lines.length > 1 && parsed.every((p) => p && typeof p === 'object' && !Array.isArray(p))) {
      data = parsed;
      warnings.push('Read as JSON Lines (one object per line).');
    } else {
      throw new DataError('Invalid JSON', (err as Error).message.replace(/^JSON\.parse: /, ''), 'Check for trailing commas, unquoted keys or single quotes; JSON needs double quotes.');
    }
  }
  if (!Array.isArray(data)) {
    if (data && typeof data === 'object') {
      const entry = Object.entries(data as Record<string, unknown>).find(
        ([, v]) => Array.isArray(v) && v.length > 0 && v.some((x) => x && typeof x === 'object' && !Array.isArray(x)),
      );
      if (!entry) throw new DataError('Unsupported JSON shape', 'Expected an array of objects, like [{"name": "A", "value": 1}, …], but found a single object with no array of records inside.');
      warnings.push(`Using the "${entry[0]}" array inside the top-level object.`);
      data = entry[1];
    } else {
      throw new DataError('Unsupported JSON shape', `Expected an array of objects but found a ${data === null ? 'null' : typeof data}.`);
    }
  }
  const arr = data as unknown[];
  if (arr.length === 0) throw new DataError('Empty array', 'The JSON array has no records in it.');
  const records = arr.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x));
  if (records.length === 0) throw new DataError('Unsupported JSON shape', 'The array holds no objects. Each item should be an object whose keys are column names.');
  if (records.length < arr.length) warnings.push(`Skipped ${(arr.length - records.length).toLocaleString()} item(s) that were not objects.`);
  const headers: string[] = [];
  const seen = new Set<string>();
  let nested = false;
  for (const r of records) {
    for (const [k, v] of Object.entries(r)) {
      if (!seen.has(k)) { seen.add(k); headers.push(k); }
      if (v && typeof v === 'object') nested = true;
    }
  }
  if (headers.length === 0) throw new DataError('No columns', 'Every object in the array is empty.');
  if (nested) warnings.push('Nested objects and arrays are shown as JSON text.');
  return { records, headers, warnings };
}

async function parseFile(file: File): Promise<Dataset> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!['csv', 'json', 'jsonl', 'tsv', 'txt'].includes(ext)) {
    throw new DataError('Unsupported file type', `“${file.name}” isn't a .csv or .json file.`, 'Export your spreadsheet as CSV, or save your records as a JSON array of objects.');
  }
  if (file.size > MAX_BYTES) throw new DataError('File too large', `${file.name} is ${fmtBytes(file.size)}; the limit is ${fmtBytes(MAX_BYTES)}.`);
  const text = await file.text();
  if (!text.trim()) throw new DataError('Empty file', `“${file.name}” has no content.`);
  let replacementChars = 0; // U+FFFD appears where bytes weren't valid UTF-8
  for (let i = 0; i < text.length && replacementChars <= 20; i++) if (text.charCodeAt(i) === 0xfffd) replacementChars++;
  if (text.includes('\u0000') || replacementChars > 20) {
    throw new DataError('Not a text file', `“${file.name}” looks like a binary file (for example an .xlsx renamed to .csv).`, 'Open it in your spreadsheet app and use “Save as → CSV”.');
  }
  const looksJson = ext === 'json' || ext === 'jsonl' || /^\s*[[{]/.test(text);
  const parsed = looksJson ? parseJsonText(text) : parseCsvText(text);
  const base = file.name.replace(/\.[^.]+$/, '');
  return buildDataset(file.name, parsed.records, parsed.headers, parsed.warnings, { fileBase: slugify(base) });
}

/* ======================================================================== */
/* 3. Aggregation                                                           */
/* ======================================================================== */

interface Point { key: string; label: string; value: number }
interface AggResult { points: Point[]; skipped: number; truncatedFrom?: number; note?: string }

const MAX_CATEGORIES = 25;
const MAX_POINTS = 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dateKey(raw: string, grain: Grain): { key: string; label: string; sort: number } | null {
  const ts = parseDate(raw);
  if (ts === null) return null;
  const d = new Date(ts);
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  switch (grain) {
    case 'year': return { key: `${y}`, label: `${y}`, sort: Date.UTC(y, 0, 1) };
    case 'quarter': { const q = Math.floor(m / 3); return { key: `${y}-Q${q + 1}`, label: `Q${q + 1} ${y}`, sort: Date.UTC(y, q * 3, 1) }; }
    case 'month': return { key: `${y}-${m}`, label: `${MONTHS[m]} ${y}`, sort: Date.UTC(y, m, 1) };
    default: return { key: raw, label: raw, sort: ts };
  }
}

function aggregate(rows: Row[], x: Column, yName: string, agg: Agg, grain: Grain): AggResult {
  type G = { label: string; sort: number | string; sum: number; n: number; min: number; max: number; count: number };
  const groups = new Map<string, G>();
  let skipped = 0;
  const isCount = yName === COUNT || agg === 'count';
  for (const r of rows) {
    const xv = r[x.name];
    if (xv === null) { skipped++; continue; }
    let key: string, label: string, sort: number | string;
    if (x.type === 'date') {
      const k = dateKey(xv as string, grain);
      if (!k) { skipped++; continue; }
      ({ key, label, sort } = k);
    } else if (x.type === 'number') {
      key = String(xv); label = fmtNum(xv as number); sort = xv as number;
    } else {
      key = String(xv); label = key; sort = key;
    }
    let g = groups.get(key);
    if (!g) { g = { label, sort, sum: 0, n: 0, min: Infinity, max: -Infinity, count: 0 }; groups.set(key, g); }
    if (yName === COUNT) { g.count++; continue; }
    const yv = r[yName];
    if (typeof yv !== 'number') { if (!isCount) skipped++; continue; }
    g.count++; g.sum += yv; g.n++;
    if (yv < g.min) g.min = yv;
    if (yv > g.max) g.max = yv;
  }
  let points: (Point & { sort: number | string })[] = [];
  for (const [key, g] of groups) {
    if (!isCount && g.n === 0) continue;
    const value = isCount ? g.count : agg === 'sum' ? g.sum : agg === 'avg' ? g.sum / g.n : agg === 'min' ? g.min : g.max;
    points.push({ key, label: g.label, value, sort: g.sort });
  }
  let truncatedFrom: number | undefined;
  if (x.type === 'string' || x.type === 'boolean') {
    points.sort((a, b) => b.value - a.value);
    if (points.length > MAX_CATEGORIES) { truncatedFrom = points.length; points = points.slice(0, MAX_CATEGORIES); }
  } else {
    points.sort((a, b) => (a.sort as number) - (b.sort as number));
    if (points.length > MAX_POINTS) { truncatedFrom = points.length; points = points.slice(0, MAX_POINTS); }
  }
  return { points: points.map(({ key, label, value }) => ({ key, label, value })), skipped, truncatedFrom };
}

/** Pie: positive slices only, top 7 + "Other" so it fits the 8-slot categorical palette. */
function toPie(points: Point[]): { slices: Point[]; dropped: number; folded: number } {
  const pos = points.filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  const dropped = points.length - pos.length;
  if (pos.length <= 8) return { slices: pos, dropped, folded: 0 };
  const head = pos.slice(0, 7);
  const rest = pos.slice(7);
  head.push({ key: '__other__', label: `Other (${rest.length})`, value: rest.reduce((s, p) => s + p.value, 0) });
  return { slices: head, dropped, folded: rest.length };
}

/* ======================================================================== */
/* 4. Formatting, export & download                                         */
/* ======================================================================== */

const nf = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const nfCompact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const fmtNum = (n: number) => nf.format(n);
const fmtCompact = (n: number) => (Math.abs(n) < 1000 ? nf.format(n) : nfCompact.format(n));
const fmtBytes = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'data';
const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
const AGG_LABEL: Record<Agg, string> = { sum: 'Sum', avg: 'Average', min: 'Min', max: 'Max', count: 'Count' };

function cellText(v: CellValue): string {
  if (v === null) return '';
  if (typeof v === 'number') return fmtNum(v);
  return String(v);
}

/* Downloads: inside Claude the frame can't download directly, so we use the `downloads`
   capability; opened as a plain file, we fall back to an <a download>. */
interface DownloadsNs { save(req: { filename: string; data: string | Blob }): Promise<{ status: string }> }
type ClaudeHost = { use?: (name: string) => Promise<unknown> };
let downloadsPromise: Promise<DownloadsNs | null> | null = null;
function getDownloads(): Promise<DownloadsNs | null> {
  const host = (window as unknown as { claude?: ClaudeHost }).claude;
  if (!host?.use) return Promise.resolve(null);
  downloadsPromise ??= host.use('downloads').then((ns) => (ns as DownloadsNs) ?? null, () => null);
  return downloadsPromise;
}
const inClaude = () => !!(window as unknown as { claude?: ClaudeHost }).claude?.use;

async function saveFile(filename: string, data: string | Blob, mime: string): Promise<string> {
  const dl = await getDownloads();
  if (dl) {
    try {
      await dl.save({ filename, data });
      return `Saved ${filename}`;
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === 'declined') return 'Download cancelled';
      if (code === 'rate_limited') throw new Error('Another download is waiting for confirmation; try again in a moment.');
      if (code === 'host_unavailable') throw new Error('This app can’t save files; open the page in a browser to download.');
      throw new Error((e as { message?: string })?.message || 'Download unavailable in this view.');
    }
  }
  if (inClaude()) throw new Error('Downloads aren’t available in this view.');
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return `Downloaded ${filename}`;
}

function toCsv(rows: Row[], columns: Column[]): string {
  const fields = columns.map((c) => c.name);
  return '﻿' + Papa.unparse({ fields, data: rows.map((r) => fields.map((f) => r[f] ?? '')) });
}

function serializeSvg(svg: SVGSVGElement, background: string, fontColor: string): { text: string; w: number; h: number } {
  const { width: w, height: h } = svg.getBoundingClientRect();
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(Math.round(w)));
  clone.setAttribute('height', String(Math.round(h)));
  clone.setAttribute('viewBox', `0 0 ${Math.round(w)} ${Math.round(h)}`);
  clone.setAttribute('style', `font-family: Geist, system-ui, -apple-system, 'Segoe UI', sans-serif; color: ${fontColor}`);
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  Object.entries({ x: '0', y: '0', width: '100%', height: '100%', fill: background }).forEach(([k, v]) => bg.setAttribute(k, v));
  clone.insertBefore(bg, clone.firstChild);
  return { text: new XMLSerializer().serializeToString(clone), w, h };
}

function svgToPng(svgText: string, w: number, h: number, scale = 2): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('Canvas unavailable'));
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png');
    };
    img.onerror = () => reject(new Error('Could not render the chart image'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
  });
}

/* ======================================================================== */
/* 5. Sample datasets                                                       */
/* ======================================================================== */

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const iso = (d: Date) => d.toISOString().slice(0, 10); // UTC dates built with Date.UTC
const round = (n: number, p = 2) => Math.round(n * 10 ** p) / 10 ** p;

interface Sample { id: string; name: string; blurb: string; build: () => Record<string, unknown>[]; chart: Partial<ChartConfig> }

const SAMPLES: Sample[] = [
  {
    id: 'ecommerce', name: 'E-Commerce Sales', blurb: '480 orders in 2024 · region, category, revenue, returns',
    chart: { type: 'area', x: 'order_date', y: 'revenue', agg: 'sum', grain: 'month' },
    build() {
      const r = mulberry32(7);
      const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
      const catalog: Record<string, [string, number][]> = {
        Electronics: [['Wireless Earbuds', 79], ['Smartwatch', 199], ['USB-C Hub', 45], ['4K Monitor', 329]],
        'Home & Kitchen': [['Pour-Over Kettle', 39], ['Chef Knife', 89], ['Air Purifier', 149]],
        Apparel: [['Merino Hoodie', 95], ['Running Shorts', 35], ['Rain Jacket', 129]],
        Sports: [['Yoga Mat', 42], ['Adjustable Dumbbells', 219], ['Trail Bottle', 18]],
        Beauty: [['Vitamin C Serum', 28], ['Hair Dryer', 119]],
      };
      const regions = ['North America', 'North America', 'Europe', 'Europe', 'Asia Pacific', 'Latin America'];
      const monthWeight = [0.7, 0.65, 0.8, 0.8, 0.85, 0.85, 0.9, 0.9, 0.95, 1.05, 1.6, 1.9];
      const out: Record<string, unknown>[] = [];
      for (let i = 0; out.length < 480; i++) {
        const day = Math.floor(r() * 366);
        const date = new Date(Date.UTC(2024, 0, 1 + day));
        if (r() > monthWeight[date.getUTCMonth()] / 1.9) continue;
        const category = pick(Object.keys(catalog));
        const [product, price] = pick(catalog[category]);
        const units = 1 + Math.floor(r() ** 2 * 5);
        const discount = pick([0, 0, 0, 5, 10, 15, 20]);
        out.push({
          order_id: `ORD-${10001 + out.length}`, order_date: iso(date), region: pick(regions), category, product,
          units, unit_price: price, discount_pct: discount, revenue: round(units * price * (1 - discount / 100)),
          returned: r() < 0.06, customer_rating: r() < 0.12 ? '' : Math.min(5, Math.max(1, Math.round(3.4 + r() * 2.2 - (r() < 0.1 ? 2 : 0)))),
        });
      }
      return out.sort((a, b) => String(a.order_date).localeCompare(String(b.order_date))).map((o, i) => ({ ...o, order_id: `ORD-${10001 + i}` }));
    },
  },
  {
    id: 'saas', name: 'SaaS Metrics', blurb: '24 months × 3 plans · MRR, churn, active customers, NPS',
    chart: { type: 'line', x: 'month', y: 'mrr', agg: 'sum', grain: 'month' },
    build() {
      const r = mulberry32(21);
      const plans = [
        { plan: 'Starter', price: 29, start: 420, growth: 0.035, churn: 0.045 },
        { plan: 'Growth', price: 99, start: 160, growth: 0.05, churn: 0.025 },
        { plan: 'Enterprise', price: 499, start: 18, growth: 0.06, churn: 0.01 },
      ];
      const out: Record<string, unknown>[] = [];
      for (const p of plans) {
        let customers = p.start;
        for (let m = 0; m < 24; m++) {
          const date = new Date(Date.UTC(2023, m, 1));
          const fresh = Math.round(customers * (p.growth + p.churn) * (0.75 + r() * 0.6));
          const churned = Math.round(customers * p.churn * (0.6 + r() * 0.8));
          customers = customers + fresh - churned;
          const arpu = round(p.price * (1 + r() * 0.12));
          out.push({
            month: iso(date), plan: p.plan, active_customers: customers, new_customers: fresh, churned_customers: churned,
            churn_rate_pct: round((churned / Math.max(1, customers)) * 100), arpu, mrr: round(customers * arpu, 0),
            nps: r() < 0.15 ? null : Math.round(30 + r() * 30 + (p.plan === 'Enterprise' ? 10 : 0)),
          });
        }
      }
      return out;
    },
  },
  {
    id: 'web', name: 'Website Traffic', blurb: '90 days × 6 channels · sessions, bounce rate, conversions',
    chart: { type: 'bar', x: 'channel', y: 'conversions', agg: 'sum', grain: 'month' },
    build() {
      const r = mulberry32(99);
      const channels = [
        { channel: 'Organic Search', base: 1800, cr: 0.024, bounce: 42 },
        { channel: 'Paid Search', base: 950, cr: 0.031, bounce: 48 },
        { channel: 'Social', base: 700, cr: 0.009, bounce: 63 },
        { channel: 'Email', base: 380, cr: 0.042, bounce: 35 },
        { channel: 'Direct', base: 1100, cr: 0.027, bounce: 39 },
        { channel: 'Referral', base: 260, cr: 0.019, bounce: 51 },
      ];
      const out: Record<string, unknown>[] = [];
      for (let d = 0; d < 90; d++) {
        const date = new Date(Date.UTC(2024, 8, 1 + d));
        const weekend = [0, 6].includes(date.getUTCDay()) ? 0.72 : 1;
        for (const c of channels) {
          const sessions = Math.round(c.base * weekend * (1 + d / 300) * (0.85 + r() * 0.3));
          const conversions = Math.round(sessions * c.cr * (0.7 + r() * 0.6));
          out.push({
            date: iso(date), channel: c.channel, sessions, users: Math.round(sessions * (0.78 + r() * 0.1)),
            bounce_rate_pct: round(c.bounce + (r() - 0.5) * 8, 1), avg_session_sec: Math.round(70 + r() * 160),
            conversions, revenue: round(conversions * (55 + r() * 40)),
          });
        }
      }
      return out;
    },
  },
];

function loadSample(s: Sample): Dataset {
  const records = s.build();
  return buildDataset(s.name, records, Object.keys(records[0]), [], { isSample: true, fileBase: s.id, chart: s.chart });
}

/* ======================================================================== */
/* 6. Theme                                                                 */
/* ======================================================================== */

type Theme = 'light' | 'dark';

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.classList.contains('dark') ? 'dark' : 'light'));
  const explicit = useRef<boolean>((() => { try { return !!localStorage.getItem('dx-theme'); } catch { return false; } })());

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Until the user picks, follow the host's data-theme and the OS setting.
  useEffect(() => {
    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => {
      if (explicit.current) return;
      const t = root.getAttribute('data-theme');
      setTheme(t === 'dark' || t === 'light' ? t : mq.matches ? 'dark' : 'light');
    };
    const mo = new MutationObserver(sync);
    mo.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    mq.addEventListener('change', sync);
    return () => { mo.disconnect(); mq.removeEventListener('change', sync); };
  }, []);

  const toggle = useCallback(() => {
    setTheme((t) => {
      const next = t === 'dark' ? 'light' : 'dark';
      explicit.current = true;
      try { localStorage.setItem('dx-theme', next); } catch { /* storage unavailable */ }
      return next;
    });
  }, []);
  return [theme, toggle];
}

/** Chart colours as hex so exported SVG/PNG files are self-contained. Categorical order is CVD-validated. */
const CHART = {
  light: {
    surface: '#ffffff', ink: '#0b0b0c', ink2: '#55585e', grid: '#e7e7e7', axis: '#c2c2c2',
    series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  },
  dark: {
    surface: '#1c1d20', ink: '#eeeff1', ink2: '#9a9da4', grid: '#303030', axis: '#474747',
    series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
  },
};

/* ======================================================================== */
/* 7. UI primitives & icons                                                 */
/* ======================================================================== */

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

function Icon({ d, className = 'h-4 w-4' }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const I = {
  upload: 'M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
  download: 'M12 4v12m0 0-4-4m4 4 4-4M4 18v0a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2',
  sun: 'M12 3v2m0 14v2M5.6 5.6l1.4 1.4m10 10 1.4 1.4M3 12h2m14 0h2M5.6 18.4 7 17m10-10 1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z',
  search: 'm20 20-4.2-4.2M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Z',
  x: 'M6 6l12 12M18 6 6 18',
  alert: 'M12 9v4m0 4h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  info: 'M12 16v-4m0-4h.01M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20Z',
  bar: 'M4 20V10m6 10V4m6 16v-7m4 7H3',
  line: 'm3 17 6-6 4 4 8-8M3 21h18',
  area: 'M3 20V14l5-5 4 4 9-8v15H3Z',
  pie: 'M12 3v9h9M21 12a9 9 0 1 1-9-9',
  chevL: 'm15 18-6-6 6-6', chevR: 'm9 18 6-6-6-6', chevsL: 'm11 17-5-5 5-5m7 10-5-5 5-5', chevsR: 'm13 17 5-5-5-5M6 17l5-5-5-5',
  sortAsc: 'M12 5v14m0-14-4 4m4-4 4 4', sortDesc: 'M12 19V5m0 14-4-4m4 4 4-4', sortNone: 'M8 9l4-4 4 4M8 15l4 4 4-4',
  table: 'M3 5h18v14H3zM3 10h18M9 10v9',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5',
  check: 'M5 12l5 5L20 7',
};

function Button({ children, variant = 'ghost', className, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'outline' }) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
        variant === 'primary' && 'bg-accent text-black hover:brightness-110',
        variant === 'outline' && 'border border-line bg-panel text-ink hover:bg-panel2',
        variant === 'ghost' && 'text-ink2 hover:bg-panel2 hover:text-ink',
        className,
      )}
    >
      {children}
    </button>
  );
}

function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx('rounded-2xl border border-line bg-panel', className)}>{children}</section>;
}

function Field({ label, children, className }: { label: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={cx('flex flex-col gap-1', className)}>
      <label htmlFor={id} className="text-xs font-medium text-ink2">{label}</label>
      {children(id)}
    </div>
  );
}

const selectCls = 'h-10 w-full rounded-lg border border-line bg-panel px-2.5 text-[15px] text-ink outline-none focus-visible:border-accent';

const TYPE_BADGE: Record<ColType, { label: string; glyph: string }> = {
  number: { label: 'Number', glyph: '#' },
  string: { label: 'Text', glyph: 'Aa' },
  date: { label: 'Date', glyph: '◷' },
  boolean: { label: 'Boolean', glyph: '◐' },
};

function TypeBadge({ type }: { type: ColType }) {
  const t = TYPE_BADGE[type];
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-line bg-panel2 px-1.5 py-0.5 text-xs text-ink2" title={t.label}>
      <span aria-hidden="true" className="font-semibold text-ink">{t.glyph}</span>{t.label}
    </span>
  );
}

function Banner({ tone, title, children, onClose }: { tone: 'error' | 'warn' | 'info'; title: string; children?: ReactNode; onClose?: () => void }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'}
      className={cx('flex gap-3 rounded-xl border p-4', tone === 'error' ? 'border-danger/40 bg-danger/5' : tone === 'warn' ? 'border-warn/40 bg-warn/5' : 'border-line bg-panel')}>
      <span className={cx('mt-0.5 shrink-0', tone === 'error' ? 'text-danger' : tone === 'warn' ? 'text-warn' : 'text-ink2')}>
        <Icon d={tone === 'info' ? I.info : I.alert} className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-ink">{title}</p>
        {children && <div className="mt-1 text-ink2">{children}</div>}
      </div>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Dismiss" className="-m-1 h-8 w-8 shrink-0 rounded-md text-ink2 hover:bg-panel2 hover:text-ink">
          <Icon d={I.x} className="mx-auto h-4 w-4" />
        </button>
      )}
    </div>
  );
}

function Toast({ message, tone, onDone }: { message: string; tone: 'ok' | 'error'; onDone: () => void }) {
  useEffect(() => { const t = setTimeout(onDone, 3500); return () => clearTimeout(t); }, [message, onDone]);
  return (
    <div role="status" className="fixed bottom-4 left-1/2 z-50 flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2 rounded-xl bg-ink px-4 py-3 text-sm text-bg shadow-lg">
      <Icon d={tone === 'ok' ? I.check : I.alert} className={cx('h-4 w-4 shrink-0', tone === 'error' && 'text-danger')} />
      <span>{message}</span>
    </div>
  );
}

/* ======================================================================== */
/* 8. Feature components                                                    */
/* ======================================================================== */

function Header({ theme, onToggleTheme, onPickFile }: { theme: Theme; onToggleTheme: () => void; onPickFile: () => void }) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-3 px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-ink text-bg">
            <Icon d={I.bar} className="h-[18px] w-[18px]" />
          </span>
          <span className="text-[17px] font-semibold tracking-tight">Data Explorer</span>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="outline" onClick={onPickFile}><Icon d={I.upload} /> <span className="hidden sm:inline">Upload file</span></Button>
          <Button onClick={onToggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} title="Toggle dark mode" className="w-10 px-0">
            <Icon d={theme === 'dark' ? I.sun : I.moon} className="h-5 w-5" />
          </Button>
        </div>
      </div>
    </header>
  );
}

function UploadPanel({ onFile, onSample, loading, compact, activeSample }:
  { onFile: (f: File) => void; onSample: (s: Sample) => void; loading: boolean; compact: boolean; activeSample?: string }) {
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const depth = useRef(0);

  return (
    <div className={cx('grid gap-4', compact ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]' : '')}>
      <div
        role="button"
        tabIndex={0}
        aria-label="Upload a CSV or JSON file: drop it here or press Enter to browse"
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click(); } }}
        onDragEnter={(e) => { e.preventDefault(); depth.current++; setDrag(true); }}
        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
        onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDrag(false); }}
        onDrop={(e) => {
          e.preventDefault(); depth.current = 0; setDrag(false);
          const f = e.dataTransfer.files?.[0];
          if (f) onFile(f);
        }}
        className={cx(
          'group flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed text-center transition-colors',
          compact ? 'min-h-[132px] px-4 py-5' : 'min-h-[260px] px-6 py-10',
          drag ? 'border-accent bg-accent/10' : 'border-line bg-panel hover:border-ink2',
        )}
      >
        <span className={cx('grid place-items-center rounded-full transition-colors', compact ? 'h-10 w-10' : 'h-14 w-14', drag ? 'bg-accent text-black' : 'bg-panel2 text-ink')}>
          {loading ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icon d={I.upload} className="h-6 w-6" />}
        </span>
        <p className={cx('font-medium', compact ? 'text-[15px]' : 'text-lg')}>
          {loading ? 'Reading file…' : drag ? 'Drop to load' : <>Drop a <b>.csv</b> or <b>.json</b> file, or <span className="text-accent underline underline-offset-2">browse</span></>}
        </p>
        <p className="text-[13px] text-ink2">JSON should be an array of objects · up to 50 MB · stays in your browser</p>
        <input ref={inputRef} type="file" accept=".csv,.json,.jsonl,.tsv,.txt,text/csv,application/json" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
      </div>

      <div className={cx('flex flex-col gap-2', !compact && 'mt-2')}>
        <p className="text-sm font-medium text-ink2">Or load a sample dataset</p>
        <div className={cx('grid gap-2', compact ? 'sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3' : 'sm:grid-cols-3')}>
          {SAMPLES.map((s) => (
            <button key={s.id} type="button" onClick={() => onSample(s)} disabled={loading}
              aria-pressed={activeSample === s.id}
              className={cx('flex min-h-[44px] flex-col items-start rounded-xl border p-3 text-left transition-colors',
                activeSample === s.id ? 'border-accent bg-accent/10' : 'border-line bg-panel hover:border-ink2')}>
              <span className="flex items-center gap-2 text-[15px] font-semibold">
                <Icon d={s.chart.type === 'line' ? I.line : s.chart.type === 'bar' ? I.bar : I.area} />{s.name}
              </span>
              <span className="mt-0.5 text-[13px] leading-snug text-ink2">{s.blurb}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function EmptyState({ onSample }: { onSample: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-line bg-panel px-6 py-14 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-panel2"><Icon d={I.table} className="h-6 w-6" /></span>
      <p className="text-lg font-semibold">No dataset loaded</p>
      <p className="max-w-md text-sm text-ink2">Upload a file above to see its schema, summary figures, charts and a searchable table. Nothing is uploaded to a server.</p>
      <Button variant="primary" onClick={onSample} className="mt-1">Load sample dataset</Button>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-panel p-4">
      <p className="text-[13px] font-medium text-ink2">{label}</p>
      <p className="mt-1 text-[28px] font-semibold leading-tight tracking-tight sm:text-[32px]">{value}</p>
      {sub && <p className="mt-1 text-[13px] text-ink2">{sub}</p>}
    </div>
  );
}

function KpiSection({ ds }: { ds: Dataset }) {
  const totalCells = ds.rows.length * ds.columns.length;
  const missing = ds.columns.reduce((s, c) => s + c.missing, 0);
  const colsWithMissing = ds.columns.filter((c) => c.missing > 0).length;
  const counts = ds.columns.reduce<Record<ColType, number>>((m, c) => ({ ...m, [c.type]: m[c.type] + 1 }), { number: 0, string: 0, date: 0, boolean: 0 });
  const numeric = ds.columns.filter((c) => c.type === 'number');
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? numeric : numeric.slice(0, 6);
  const pct = totalCells ? (missing / totalCells) * 100 : 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total rows" value={ds.rows.length.toLocaleString()} />
        <Stat label="Total columns" value={ds.columns.length.toLocaleString()}
          sub={(Object.keys(counts) as ColType[]).filter((k) => counts[k]).map((k) => `${counts[k]} ${TYPE_BADGE[k].label.toLowerCase()}`).join(' · ')} />
        <Stat label="Missing values" value={missing.toLocaleString()}
          sub={missing ? `${pct < 0.1 ? '<0.1' : pct.toFixed(1)}% of cells · in ${plural(colsWithMissing, 'column')}` : 'Every cell has a value'} />
        <Stat label="Numeric columns" value={numeric.length.toLocaleString()} sub={numeric.length ? 'Totals and averages below' : 'No numeric columns detected'} />
      </div>

      {numeric.length > 0 && (
        <Card className="p-4 sm:p-5">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 className="text-base font-semibold">Numeric columns</h2>
            {numeric.length > 6 && (
              <button type="button" className="text-sm font-medium text-ink2 underline-offset-2 hover:text-ink hover:underline" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show fewer' : `Show all ${numeric.length}`}
              </button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((c) => (
              <div key={c.name} className="rounded-xl bg-panel2 p-3.5">
                <p className="truncate text-sm font-medium" title={c.name}>{c.name}</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <div><p className="text-xs text-ink2">Total</p><p className="tnum text-lg font-semibold" title={c.sum !== undefined ? fmtNum(c.sum) : ''}>{c.sum !== undefined ? fmtCompact(c.sum) : '—'}</p></div>
                  <div><p className="text-xs text-ink2">Average</p><p className="tnum text-lg font-semibold">{c.mean !== undefined ? fmtCompact(c.mean) : '—'}</p></div>
                </div>
                <p className="tnum mt-1.5 text-xs text-ink2">
                  Range {c.min !== undefined ? `${fmtCompact(c.min)} – ${fmtCompact(c.max!)}` : '—'}
                  {c.missing > 0 && ` · ${c.missing.toLocaleString()} missing`}
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function SchemaSection({ ds }: { ds: Dataset }) {
  return (
    <Card>
      <details className="group" open={ds.columns.length <= 12}>
        <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 sm:px-5">
          <h2 className="text-base font-semibold">Detected schema <span className="font-normal text-ink2">· {plural(ds.columns.length, 'column')}</span></h2>
          <Icon d={I.chevR} className="h-4 w-4 text-ink2 transition-transform group-open:rotate-90" />
        </summary>
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="text-xs text-ink2">
              <tr>{['Column', 'Type', 'Missing', 'Unique', 'Summary'].map((h) => <th key={h} className="px-4 py-2.5 font-medium sm:px-5">{h}</th>)}</tr>
            </thead>
            <tbody>
              {ds.columns.map((c) => (
                <tr key={c.name} className="border-t border-line">
                  <td className="max-w-[220px] truncate px-4 py-2.5 font-medium sm:px-5" title={c.name}>{c.name}</td>
                  <td className="px-4 py-2.5 sm:px-5"><TypeBadge type={c.type} /></td>
                  <td className={cx('tnum px-4 py-2.5 sm:px-5', c.missing ? 'text-ink' : 'text-ink2')}>{c.missing.toLocaleString()}</td>
                  <td className="tnum px-4 py-2.5 text-ink2 sm:px-5">{c.unique.toLocaleString()}</td>
                  <td className="tnum px-4 py-2.5 text-ink2 sm:px-5">
                    {c.type === 'number' && c.min !== undefined ? `${fmtNum(c.min)} → ${fmtNum(c.max!)}`
                      : c.type === 'date' && c.first ? `${c.first} → ${c.last}`
                      : c.type === 'boolean' ? `${ds.rows.filter((r) => r[c.name] === true).length.toLocaleString()} true`
                      : c.unique ? `${plural(c.unique, 'distinct value')}` : 'Empty'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Card>
  );
}

/* ---------------------------- Chart builder ----------------------------- */

function defaultChart(ds: Dataset): ChartConfig {
  const has = (n?: string) => !!n && ds.columns.some((c) => c.name === n);
  const date = ds.columns.find((c) => c.type === 'date');
  const cat = ds.columns.find((c) => (c.type === 'string' || c.type === 'boolean') && c.unique > 1 && c.unique <= 50);
  const num = ds.columns.find((c) => c.type === 'number');
  const x = has(ds.chart?.x) ? ds.chart!.x! : (date ?? cat ?? ds.columns[0]).name;
  const y = has(ds.chart?.y) ? ds.chart!.y! : num?.name ?? COUNT;
  const xCol = ds.columns.find((c) => c.name === x)!;
  return {
    type: ds.chart?.type ?? (xCol.type === 'date' ? 'line' : 'bar'),
    x, y,
    agg: y === COUNT ? 'count' : ds.chart?.agg ?? 'sum',
    grain: ds.chart?.grain ?? (xCol.type === 'date' && xCol.unique > 60 ? 'month' : 'raw'),
  };
}

function ChartTooltip({ active, payload, label, valueLabel }: { active?: boolean; payload?: { value: number; name?: string; payload: Point }[]; label?: string; valueLabel: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0];
  return (
    <div className="rounded-lg border border-line bg-panel px-3 py-2 text-sm shadow-lg">
      <p className="font-medium text-ink">{label ?? p.payload.label}</p>
      <p className="tnum mt-0.5 text-ink2">{valueLabel}: <span className="font-semibold text-ink">{fmtNum(p.value)}</span></p>
    </div>
  );
}

const CHART_TYPES: { id: ChartType; label: string; icon: string }[] = [
  { id: 'bar', label: 'Bar', icon: I.bar }, { id: 'line', label: 'Line', icon: I.line },
  { id: 'area', label: 'Area', icon: I.area }, { id: 'pie', label: 'Pie', icon: I.pie },
];

function ChartBuilder({ ds, theme, notify }: { ds: Dataset; theme: Theme; notify: (m: string, tone?: 'ok' | 'error') => void }) {
  const [cfg, setCfg] = useState<ChartConfig>(() => defaultChart(ds));
  const [busy, setBusy] = useState(false);
  const plotRef = useRef<HTMLDivElement>(null);
  const colors = CHART[theme];
  const gradId = useId().replace(/:/g, '');

  const xCol = ds.columns.find((c) => c.name === cfg.x)!;
  const numeric = ds.columns.filter((c) => c.type === 'number');
  const isCount = cfg.y === COUNT;
  const agg: Agg = isCount ? 'count' : cfg.agg;
  const pieAllowed = agg === 'sum' || agg === 'count';
  const type: ChartType = cfg.type === 'pie' && !pieAllowed ? 'bar' : cfg.type;

  const result = useMemo(() => aggregate(ds.rows, xCol, cfg.y, agg, cfg.grain), [ds.rows, xCol, cfg.y, agg, cfg.grain]);
  const pie = useMemo(() => (type === 'pie' ? toPie(result.points) : null), [type, result.points]);
  const valueLabel = isCount ? 'Rows' : `${AGG_LABEL[agg]} of ${cfg.y}`;
  const xLabel = xCol.type === 'date' && cfg.grain !== 'raw' ? `${cfg.x} (by ${cfg.grain})` : cfg.x;
  const title = `${valueLabel} by ${xLabel}`;

  const set = (patch: Partial<ChartConfig>) => setCfg((c) => {
    const next = { ...c, ...patch };
    if (patch.x) {
      const col = ds.columns.find((k) => k.name === patch.x)!;
      if (col.type === 'date') next.grain = col.unique > 60 ? 'month' : 'raw';
    }
    if (patch.y && patch.y !== COUNT && c.agg === 'count') next.agg = 'sum';
    return next;
  });

  const pts = result.points;
  const many = pts.length > 12 && pts.reduce((s, p) => s + p.label.length, 0) / Math.max(1, pts.length) > 5;
  const yWidth = Math.min(80, 16 + Math.max(...pts.map((p) => fmtCompact(p.value).length), 3) * 7.5);
  const axisProps = {
    tick: { fill: colors.ink2, fontSize: 12 },
    stroke: colors.axis,
    tickLine: false,
  };
  const xAxis = (
    <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={many ? 2 : 12}
      angle={many && xCol.type !== 'date' ? -35 : 0} textAnchor={many && xCol.type !== 'date' ? 'end' : 'middle'}
      height={many && xCol.type !== 'date' ? 76 : 32}
      tickFormatter={(v: string) => (v.length > 16 ? v.slice(0, 15) + '…' : v)} />
  );
  const yAxis = <YAxis {...axisProps} axisLine={false} width={yWidth} tickFormatter={fmtCompact} />;
  const grid = <CartesianGrid stroke={colors.grid} vertical={false} />;
  const tooltip = <Tooltip cursor={type === 'bar' ? { fill: colors.grid, opacity: 0.6 } : { stroke: colors.axis, strokeWidth: 1 }} content={<ChartTooltip valueLabel={valueLabel} />} />;
  const showDots = pts.length <= 40;
  const series = colors.series[0];
  const margin = { top: 12, right: 16, bottom: 4, left: 4 };

  async function exportChart(kind: 'png' | 'svg') {
    const svg = plotRef.current?.querySelector('svg.recharts-surface') as SVGSVGElement | null;
    if (!svg) return notify('Nothing to export yet', 'error');
    setBusy(true);
    try {
      const { text, w, h } = serializeSvg(svg, colors.surface, colors.ink);
      const name = `${ds.fileBase}-${slugify(title)}.${kind}`;
      const msg = kind === 'svg'
        ? await saveFile(name, new Blob([text], { type: 'image/svg+xml' }), 'image/svg+xml')
        : await saveFile(name, await svgToPng(text, w, h), 'image/png');
      notify(msg);
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const notes: string[] = [];
  if (result.truncatedFrom) notes.push(xCol.type === 'string' || xCol.type === 'boolean'
    ? `Top ${MAX_CATEGORIES} of ${result.truncatedFrom.toLocaleString()} categories by value`
    : `First ${MAX_POINTS.toLocaleString()} of ${result.truncatedFrom.toLocaleString()} points`);
  if (result.skipped) notes.push(`${plural(result.skipped, 'row')} skipped for missing values`);
  if (pie?.folded) notes.push(`${pie.folded} smaller slices grouped as Other`);
  if (pie?.dropped) notes.push(`${plural(pie.dropped, 'zero or negative group')} left out of the pie`);
  if (cfg.type === 'pie' && !pieAllowed) notes.push('Pie charts need Sum or Count, so this shows as bars');

  const pieTotal = pie?.slices.reduce((s, p) => s + p.value, 0) ?? 0;
  const empty = type === 'pie' ? !pie?.slices.length : pts.length === 0;

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">Chart builder</h2>
          <p className="mt-0.5 truncate text-sm text-ink2" title={title}>{title}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => exportChart('png')} disabled={busy || empty}><Icon d={I.download} /> PNG</Button>
          <Button variant="outline" onClick={() => exportChart('svg')} disabled={busy || empty}><Icon d={I.download} /> SVG</Button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-[auto_repeat(4,minmax(0,1fr))]">
        <div className="col-span-2 flex flex-col gap-1 md:col-span-1">
          <span className="text-xs font-medium text-ink2" id="chart-type-label">Chart type</span>
          <div role="radiogroup" aria-labelledby="chart-type-label" className="grid h-10 grid-cols-4 rounded-lg border border-line bg-panel2 p-0.5">
            {CHART_TYPES.map((t) => {
              const disabled = t.id === 'pie' && !pieAllowed;
              const on = type === t.id;
              return (
                <button key={t.id} type="button" role="radio" aria-checked={on} disabled={disabled}
                  title={disabled ? 'Pie charts need Sum or Count' : `${t.label} chart`}
                  onClick={() => set({ type: t.id })}
                  className={cx('flex items-center justify-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors disabled:opacity-40',
                    on ? 'bg-panel text-ink shadow-sm' : 'text-ink2 hover:text-ink')}>
                  <Icon d={t.icon} /> <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>
        <Field label="X axis">
          {(id) => (
            <select id={id} className={selectCls} value={cfg.x} onChange={(e) => set({ x: e.target.value })}>
              {ds.columns.map((c) => <option key={c.name} value={c.name}>{c.name} ({TYPE_BADGE[c.type].label.toLowerCase()})</option>)}
            </select>
          )}
        </Field>
        <Field label="Y axis (numeric)">
          {(id) => (
            <select id={id} className={selectCls} value={cfg.y} onChange={(e) => set({ y: e.target.value })}>
              <option value={COUNT}>Count of rows</option>
              {numeric.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
            </select>
          )}
        </Field>
        <Field label="Aggregation">
          {(id) => (
            <select id={id} className={selectCls} value={agg} disabled={isCount} onChange={(e) => set({ agg: e.target.value as Agg })}>
              {(isCount ? ['count'] as Agg[] : ['sum', 'avg', 'min', 'max', 'count'] as Agg[]).map((a) => <option key={a} value={a}>{AGG_LABEL[a]}</option>)}
            </select>
          )}
        </Field>
        <Field label="Group dates by">
          {(id) => (
            <select id={id} className={selectCls} value={cfg.grain} disabled={xCol.type !== 'date'} onChange={(e) => set({ grain: e.target.value as Grain })}>
              <option value="raw">{xCol.type === 'date' ? 'Each date' : 'Not a date'}</option>
              <option value="month">Month</option><option value="quarter">Quarter</option><option value="year">Year</option>
            </select>
          )}
        </Field>
      </div>

      <div ref={plotRef} className="mt-5 h-[340px] sm:h-[400px]" role="img" aria-label={`${type} chart: ${title}`}>
        {empty ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 rounded-xl bg-panel2 text-center">
            <Icon d={I.info} className="h-6 w-6 text-ink2" />
            <p className="font-medium">Nothing to plot for this combination</p>
            <p className="max-w-sm text-sm text-ink2">Every row is missing a value for {cfg.x}{isCount ? '' : ` or ${cfg.y}`}{type === 'pie' ? ', or all groups are zero or negative' : ''}. Try another column.</p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            {type === 'bar' ? (
              <BarChart data={pts} margin={margin} barCategoryGap={pts.length > 40 ? 1 : '18%'}>
                {grid}{xAxis}{yAxis}{tooltip}
                <Bar dataKey="value" name={valueLabel} fill={series} radius={pts.length > 60 ? 0 : [4, 4, 0, 0]} maxBarSize={56} isAnimationActive={false} />
              </BarChart>
            ) : type === 'line' ? (
              <LineChart data={pts} margin={margin}>
                {grid}{xAxis}{yAxis}{tooltip}
                <Line type="monotone" dataKey="value" name={valueLabel} stroke={series} strokeWidth={2}
                  dot={showDots ? { r: 4, fill: series, stroke: colors.surface, strokeWidth: 2 } : false}
                  activeDot={{ r: 5, fill: series, stroke: colors.surface, strokeWidth: 2 }} isAnimationActive={false} />
              </LineChart>
            ) : type === 'area' ? (
              <AreaChart data={pts} margin={margin}>
                <defs>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={series} stopOpacity={0.32} />
                    <stop offset="100%" stopColor={series} stopOpacity={0.03} />
                  </linearGradient>
                </defs>
                {grid}{xAxis}{yAxis}{tooltip}
                <Area type="monotone" dataKey="value" name={valueLabel} stroke={series} strokeWidth={2} fill={`url(#${gradId})`}
                  activeDot={{ r: 5, fill: series, stroke: colors.surface, strokeWidth: 2 }} isAnimationActive={false} />
              </AreaChart>
            ) : (
              <PieChart margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
                <Tooltip content={<ChartTooltip valueLabel={valueLabel} />} />
                <Pie data={pie!.slices} dataKey="value" nameKey="label" innerRadius="48%" outerRadius="74%" paddingAngle={0}
                  stroke={colors.surface} strokeWidth={2} isAnimationActive={false} labelLine={false}
                  label={({ cx: x0, cy: y0, midAngle, outerRadius, percent, payload }: { cx: number; cy: number; midAngle: number; outerRadius: number; percent: number; payload: Point }) => {
                    if (percent < 0.04) return null;
                    const rad = (Math.PI / 180) * -midAngle;
                    const r = outerRadius + 14;
                    const x = x0 + r * Math.cos(rad), y = y0 + r * Math.sin(rad);
                    const name = payload.label.length > 14 ? payload.label.slice(0, 13) + '…' : payload.label;
                    return (
                      <text x={x} y={y} fill={colors.ink2} fontSize={12} textAnchor={x > x0 ? 'start' : 'end'} dominantBaseline="central">
                        {name} · {(percent * 100).toFixed(0)}%
                      </text>
                    );
                  }}>
                  {pie!.slices.map((s, i) => <Cell key={s.key} fill={colors.series[i % 8]} />)}
                </Pie>
              </PieChart>
            )}
          </ResponsiveContainer>
        )}
      </div>

      {type === 'pie' && pie && pie.slices.length > 0 && (
        <ul className="mt-3 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2 lg:grid-cols-4" aria-label="Pie legend">
          {pie.slices.map((s, i) => (
            <li key={s.key} className="flex min-w-0 items-center gap-2">
              <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: colors.series[i % 8] }} aria-hidden="true" />
              <span className="truncate" title={s.label}>{s.label}</span>
              <span className="tnum ml-auto shrink-0 text-ink2">{fmtCompact(s.value)} · {((s.value / pieTotal) * 100).toFixed(1)}%</span>
            </li>
          ))}
        </ul>
      )}

      {notes.length > 0 && <p className="mt-3 text-[13px] text-ink2">{notes.join(' · ')}</p>}
    </Card>
  );
}

/* ------------------------------ Data table ------------------------------ */

type Sort = { col: string; dir: 'asc' | 'desc' } | null;

function compareCells(a: CellValue, b: CellValue, type: ColType): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  switch (type) {
    case 'number': return (a as number) - (b as number);
    case 'boolean': return Number(a) - Number(b);
    case 'date': return (parseDate(a) ?? 0) - (parseDate(b) ?? 0);
    default: return collator.compare(String(a), String(b));
  }
}

function DataTable({ ds, notify }: { ds: Dataset; notify: (m: string, tone?: 'ok' | 'error') => void }) {
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query.trim().toLowerCase());
  const [sort, setSort] = useState<Sort>(null);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(0);

  const haystack = useMemo(() => ds.rows.map((r) => ds.columns.map((c) => cellText(r[c.name]) + '\u0001' + (r[c.name] ?? '')).join('\u0001').toLowerCase()), [ds]);

  const filtered = useMemo(() => {
    const idx: number[] = [];
    for (let i = 0; i < ds.rows.length; i++) if (!deferred || haystack[i].includes(deferred)) idx.push(i);
    if (sort) {
      const col = ds.columns.find((c) => c.name === sort.col)!;
      const m = sort.dir === 'asc' ? 1 : -1;
      idx.sort((i, j) => {
        const a = ds.rows[i][col.name], b = ds.rows[j][col.name];
        if (a === null || b === null) return compareCells(a, b, col.type); // missing always last
        return compareCells(a, b, col.type) * m || i - j;
      });
    }
    return idx.map((i) => ds.rows[i]);
  }, [ds, haystack, deferred, sort]);

  useEffect(() => setPage(0), [deferred, sort, pageSize, ds]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const cur = Math.min(page, pages - 1);
  const slice = filtered.slice(cur * pageSize, cur * pageSize + pageSize);
  const from = filtered.length ? cur * pageSize + 1 : 0;
  const to = Math.min(filtered.length, (cur + 1) * pageSize);

  const cycleSort = (col: string) => setSort((s) => (!s || s.col !== col ? { col, dir: 'asc' } : s.dir === 'asc' ? { col, dir: 'desc' } : null));

  async function exportCsv() {
    try {
      const name = `${ds.fileBase}${deferred || sort ? '-filtered' : ''}.csv`;
      notify(await saveFile(name, toCsv(filtered, ds.columns), 'text/csv'));
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 p-4 sm:p-5">
        <h2 className="mr-auto text-base font-semibold">Data <span className="font-normal text-ink2">· {deferred ? `${filtered.length.toLocaleString()} of ${ds.rows.length.toLocaleString()} rows match` : plural(ds.rows.length, 'row')}</span></h2>
        <div className="relative w-full sm:w-72">
          <Icon d={I.search} className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink2" />
          <label htmlFor="table-search" className="sr-only">Search all columns</label>
          <input id="table-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search all columns…"
            className="h-10 w-full rounded-lg border border-line bg-panel pl-9 pr-3 text-[16px] text-ink outline-none placeholder:text-ink2 focus-visible:border-accent" />
        </div>
        <Button variant="primary" onClick={exportCsv} disabled={!filtered.length} className="w-full sm:w-auto">
          <Icon d={I.download} /> Export CSV ({filtered.length.toLocaleString()})
        </Button>
      </div>

      <div className="overflow-x-auto border-y border-line">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-panel2 text-xs text-ink2">
            <tr>
              {ds.columns.map((c) => {
                const s = sort?.col === c.name ? sort.dir : null;
                const right = c.type === 'number';
                return (
                  <th key={c.name} scope="col" aria-sort={s === 'asc' ? 'ascending' : s === 'desc' ? 'descending' : 'none'} className="whitespace-nowrap p-0 font-medium">
                    <button type="button" onClick={() => cycleSort(c.name)}
                      className={cx('flex min-h-[40px] w-full items-center gap-1.5 px-3 hover:text-ink', right && 'justify-end', s && 'text-ink')}
                      title={`Sort by ${c.name}`}>
                      <span className="max-w-[180px] truncate">{c.name}</span>
                      <Icon d={s === 'asc' ? I.sortAsc : s === 'desc' ? I.sortDesc : I.sortNone} className={cx('h-3.5 w-3.5 shrink-0', !s && 'opacity-40')} />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {slice.map((r, i) => (
              <tr key={cur * pageSize + i} className="border-t border-line hover:bg-panel2/60">
                {ds.columns.map((c) => {
                  const v = r[c.name];
                  return (
                    <td key={c.name} className={cx('whitespace-nowrap px-3 py-2', c.type === 'number' && 'tnum text-right')}>
                      {v === null ? <span className="text-ink2/60" aria-label="missing">—</span>
                        : c.type === 'boolean' ? <span className={cx('rounded-md px-1.5 py-0.5 text-xs font-medium', v ? 'bg-good/15 text-good' : 'bg-panel2 text-ink2')}>{String(v)}</span>
                        : <span className="block max-w-[280px] truncate" title={String(v)}>{cellText(v)}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
            <p className="font-medium">No rows match “{query.trim()}”</p>
            <Button variant="outline" onClick={() => setQuery('')}>Clear search</Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 p-3 sm:px-5">
        <div className="flex items-center gap-2 text-sm text-ink2">
          <label htmlFor="page-size" className="whitespace-nowrap">Rows per page</label>
          <select id="page-size" value={pageSize} onChange={(e) => setPageSize(+e.target.value)} className={cx(selectCls, 'w-[76px]')}>
            {[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <p className="tnum text-sm text-ink2">{from.toLocaleString()}–{to.toLocaleString()} of {filtered.length.toLocaleString()}</p>
        <nav className="flex items-center gap-1" aria-label="Pagination">
          {[
            { d: I.chevsL, label: 'First page', to: 0, off: cur === 0 },
            { d: I.chevL, label: 'Previous page', to: cur - 1, off: cur === 0 },
          ].map((b) => <Button key={b.label} variant="outline" className="w-10 px-0" aria-label={b.label} disabled={b.off} onClick={() => setPage(b.to)}><Icon d={b.d} /></Button>)}
          <span className="tnum px-2 text-sm">Page {cur + 1} of {pages.toLocaleString()}</span>
          {[
            { d: I.chevR, label: 'Next page', to: cur + 1, off: cur >= pages - 1 },
            { d: I.chevsR, label: 'Last page', to: pages - 1, off: cur >= pages - 1 },
          ].map((b) => <Button key={b.label} variant="outline" className="w-10 px-0" aria-label={b.label} disabled={b.off} onClick={() => setPage(b.to)}><Icon d={b.d} /></Button>)}
        </nav>
      </div>
    </Card>
  );
}

/* ======================================================================== */
/* 9. App                                                                   */
/* ======================================================================== */

function App() {
  const [theme, toggleTheme] = useTheme();
  const [ds, setDs] = useState<Dataset | null>(() => loadSample(SAMPLES[0]));
  const [error, setError] = useState<DataError | null>(null);
  const [warningsOpen, setWarningsOpen] = useState(true);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ m: string; tone: 'ok' | 'error' } | null>(null);
  const pickerRef = useRef<HTMLInputElement>(null);

  useEffect(() => { void getDownloads(); }, []); // resolve the capability early so clicks stay snappy

  const notify = useCallback((m: string, tone: 'ok' | 'error' = 'ok') => setToast({ m, tone }), []);

  const handleFile = useCallback(async (file: File) => {
    setLoading(true); setError(null);
    await new Promise((r) => setTimeout(r, 16)); // let the spinner paint
    try {
      const next = await parseFile(file);
      setDs(next); setWarningsOpen(true);
    } catch (e) {
      setError(e instanceof DataError ? e : new DataError('Could not read the file', (e as Error)?.message ?? String(e)));
    } finally {
      setLoading(false);
    }
  }, []);

  const handleSample = useCallback((s: Sample) => { setError(null); setDs(loadSample(s)); setWarningsOpen(true); }, []);

  // Dropping a file anywhere on the page also works.
  useEffect(() => {
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      void handleFile(e.dataTransfer.files[0]);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, [handleFile]);

  return (
    <div className="min-h-screen font-sans text-[16px] leading-normal antialiased">
      <Header theme={theme} onToggleTheme={toggleTheme} onPickFile={() => pickerRef.current?.click()} />
      <input ref={pickerRef} type="file" accept=".csv,.json,.jsonl,.tsv,.txt,text/csv,application/json" className="hidden" aria-hidden="true" tabIndex={-1}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFile(f); e.target.value = ''; }} />

      <main className="mx-auto flex max-w-[1240px] flex-col gap-5 px-4 pb-16 pt-6 sm:px-6">
        <div>
          <h1 className="text-[32px] font-semibold leading-[1.05] tracking-tight sm:text-[44px]">
            {ds ? ds.name : 'Explore a CSV or JSON file'}
          </h1>
          <p className="mt-2 text-[15px] text-ink2">
            {ds
              ? <>{plural(ds.rows.length, 'row')} × {plural(ds.columns.length, 'column')}{ds.isSample && ' · built-in sample data, generated for this demo'}</>
              : 'Column types, summary figures, charts and a searchable table: all in your browser.'}
          </p>
        </div>

        <UploadPanel onFile={handleFile} onSample={handleSample} loading={loading} compact={!!ds}
          activeSample={ds?.isSample ? ds.fileBase : undefined} />

        {error && (
          <Banner tone="error" title={error.title} onClose={() => setError(null)}>
            <p>{error.message}</p>
            {error.hint && <p className="mt-1">{error.hint}</p>}
            {ds && <p className="mt-1">Still showing {ds.name}.</p>}
          </Banner>
        )}

        {ds && ds.warnings.length > 0 && warningsOpen && (
          <Banner tone="warn" title={`Loaded with ${plural(ds.warnings.length, 'note')}`} onClose={() => setWarningsOpen(false)}>
            <ul className="list-disc pl-4">{ds.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          </Banner>
        )}

        {ds ? (
          <>
            <KpiSection key={`k${ds.id}`} ds={ds} />
            <ChartBuilder key={`c${ds.id}`} ds={ds} theme={theme} notify={notify} />
            <DataTable key={`t${ds.id}`} ds={ds} notify={notify} />
            <SchemaSection key={`s${ds.id}`} ds={ds} />
            <div className="flex justify-end">
              <Button variant="ghost" onClick={() => { setDs(null); setError(null); }}><Icon d={I.x} /> Close dataset</Button>
            </div>
          </>
        ) : (
          <EmptyState onSample={() => handleSample(SAMPLES[0])} />
        )}
      </main>

      {toast && <Toast message={toast.m} tone={toast.tone} onDone={() => setToast(null)} />}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
