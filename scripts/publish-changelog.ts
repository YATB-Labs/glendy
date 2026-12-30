// Saves or publishes changelog entries: each Markdown file is checked, its images go to R2, then its row in D1 is
// inserted or updated. Usage: README.md, Changelog.
//   npm run changelog:publish -- <yyyy-mm-dd>-<slug>.md... [--remote]           # live at once
//   npm run changelog:publish -- <file> --draft [--remote]                      # staff-only draft
//   npm run changelog:publish -- --release <slug> [--remote]                    # publish that saved draft as stored
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { parseArgs } from 'node:util'
import {
  changelogImageR2Key,
  changelogImageRef,
  CHANGELOG_PUBLIC_IMAGE_PREFIX,
  parseBody,
  parseRelease,
  rewriteChangelogImageUrls,
} from '../src/lib/changelog.ts'
import { deployEnv } from './deploy-config.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    remote: { type: 'boolean' },
    'persist-to': { type: 'string' },
    draft: { type: 'boolean' },
    release: { type: 'string' },
  },
})
if (values.draft && values.release) throw new Error('Use --draft with files, or --release <slug>, not both')
if (values.release) {
  if (positionals.length) throw new Error('Publish a stored draft with --release <slug> and no files')
} else if (!positionals.length) {
  throw new Error('Name at least one file: npm run changelog:publish -- <yyyy-mm-dd>-<slug>.md')
}

const text = (value: string | null | undefined) => (value ? `'${value.replaceAll("'", "''")}'` : 'NULL')
const IMAGE_TYPES: Record<string, string> = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif' }
const persist = values['persist-to'] ? ['--persist-to', values['persist-to']] : []

const wranglerEnv = (): NodeJS.ProcessEnv => {
  if (!values.remote) return process.env
  const { CLOUDFLARE_ACCOUNT_ID: account_id } = deployEnv()
  if (!account_id) throw new Error('Set CLOUDFLARE_ACCOUNT_ID and D1_DATABASE_ID in .env.production.local. See .env.example.')
  return { ...process.env, CLOUDFLARE_ACCOUNT_ID: account_id }
}

const remoteConfig = (): { dir: string; extra: string[] } | null => {
  if (!values.remote) return null
  const { CLOUDFLARE_ACCOUNT_ID: account_id, D1_DATABASE_ID: database_id } = deployEnv()
  if (!account_id || !database_id) throw new Error('Set CLOUDFLARE_ACCOUNT_ID and D1_DATABASE_ID in .env.production.local. See .env.example.')
  const dir = mkdtempSync(join(tmpdir(), 'glendy-publish-'))
  const config = join(dir, 'wrangler.json')
  writeFileSync(config, JSON.stringify({ name: 'glendy', account_id, d1_databases: [{ binding: 'DB', database_name: 'glendy-db', database_id }] }))
  return { dir, extra: ['--remote', '--config', config] }
}

const d1Target = (config: string[]) => (config.length ? config : ['--local', ...persist])
const r2Target = () => (values.remote ? ['--remote'] : ['--local', ...persist])

const d1Execute = (command: string, config: string[], json = false) =>
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', ...d1Target(config), ...(json ? ['--json'] : []), '--command', command], {
    encoding: 'utf8',
    stdio: json ? ['ignore', 'pipe', 'inherit'] : ['ignore', 'ignore', 'inherit'],
    env: wranglerEnv(),
  })

const d1Rows = (command: string, config: string[]): Record<string, unknown>[] => {
  const parsed: unknown = JSON.parse(d1Execute(command, config, true))
  const batch = Array.isArray(parsed) ? parsed[0] : parsed
  const results = batch && typeof batch === 'object' && 'results' in batch ? batch.results : undefined
  return Array.isArray(results) ? (results as Record<string, unknown>[]) : []
}

const putObject = (key: string, file: string, type: string) =>
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `glendy-media/${key}`, '--file', file, '--content-type', type, ...r2Target()], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: wranglerEnv(),
  })

const copyObject = (from: string, to: string, type: string, tmp: string) => {
  execFileSync('npx', ['wrangler', 'r2', 'object', 'get', `glendy-media/${from}`, '--file', tmp, ...r2Target()], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: wranglerEnv(),
  })
  putObject(to, tmp, type)
}

const imageType = (relative: string) => IMAGE_TYPES[extname(relative)]

