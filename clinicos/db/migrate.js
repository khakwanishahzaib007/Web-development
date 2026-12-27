import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('./migrations/', import.meta.url));

/**
 * Applies pending migrations in filename order, in one transaction: either the
 * schema is fully up to date afterwards or nothing changed. Servers starting
 * together take turns. Refuses to start when an already-applied file has been
 * edited, because the running schema would no longer match the source.
 */
export function migrate(db) {
  return db.tx(async () => {
    await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)`);
    const applied = new Map((await db.all('SELECT name, checksum FROM schema_migrations')).map((m) => [m.name, m.checksum]));
    const ran = [];
    const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
    for (const name of files) {
      const sql = readFileSync(DIR + name, 'utf8').replace(/\r\n/g, '\n');
      const checksum = createHash('sha256').update(sql).digest('hex');
      if (applied.has(name)) {
        if (applied.get(name) !== checksum) {
          throw new Error(`Migration ${name} was changed after it was applied. Add a new migration instead, or run "npm run db:reset" to rebuild a development database.`);
        }
        continue;
      }
      await db.exec(sql);
      await db.run('INSERT INTO schema_migrations (name, checksum, applied_at) VALUES (:name, :checksum, :at)', {
        name, checksum, at: new Date().toISOString(),
      });
      ran.push(name);
    }
    return { total: files.length, ran };
  });
}
