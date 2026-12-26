/** Time zones as [id, readable name]. */
export function timezones() {
  const ids = new Set([...Intl.supportedValuesOf('timeZone'), 'UTC']);
  return [...ids].map((id) => [id, id.replaceAll('_', ' ')]).sort((a, b) => a[1].localeCompare(b[1]));
}
/** Currencies as [code, name]. Amounts are kept in hundredths, so three-decimal ones are left out, as on the server. */
export function currencies() {
  const names = new Intl.DisplayNames(undefined, { type: 'currency' });
  return Intl.supportedValuesOf('currency')
    .filter((code) => new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits <= 2)
    .map((code) => [code, `${code}, ${names.of(code)}`]);
}
