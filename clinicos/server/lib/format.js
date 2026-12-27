/** How dates, times and money read in messages that leave the app. */
export const longDate = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const clock = (time) => new Date(`2000-01-01T${time}:00Z`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
export const money = (cents, currency) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency, currencyDisplay: 'narrowSymbol', ...(cents % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {}),
}).format(cents / 100).replace(/\u00a0/g, ' ');
