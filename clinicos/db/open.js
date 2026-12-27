/** Opens whichever database is configured: PostgreSQL when there is an address, a SQLite file otherwise. */
export async function openDatabase({ databaseUrl, databaseFile }, options) {
  if (databaseUrl) return (await import('./postgres.js')).openPostgres(databaseUrl, options);
  return (await import('./client.js')).openSqlite(databaseFile, options);
}
