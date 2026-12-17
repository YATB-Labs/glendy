// Drives duplicate and layout board tools over real JSON-RPC against a fresh local Worker (`vite dev`, port 3142).
// Prints each call and the slice of the result that proves it; exits non-zero when an expectation fails.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { freshState } from './verify-state.ts'

const PORT = process.env.VERIFY_PORT ?? '3142'
const BASE = `http://localhost:${PORT}`
const MCP_URL = `${BASE}/api/mcp`
const createdDevVars = !existsSync('.dev.vars')
if (createdDevVars) {
  const content = readFileSync('.dev.vars.example', 'utf8')
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${randomBytes(32).toString('base64')}`)
    .replace(/^TOKEN_ENCRYPTION_KEY=.*$/m, `TOKEN_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`)
    .replace(/^BETTER_AUTH_URL=.*$/m, `BETTER_AUTH_URL=${BASE}`)
  writeFileSync('.dev.vars', content, { mode: 0o600 })
}
const stateDir = (process.env.VERIFY_STATE ??= freshState(Date.now()))
const token = `glendy_at_${randomBytes(24).toString('hex')}`
const hash = createHash('sha256').update(token).digest('hex')
const future = Date.now() + 3600_000
const seed = `
INSERT INTO user (id, name, email, email_verified) VALUES ('fr_u1', 'Ada', 'ada-fr@example.com', 1);
INSERT INTO brand (id, owner_user_id, name) VALUES ('fr_b1', 'fr_u1', 'Ada Studio');
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('fr_client', 'Verify', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
  ('fr_g1', 'fr_u1', 'fr_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${hash}', ${future}, '${hash}r', ${future});`
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', seed], { stdio: 'ignore' })
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: 'ignore', detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir } })

const OUT_DIR = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `mcp-frames-${Date.now()}`)
type Block = { type: string; data?: string; mimeType?: string; text?: string }
type View = { slots: (string | null)[]; slides: { id: string; layers: { text?: string }[] }[]; frames: { id: string; background: string; pos: { x: number; y: number }; layers: { text?: string }[] }[] }
const rpc = async (method: string, params: Record<string, unknown> = {}) => {
  const res = await fetch(MCP_URL, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return ((await res.json()) as { result: { structuredContent: Record<string, unknown>; tools?: { name: string; inputSchema: unknown }[] } }).result
}
const call = async (name: string, args: Record<string, unknown>) => {
  const out = (await rpc('tools/call', { name, arguments: args })).structuredContent
  console.log(`tools/call ${name} ${JSON.stringify(args)}\n  -> ${JSON.stringify(out)}`)
  return out
}
const expect = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`FAILED: ${what}`)
  console.log(`PASS ${what}`)
}

try {
  for (let i = 0; i < 150; i++) if (await fetch(`${BASE}/`).then((r) => r.ok, () => false)) break; else await new Promise((r) => setTimeout(r, 300))
  const tools = (await rpc('tools/list')).tools ?? []
  for (const [name, needle] of [['update_carousel', '"frame.duplicate"'], ['update_carousel', '"slide.addLayout"'], ['create_frame', '"layout"']] as const)
    expect(JSON.stringify(tools.find((t) => t.name === name)?.inputSchema).includes(needle), `tools/list: ${name} schema has ${needle}`)
  // update_carousel advertises only the ops it runs: frame content goes through create_frame and update_frame.
  const advertised = [...JSON.stringify(tools.find((t) => t.name === 'update_carousel')?.inputSchema).matchAll(/"op":\{"type":"string","const":"([^"]+)"/g)].map((m) => m[1]).sort()
  console.log(`tools/list update_carousel ops (${advertised.length}): ${advertised.join(', ')}`)
  const removed = ['pool.add', 'slide.replace', 'frame.unplace', 'layer.add', 'layer.update', 'layer.remove', 'layer.move']
  expect(advertised.length === 13 && removed.every((op) => !advertised.includes(op)), 'tools/list: update_carousel lists 13 ops, none that carry frame content')

  const carouselId = ((await call('create_carousel', { brandId: 'fr_b1', title: 'Frames' })) as { carousel: { id: string } }).carousel.id
  const view = async () => (await call('get_carousel', { carouselId })) as unknown as View

  const hook = (await call('create_frame', { carouselId, layout: 'hook', batchId: crypto.randomUUID() })) as { frameId: string }
  const again = await call('create_frame', { carouselId, layout: 'quote', layers: [{ type: 'text', text: 'Extra on top', x: 0.1, y: 0.1, w: 0.8, rotation: 0, opacity: 1, background: null, font: 'Inter', size: 0.05, weight: 700, color: '#ffffff', align: 'left', outline: '#000000' }], background: '#112233', x: 3, y: 3 })
  let v = await view()
  expect(v.frames.length === 2 && (v.frames.find((f) => f.id === hook.frameId)?.layers.length ?? 0) > 0, 'create_frame layout hook gives starting text layers')
  const quote = v.frames.find((f) => f.id === (again as { frameId: string }).frameId)
  expect(quote?.background === '#112233' && quote.pos.x === 3 && quote.layers.at(-1)?.text === 'Extra on top', 'layout + layers on top, explicit x/y and background win')

  const update = async (ops: unknown[], batchId?: string) => (await call('update_carousel', { carouselId, ops, ...(batchId && { batchId }) })) as { frameIds?: string[]; error?: string }
  const copy = { frameId: (await update([{ op: 'frame.duplicate', frameId: hook.frameId }])).frameIds![0] }
  v = await view()
  const orig = v.frames.find((f) => f.id === hook.frameId)!
  const dup = v.frames.find((f) => f.id === copy.frameId)!
  expect(dup.pos.y > orig.pos.y && dup.layers.length === orig.layers.length, 'duplicate of a board frame lands below the original with the same layers')

  const first = v.slots[0] as string
  const dupSlide = { frameId: (await update([{ op: 'frame.duplicate', frameId: first }])).frameIds![0] }
  v = await view()
  expect(v.slots[1] === dupSlide.frameId, 'duplicate of a Final Carousel slide lands right after it')

  const batchId = crypto.randomUUID()
  const cta = { frameId: (await update([{ op: 'slide.addLayout', layout: 'cta' }], batchId)).frameIds![0] }
  expect((await update([{ op: 'slide.addLayout', layout: 'cta' }], batchId)).frameIds?.[0] === cta.frameId, 'retry of the same batchId returns the same frameId')
  v = await view()
  expect(v.slots.filter((s) => s === cta.frameId).length === 1 && v.slots.length === 3, 'add_slide with layout adds one slide; retry lands once')
  expect((await update([{ op: 'frame.duplicate', frameId: 'sl_missing01' }])).error === 'slide_not_found', 'duplicate of an unknown frame is slide_not_found')
  const rejected = (await call('update_carousel', { carouselId, ops: [{ op: 'pool.add', x: 2.4, y: 1.3, slide: { id: 'sl_pooladd01', background: '#ffffff', layers: [] } }] })) as { error?: string; issues?: string[] }
  expect(rejected.error === 'invalid_input' && rejected.issues?.[0]?.includes('create_frame') === true, 'pool.add is invalid_input naming create_frame')

  // get_frame is a shared board tool: its image comes back inline as an MCP image block, next to JSON with no pixels.
  expect((await rpc('tools/list')).tools?.some((t) => t.name === 'get_frame') === true, 'tools/list: get_frame')
  // It also returns the frame's details, so an html layer comes back with its full markup next to the picture.
  const card = '<div style="padding:24px;border-radius:32px;background:#548cff;color:#ffffff;font:800 64px Inter;text-shadow:0 4px 0 #000000">Board frame card</div>'
  await call('update_frame', { carouselId, frameId: quote!.id, ops: [{ op: 'layer.add', slideId: quote!.id, layer: { id: 'ly_card0001', type: 'html', name: 'Card', x: 0.1, y: 0.6, w: 0.8, h: 0.2, rotation: 0, opacity: 1, html: card } }] })
  const storedCard = ((await view()).frames.find((f) => f.id === quote!.id)!.layers as { id?: string; html?: string }[]).find((l) => l.id === 'ly_card0001')?.html
  const slide1 = (await view()).slides[0] as unknown as { layers: unknown[]; background: string }
  mkdirSync(OUT_DIR, { recursive: true })
  for (const [label, args] of [['frame', { carouselId, frameId: quote!.id }], ['slide', { carouselId, slide: 1 }]] as const) {
    const res = (await rpc('tools/call', { name: 'get_frame', arguments: args })) as unknown as { content: Block[]; structuredContent: Record<string, unknown>; isError: boolean }
    const [text, image] = res.content
    const bytes = Buffer.from(image?.data ?? '', 'base64')
    expect(!res.isError && res.content.length === 2 && text?.type === 'text' && image?.type === 'image' && image.mimeType === 'image/jpeg', `get_frame by ${label}: text block then image/jpeg block`)
    expect(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.length > 1000 && !('data' in res.structuredContent) && !text?.text?.includes(image?.data ?? '!'), `get_frame by ${label}: ${bytes.length} byte JPEG, no base64 in the JSON`)
    const details = res.structuredContent as { slide: number | null; background?: string; layers?: { id: string; html?: string; text?: string }[] }
    expect(Array.isArray(details.layers) && typeof details.background === 'string', `get_frame by ${label}: details with background and ${details.layers?.length} layers`)
    if (label === 'frame') expect(details.slide === null && details.background === '#112233' && !!storedCard && details.layers!.find((l) => l.id === 'ly_card0001')?.html === storedCard, 'get_frame of an unplaced board frame: slide null, its html layer with the full markup get_carousel gives')
    else expect(details.slide === 1 && JSON.stringify(details.layers) === JSON.stringify(slide1.layers) && details.background === slide1.background, 'get_frame of slide 1: the same layers and background get_carousel gives')
    writeFileSync(join(OUT_DIR, `preview-${label}.jpg`), bytes)
    writeFileSync(join(OUT_DIR, `preview-${label}.json`), JSON.stringify(details, null, 2))
  }
  console.log(`previews in ${OUT_DIR}`)
  console.log('ALL PASS')
} finally {
  if (server.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
  if (createdDevVars) rmSync('.dev.vars', { force: true })
}
