// Drives duplicate and layout board tools over real JSON-RPC against a fresh local Worker (`vite dev`, port 3142).
// Prints each call and the slice of the result that proves it; exits non-zero when an expectation fails.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { jpegSize } from '../src/lib/jpeg.ts'
import { codeSentTo, hydrated, submitWhenTurnstileReady } from './verify-harness.ts'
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
INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('fr_u1', 'Ada', 'creator', ${Date.now()});
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('fr_client', 'Verify', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
  ('fr_g1', 'fr_u1', 'fr_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${hash}', ${future}, '${hash}r', ${future});`
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', seed], { stdio: 'ignore' })
let serverLog = ''
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir } })
for (const out of [server.stdout, server.stderr]) out.on('data', (d: Buffer) => (serverLog += d.toString()))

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

  const extra = { type: 'text', text: 'Extra on top', x: 0.1, y: 0.1, w: 0.8, rotation: 0, opacity: 1, background: null, font: 'Inter', size: 0.05, weight: 700, color: '#ffffff', align: 'left', outline: '#000000' }
  const createArgs = { carouselId, batchId: crypto.randomUUID(), frames: [{ layout: 'hook' }, { layout: 'quote', layers: [extra], background: '#112233', x: 3, y: 3 }] }
  const made = (await call('create_frame', createArgs)) as { frameIds: string[]; revision: number }
  expect(made.frameIds.length === 2, 'create_frame makes two frames in one call')
  const retried = (await call('create_frame', createArgs)) as typeof made
  expect(retried.revision === made.revision && retried.frameIds.join() === made.frameIds.join(), 'create_frame retry of the same batchId returns the same frameIds and revision')
  const hook = { frameId: made.frameIds[0] }
  let v = await view()
  expect(v.frames.length === 2 && (v.frames.find((f) => f.id === hook.frameId)?.layers.length ?? 0) > 0, 'create_frame layout hook gives starting text layers')
  const quote = v.frames.find((f) => f.id === made.frameIds[1])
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
  const rejected = (await call('update_carousel', { carouselId, ops: [{ op: 'pool.add', x: 2.4, y: 1.3, slide: { id: 'sl_pooladd01', background: '#ffffff', layers: [] } }] })) as { error?: string; issues?: { message: string }[] }
  expect(rejected.error === 'invalid_input' && rejected.issues?.[0]?.message.includes('create_frame') === true, 'pool.add is invalid_input naming create_frame')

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

  // 16:9 over MCP: created, reshaped and undone, and duplicated, on a 1080 × 607.5 canvas that renders at 1920 × 1080.
  const canvasOf = async (id: string) => {
    const { canvas } = (await call('get_carousel', { carouselId: id })) as { canvas: { width: number; height: number } }
    return `${canvas.width}x${canvas.height}`
  }
  const wide = ((await call('create_carousel', { brandId: 'fr_b1', title: 'Landscape', aspect: '16:9' })) as { carousel: { id: string } }).carousel.id
  expect((await canvasOf(wide)) === '1080x607.5', 'create_carousel at 16:9 has a 1080 × 607.5 canvas')
  const shaped = (await call('update_carousel', { carouselId: wide, ops: [{ op: 'doc.setAspect', aspect: '9:16' }] })) as { ok?: boolean }
  expect(shaped.ok === true && (await canvasOf(wide)) === '1080x1920', 'update_carousel doc.setAspect turns it 9:16')
  const undone = (await call('undo_carousel', { carouselId: wide })) as { ok?: boolean }
  expect(undone.ok === true && (await canvasOf(wide)) === '1080x607.5', 'undo_carousel turns it back to 16:9')
  const wideCopy = ((await call('duplicate_carousel', { carouselId, aspect: '16:9' })) as { carousel: { id: string } }).carousel.id
  expect((await canvasOf(wideCopy)) === '1080x607.5' && (await canvasOf(carouselId)) === '1080x1350', 'duplicate_carousel to 16:9 makes a landscape copy and leaves the original 4:5')
  // Then the agent rearranges the copy for its new shape, and the original's layer stays where it was.
  type Placed = { slides: { id: string; layers: { id: string; left: number; top: number }[] }[] }
  const layersOf = async (id: string) => ((await call('get_carousel', { carouselId: id })) as Placed).slides.find((s) => s.layers.length > 0)!
  const [crowded, originalBefore] = [await layersOf(wideCopy), await layersOf(carouselId)]
  const moved = (await call('update_frame', { carouselId: wideCopy, frameId: crowded.id, ops: [{ op: 'layer.update', slideId: crowded.id, layerId: crowded.layers[0].id, patch: { x: 0.05, y: 0.1 } }] })) as { ok?: boolean }
  const after = (await layersOf(wideCopy)).layers[0]
  expect(moved.ok === true && Math.round(after.left) === 54 && Math.abs(after.top - 60.75) < 1, `update_frame rearranges the resized copy (${after.left}, ${after.top})`)
  expect(JSON.stringify(await layersOf(carouselId)) === JSON.stringify(originalBefore), "the original's layers stay where they were")
  const wideFrame = (await rpc('tools/call', { name: 'get_frame', arguments: { carouselId: wideCopy, slide: 2 } })) as unknown as { content: Block[] }
  const wideJpeg = Buffer.from(wideFrame.content[1]?.data ?? '', 'base64')
  const wideSize = jpegSize(wideJpeg)
  expect(wideSize?.width === 960 && wideSize.height === 540, `get_frame of a 16:9 slide is a 960 × 540 JPEG (${wideSize?.width} × ${wideSize?.height})`)
  writeFileSync(join(OUT_DIR, 'preview-landscape.jpg'), wideJpeg)

  // Custom sizes over MCP, odd ones and the largest: created, previewed at half size, and exported at exactly the size asked for.
  const labelled = (words: string) => ({ background: '#548cff', layers: [{ type: 'text', text: words, x: 0.1, y: 0.4, w: 0.8, rotation: 0, opacity: 1, background: null, font: 'Inter', size: 0.12, weight: 800, color: '#ffffff', align: 'center', outline: null }] })
  await Promise.all(
    [['1200x1500'], ['1081x1351'], ['320x960'], ['2160x2160'], ['1080x1440', '3:4'], ['1920x1005', '1.91:1']].map(async ([aspect, asked = aspect]) => {
      const id = ((await call('create_carousel', { brandId: 'fr_b1', title: aspect, aspect: asked })) as { carousel: { id: string } }).carousel.id
      const { frameIds } = (await call('create_frame', { carouselId: id, frames: [labelled(aspect)] })) as { frameIds: string[] }
      await call('update_carousel', { carouselId: id, ops: [{ op: 'slide.link', slideId: frameIds[0], toIndex: 0, swap: true }] })
      const seen = (await rpc('tools/call', { name: 'get_frame', arguments: { carouselId: id, slide: 1 } })) as unknown as { content: Block[]; structuredContent: { width: number; height: number } }
      const small = jpegSize(Buffer.from(seen.content[1]?.data ?? '', 'base64'))
      expect(small?.width === seen.structuredContent.width && small.height === seen.structuredContent.height, `get_frame at ${aspect} says the size of its JPEG (${small?.width} × ${small?.height})`)
      type Exported = { export: { id: string; status: string; aspect: string; images: { url: string; width: number; height: number }[] } }
      let made = (await call('export_carousel', { carouselId: id })) as Exported
      for (let i = 0; i < 90 && made.export.status === 'rendering'; i++) {
        await new Promise((r) => setTimeout(r, 1000))
        made = (await call('get_export', { exportId: made.export.id })) as Exported
      }
      const [image] = made.export.images
      const jpeg = Buffer.from(await (await fetch(image.url, { headers: { authorization: `Bearer ${token}` } })).arrayBuffer())
      const size = jpegSize(jpeg)
      expect(`${size?.width}x${size?.height}` === aspect && `${image.width}x${image.height}` === aspect && made.export.aspect === aspect, `export_carousel at ${asked} is a ${size?.width} × ${size?.height} JPEG`)
      writeFileSync(join(OUT_DIR, `export-${aspect}.jpg`), jpeg)
    }),
  )
  for (const aspect of ['1:4', '319x400', '320x961', '4000x4000']) {
    const refused = await call('create_carousel', { brandId: 'fr_b1', aspect })
    expect(refused.error === 'invalid_input' && JSON.stringify(refused).includes('WIDTHxHEIGHT'), `create_carousel refuses ${aspect} and says what to use`)
  }

  // No cap on frames: 7 linked slides and 40 board frames in rows, past the old 20 a side, then 30 Final Carousel slots.
  const big = ((await call('create_carousel', { brandId: 'fr_b1', title: 'Style comparison' })) as { carousel: { id: string } }).carousel.id
  const frame = (x: number, y: number, label: string) => ({ x, y, background: '#ffffff', layers: [{ type: 'text', text: label, x: 0.1, y: 0.4, w: 0.8, rotation: 0, opacity: 1, background: null, font: 'Inter', size: 0.12, weight: 800, color: '#18181b', align: 'center', outline: null }] })
  const createFrames = async (frames: ReturnType<typeof frame>[]) => ((await call('create_frame', { carouselId: big, frames })) as { frameIds?: string[] }).frameIds ?? []
  const linked = await createFrames(Array.from({ length: 6 }, (_, i) => frame(i * 1.2, 0, `Slide ${i + 2}`)))
  await call('update_carousel', { carouselId: big, ops: linked.map((slideId) => ({ op: 'slide.link', slideId, toIndex: 99, swap: false })) })
  const onBoard = await createFrames(Array.from({ length: 40 }, (_, i) => frame((i % 7) * 1.2, 1.3 * (1 + Math.floor(i / 7)), `${'ABCDEF'[Math.floor(i / 7)]}${(i % 7) + 1}`)))
  const bigView = (await call('get_carousel', { carouselId: big })) as unknown as View
  expect(linked.length === 6 && onBoard.length === 40 && bigView.slides.length === 7 && bigView.frames.length === 40, `create_frame makes 40 frames in one call, past the old cap: ${bigView.slides.length} linked slides and ${bigView.frames.length} board frames`)
  await call('update_carousel', { carouselId: big, ops: Array.from({ length: 23 }, () => ({ op: 'slot.add' })) })
  expect(((await call('get_carousel', { carouselId: big })) as unknown as View).slots.length === 30, 'slot.add past the old cap: 30 Final Carousel slots')

  // The board renders all 47 frames in the editor.
  const conversionId = (JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--json', '--command', `SELECT conversion_id AS c FROM carousel WHERE id = '${big}'`], { encoding: 'utf8' })) as [{ results: [{ c: string }] }])[0].results[0].c
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: OUT_DIR, size: { width: 1440, height: 900 } } })
    const page = await context.newPage()
    await page.goto(`${BASE}/login`)
    await hydrated(page, 'button')
    await page.getByRole('button', { name: 'Email me a login code instead' }).click()
    await page.getByLabel('Email').fill('ada-fr@example.com')
    const since = serverLog.length
    await submitWhenTurnstileReady(page, 'Email me a code')
    await page.getByLabel('Code').fill(await codeSentTo(() => serverLog, 'ada-fr@example.com', since))
    await page.getByRole('button', { name: 'Log in' }).click()
    await page.waitForURL((url) => url.pathname !== '/login')
    await page.goto(`${BASE}/carousels/${conversionId}/${big}`)
    await page.locator('[data-canvas]').first().waitFor()
    for (let i = 0; i < 9; i++) await page.getByRole('button', { name: 'Zoom out' }).click()
    // Zoom keeps slide 1 in the middle; a wheel pans the whole grid into view.
    const box = (await page.locator('[data-canvas]').first().boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(260, 300)
    await page.waitForTimeout(2500)
    const shown = await page.getByText(/^[A-F][1-7]$/).count()
    expect(shown === 40, `the board draws all 40 board frames (${shown} labels on the page)`)
    await page.screenshot({ path: join(OUT_DIR, 'big-board.png') })
    await page.getByRole('button', { name: 'New frame' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Blank' }).click()
    let boardFrames = 0
    for (let i = 0; i < 30 && boardFrames < 41; i++, await page.waitForTimeout(300)) boardFrames = ((await call('get_carousel', { carouselId: big })) as unknown as View).frames.length
    expect(boardFrames === 41, 'New frame in the web editor saves the 41st board frame')
    await page.screenshot({ path: join(OUT_DIR, 'big-board-new-frame.png') })
    await context.close()
  } catch (error) {
    await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(OUT_DIR, 'failure.png') })
    throw error
  } finally {
    await browser.close()
  }
  console.log('ALL PASS')
} finally {
  if (server.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
  if (createdDevVars) rmSync('.dev.vars', { force: true })
}
