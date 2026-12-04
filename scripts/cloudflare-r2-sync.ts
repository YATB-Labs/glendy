import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { YATB_ACCOUNT_ID, YK_LABS_ACCOUNT_ID } from './wrangler-config.ts'

const bucket = 'glendy-media'
const httpHeaders = {
  cacheControl: 'cache-control',
  contentDisposition: 'content-disposition',
  contentEncoding: 'content-encoding',
  contentLanguage: 'content-language',
  contentType: 'content-type',
  cacheExpiry: 'expires',
}
const objectSchema = z.object({
  key: z.string(),
  etag: z.string(),
  size: z.number().int().nonnegative(),
  storage_class: z.string(),
  http_metadata: z.record(z.string(), z.string()),
  custom_metadata: z.record(z.string(), z.string()),
})
const listingSchema = z.object({
  success: z.literal(true),
  result: z.array(objectSchema),
  result_info: z.object({ is_truncated: z.boolean().optional(), cursor: z.string().nullish() }).optional(),
})
type R2Object = z.infer<typeof objectSchema>

function readCredential() {
  const tokenFile = process.env.GLENDY_CF_TOKEN_FILE
  const wranglerProfile = join(homedir(), 'Library/Preferences/.wrangler/config/default.toml')
  const file = tokenFile ?? wranglerProfile
  if ((statSync(file).mode & 0o077) !== 0) throw new Error('The R2 credential file must have mode 600.')
  const content = readFileSync(file, 'utf8')
  const token = tokenFile ? content.trim() : content.match(/^oauth_token\s*=\s*"([^"]+)"/m)?.[1]
  if (!token) throw new Error('Set GLENDY_CF_TOKEN_FILE or refresh the Wrangler login with wrangler whoami.')
  return token
}

function canonical(object: R2Object, contentHash?: string) {
  const sort = (values: Record<string, string>) => Object.entries(values).sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1)
  return JSON.stringify([object.key, object.size, contentHash ?? object.etag, object.storage_class,
    sort(object.http_metadata), sort(object.custom_metadata)])
}

function summarize(objects: Map<string, R2Object>, contentHashes: Map<string, string>) {
  const checksum = createHash('sha256')
  let bytes = 0
  let starterStyles = 0
  for (const key of [...objects.keys()].sort()) {
    const object = objects.get(key)
    if (!object) throw new Error('R2 listing changed while computing its checksum.')
    checksum.update(canonical(object, contentHashes.get(key)) + '\n')
    bytes += object.size
    if (key.startsWith('starter-styles/')) starterStyles++
  }
  return { objects: objects.size, bytes, starterStyles, sha256: checksum.digest('hex') }
}

