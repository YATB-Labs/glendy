// Publishes changelog entries to D1: each Markdown file is checked, then inserted, or updated when its slug exists.
// Usage: `npm run changelog:publish -- <yyyy-mm-dd>-<slug>.md... [--remote]`. Local D1 by default; --remote writes the
// deployed database, in the account CLOUDFLARE_ACCOUNT_ID names (.env.production.local). Format: README.md, Changelog.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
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

const account = deployEnv().CLOUDFLARE_ACCOUNT_ID
const persist = values['persist-to'] ? ['--persist-to', values['persist-to']] : []
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', values.remote ? '--remote' : '--local', ...persist, '--command', statements.join('\n')], {
  stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, ...(account && { CLOUDFLARE_ACCOUNT_ID: account }) },
})
console.log(`published ${positionals.length} to ${values.remote ? 'production' : 'local'} D1`)
