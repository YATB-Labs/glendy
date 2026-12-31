// Fails when a migration drops a table that other tables reference. drizzle-kit rebuilds a table
// (create __new_x, copy, DROP TABLE x, rename) to change a CHECK or column type, and on D1 that drop
// cascade-deletes every child row while the migration still reports success. Also fails when a migration adds a column
// with a computed default: SQLite refuses that once the table has rows, so it passes on an empty database and stops the deploy.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type Migration = { name: string; sql: string }

const REFERENCES = /REFERENCES\s+[`"]?(\w+)[`"]?/gi
const DROP_TABLE = /DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?[`"]?(\w+)[`"]?/gi
// Rebuilds accepted on purpose. 0013 made post the hub before launch (2026-11-24): no production data to lose. 0025
// replaced conversions with boards (2026-12-05): Thomas approved wiping carousel and conversion data, and it deletes
// those rows before it rebuilds or drops their tables. 0026 replaced each carousel's conversations with the board chat
// (2026-12-05): under the same approval, it deletes every board before it drops the conversation tables. 0027 rebuilds
// glendy_turn without carousel_id (2026-12-05) while no table references it: glendy_task, the first, is created after.
// 0041 reverts the boards work (2026-12-07, Thomas's call): it deletes every board and carousel before it drops or
// rebuilds their tables, and the one rebuild that keeps rows, carousel_style_image, has no child table. 0051 rebuilds
// publish_job without media_id (2026-12-09) while no table references it: publish_job_media, the first, is created after,
// and every job keeps its row and its file. 0078 drops the retired billing tables (2026-12-22, Thomas's call), each lookup
// table after the last table that references it. 0096 rebuilds carousel_comment (2026-12-28) while no table references it:
// its messages wait in a table without a foreign key, and every row is kept (tested in src/server/db/schema.test.ts).
const ALLOWED = new Set([
  '0013_post_hub.sql',
  '0025_boards_and_sources.sql',
  '0026_board_chat.sql',
  '0027_glendy_tasks.sql',
  '0041_revert_carousel_boards.sql',
  '0051_publish_job_media.sql',
  '0078_drop_retired_billing_tables.sql',
  '0096_board_comments.sql',
])

export function unsafeDrops(migrations: readonly Migration[]): string[] {
  const referenced = new Set(migrations.flatMap((m) => [...m.sql.matchAll(REFERENCES)].map((r) => r[1])))
  return migrations.filter((m) => !ALLOWED.has(m.name)).flatMap((m) =>
    [...m.sql.matchAll(DROP_TABLE)]
      .map((d) => d[1])
      .filter((table) => referenced.has(table))
      .map(
        (table) =>
          `${m.name}: drops \`${table}\`, which other tables reference. On D1 that deletes their rows. ` +
          'Add a column and backfill it instead of rebuilding the table.',
      ),
  )
}

const COMPUTED_DEFAULT = /ALTER\s+TABLE\s+[`"]?(\w+)[`"]?\s+ADD\s+(?:COLUMN\s+)?[`"]?(\w+)[`"]?[^;]*?\sDEFAULT\s*(?:\(|CURRENT_)/gi

export function computedDefaults(migrations: readonly Migration[]): string[] {
  return migrations.flatMap((m) =>
    [...m.sql.matchAll(COMPUTED_DEFAULT)].map(
      ([, table, column]) =>
        `${m.name}: adds \`${table}\`.\`${column}\` with a computed default, which SQLite refuses once the table has rows. ` +
        'Add the column without a default and backfill it with an UPDATE.',
    ),
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = join(import.meta.dirname, '..', 'drizzle')
  const migrations = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(dir, name), 'utf8') }))
  const problems = [...unsafeDrops(migrations), ...computedDefaults(migrations)]
  for (const p of problems) console.error(p)
  if (problems.length > 0) process.exit(1)
  console.log("check-migrations: no migration rebuilds a referenced table or adds a column with a computed default")
}
