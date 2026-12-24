// End-to-end verification for the Uploads library tools over MCP: list_uploads (brandId, sort, used, limit, cursor),
// get_photo (size, dimensions, carousels), update_upload, delete_uploads, and create_carousel with uploadIds.
// Runs against a fresh local Cloudflare Worker (`vite dev`) with local D1, R2 and IMAGES. Deleting an upload also drops its
// search vector, and Vectorize is remote-only, so this run keeps remote bindings (Wrangler login or CLOUDFLARE_API_TOKEN);
// it never writes a vector, and the ids it deletes are its own. Writes calls.json and the returned images to VERIFY_MEDIA.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { freshState } from './verify-state.ts'

const run = Date.now()
const OUT_DIR = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `mcp-uploads-${run}`)
mkdirSync(OUT_DIR, { recursive: true })

const devVars = parseEnv(readFileSync('.dev.vars', 'utf8')) as Record<string, string | undefined>
const authUrl = new URL(devVars.BETTER_AUTH_URL ?? '')
if (authUrl.hostname !== 'localhost') throw new Error('BETTER_AUTH_URL in .dev.vars must be a localhost URL for this run')
const BASE = authUrl.origin
const MCP_URL = `${BASE}/api/mcp`

const stateDir = (process.env.VERIFY_STATE ??= freshState(run))
console.log(`local state: ${stateDir}`)
console.log(`proof dir:   ${OUT_DIR}`)

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const tok1 = `glendy_at_${randomBytes(24).toString('hex')}`
const tok2 = `glendy_at_${randomBytes(24).toString('hex')}`
const future = Date.now() + 3600_000

// Five photos, uploaded a minute apart so newest/oldest order is fixed.
const PHOTOS = [
  ['up_1', 'Desk flat lay', '.wrangler/starter-styles/clean-breakdown/slide-01.jpg'],
  ['up_2', 'Coffee close-up', '.wrangler/starter-styles/editorial-guide/v3/slide-01.jpg'],
  ['up_3', 'City at night', '.wrangler/starter-styles/editorial-spotlight/v3/slide-01.jpg'],
  ['up_4', 'Notebook sketch', '.wrangler/starter-styles/scrapbook-editorial/v3/slide-01.jpg'],
  ['up_5', 'Two friends talking', '.wrangler/starter-styles/split-dialogue/v3/slide-01.jpg'],
] as const
const start = Date.now() - 3600_000
const rows = PHOTOS.map(([id, name, file], i) => {
  const key = `brands/upl_b1/library/${id}`
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `glendy-media/${key}`, '--file', file, '--content-type', 'image/jpeg', '--local', '--persist-to', stateDir], { stdio: 'ignore' })
  return `('${id}', 'upl_b1', 'upl_u1', 'photo', 'upload', 'ready', '${file.split('/').pop()}', '${name}', 'image/jpeg', ${statSync(file).size}, '${key}', 1080, 1350, ${start + i * 60_000})`
})

const seedSql = `
INSERT INTO user (id, name, email, email_verified) VALUES
  ('upl_u1', 'Ada Uploads', 'ada-uploads@example.com', 1),
  ('upl_u2', 'Ben Uploads', 'ben-uploads@example.com', 1);
INSERT INTO brand (id, owner_user_id, name) VALUES ('upl_b1', 'upl_u1', 'Ada Studio'), ('upl_b2', 'upl_u2', 'Ben Studio');
INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, name, content_type, size_bytes, r2_key, width, height, created_at) VALUES
  ${rows.join(',\n  ')};
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('upl_client', 'Verify MCP Client', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
  ('upl_g1', 'upl_u1', 'upl_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${sha256(tok1)}', ${future}, '${sha256(`r1${tok1}`)}', ${future}),
  ('upl_g2', 'upl_u2', 'upl_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${sha256(tok2)}', ${future}, '${sha256(`r2${tok2}`)}', ${future});
`
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', seedSql], { stdio: 'ignore' })

let serverLog = ''
const server = spawn('npx', ['vite', 'dev', '--port', authUrl.port, '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
  env: { ...process.env, GLENDY_LOCAL_BINDINGS: undefined, VERIFY_STATE: stateDir },
})
server.stdout.on('data', (d: Buffer) => (serverLog += d.toString()))
server.stderr.on('data', (d: Buffer) => (serverLog += d.toString()))

const calls: { tool: string; arguments: unknown; result: unknown; images: number }[] = []
let checks = 0
function check(ok: boolean, msg: string, detail?: unknown) {
  if (!ok) throw new Error(`${msg}: ${JSON.stringify(detail)}`)
  checks += 1
  console.log(`✓ ${msg}`)
}

async function waitReady() {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${BASE}/`)).ok) return
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Dev server on ${BASE} did not become ready:\n${serverLog}`)
}

