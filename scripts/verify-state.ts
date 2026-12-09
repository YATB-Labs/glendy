// A fresh local Cloudflare state for each verify run, copied from a template that is migrated and seeded once.
// The template is keyed by the migrations and the starter slides, so a new migration or starter rebuilds it.
// Runs live in .wrangler/verify/run-<id>/; the newest is kept for a look after a failure, older ones are removed.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = '.wrangler/verify'

function templateKey() {
  const hash = createHash('sha256')
  for (const file of readdirSync('drizzle', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.sql')).sort()) {
    hash.update(file).update(readFileSync(join('drizzle', file)))
  }
  const starters = 'public/starter-styles'
  for (const file of readdirSync(starters, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.jpg')).sort()) {
    hash.update(file).update(String(statSync(join(starters, file)).size))
  }
  hash.update(readFileSync('scripts/starter-styles-r2.ts'))
  return hash.digest('hex').slice(0, 12)
}

function buildTemplate(dir: string) {
  const building = `${dir}.building`
  rmSync(building, { recursive: true, force: true })
  console.log(`building the verify state template ${dir} (migrations and starter slides; once per change to either)`)
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', building], { stdio: 'ignore', env: { ...process.env, CI: '1' } })
  execFileSync('node', ['scripts/starter-styles-r2.ts', '--persist-to', building], { stdio: 'ignore' })
  renameSync(building, dir)
}

/** Copies the template (building it first if needed) to a new run directory and returns that directory. */
export function freshState(run: string | number) {
  const template = join(ROOT, `template-${templateKey()}`)
  if (!existsSync(template)) buildTemplate(template)
  for (const entry of existsSync(ROOT) ? readdirSync(ROOT) : []) {
    const path = join(ROOT, entry)
    if (entry.startsWith('run-') || (entry.startsWith('template-') && path !== template)) rmSync(path, { recursive: true, force: true })
  }
  const dir = join(ROOT, `run-${run}`)
  cpSync(template, dir, { recursive: true })
  return dir
}
