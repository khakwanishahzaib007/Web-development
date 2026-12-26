/** Calendar dates are 'YYYY-MM-DD' and times 'HH:MM', both in the clinic's zone. */
export function clinicNow(timezone, at = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(at).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}
/** The moment a clinic-local date and time happens. Clock changes are accounted for. */
export function instantAt(date, time, timezone) {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  const shownAs = (ms) => { const local = clinicNow(timezone, new Date(ms)); return Date.parse(`${local.date}T${local.time}:00Z`); };
  // Assume UTC, see how far off the clinic's clock is, and correct. Twice, as the offset can change in between.
  let guess = wanted - (shownAs(wanted) - wanted);
  guess -= shownAs(guess) - wanted;
  return new Date(guess);
}
export const addDays = (date, days) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
export const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const toTime = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const minutesBetween = (from, to) => Math.max(0, (new Date(to) - new Date(from)) / 60000);