async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`)
  return ((await res.json()) as { result: Record<string, unknown> }).result
}

type Content = { type: string; data?: string }[]
type Upload = { uploadId: string; name: string; width: number; height: number; carouselCount: number; createdAt: string }
/** The parts of the tools' structured results this script reads. */
type Result = {
  uploads: Upload[]
  nextCursor?: string | null
  carousel: { id: string }
  photo: { sizeBytes: number; width: number; carousels?: { carouselId: string }[] }
  deleted?: string[]
  missing?: string[]
}
async function call(name: string, args: Record<string, unknown>, token = tok1) {
  const result = await rpc(token, 'tools/call', { name, arguments: args })
  const content = result.content as Content
  const images = content.filter((c) => c.type === 'image')
  images.forEach((img, i) => writeFileSync(join(OUT_DIR, `${calls.length + 1}-${name}-${i}.jpg`), Buffer.from(img.data ?? '', 'base64')))
  calls.push({ tool: name, arguments: args, result: result.structuredContent, images: images.length })
  return { s: result.structuredContent as Result, isError: result.isError === true, images: images.length }
}

const ids = (s: Result) => s.uploads.map((u) => u.uploadId)

try {
  await waitReady()
  await rpc(tok1, 'initialize', { protocolVersion: '2025-11-25' })

  const tools = (await rpc(tok1, 'tools/list')).tools as { name: string; inputSchema: { properties: Record<string, unknown> }; annotations?: Record<string, boolean> }[]
  const byName = new Map(tools.map((t) => [t.name, t]))
  const find = byName.get('list_uploads')
  check(['brandId', 'carouselId', 'sort', 'used', 'limit', 'cursor'].every((k) => k in (find?.inputSchema.properties ?? {})), 'tools/list: list_uploads takes brandId, sort, used, limit, cursor', find?.inputSchema)
  check(byName.get('update_upload')?.annotations?.idempotentHint === true, 'tools/list: update_upload is listed, idempotent')
  check(byName.get('delete_uploads')?.annotations?.destructiveHint === true, 'tools/list: delete_uploads is listed, destructive')
  check('uploadIds' in (byName.get('create_carousel')?.inputSchema.properties ?? {}), 'tools/list: create_carousel takes uploadIds')

  const oldest = await call('list_uploads', { brandId: 'upl_b1', sort: 'oldest', limit: 2 })
  check(ids(oldest.s).join() === 'up_1,up_2' && typeof oldest.s.nextCursor === 'string', 'list_uploads brandId, oldest, limit 2 → up_1, up_2 + nextCursor', oldest.s)
  const rest = await call('list_uploads', { brandId: 'upl_b1', sort: 'oldest', limit: 2, cursor: oldest.s.nextCursor })
  check(ids(rest.s).join() === 'up_3,up_4', 'list_uploads cursor → up_3, up_4', rest.s)
  const first = oldest.s.uploads[0]
  check(first.width === 1080 && first.height === 1350 && first.carouselCount === 0 && typeof first.createdAt !== 'undefined', 'list_uploads items carry width, height, carouselCount, createdAt', first)

  const made = await call('create_carousel', { brandId: 'upl_b1', title: 'From my uploads', uploadIds: ['up_5', 'up_2', 'up_4'], requestId: randomUUID() })
  check(!made.isError && Boolean(made.s.carousel?.id), 'create_carousel uploadIds [up_5, up_2, up_4] → new carousel', made.s)
  const carouselId = made.s.carousel.id as string
  const board = await call('get_carousel', { carouselId })
  check(!board.isError, 'get_carousel reads the new carousel', board.s)
  const slide1 = await call('get_frame', { carouselId, slide: 1 })
  const slide3 = await call('get_frame', { carouselId, slide: 3 })
  check(slide1.images === 1 && slide3.images === 1, 'get_frame slide 1 and 3 render the uploaded photos', [slide1.s, slide3.s])

  const used = await call('list_uploads', { brandId: 'upl_b1', used: 'used' })
  check(ids(used.s).sort().join() === 'up_2,up_4,up_5', 'list_uploads used → the 3 uploads now in a carousel', used.s)
  const unused = await call('list_uploads', { brandId: 'upl_b1', used: 'unused' })
  check(ids(unused.s).sort().join() === 'up_1,up_3', 'list_uploads unused → the other 2', unused.s)

  const detail = await call('get_photo', { photoId: 'up_5' })
  const u = detail.s.photo
  check(detail.images === 1 && u.sizeBytes > 0 && u.width === 1080 && u.carousels?.[0]?.carouselId === carouselId, 'get_photo up_5 → size, dimensions, used in the new carousel, image', u)

  const renamed = await call('update_upload', { uploadId: 'up_1', name: 'Desk, morning light' })
  check(!renamed.isError, 'update_upload up_1', renamed.s)
  const after = await call('list_uploads', { brandId: 'upl_b1', sort: 'oldest', limit: 1 })
  check(after.s.uploads[0].name === 'Desk, morning light', 'list_uploads shows the new name', after.s)

  const foreign = await call('delete_uploads', { uploadIds: ['up_3'] }, tok2)
  check(foreign.isError || (foreign.s.deleted?.length === 0 && foreign.s.missing?.[0] === 'up_3'), "another account can't delete up_3", foreign.s)
  const del = await call('delete_uploads', { uploadIds: ['up_1', 'up_3'] })
  check(del.s.deleted?.sort().join() === 'up_1,up_3', 'delete_uploads [up_1, up_3]', del.s)
  const again = await call('delete_uploads', { uploadIds: ['up_1', 'up_3'] })
  check(!again.isError && again.s.deleted?.length === 0, 'delete_uploads again is a no-op', again.s)
  const left = await call('list_uploads', { brandId: 'upl_b1' })
  check(ids(left.s).join() === 'up_5,up_4,up_2', 'list_uploads newest → the 3 left', left.s)

  writeFileSync(join(OUT_DIR, 'calls.json'), JSON.stringify(calls, null, 2))
  console.log(`PASS: ${checks} checks`)
} catch (error) {
  console.error(serverLog.split('\n').slice(-30).join('\n'))
  throw error
} finally {
  if (server.pid) {
    try {
      process.kill(-server.pid, 'SIGTERM')
    } catch {
      // already exited
    }
  }
}
