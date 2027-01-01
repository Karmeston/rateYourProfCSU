import { readFileSync, readdirSync } from 'node:fs';

const migrations = new URL('../../migrations/', import.meta.url);

// Apply production migrations in order to the caller's temporary D1 database.
// Trigger bodies can contain multiple statements. Keep each BEGIN ... END together.
export function migrationStatements(source) {
  return source.match(/\s*CREATE TRIGGER[\s\S]*?^END;|[^;]+;/gmi)?.filter(sql => sql.trim()) ?? [];
}
export async function migrate(db) {
  for (const name of readdirSync(migrations).filter((name) => name.endsWith('.sql')).sort()) {
    const source = readFileSync(new URL(name, migrations), 'utf8');
    // One RPC and one transaction per migration, even for large schema fixtures.
    const statements = migrationStatements(source).map(sql => db.prepare(sql));
    if (statements.length) await db.batch(statements);
  }
}
