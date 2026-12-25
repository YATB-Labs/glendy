// End-to-end verification for MCP image content tools (get_photo of an upload and of a carousel photo, get_style with limit and cursor).
// Runs against a fresh local Cloudflare Worker (`vite dev`) with real local D1, R2, and IMAGES binding.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { freshState } from './verify-state.ts'

const run = Date.now()
const OUT_DIR = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `mcp-images-${run}`)
mkdirSync(OUT_DIR, { recursive: true })

const DEV_VARS = '.dev.vars'
const createdDevVars = !existsSync(DEV_VARS)
if (createdDevVars) {
  const secret = randomBytes(32).toString('base64')
  const tokenKey = randomBytes(32).toString('base64')
  const content = readFileSync('.dev.vars.example', 'utf8')
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${secret}`)
    .replace(/^TOKEN_ENCRYPTION_KEY=.*$/m, `TOKEN_ENCRYPTION_KEY=${tokenKey}`)
    .replace(/^BETTER_AUTH_URL=.*$/m, 'BETTER_AUTH_URL=http://localhost:3107')
  writeFileSync(DEV_VARS, content, { mode: 0o600 })
}

const devVars = parseEnv(readFileSync(DEV_VARS, 'utf8')) as Record<string, string | undefined>
const authUrl = devVars.BETTER_AUTH_URL?.trim()
if (!authUrl) throw new Error('BETTER_AUTH_URL missing from .dev.vars')
const BASE = new URL(authUrl).origin
const PORT = new URL(authUrl).port || '80'
const MCP_URL = `${BASE}/api/mcp`

const stateDir = (process.env.VERIFY_STATE ??= freshState(run))
console.log(`local state: ${stateDir}`)
console.log(`proof dir:   ${OUT_DIR}`)

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const tok1 = `glendy_at_${randomBytes(24).toString('hex')}`
const tok2 = `glendy_at_${randomBytes(24).toString('hex')}`
const ref1 = `glendy_rt_${randomBytes(24).toString('hex')}`
const ref2 = `glendy_rt_${randomBytes(24).toString('hex')}`
const future = Date.now() + 3600_000

const putR2 = (key: string, file: string, contentType: string) => {
  execFileSync(
    'npx',
    ['wrangler', 'r2', 'object', 'put', `glendy-media/${key}`, '--file', file, '--content-type', contentType, '--local', '--persist-to', stateDir],
    { stdio: 'ignore' },
  )
}

putR2('brands/mcp_b1/library/as_mcp1', 'public/brand/glendy-1024.png', 'image/png')
putR2('brands/mcp_b1/styles/mcp_st1/mcp_si1', 'public/brand/glendy-1024.png', 'image/png')
putR2('posts/mcp_po_inspo/slide-0.jpg', 'public/brand/glendy-1024.png', 'image/png')
putR2('brands/mcp_b1/exports/mcp_ex1/00.jpg', 'public/brand/glendy-1024.png', 'image/png')
putR2('brands/mcp_b1/conversions/mcp_cv1/photos/ph_mcp1.jpg', 'public/brand/glendy-1024.png', 'image/png')

const seedSql = `
INSERT INTO user (id, name, email, email_verified) VALUES
  ('mcp_u1', 'Ada MCP', 'ada-mcp@example.com', 1),
  ('mcp_u2', 'Ben MCP', 'ben-mcp@example.com', 1);
INSERT INTO brand (id, owner_user_id, name) VALUES
  ('mcp_b1', 'mcp_u1', 'Ada Studio'),
  ('mcp_b2', 'mcp_u2', 'Ben Studio');
INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, name, content_type, size_bytes, r2_key, width, height) VALUES
  ('as_mcp1', 'mcp_b1', 'mcp_u1', 'photo', 'upload', 'ready', 'glendy-1024.png', 'Glendy Mascot', 'image/png', 12000, 'brands/mcp_b1/library/as_mcp1', 1024, 1024);
INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES
  ('mcp_st1', 'mcp_b1', 'mcp_u1', 'MCP Visual Style', 'Warm editorial layout');
INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height) VALUES
  ('mcp_si1', 'mcp_st1', 0, 'brands/mcp_b1/styles/mcp_st1/mcp_si1', 'glendy-1024.png', 'image/png', 12000, 1024, 1024),
  ('mcp_si_starter', 'mcp_st1', 1, 'asset:/starter-styles/split-dialogue/v3/slide-01.jpg', 'slide-01.jpg', 'image/jpeg', 12000, 1080, 1350);
INSERT INTO post (id, platform, platform_post_id, permalink, media_type, process_status) VALUES
  ('mcp_po_inspo', 'instagram', 'ig_mcp_1', 'https://instagram.com/p/mcp1', 'carousel', 'ready'),
  ('mcp_po_vid', 'tiktok', 'tk_mcp_1', 'https://tiktok.com/@mcp/video/1', 'video', 'ready');
INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source) VALUES
  ('mcp_pa_slide', 'mcp_po_inspo', 'image', 0, 'posts/mcp_po_inspo/slide-0.jpg', 'image/jpeg', 12000, 'apify');
INSERT INTO carousel_style_post (style_id, post_id, added_by_user_id) VALUES
  ('mcp_st1', 'mcp_po_inspo', 'mcp_u1');
INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES
  ('mcp_cv1', 'mcp_b1', 'mcp_po_vid', 'mcp_u1', 'ready');
INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title, revision) VALUES
  ('mcp_cr1', 'mcp_cv1', 'mcp_b1', 'mcp_u1', 'draft', 'MCP Deck', 1);
INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES
  ('mcp_ex1', 'mcp_cr1', 1, '4:5', 'ready');
INSERT INTO carousel_export_image (export_id, ordinal, r2_key, width, height) VALUES
  ('mcp_ex1', 0, 'brands/mcp_b1/exports/mcp_ex1/00.jpg', 1080, 1350);
INSERT INTO carousel_style_carousel (style_id, carousel_id, slide_ordinals, added_by_user_id) VALUES
  ('mcp_st1', 'mcp_cr1', '[0]', 'mcp_u1');
INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, asset_id, r2_key, width, height) VALUES
  ('ph_mcp1', 'mcp_cv1', 'mcp_b1', 'library', NULL, 'as_mcp1', 'brands/mcp_b1/conversions/mcp_cv1/photos/ph_mcp1.jpg', 1024, 1024);
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES
  ('mcp_verify_client', 'Verify MCP Client', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
  ('mcp_g1', 'mcp_u1', 'mcp_verify_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${sha256(tok1)}', ${future}, '${sha256(ref1)}', ${future}),
  ('mcp_g2', 'mcp_u2', 'mcp_verify_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${sha256(tok2)}', ${future}, '${sha256(ref2)}', ${future});
`
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', seedSql], { stdio: 'ignore' })

let serverLog = ''
Object.assign(process.env, { BILLING_ENABLED: 'true' })
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
  env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir },
})
server.stdout.on('data', (d: Buffer) => (serverLog += d.toString()))
server.stderr.on('data', (d: Buffer) => (serverLog += d.toString()))

let checks = 0
function pass(msg: string) {
  checks += 1
  console.log(`✓ ${msg}`)
}

async function waitReady() {
  const deadline = Date.now() + 45_000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/`)
      if (res.ok) return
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
  return (await res.json()) as { result: Record<string, unknown> }
}

function assertJpegBlock(block: unknown, fileName: string, label: string) {
  const b = block as { type?: string; mimeType?: string; data?: string } | undefined
  if (b?.type !== 'image' || b.mimeType !== 'image/jpeg' || typeof b.data !== 'string') {
    throw new Error(`${label}: expected image/jpeg block, got ${JSON.stringify(block)}`)
  }
  const bytes = Buffer.from(b.data, 'base64')
  if (bytes.length < 100 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw new Error(`${label}: invalid JPEG header (${bytes.subarray(0, 4).toString('hex')}, len=${bytes.length})`)
  }
  writeFileSync(join(OUT_DIR, fileName), bytes)
  pass(`${label}: image/jpeg (${bytes.length} bytes, ff d8 ff -> ${fileName})`)
}

