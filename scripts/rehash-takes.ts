import { execFileSync } from 'node:child_process'
import type { Slide } from '#/lib/carousel-doc'
import { slideHash } from '#/lib/takes'

const where = process.argv[2]
if (where !== '--local' && where !== '--remote') throw new Error('usage: npx tsx scripts/rehash-takes.ts --local|--remote, once after the deploy that applies migration 0047: SQL cannot recompute the take hashes it makes stale')
const d1 = (sql: string) =>
  JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', where, '--json', '--command', sql], { encoding: 'utf8', maxBuffer: 256 * 1024 ** 2 }))[0].results as Record<string, string>[]

const takes = d1(`SELECT id, slide, content_hash AS hash FROM slide_take WHERE status = 'ready'`)
const stale: string[] = []
for (const take of takes) {
  const hash = await slideHash(JSON.parse(take.slide) as Slide)
  if (hash !== take.hash) stale.push(`UPDATE slide_take SET content_hash = '${hash}' WHERE id = '${take.id.replaceAll("'", "''")}';`)
}
if (stale.length) d1(stale.join('\n'))
console.log(`rehash-takes: ${stale.length} of ${takes.length} ready takes rehashed`)
