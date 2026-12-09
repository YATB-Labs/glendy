// Puts the starter styles' slides (public/starter-styles/) in R2 at the same paths, where the carousel draft model
// reads a style's references from. Rerunning overwrites them with the same bytes. Local D1/R2 by default; --remote
// writes the production bucket. Run it whenever public/starter-styles/ changes.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const where = process.argv.includes('--remote') ? '--remote' : '--local'
// --persist-to <dir> writes another local state, such as the verify template (scripts/verify-state.ts).
const persistAt = process.argv.indexOf('--persist-to')
const persist = persistAt > 0 ? ['--persist-to', process.argv[persistAt + 1]] : []
const root = join(import.meta.dirname, '..', 'public')
const files = readdirSync(join(root, 'starter-styles'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.jpg')).sort()

for (const file of files) {
  const key = `starter-styles/${file}`
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `glendy-media/${key}`, '--file', join(root, key), '--content-type', 'image/jpeg', where, ...persist], { stdio: 'ignore' })
  console.log(`put ${key}`)
}
console.log(`${files.length} starter slides in ${where === '--remote' ? 'production' : 'local'} R2`)
