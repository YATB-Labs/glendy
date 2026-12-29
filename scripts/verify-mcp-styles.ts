// End-to-end verification for the MCP style writes (create_style, update_style, delete_style, create_starter_styles)
// over real JSON-RPC against a fresh local Cloudflare Worker (`vite dev`) with real local D1 and R2. It replays the
// request that started this work: save a finished carousel into the "YATB" style and remove its inspiration carousel.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { freshState } from './verify-state.ts'

const run = Date.now()
const OUT_DIR = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `mcp-styles-${run}`)
mkdirSync(OUT_DIR, { recursive: true })

const DEV_VARS = '.dev.vars'
const createdDevVars = !existsSync(DEV_VARS)
// Opt-in real scrape of one TikTok or Instagram carousel through Apify. It spends Apify credit, so it runs only when
// asked: VERIFY_INSPIRATION_URL=<post> infisical run --env=dev -- npm run verify:mcp-styles
const liveUrl = process.env.VERIFY_INSPIRATION_URL
if (liveUrl && !process.env.APIFY_API_TOKEN) throw new Error('VERIFY_INSPIRATION_URL needs APIFY_API_TOKEN in the environment')
if (createdDevVars) {
  const secret = randomBytes(32).toString('base64')
  const tokenKey = randomBytes(32).toString('base64')
  const content = readFileSync('.dev.vars.example', 'utf8')
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${secret}`)
    .replace(/^TOKEN_ENCRYPTION_KEY=.*$/m, `TOKEN_ENCRYPTION_KEY=${tokenKey}`)
    .replace(/^BETTER_AUTH_URL=.*$/m, 'BETTER_AUTH_URL=http://localhost:3144')
    .replace(/^APIFY_API_TOKEN=.*$/m, (line) => (liveUrl ? `APIFY_API_TOKEN=${process.env.APIFY_API_TOKEN}` : line))
    .replace(/^APIFY_API_ORIGIN=.*$/m, (line) => (liveUrl ? 'APIFY_API_ORIGIN=https://api.apify.com' : line))
  writeFileSync(DEV_VARS, content, { mode: 0o600 })
}

const devVars = parseEnv(readFileSync(DEV_VARS, 'utf8')) as Record<string, string | undefined>
const authUrl = devVars.BETTER_AUTH_URL?.trim()
if (!authUrl) throw new Error('BETTER_AUTH_URL missing from .dev.vars')
if (liveUrl && devVars.APIFY_API_ORIGIN?.includes('localhost')) throw new Error('VERIFY_INSPIRATION_URL needs the real APIFY_API_ORIGIN in .dev.vars')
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

putR2('brands/sty_b1/library/sty_as1', 'public/brand/glendy-1024.png', 'image/png')
putR2('brands/sty_b1/exports/sty_ex1/01.jpg', 'public/brand/glendy-1024.png', 'image/png')
putR2('brands/sty_b1/exports/sty_ex1/02.jpg', 'public/brand/glendy-1024.png', 'image/png')
putR2('posts/sty_po_inspo/slide-0.jpg', 'public/brand/glendy-1024.png', 'image/png')

const doc = JSON.stringify({ v: 1, title: 'Finished deck', aspect: '4:5', slides: [{ id: 'sl_slide0001', layers: [] }, { id: 'sl_slide0002', layers: [] }] })
const seedSql = `
INSERT INTO user (id, name, email, email_verified) VALUES
  ('sty_u1', 'Ada Styles', 'ada-styles@example.com', 1),
  ('sty_u2', 'Ben Styles', 'ben-styles@example.com', 1);
INSERT INTO brand (id, owner_user_id, name) VALUES ('sty_b1', 'sty_u1', 'Ada Studio'), ('sty_b2', 'sty_u2', 'Ben Studio');
INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, name, content_type, size_bytes, r2_key, width, height) VALUES
  ('sty_as1', 'sty_b1', 'sty_u1', 'photo', 'upload', 'ready', 'glendy-1024.png', 'Glendy Mascot', 'image/png', ${readFileSync('public/brand/glendy-1024.png').byteLength}, 'brands/sty_b1/library/sty_as1', 1024, 1024);
INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES ('sty_yatb', 'sty_b1', 'sty_u1', 'YATB', 'Bold headings.');
INSERT INTO post (id, platform, platform_post_id, permalink, media_type, process_status) VALUES
  ('sty_po_inspo', 'instagram', 'ig_sty_1', 'https://instagram.com/p/sty1', 'carousel', 'ready'),
  ('sty_po_vid', 'tiktok', 'tk_sty_1', 'https://tiktok.com/@sty/video/1', 'video', 'ready');
INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source) VALUES
  ('sty_pa_slide', 'sty_po_inspo', 'image', 0, 'posts/sty_po_inspo/slide-0.jpg', 'image/jpeg', 12000, 'apify');
INSERT INTO carousel_style_post (style_id, post_id, added_by_user_id) VALUES ('sty_yatb', 'sty_po_inspo', 'sty_u1');
INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('sty_cv1', 'sty_b1', 'sty_po_vid', 'sty_u1', 'ready');
INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title, revision, doc) VALUES
  ('sty_cr1', 'sty_cv1', 'sty_b1', 'sty_u1', 'draft', 'Finished deck', 1, '${doc}');
INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES ('sty_ex1', 'sty_cr1', 1, '4:5', 'ready');
INSERT INTO carousel_export_image (export_id, ordinal, r2_key, width, height) VALUES
  ('sty_ex1', 0, 'brands/sty_b1/exports/sty_ex1/01.jpg', 1080, 1350),
  ('sty_ex1', 1, 'brands/sty_b1/exports/sty_ex1/02.jpg', 1080, 1350);
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('sty_verify_client', 'Verify MCP Client', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
  ('sty_g1', 'sty_u1', 'sty_verify_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${sha256(tok1)}', ${future}, '${sha256(ref1)}', ${future}),
  ('sty_g2', 'sty_u2', 'sty_verify_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${sha256(tok2)}', ${future}, '${sha256(ref2)}', ${future});
`
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', seedSql], { stdio: 'ignore' })

let serverLog = ''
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

const transcript: { tool: string; arguments: unknown; result: unknown }[] = []
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose JSON-RPC results; a wrong shape fails a check
async function call(token: string, name: string, args: Record<string, unknown>): Promise<Record<string, any>> {
  const res = await rpc(token, 'tools/call', { name, arguments: args })
  // Image blocks are summarized so the transcript stays readable.
  const content = (res.result.content as { type: string; mimeType?: string; data?: string }[]).map((b) => (b.type === 'image' ? { type: 'image', mimeType: b.mimeType, bytes: Buffer.from(b.data ?? '', 'base64').length } : b))
  transcript.push({ tool: name, arguments: args, result: { isError: res.result.isError, structuredContent: res.result.structuredContent, content } })
  return { ...(res.result.structuredContent as object), isError: res.result.isError as boolean, blocks: content }
}
function expect(ok: unknown, msg: string, got: unknown) {
  if (!ok) throw new Error(`${msg}: ${JSON.stringify(got)}`)
  pass(msg)
}

try {
  await waitReady()
  const tools = (await rpc(tok1, 'tools/list')).result.tools as { name: string; annotations?: Record<string, boolean>; inputSchema?: { properties?: { title?: { maxLength?: number }; instructions?: { maxLength?: number } } } }[]
  const listed = Object.fromEntries(tools.map((t) => [t.name, t.annotations]))
  expect(['create_style', 'create_starter_styles', 'update_style', 'delete_style'].every((n) => n in listed) && listed.delete_style?.destructiveHint && listed.update_style?.destructiveHint, 'tools/list has the four style writes; delete_style and update_style are destructive', listed)
  const styleLimits = Object.fromEntries(tools.filter((t) => t.name === 'create_style' || t.name === 'update_style').map((t) => [t.name, { title: t.inputSchema?.properties?.title?.maxLength, instructions: t.inputSchema?.properties?.instructions?.maxLength }]))
  expect(styleLimits.create_style?.title === 60 && styleLimits.create_style?.instructions === 4000 && styleLimits.update_style?.title === 60 && styleLimits.update_style?.instructions === 4000, 'create_style and update_style declare title max 60 and instructions max 4000', styleLimits)

  // The request that started this work: save a finished carousel into "YATB" and remove its inspiration carousel.
  const before = await call(tok1, 'get_style', { styleId: 'sty_yatb' })
  expect(before.style.inspirationCarousels.length === 1 && before.style.madeCarousels.length === 0, 'before: YATB has 1 inspiration carousel and no Glendy-made carousel', before.style)
  const saved = await call(tok1, 'update_style', { styleId: 'sty_yatb', addCarousels: [{ carouselId: 'sty_cr1', slides: [2] }], removeInspirationPostIds: ['sty_po_inspo'], addUploadIds: ['sty_as1'] })
  expect(!saved.isError && saved.failed.length === 0 && saved.style.inspirationCarousels.length === 0 && saved.style.madeCarousels[0]?.carouselId === 'sty_cr1' && saved.style.images.length === 1, 'update_style saves the carousel, unlinks the inspiration carousel and copies the upload in', saved)
  const after = await call(tok1, 'get_style', { styleId: 'sty_yatb' })
  const kinds = after.references.map((r: { kind: string; shown: boolean }) => `${r.kind}:${r.shown}`).join(',')
  expect(kinds === 'image:true,made:true' && after.blocks.filter((b: { type: string }) => b.type === 'image').length === 2, 'get_style shows the copied upload and slide 2 of the saved carousel as JPEGs, and no inspiration slide', after.references)
  const again = await call(tok1, 'update_style', { styleId: 'sty_yatb', addCarousels: [{ carouselId: 'sty_cr1', slides: [2] }], addUploadIds: ['sty_as1'] })
  expect(again.style.images.length === 1 && again.style.madeCarousels.length === 1, 'repeating the same update_style changes nothing', again.style)
  const bad = await call(tok1, 'update_style', { styleId: 'sty_yatb', addCarousels: [{ carouselId: 'sty_cr1', slides: [9] }], addInspirationUrls: ['https://example.com/x'], imageOrder: ['nope'] })
  expect(!bad.isError && JSON.stringify(bad.failed) === JSON.stringify([{ field: 'addInspirationUrls', id: 'https://example.com/x', error: 'unsupported_url' }, { field: 'addCarousels', id: 'sty_cr1', error: 'bad_slides' }, { field: 'imageOrder', id: null, error: 'invalid_order' }]), 'bad steps come back in failed with typed errors', bad.failed)

  const denied = await call(tok2, 'update_style', { styleId: 'sty_yatb', title: 'Mine' })
  expect(denied.isError && denied.error === 'not_found', "another account's update_style answers not_found", denied)

  const overInstructions = 'x'.repeat(4001)
  const overCreate = await call(tok1, 'create_style', { title: 'Too long', instructions: overInstructions })
  const overUpdate = await call(tok1, 'update_style', { styleId: 'sty_yatb', instructions: overInstructions })
  const overTitle = await call(tok1, 'update_style', { styleId: 'sty_yatb', title: 't'.repeat(61) })
  const named = (answer: Record<string, unknown>, path: string, max: number, length: number) =>
    answer.isError === true &&
    answer.error === 'invalid_input' &&
    Array.isArray(answer.issues) &&
    (answer.issues as { path: string; expected: string; message: string }[]).some(
      (issue) => issue.path === path && issue.expected === `string with length <= ${max}` && issue.message.includes(`${length} characters`) && issue.message.includes(`limit is ${max}`),
    )
  expect(named(overCreate, 'instructions', 4000, 4001) && named(overUpdate, 'instructions', 4000, 4001) && named(overTitle, 'title', 60, 61), 'over-limit style text names the field, the length, and the limit', { overCreate, overUpdate, overTitle })
  const unchanged = await call(tok1, 'get_style', { styleId: 'sty_yatb' })
  expect(unchanged.style.instructions === 'Bold headings.' && unchanged.style.title === 'YATB', 'an over-limit write leaves the style alone', unchanged.style)

  const batchId = crypto.randomUUID()
  const made = await call(tok1, 'create_style', { batchId, title: 'Scratch', instructions: 'Quiet.' })
  const remade = await call(tok1, 'create_style', { batchId, title: 'Other' })
  expect(made.created === true && remade.created === false && remade.style.title === 'Scratch', 'create_style with a repeated batchId makes one style', { made: made.style?.id, remade: remade.style?.id })
  const emptied = await call(tok1, 'update_style', { styleId: 'sty_yatb', title: 'YATB v2', removeImageIds: [saved.style.images[0].id], removeCarouselIds: ['sty_cr1'] })
  expect(emptied.style.title === 'YATB v2' && emptied.style.images.length === 0 && emptied.style.madeCarousels.length === 0, 'update_style renames, deletes the image and takes the carousel out', emptied.style)
  const carousel = await call(tok1, 'get_carousel', { carouselId: 'sty_cr1' })
  expect(carousel.ok, 'the carousel taken out of the style still exists', carousel.status)
  const deleted = await call(tok1, 'delete_style', { styleId: batchId })
  const gone = await call(tok1, 'get_style', { styleId: batchId })
  expect(deleted.ok && gone.error === 'not_found', 'delete_style deletes the style; get_style then answers not_found', gone)
  const starters = await call(tok1, 'create_starter_styles', {})
  const startersAgain = await call(tok1, 'create_starter_styles', {})
  expect(starters.styleIds.length > 0 && startersAgain.styleIds.length === 0, `create_starter_styles adds ${starters.styleIds.length} starters once`, startersAgain)

  if (liveUrl) {
    const added = await call(tok1, 'update_style', { styleId: 'sty_yatb', addInspirationUrls: [liveUrl] })
    const postId = added.style?.inspirationCarousels[0]?.postId
    const twice = await call(tok1, 'update_style', { styleId: 'sty_yatb', addInspirationUrls: [liveUrl] })
    expect(postId && added.failed.length === 0 && twice.style.inspirationCarousels.length === 1, 'update_style links the live post once, even when sent twice', twice.style?.inspirationCarousels)
    let live: Awaited<ReturnType<typeof call>> = {}
    for (const deadline = Date.now() + 5 * 60_000; Date.now() < deadline; await new Promise((r) => setTimeout(r, 5000))) {
      live = (await call(tok1, 'get_style', { styleId: 'sty_yatb' })).style.inspirationCarousels[0]
      if (live.state !== 'processing') break
    }
    expect(live.state === 'ready' && live.slides.length > 1, `Apify scraped ${liveUrl} into a ready carousel of ${live.slides?.length} slides`, live)
    const shown = await call(tok1, 'get_style', { styleId: 'sty_yatb' })
    const inspo = shown.references.filter((r: { kind: string }) => r.kind === 'inspiration').length
    expect(inspo === live.slides.length && shown.blocks.filter((b: { type: string }) => b.type === 'image').length === inspo, `get_style returns all ${inspo} scraped slides as images`, shown.references)
    const unlinked = await call(tok1, 'update_style', { styleId: 'sty_yatb', removeInspirationPostIds: [postId] })
    expect(unlinked.style.inspirationCarousels.length === 0, 'update_style unlinks the scraped carousel', unlinked.style.inspirationCarousels)
  }

  console.log(`PASS: verify-mcp-styles (${checks} checks)`)
} finally {
  writeFileSync(join(OUT_DIR, 'transcript.json'), JSON.stringify(transcript, null, 2))
  console.log(`transcript:  ${join(OUT_DIR, 'transcript.json')}`)
  if (server.pid) {
    try {
      process.kill(-server.pid, 'SIGTERM')
    } catch {
      // already exited
    }
  }
  if (createdDevVars) rmSync(DEV_VARS, { force: true })
}