export async function syncR2(mode: 'dry-run' | 'apply' | 'verify') {
  const token = readCredential()
  async function request(account: string, suffix: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${token}`)
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${bucket}/objects${suffix}`,
      { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(120_000) },
    )
    if (!response.ok) throw new Error(`R2 ${init.method ?? 'GET'} failed in ${account === YATB_ACCOUNT_ID ? 'YATB' : 'YK Labs'} (HTTP ${response.status}).`)
    return response
  }

  async function list(account: string) {
    const result = new Map<string, R2Object>()
    const cursors = new Set<string>()
    let query = new URLSearchParams({ per_page: '1000' })
    for (;;) {
      const page = listingSchema.safeParse(await (await request(account, `?${query}`)).json())
      if (!page.success) throw new Error('Unexpected R2 list response.')
      for (const object of page.data.result) {
        if (result.has(object.key)) throw new Error('Duplicate key in R2 listing. Retry the comparison.')
        result.set(object.key, object)
      }
      const { cursor, is_truncated } = page.data.result_info ?? {}
      if (!is_truncated) return result
      if (!cursor || cursors.has(cursor)) throw new Error('Missing or repeated R2 listing cursor.')
      cursors.add(cursor)
      query = new URLSearchParams({ per_page: '1000', cursor })
    }
  }

  function objectPath(key: string) {
    const segments = key.split('/')
    if (segments.some((segment) => segment === '.' || segment === '..')) {
      throw new Error('R2 REST transfer cannot address keys with dot path segments.')
    }
    return '/' + segments.map(encodeURIComponent).join('/')
  }
  async function readObject(account: string, object: R2Object) {
    const response = await request(account, objectPath(object.key))
    const etag = response.headers.get('etag')?.replaceAll('"', '')
    const body = Buffer.from(await response.arrayBuffer())
    if (body.length !== object.size ||
        (etag && etag !== object.etag) ||
        (!object.etag.includes('-') && createHash('md5').update(body).digest('hex') !== object.etag)) {
      throw new Error('An R2 object changed during download. Retry the comparison.')
    }
    return body
  }

  async function compare() {
    const [source, target] = await Promise.all([list(YK_LABS_ACCOUNT_ID), list(YATB_ACCOUNT_ID)])
    const fromHashes = new Map<string, string>()
    const toHashes = new Map<string, string>()
    for (const object of source.values()) {
      const existing = target.get(object.key)
      if (!existing || object.size !== existing.size || object.etag === existing.etag ||
          (!object.etag.includes('-') && !existing.etag.includes('-'))) continue
      // Multipart ETags depend on how the original upload was split. Compare bytes when those ETags differ.
      const from = await readObject(YK_LABS_ACCOUNT_ID, object)
      fromHashes.set(object.key, createHash('sha256').update(from).digest('hex'))
      const to = await readObject(YATB_ACCOUNT_ID, existing)
      toHashes.set(object.key, createHash('sha256').update(to).digest('hex'))
    }
    const missing = [...source.values()].filter((object) => !target.has(object.key))
    const changed = [...source.values()].filter((object) => {
      const existing = target.get(object.key)
      return existing && canonical(existing, toHashes.get(object.key)) !== canonical(object, fromHashes.get(object.key))
    })
    const extra = [...target.keys()].filter((key) => !source.has(key)).length
    return {
      missing, changed, extra, source: summarize(source, fromHashes), target: summarize(target, toHashes),
      multipartCompared: fromHashes.size,
    }
  }

  const { missing, changed, extra, ...proof } = await compare()
  console.log(JSON.stringify({
    r2: mode, ...proof, missing: missing.length, changed: changed.length, extra,
  }, null, 2))

  if (mode === 'verify' && (missing.length || changed.length || extra)) {
    throw new Error('R2 inventories differ.')
  }
  if (mode !== 'apply') return
  const copies = [...missing, ...changed]
  if (!copies.length && !extra) return

  for (const object of copies) {
    if (Object.keys(object.custom_metadata).length ||
        Object.keys(object.http_metadata).some((name) => !Object.hasOwn(httpHeaders, name)) ||
        (object.http_metadata.contentEncoding && object.http_metadata.contentEncoding !== 'identity')) {
      throw new Error('R2 copy needs an S3-compatible transfer for custom metadata or encoded objects.')
    }
  }

  let copied = 0
  for (const object of copies) {
    const body = await readObject(YK_LABS_ACCOUNT_ID, object)
    const headers = new Headers({ 'cf-r2-storage-class': object.storage_class })
    for (const [property, header] of Object.entries(httpHeaders)) {
      const value = object.http_metadata[property]
      if (value !== undefined) headers.set(header, value)
    }
    await request(YATB_ACCOUNT_ID, objectPath(object.key), { method: 'PUT', headers, body })
    copied++
  }

  const after = await compare()
  console.log(JSON.stringify({ r2: 'read-back', copied, source: after.source, target: after.target,
    multipartCompared: after.multipartCompared }, null, 2))
  if (after.source.sha256 !== after.target.sha256) {
    throw new Error('R2 read-back differs. Destination-only keys are preserved for review.')
  }
}