const collectImages = (path: string, body: string) => {
  const images = new Map<string, { file: string; type: string; relative: string }>()
  for (const block of parseBody(body)) {
    if (block.kind !== 'image') continue
    const ref = changelogImageRef(block.src)
    const type = ref && imageType(ref.relative)
    if (!ref || !type) throw new Error(`${path}: ${block.src} must be ${CHANGELOG_PUBLIC_IMAGE_PREFIX}<file>, a ${Object.keys(IMAGE_TYPES).join(', ')}`)
    const file = join(dirname(path), ref.relative)
    if (!existsSync(file)) throw new Error(`${path}: ${block.src} needs the file ${file}`)
    images.set(ref.relative, { file, type, relative: ref.relative })
  }
  return images
}

const upsertSql = (path: string, draft: boolean) => {
  const r = parseRelease(path, readFileSync(path, 'utf8'))
  const images = collectImages(path, r.body)
  const body = rewriteChangelogImageUrls(r.body, draft)
  const columns: Record<string, string> = {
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
    body: text(body),
    updated_at: 'unixepoch() * 1000',
    published_at: draft ? 'NULL' : 'unixepoch() * 1000',
  }
  const names = Object.keys(columns)
  const assignments = names
    .filter((n) => n !== 'published_at')
    .map((n) => `${n} = excluded.${n}`)
    .concat(draft ? [] : ['published_at = coalesce(changelog_entry.published_at, excluded.published_at)'])
  const where = draft ? ' WHERE changelog_entry.published_at IS NULL' : ''
  return {
    slug: r.slug,
    images,
    sql: `INSERT INTO changelog_entry (${names.join(', ')}) VALUES (${Object.values(columns).join(', ')}) ON CONFLICT (slug) DO UPDATE SET ${assignments.join(', ')}${where};`,
  }
}

const config = remoteConfig()
try {
  const extra = config?.extra ?? []
  if (values.release) {
    const slug = values.release.replaceAll("'", "''")
    const [row] = d1Rows(`SELECT slug, body, published_at AS publishedAt FROM changelog_entry WHERE slug = '${slug}';`, extra)
    if (!row) throw new Error(`No changelog entry '${values.release}'`)
    if (row.publishedAt != null) throw new Error(`'${values.release}' is already published`)
    const body = String(row.body)
    const tmp = mkdtempSync(join(tmpdir(), 'glendy-changelog-copy-'))
    try {
      for (const block of parseBody(body)) {
        if (block.kind !== 'image') continue
        const ref = changelogImageRef(block.src)
        const type = ref && imageType(ref.relative)
        if (!ref || !type) throw new Error(`draft ${values.release}: ${block.src} is not a changelog image`)
        copyObject(changelogImageR2Key(ref.relative, true), changelogImageR2Key(ref.relative, false), type, join(tmp, ref.relative.replaceAll('/', '_')))
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
    d1Execute(
      `UPDATE changelog_entry SET body = replace(body, '/changelog-draft-media/', '/site/changelog/'), published_at = unixepoch() * 1000, updated_at = unixepoch() * 1000 WHERE slug = '${slug}' AND published_at IS NULL;`,
      extra,
    )
    console.log(`published stored draft ${values.release} to ${values.remote ? 'production' : 'local'} D1 and copied its images to public R2`)
  } else {
    const draft = Boolean(values.draft)
    const entries = positionals.map((path) => upsertSql(path, draft))
    if (draft) {
      const slugs = entries.map((e) => `'${e.slug.replaceAll("'", "''")}'`).join(', ')
      const live = d1Rows(`SELECT slug FROM changelog_entry WHERE slug IN (${slugs}) AND published_at IS NOT NULL;`, extra)
      if (live.length) throw new Error(`Refusing to save a draft over a published entry: ${live.map((r) => r.slug).join(', ')}`)
    }
    for (const entry of entries) {
      for (const image of entry.images.values()) putObject(changelogImageR2Key(image.relative, draft), image.file, image.type)
    }
    d1Execute(entries.map((e) => e.sql).join('\n'), extra)
    console.log(
      `${draft ? 'saved draft' : 'published'} ${positionals.length} to ${values.remote ? 'production' : 'local'} D1, with ${entries.reduce((n, e) => n + e.images.size, 0)} images in R2`,
    )
  }
} finally {
  if (config) rmSync(config.dir, { recursive: true, force: true })
}
