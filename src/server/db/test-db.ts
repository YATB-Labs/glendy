// Test-only: an in-memory SQLite database with the migrations under drizzle/ applied, foreign keys on as in D1.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/sqlite-proxy'
import type { CarouselDoc } from '#/lib/carousel-doc'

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

type Method = 'run' | 'all' | 'values' | 'get'

/** D1 refuses a query with more bound parameters than this; SQLite allows thousands, so the harness enforces it. */
const D1_MAX_PARAMS = 100

function execute(db: DatabaseSync, sql: string, params: unknown[], method: Method) {
  if (params.length > D1_MAX_PARAMS) throw new Error(`D1 allows ${D1_MAX_PARAMS} bound parameters per query, got ${params.length}: ${sql.slice(0, 80)}`)
  const statement: StatementSync = db.prepare(sql)
  if (method === 'run') {
    statement.run(...(params as never[]))
    return { rows: [] }
  }
  statement.setReturnArrays(true) // node:sqlite's types still describe rows as objects
  return method === 'get'
    ? { rows: statement.get(...(params as never[])) as unknown as unknown[] }
    : { rows: statement.all(...(params as never[])) as unknown[] }
}

/** The migrated database behind Drizzle's async proxy driver, which behaves like the D1 driver. Batches are atomic. */
export function migratedDrizzle() {
  const { db: sqlite } = migratedDb()
  const db = drizzle(
    async (sql, params, method) => execute(sqlite, sql, params, method),
    async (batch) => {
      sqlite.exec('BEGIN')
      try {
        const results = batch.map((q) => execute(sqlite, q.sql, q.params, q.method))
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  )
  return { sqlite, db }
}

/** Saves `doc` as the carousel's draft, at revision 1. */
export function saveDraft(sqlite: DatabaseSync, carouselId: string, doc: CarouselDoc) {
  sqlite.prepare(`UPDATE carousel SET status = 'draft', doc = ?, title = ?, revision = 1 WHERE id = ?`).run(JSON.stringify(doc), doc.title, carouselId)
  sqlite
    .prepare(`INSERT INTO carousel_revision (carousel_id, revision, batch_id, actor_via, actor_user_id, ops, inverse) SELECT id, 1, 'draft-1', 'system', created_by_user_id, '[]', '[]' FROM carousel WHERE id = ?`)
    .run(carouselId)
}
