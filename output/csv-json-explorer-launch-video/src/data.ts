/* The video's numbers are real: this is the app's own E-Commerce sample generator
   (csv-json-data-explorer/src/App.tsx, section 5), ported line for line, plus the same
   summaries the app computes from it. Change the data there and here together. */

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const round = (n: number, p = 2) => Math.round(n * 10 ** p) / 10 ** p;

export interface Order {
  order_id: string;
  order_date: string;
  region: string;
  category: string;
  product: string;
  units: number;
  unit_price: number;
  discount_pct: number;
  revenue: number;
  returned: boolean;
  customer_rating: number | null;
}

function build(): Order[] {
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
  const out: (Omit<Order, 'customer_rating'> & { customer_rating: number | '' })[] = [];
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
  return out
    .sort((a, b) => a.order_date.localeCompare(b.order_date))
    .map((o, i) => ({ ...o, order_id: `ORD-${10001 + i}`, customer_rating: o.customer_rating === '' ? null : o.customer_rating }));
}

export const ORDERS: Order[] = build();

export type ColType = 'number' | 'string' | 'date' | 'boolean';
type Key = keyof Order;
export const COLUMNS: { name: Key; type: ColType }[] = [
  { name: 'order_id', type: 'string' },
  { name: 'order_date', type: 'date' },
  { name: 'region', type: 'string' },
  { name: 'category', type: 'string' },
  { name: 'product', type: 'string' },
  { name: 'units', type: 'number' },
  { name: 'unit_price', type: 'number' },
  { name: 'discount_pct', type: 'number' },
  { name: 'revenue', type: 'number' },
  { name: 'returned', type: 'boolean' },
  { name: 'customer_rating', type: 'number' },
];

/* Formatting, as in App.tsx section 4 (pinned to en-US so renders are identical everywhere). */
const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const nfCompact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
export const fmtNum = (n: number) => nf.format(n);
export const fmtCompact = (n: number) => (Math.abs(n) < 1000 ? nf.format(n) : nfCompact.format(n));
export const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');
const fmtBytes = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const plural = (n: number, w: string) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;

/* The file the cursor drops in. Its name drives the dataset title and the export file name. */
export const FILE_NAME = 'sales_2024.csv';
export const FILE_BASE = 'sales-2024'; // slugify('sales_2024'), as the app does
export const CSV_HEADER = COLUMNS.map((c) => c.name).join(',');
const cell = (v: unknown) => (v === null ? '' : String(v));
export const CSV_LINES = ORDERS.map((o) => COLUMNS.map((c) => cell(o[c.name])).join(','));
export const FILE_SIZE = fmtBytes(new TextEncoder().encode([CSV_HEADER, ...CSV_LINES].join('\n') + '\n').length);

/* Column summaries (App.tsx buildDataset). */
export interface ColumnSummary {
  name: string;
  type: ColType;
  missing: number;
  unique: number;
  sum?: number;
  mean?: number;
  min?: number;
  max?: number;
  summary: string;
}

export const SCHEMA: ColumnSummary[] = COLUMNS.map(({ name, type }) => {
  const values = ORDERS.map((o) => o[name]).filter((v) => v !== null);
  const unique = new Set(values).size;
  const s: ColumnSummary = { name, type, missing: ORDERS.length - values.length, unique, summary: '' };
  if (type === 'number') {
    const nums = values as number[];
    s.sum = nums.reduce((a, b) => a + b, 0);
    s.mean = s.sum / nums.length;
    s.min = Math.min(...nums);
    s.max = Math.max(...nums);
    s.summary = `${fmtNum(s.min)} → ${fmtNum(s.max)}`;
  } else if (type === 'date') {
    const sorted = [...(values as string[])].sort();
    s.summary = `${sorted[0]} → ${sorted[sorted.length - 1]}`;
  } else if (type === 'boolean') {
    s.summary = `${ORDERS.filter((o) => o[name] === true).length.toLocaleString('en-US')} true`;
  } else {
    s.summary = plural(unique, 'distinct value');
  }
  return s;
});

const counts = SCHEMA.reduce<Record<ColType, number>>((m, c) => ({ ...m, [c.type]: m[c.type] + 1 }), { number: 0, string: 0, date: 0, boolean: 0 });
const LABEL: Record<ColType, string> = { number: 'number', string: 'text', date: 'date', boolean: 'boolean' };
const missing = SCHEMA.reduce((s, c) => s + c.missing, 0);
const missingPct = (missing / (ORDERS.length * COLUMNS.length)) * 100;

export const KPI = {
  rows: ORDERS.length,
  columns: COLUMNS.length,
  typeLine: (Object.keys(counts) as ColType[]).filter((k) => counts[k]).map((k) => `${counts[k]} ${LABEL[k]}`).join(' · '),
  missing,
  missingLine: `${missingPct < 0.1 ? '<0.1' : missingPct.toFixed(1)}% of cells · in ${plural(SCHEMA.filter((c) => c.missing > 0).length, 'column')}`,
  numeric: counts.number,
};

export const numericColumn = (name: Key) => SCHEMA.find((c) => c.name === name)!;

/* Chart: Sum of revenue by order_date (by month). */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHLY = MONTHS.map((m, i) => ({
  label: `${m} 2024`,
  short: m,
  value: ORDERS.filter((o) => +o.order_date.slice(5, 7) === i + 1).reduce((s, o) => s + o.revenue, 0),
}));

/* Table: typing "North" matches the region column only (163 rows). Clicking the revenue header
   cycles ascending → descending, as cycleSort() does; ties keep their original order. */
export const QUERY = 'North';
export const matchesFor = (q: string) =>
  q ? ORDERS.filter((o) => COLUMNS.some((c) => cell(o[c.name]).toLowerCase().includes(q.toLowerCase()))) : ORDERS;
export const MATCHES = matchesFor(QUERY);
const byRevenue = (dir: 1 | -1) => MATCHES
  .map((o, i) => ({ o, i }))
  .sort((a, b) => (a.o.revenue - b.o.revenue) * dir || a.i - b.i)
  .map(({ o }) => o);
export const MATCHES_ASC = byRevenue(1);
export const MATCHES_DESC = byRevenue(-1);

export const SAMPLES = [
  { name: 'E-Commerce Sales', blurb: '480 orders in 2024 · region, category, revenue, returns', icon: 'area' as const },
  { name: 'SaaS Metrics', blurb: '24 months × 3 plans · MRR, churn, active customers, NPS', icon: 'line' as const },
  { name: 'Website Traffic', blurb: '90 days × 6 channels · sessions, bounce rate, conversions', icon: 'bar' as const },
];
