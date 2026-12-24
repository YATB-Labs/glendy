// Puts the starter styles' slides (src/server/styles/starter-catalog.ts) and the landing page's Part 1 carousel
// (src/lib/landing-yatb/r2-files.json) in R2, where the library, the landing page and
// the carousel draft model read them. The images are not in git: the first run downloads them from glendy's own site to
// .wrangler/. Rerunning overwrites R2 with the same bytes. Local R2 by default; --remote writes the
// deployed bucket, in the account CLOUDFLARE_ACCOUNT_ID names (.env.production.local).
// To change an image, put the new file in .wrangler/ at its path, set its size in the catalog or the JSON, and run both.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import landingFiles from '../src/lib/landing-yatb/r2-files.json' with { type: 'json' }
import { STARTER_STYLES } from '../src/server/styles/starter-catalog.ts'
import { deployEnv } from './deploy-config.ts'

// The project's own site, whoever deploys this copy: every deployment starts from the same slides.
const SOURCE = 'https://glendy.ai'
const cache = join(import.meta.dirname, '..', '.wrangler')

const where = process.argv.includes('--remote') ? '--remote' : '--local'
// --persist-to <dir> writes another local state, such as the verify template (scripts/verify-state.ts).
const persistAt = process.argv.indexOf('--persist-to')
const persist = persistAt > 0 ? ['--persist-to', process.argv[persistAt + 1]] : []
const account = deployEnv().CLOUDFLARE_ACCOUNT_ID
const files = [...STARTER_STYLES.flatMap((s) => s.slides), ...Object.entries(landingFiles).map(([path, sizeBytes]) => ({ path, sizeBytes }))]

await Promise.all(
  files.map(async ({ path, sizeBytes }) => {
    const file = join(cache, path)
    if (existsSync(file) && statSync(file).size === sizeBytes) return
    const response = await fetch(SOURCE + path)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok || bytes.length !== sizeBytes) throw new Error(`${SOURCE}${path}: HTTP ${response.status}, ${bytes.length} bytes; expected ${sizeBytes}`)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, bytes)
  }),
)

for (const { path } of files) {
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `glendy-media${path}`, '--file', join(cache, path), '--content-type', path.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg', where, ...persist], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, ...(account && { CLOUDFLARE_ACCOUNT_ID: account }) } })
  console.log(`put ${path.slice(1)}`)
}
console.log(`${files.length} files in ${where === '--remote' ? 'production' : 'local'} R2`)
