// Publishes changelog entries to D1: each Markdown file is checked, then inserted, or updated when its slug exists.
// Usage: `npm run changelog:publish -- <yyyy-mm-dd>-<slug>.md... [--remote]`. Local D1 by default; --remote writes the
// deployed database, which CLOUDFLARE_ACCOUNT_ID and D1_DATABASE_ID name (.env.production.local). Format: README.md, Changelog.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { parseRelease } from '../src/lib/changelog.ts'
import { deployEnv } from './deploy-config.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  // --persist-to <dir> writes another local state, such as a verify run's.
  options: { remote: { type: 'boolean' }, 'persist-to': { type: 'string' } },
})
if (!positionals.length) throw new Error('Name at least one file: npm run changelog:publish -- <yyyy-mm-dd>-<slug>.md')

const text = (value: string | null | undefined) => (value ? `'${value.replaceAll("'", "''")}'` : 'NULL')
const statements = positionals.map((path) => {
  const r = parseRelease(path, readFileSync(path, 'utf8'))
  const columns = {
    slug: text(r.slug),
    title: text(r.title),
    date: text(r.date),
    version: text(r.version),
    category: text(JSON.stringify(r.category)),
    summary: text(r.summary),
    short_video_url: text(r.shortVideoUrl),
    long_video_url: text(r.longVideoUrl),
    pr_numbers: text(JSON.stringify(r.prNumbers)),
    in_app: String(Number(r.inApp)),
    body: text(r.body),
    updated_at: 'unixepoch() * 1000',
  }
  const names = Object.keys(columns)
  return `INSERT INTO changelog_entry (${names.join(', ')}) VALUES (${Object.values(columns).join(', ')}) ON CONFLICT (slug) DO UPDATE SET ${names.map((n) => `${n} = excluded.${n}`).join(', ')};`
})

const execute = (...target: string[]) =>
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', ...target, '--command', statements.join('\n')], { stdio: ['ignore', 'ignore', 'inherit'] })

if (values.remote) {
  const { CLOUDFLARE_ACCOUNT_ID: account_id, D1_DATABASE_ID: database_id } = deployEnv()
  if (!account_id || !database_id) throw new Error('Set CLOUDFLARE_ACCOUNT_ID and D1_DATABASE_ID in .env.production.local. See .env.example.')
  // By id: wrangler.jsonc has only a name, and a deployment's database can have another.
  const dir = mkdtempSync(join(tmpdir(), 'glendy-publish-'))
  try {
    const config = join(dir, 'wrangler.json')
    writeFileSync(config, JSON.stringify({ name: 'glendy', account_id, d1_databases: [{ binding: 'DB', database_name: 'glendy-db', database_id }] }))
    execute('--remote', '--config', config)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
} else execute('--local', ...(values['persist-to'] ? ['--persist-to', values['persist-to']] : []))
console.log(`published ${positionals.length} to ${values.remote ? 'production' : 'local'} D1`)
