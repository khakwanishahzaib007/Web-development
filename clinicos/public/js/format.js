let currency = 'USD';
export const setCurrency = (code) => { currency = code; };

export const money = (cents) => new Intl.NumberFormat(undefined, {
  style: 'currency', currency, currencyDisplay: 'narrowSymbol',
  // Some currencies normally show no decimals. A part amount must still not look rounded.
  ...(cents % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {}),
}).format(cents / 100);
/** "12.50" -> 1250. Returns NaN for anything that is not a plain amount. */
export const toCents = (value) => (/^\d+([.,]\d{1,2})?$/.test(String(value).trim()) ? Math.round(Number(String(value).trim().replace(',', '.')) * 100) : NaN);
export const fromCents = (cents) => (cents / 100).toFixed(2);

const atNoon = (date) => new Date(`${date}T12:00:00`);
export const longDate = (date) => atNoon(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
export const dayDate = (date) => atNoon(date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long' });
export const shortDate = (date) => atNoon(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const dayMonth = (date) => atNoon(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
export const clock = (time) => new Date(2000, 0, 1, +time.slice(0, 2), +time.slice(3, 5)).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export const instantClock = (iso, timeZone) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone });
export const minutes = (value) => {
  const m = Math.round(value);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
export const addDays = (date, n) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const toMinutes = (time) => +time.slice(0, 2) * 60 + +time.slice(3, 5);
export const toTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const age = (dob, today = new Date().toISOString().slice(0, 10)) =>
  +today.slice(0, 4) - +dob.slice(0, 4) - (today.slice(5) < dob.slice(5) ? 1 : 0);
export const mrn = (n) => `P-${n}`;
export const invoiceNo = (n) => `INV-${String(n).padStart(4, '0')}`;
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "1 box", "4 boxes". Units are typed by staff, so a plural they wrote themselves is left alone. */
export const units = (n, unit) => `${n} ${n === 1 || /[^s]s$/i.test(unit) ? unit : /(x|ch|sh|ss)$/i.test(unit) ? `${unit}es` : `${unit}s`}`;
export const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
/** "1,2,3,4,5" -> "Mon to Fri". Three or more days in a row are written as a range. */
export function weekDays(list) {
  const on = DAYS.map(([n]) => list.split(',').includes(String(n)));
  if (on.every(Boolean)) return 'Every day';
  const parts = [];
  for (let i = 0; i < 7; i += 1) {
    if (!on[i]) continue;
    let end = i;
    while (on[end + 1]) end += 1;
    if (end - i < 2) { parts.push(DAYS[i][1]); continue; }
    parts.push(`${DAYS[i][1]} to ${DAYS[end][1]}`);
    i = end;
  }
  return parts.join(', ');
}
export const STATUS = {
  scheduled: 'Scheduled', checked_in: 'Checked in', in_consultation: 'In consultation',
  completed: 'Completed', no_show: 'No-show', cancelled: 'Cancelled',
  pending: 'Pending', partial: 'Partial', paid: 'Paid',
};
