// Publishes changelog entries: each Markdown file is checked, its images go to R2, then its row in D1 is inserted, or
// updated when its slug exists. Usage: `npm run changelog:publish -- <yyyy-mm-dd>-<slug>.md... [--remote]`. Local by
// default; --remote writes the deployed bucket and database, which CLOUDFLARE_ACCOUNT_ID and D1_DATABASE_ID name
// (.env.production.local). Format: README.md, Changelog.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { parseBody, parseRelease } from '../src/lib/changelog.ts'
import { deployEnv } from './deploy-config.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  // --persist-to <dir> writes another local state, such as a verify run's.
  options: { remote: { type: 'boolean' }, 'persist-to': { type: 'string' } },
})
if (!positionals.length) throw new Error('Name at least one file: npm run changelog:publish -- <yyyy-mm-dd>-<slug>.md')

const text = (value: string | null | undefined) => (value ? `'${value.replaceAll("'", "''")}'` : 'NULL')
// The /site route serves the bucket's site/ files. An image at /site/changelog/<file> is read from <file> beside the entry.
const IMAGES = '/site/changelog/'
const IMAGE_TYPES: Record<string, string> = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif' }
const images = new Map<string, { file: string; type: string }>()
const statements = positionals.map((path) => {
  const r = parseRelease(path, readFileSync(path, 'utf8'))
  for (const block of parseBody(r.body)) {
    if (block.kind !== 'image') continue
    const file = join(dirname(path), block.src.slice(IMAGES.length))
    const type = IMAGE_TYPES[extname(file)]
    if (!block.src.startsWith(IMAGES) || !type) throw new Error(`${path}: ${block.src} must be ${IMAGES}<file>, a ${Object.keys(IMAGE_TYPES).join(', ')}`)
    if (!existsSync(file)) throw new Error(`${path}: ${block.src} needs the file ${file}`)
    images.set(block.src, { file, type })
  }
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

const persist = values['persist-to'] ? ['--persist-to', values['persist-to']] : []
// Before the rows, so that a live entry never points at a missing image.
const putImages = (env: NodeJS.ProcessEnv, ...target: string[]) => {
  for (const [src, { file, type }] of images)
    execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `glendy-media${src}`, '--file', file, '--content-type', type, ...target], { stdio: ['ignore', 'ignore', 'inherit'], env })
}
const execute = (...target: string[]) =>
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', ...target, '--command', statements.join('\n')], { stdio: ['ignore', 'ignore', 'inherit'] })

if (values.remote) {
  const { CLOUDFLARE_ACCOUNT_ID: account_id, D1_DATABASE_ID: database_id } = deployEnv()
  if (!account_id || !database_id) throw new Error('Set CLOUDFLARE_ACCOUNT_ID and D1_DATABASE_ID in .env.production.local. See .env.example.')
  putImages({ ...process.env, CLOUDFLARE_ACCOUNT_ID: account_id }, '--remote')
  // By id: wrangler.jsonc has only a name, and a deployment's database can have another.
  const dir = mkdtempSync(join(tmpdir(), 'glendy-publish-'))
  try {
    const config = join(dir, 'wrangler.json')
    writeFileSync(config, JSON.stringify({ name: 'glendy', account_id, d1_databases: [{ binding: 'DB', database_name: 'glendy-db', database_id }] }))
    execute('--remote', '--config', config)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
} else {
  putImages(process.env, '--local', ...persist)
  execute('--local', ...persist)
}
console.log(`published ${positionals.length} to ${values.remote ? 'production' : 'local'} D1, with ${images.size} images in R2`)
