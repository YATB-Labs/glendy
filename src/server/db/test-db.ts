// Test-only: an in-memory SQLite database with the migrations under drizzle/ applied, foreign keys on as in D1.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/sqlite-proxy'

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

const D1_MAX_BOUND = 100

/**
 * `inBatch`: return rows the way D1 returns a batch's, as objects keyed by column name that Drizzle turns back into
 * arrays. Two columns with one name collapse into one there, so a test catches a batched read that selects both.
 */
function execute(db: DatabaseSync, sql: string, params: unknown[], method: Method, inBatch = false) {
  // D1 binds at most 100 values to a statement; node:sqlite allows far more, which would hide a query D1 refuses.
  if (params.length > D1_MAX_BOUND) throw new Error(`too many SQL variables: ${params.length} (D1 binds at most ${D1_MAX_BOUND})`)
  const statement: StatementSync = db.prepare(sql)
  if (method === 'run') {
    statement.run(...(params as never[]))
    return { rows: [] }
  }
  if (inBatch) {
    const rows = (method === 'get' ? [statement.get(...(params as never[]))].filter(Boolean) : statement.all(...(params as never[]))) as Record<string, unknown>[]
    const arrays = rows.map((row) => Object.keys(row).map((k) => row[k]))
    return { rows: method === 'get' ? arrays[0] : arrays }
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
        const results = batch.map((q) => execute(sqlite, q.sql, q.params, q.method, true))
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

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`

/**
 * SQL that stores `doc` as a carousel's rows: its title and shape on the carousel, and a slot and a slide per slide.
 * Slide ids are global, so two carousels' documents need different ones.
 */
export const docRowsSql = (carouselId: string, doc: { title: string; aspect: string; slides: readonly { id: string; layers: readonly unknown[] }[] }) =>
  [
    `UPDATE carousel SET title = ${quote(doc.title)}, aspect = ${quote(doc.aspect)} WHERE id = ${quote(carouselId)};`,
    ...doc.slides.map(
      (s, i) =>
        `INSERT INTO carousel_slot (carousel_id, id, position) VALUES (${quote(carouselId)}, 'st_${i}', ${i + 1});
         INSERT INTO carousel_slide (id, carousel_id, slot_id, content) VALUES (${quote(s.id)}, ${quote(carouselId)}, 'st_${i}', ${quote(JSON.stringify(s.layers))});`,
    ),
  ].join('\n')

/**
 * The SQL that seeds a board with one post as its source, `${boardId}-s`, the way createBoard makes one, with the
 * post's processing at `status` (ready by default; null for a post never processed).
 */
export const boardSql = (boardId: string, brandId: string, postId: string, userId: string, status: string | null = 'ready') => `
  UPDATE post SET process_status = ${status === null ? 'NULL' : `'${status}'`} WHERE id = '${postId}';
  INSERT INTO board (id, brand_id, created_by_user_id) VALUES ('${boardId}', '${brandId}', '${userId}');
  INSERT INTO board_source (id, board_id, kind, post_id, added_by_user_id) VALUES ('${boardId}-s', '${boardId}', 'post', '${postId}', '${userId}');`