try {
  await waitReady()

  const init = await rpc(tok1, 'initialize', { protocolVersion: '2025-11-25' })
  if (init.result.protocolVersion !== '2025-11-25') throw new Error(`unexpected protocolVersion: ${String(init.result.protocolVersion)}`)
  pass(`initialize (${String(init.result.protocolVersion)})`)
  writeFileSync(join(OUT_DIR, 'initialize.json'), JSON.stringify(init, null, 2))
  const icons = (init.result.serverInfo as { icons?: { src: string; mimeType: string }[] }).icons ?? []
  if (icons.length === 0) throw new Error('serverInfo.icons is empty')
  // The icons point at production; fetch the same paths from this Worker to check they are served as PNGs.
  for (const { src, mimeType } of icons) {
    const res = await fetch(new URL(new URL(src).pathname, BASE))
    if (!res.ok || mimeType !== 'image/png' || !res.headers.get('content-type')?.startsWith('image/png')) {
      throw new Error(`serverInfo icon ${src}: HTTP ${res.status} ${res.headers.get('content-type')}`)
    }
  }
  pass(`serverInfo.icons: ${icons.length} PNGs, each served (-> initialize.json)`)

  const list = await rpc(tok1, 'tools/list')
  const tools = list.result.tools as { name: string; annotations?: { readOnlyHint?: boolean } }[]
  for (const name of ['get_photo', 'get_style']) {
    const tool = tools.find((t) => t.name === name)
    if (!tool || tool.annotations?.readOnlyHint !== true) throw new Error(`tool ${name} missing or not readOnlyHint`)
  }
  for (const gone of ['get_upload', 'get_style_image', 'get_carousel_photo']) if (tools.some((t) => t.name === gone)) throw new Error(`retired tool ${gone} still listed`)
  pass(`tools/list exposes get_photo and get_style read-only, and not the tools they replaced (${tools.length} total)`)

  // 1. get_photo of an upload
  const uploadRes = await rpc(tok1, 'tools/call', { name: 'get_photo', arguments: { photoId: 'as_mcp1' } })
  if (uploadRes.result.isError) throw new Error(`get_photo(upload) failed: ${JSON.stringify(uploadRes.result)}`)
  if ('data' in (uploadRes.result.structuredContent as Record<string, unknown>)) throw new Error('structuredContent leaked base64')
  assertJpegBlock((uploadRes.result.content as unknown[])[1], 'get_photo-upload.jpg', 'get_photo(as_mcp1)')

  // 2. get_style: every reference (uploaded + starter + made + inspiration = 4 images) with limit omitted
  const styleRes = await rpc(tok1, 'tools/call', { name: 'get_style', arguments: { styleId: 'mcp_st1' } })
  const styleContent = styleRes.result.content as unknown[]
  const styleStruct = styleRes.result.structuredContent as { references?: { kind: string; shown: boolean }[]; referenceCount?: number; nextCursor?: string | null }
  const kinds = styleStruct.references?.map((r) => `${r.kind}:${r.shown}`).join(',')
  if (styleRes.result.isError || styleStruct.referenceCount !== 4 || styleStruct.nextCursor !== null || kinds !== 'image:true,image:true,made:true,inspiration:true' || styleContent.length !== 5) {
    throw new Error(`get_style mismatch: ${JSON.stringify(styleStruct)}, blocks=${styleContent.length}`)
  }
  assertJpegBlock(styleContent[1], 'get_style-0-uploaded.jpg', 'get_style[0] uploaded')
  assertJpegBlock(styleContent[2], 'get_style-1-starter.jpg', 'get_style[1] starter')
  assertJpegBlock(styleContent[3], 'get_style-2-made.jpg', 'get_style[2] made')
  assertJpegBlock(styleContent[4], 'get_style-3-inspiration.jpg', 'get_style[3] inspiration')

  // get_style with limit: a portion, then the rest from nextCursor
  const head = await rpc(tok1, 'tools/call', { name: 'get_style', arguments: { styleId: 'mcp_st1', limit: 1 } })
  const headStruct = head.result.structuredContent as { nextCursor?: string | null }
  if (head.result.isError || (head.result.content as unknown[]).length !== 2 || headStruct.nextCursor !== '1') throw new Error(`get_style limit 1 mismatch: ${JSON.stringify(headStruct)}`)
  pass('get_style limit 1 returns 1 image and nextCursor "1"')
  const tail = await rpc(tok1, 'tools/call', { name: 'get_style', arguments: { styleId: 'mcp_st1', cursor: '1' } })
  const tailStruct = tail.result.structuredContent as { nextCursor?: string | null }
  if (tail.result.isError || (tail.result.content as unknown[]).length !== 4 || tailStruct.nextCursor !== null) throw new Error(`get_style cursor 1 mismatch: ${JSON.stringify(tailStruct)}`)
  pass('get_style cursor "1" returns the other 3 images and nextCursor null')

  // 3. get_photo of a carousel photo, by its id alone (PNG stored under .jpg key transformed to real JPEG)
  const photoRes = await rpc(tok1, 'tools/call', { name: 'get_photo', arguments: { photoId: 'ph_mcp1' } })
  if (photoRes.result.isError) throw new Error(`get_photo(carousel photo) failed: ${JSON.stringify(photoRes.result)}`)
  assertJpegBlock((photoRes.result.content as unknown[])[1], 'get_photo-carousel.jpg', 'get_photo(ph_mcp1)')

  // 4. Batch get_photo with billing on: the brand resolver runs before the tool, and a missing id stays a per-id error.
  const batchRes = await rpc(tok1, 'tools/call', { name: 'get_photo', arguments: { photoIds: ['as_mcp1', 'ph_nope', 'ph_mcp1'] } })
  const batchStruct = batchRes.result.structuredContent as { ok?: boolean; photos?: { ok?: boolean; error?: string; photoId?: string; photo?: { id?: string; photoId?: string } }[] }
  const batchPhotos = batchStruct.photos ?? []
  if (
    batchRes.result.isError ||
    batchStruct.ok !== true ||
    batchPhotos.length !== 3 ||
    batchPhotos[0]?.ok !== true ||
    batchPhotos[0]?.photo?.id !== 'as_mcp1' ||
    batchPhotos[1]?.ok !== false ||
    batchPhotos[1]?.error !== 'not_found' ||
    batchPhotos[1]?.photoId !== 'ph_nope' ||
    batchPhotos[2]?.ok !== true ||
    batchPhotos[2]?.photo?.photoId !== 'ph_mcp1'
  ) {
    throw new Error(`get_photo(photoIds) mismatch: ${JSON.stringify(batchRes.result)}`)
  }
  writeFileSync(join(OUT_DIR, 'get_photo-batch.json'), JSON.stringify(batchStruct, null, 2))
  assertJpegBlock((batchRes.result.content as unknown[])[1], 'get_photo-batch-upload.jpg', 'get_photo(photoIds) upload')
  assertJpegBlock((batchRes.result.content as unknown[])[2], 'get_photo-batch-carousel.jpg', 'get_photo(photoIds) carousel photo')
  pass('get_photo photoIds with billing on returns one result per id, including not_found')

  // 5. Cross-user authorization checks with mcp_u2 token
  for (const [toolName, args] of [
    ['get_photo', { photoId: 'as_mcp1' }],
    ['get_style', { styleId: 'mcp_st1' }],
    ['get_photo', { photoId: 'ph_mcp1' }],
  ] as const) {
    const denied = await rpc(tok2, 'tools/call', { name: toolName, arguments: args })
    const struct = denied.result.structuredContent as { error?: string }
    const blocks = denied.result.content as unknown[]
    if (!denied.result.isError || struct.error !== 'not_found' || blocks.length !== 1) {
      throw new Error(`cross-user ${toolName} not denied cleanly: ${JSON.stringify(denied.result)}`)
    }
    pass(`cross-user ${toolName} denied with not_found (no image block)`)
  }

  console.log(`PASS: ${checks} checks`)
} finally {
  if (server.pid) {
    try {
      process.kill(-server.pid, 'SIGTERM')
    } catch {
      // already exited
    }
  }
  if (createdDevVars) rmSync(DEV_VARS, { force: true })
}
