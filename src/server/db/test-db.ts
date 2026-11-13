// Test-only: an in-memory SQLite database with the migrations under drizzle/ applied, foreign keys on as in D1.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const MIGRATIONS = join(import.meta.dirname, '..', '..', '..', 'drizzle')
const migrationFiles = () => readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()

export function applyMigrations(db: DatabaseSync, files: readonly string[]) {
  for (const file of files) db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'))
}

/** `before`: stop before the migration whose file name starts with this prefix, to test a migration on old data. */
export function migratedDb({ before }: { before?: string } = {}) {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  const files = migrationFiles()
  const stop = before ? files.findIndex((f) => f.startsWith(before)) : files.length
  applyMigrations(db, files.slice(0, stop))
  return { db, pending: files.slice(stop) }
}
