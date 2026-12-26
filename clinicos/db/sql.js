export const digits = (value) => String(value ?? '').replace(/\D/g, '');

/** Wraps user text for LIKE ... ESCAPE '!' so % and _ match literally. */
export const like = (value) => `%${value.replace(/[!%_]/g, (c) => `!${c}`)}%`;

/** Builds ":p0, :p1" plus its params for an IN list. */
export function inList(values, prefix = 'in') {
  const params = Object.fromEntries(values.map((v, i) => [`${prefix}${i}`, v]));
  return { sql: values.map((_, i) => `:${prefix}${i}`).join(', '), params };
}
