/**
 * Spreadsheets run a cell that starts with one of these as a formula, and patients
 * type their own names on the booking page. An apostrophe makes it plain text. Phone
 * numbers such as +92 300 1234567 are left alone, being digits and nothing else.
 */
const RISKY = /^[=+\-@\t\r]/;
const NUMBER = /^[+-]?[\d\s().-]+$/;
const cell = (value) => {
  if (value === null || value === undefined) return '';
  const text = String(value);
  const safe = RISKY.test(text) && !NUMBER.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};
/** `columns` maps each heading to how its value is read from a row. The mark at the start tells Excel it is UTF-8. */
export const toCsv = (columns, rows) => `\uFEFF${[Object.keys(columns), ...rows.map((row) => Object.values(columns).map((read) => read(row)))]
  .map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`;
