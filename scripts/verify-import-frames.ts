// Drives frame import (docs/design/frame-reuse.md) against a fresh local Worker (`vite dev`, port 3146): over MCP
// JSON-RPC (list_carousels, import_frames, a retry, another brand, undo), then in the editor's Carousels panel (pick and
// import with Undo, and a drag onto the board). Prints each call and screenshot; exits non-zero when one fails.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright-core'
import { codeSentTo, hydrated, submitWhenTurnstileReady } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const PORT = process.env.VERIFY_PORT ?? '3146'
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
INSERT INTO user (id, name, email, email_verified) VALUES ('if_u1', 'Ada', 'ada-if@example.com', 1);
INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('if_b1', 'if_u1', 'YATB', 1), ('if_b2', 'if_u1', 'Side project', 2);
INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('if_u1', 'Ada', 'creator', ${Date.now()});
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('if_client', 'Verify', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
  ('if_g1', 'if_u1', 'if_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${hash}', ${future}, '${hash}r', ${future});`
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', seed], { stdio: 'ignore' })
let serverLog = ''
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir } })
for (const out of [server.stdout, server.stderr]) out.on('data', (d: Buffer) => (serverLog += d.toString()))

const OUT_DIR = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `import-frames-${Date.now()}`)
mkdirSync(OUT_DIR, { recursive: true })
type Layer = { id: string; type: string; html?: string; photoId?: string; text?: string }
type View = { slides: { id: string; layers: Layer[] }[]; frames: { id: string; layers: Layer[] }[] }
const rpc = async (method: string, params: Record<string, unknown> = {}) => {
  const res = await fetch(MCP_URL, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return ((await res.json()) as { result: { structuredContent: Record<string, unknown>; tools?: { name: string; inputSchema: unknown }[] } }).result
}
const call = async (name: string, args: Record<string, unknown>) => {
  const out = (await rpc('tools/call', { name, arguments: args })).structuredContent
  console.log(`tools/call ${name} ${JSON.stringify(args).slice(0, 300)}\n  -> ${JSON.stringify(out).slice(0, 400)}`)
  return out
}
const view = async (carouselId: string) => (await rpc('tools/call', { name: 'get_carousel', arguments: { carouselId } })).structuredContent as unknown as View
const expect = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`FAILED: ${what}`)
  console.log(`PASS ${what}`)
}
const shot = async (page: Page, name: string) => {
  await page.screenshot({ path: join(OUT_DIR, `${name}.png`) })
  console.log(`screenshot ${join(OUT_DIR, `${name}.png`)}`)
}

// A 216×270 Cornflower Blue PNG, so the photo slide shows.
const png = execFileSync('node', ['-e', `const z=require('zlib');const w=216,h=270;const raw=Buffer.alloc((w*3+1)*h);for(let y=0;y<h;y++){raw[y*(w*3+1)]=0;for(let x=0;x<w;x++){const o=y*(w*3+1)+1+x*3;raw[o]=84;raw[o+1]=140;raw[o+2]=255-Math.floor(y/3)}}const c=(t,d)=>{const l=Buffer.alloc(4);l.writeUInt32BE(d.length);const td=Buffer.concat([Buffer.from(t),d]);const crc=Buffer.alloc(4);crc.writeUInt32BE(z.crc32(td));return Buffer.concat([l,td,crc])};const ih=Buffer.alloc(13);ih.writeUInt32BE(w,0);ih.writeUInt32BE(h,4);ih[8]=8;ih[9]=2;process.stdout.write(Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),c('IHDR',ih),c('IDAT',z.deflateSync(raw)),c('IEND',Buffer.alloc(0))]).toString('base64'))`], { encoding: 'utf8' })
const CTA =
  '<div style="width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:40px;background:#ffffff;font-family:Inter"><svg width="220" height="220" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#548CFF"/><stop offset="1" stop-color="#3157D0"/></linearGradient></defs><circle cx="50" cy="50" r="46" fill="url(#g)"/><circle cx="38" cy="44" r="6" fill="#18181b"/><circle cx="62" cy="44" r="6" fill="#18181b"/></svg><p style="font-size:64px;font-weight:800;color:#18181b;text-align:center;margin:0 80px">This carousel was created + posted via glendy.ai</p></div>'
const text = (t: string) => ({ type: 'text', text: t, x: 0.08, y: 0.4, w: 0.84, rotation: 0, opacity: 1, background: null, font: 'Inter', size: 0.08, weight: 800, color: '#ffffff', align: 'center', outline: null })

try {
  for (let i = 0; i < 150; i++) if (await fetch(`${BASE}/`).then((r) => r.ok, () => false)) break; else await new Promise((r) => setTimeout(r, 300))
  const tools = (await rpc('tools/list')).tools ?? []
  expect(['list_carousels', 'import_frames'].every((n) => tools.some((t) => t.name === n)), 'tools/list: list_carousels and import_frames')

  // Part 1: a hook, a photo from Uploads, and the CTA slide (one html layer, inline SVG, no photo).
  const part1 = ((await call('create_carousel', { brandId: 'if_b1', title: 'How to Become an AI-Native Dev — Part 1' })) as { carousel: { id: string } }).carousel.id
  const upload = ((await call('upload_media', { brandId: 'if_b1', dataBase64: png, fileName: 'blue.png', name: 'Blue' })) as { uploadId: string }).uploadId
  const first = (await view(part1)).slides[0].id
  await call('update_frame', { carouselId: part1, frameId: first, background: '#18181b', layers: [text('Part 1: your first agent')] })
  const made = (await call('create_frame', {
    carouselId: part1,
    frames: [
      { layers: [{ type: 'photo', photoId: upload, x: 0, y: 0, w: 1, h: 1.25, rotation: 0, opacity: 1, crop: { zoom: 1, cx: 0.5, cy: 0.5, rotation: 0 } }] },
      { background: '#ffffff', layers: [{ type: 'html', name: 'Glendy CTA', html: CTA, x: 0, y: 0, w: 1, h: 1.25, rotation: 0, opacity: 1 }] },
    ],
  })) as { frameIds: string[] }
  await call('update_carousel', { carouselId: part1, ops: made.frameIds.map((slideId, i) => ({ op: 'slide.link', slideId, toIndex: i + 1, swap: false })) })
  const source = await view(part1)
  expect(source.slides.length === 3, 'Part 1 has 3 slides, the CTA last')

  const part2 = ((await call('create_carousel', { brandId: 'if_b1', title: 'How to Become an AI-Native Dev — Part 2' })) as { carousel: { id: string } }).carousel.id
  const other = ((await call('create_carousel', { brandId: 'if_b2', title: 'Other brand' })) as { carousel: { id: string } }).carousel.id
  await call('update_frame', { carouselId: part2, frameId: (await view(part2)).slides[0].id, background: '#18181b', layers: [text('Part 2: agents that ship')] })

  const found = (await call('list_carousels', { carouselId: part2, query: 'part 1' })) as { carousels: { id: string }[] }
  expect(found.carousels.length === 1 && found.carousels[0].id === part1, 'list_carousels by carouselId and query finds Part 1 in the brand')

  // The CTA comes over verbatim, with fresh ids, as the last Final Carousel slide.
  const batchId = crypto.randomUUID()
  const imported = (await call('import_frames', { carouselId: part2, batchId, sourceCarouselId: part1, slides: [3], addToCarousel: true })) as { ok: boolean; frameIds: string[]; revision: number }
  let target = await view(part2)
  const copy = target.slides.at(-1)!
  expect(imported.ok && copy.id === imported.frameIds[0] && copy.id !== source.slides[2].id && copy.layers[0].id !== source.slides[2].layers[0].id, 'import_frames adds the CTA as the last slide with fresh slide and layer ids')
  expect(copy.layers[0].html === source.slides[2].layers[0].html, 'the CTA html (inline SVG) is identical to the source')
  const retry = (await call('import_frames', { carouselId: part2, batchId, sourceCarouselId: part1, slides: [3], addToCarousel: true })) as typeof imported
  expect(retry.revision === imported.revision && retry.frameIds.join() === imported.frameIds.join() && (await view(part2)).slides.length === 2, 'a retried batchId imports once')

  // The photo slide's upload comes along as Part 2's own copy.
  const photoImport = (await call('import_frames', { carouselId: part2, sourceCarouselId: part1, frameIds: [source.slides[1].id] })) as typeof imported
  target = await view(part2)
  const photoCopy = target.frames.find((f) => f.id === photoImport.frameIds[0])?.layers[0]
  expect(Boolean(photoCopy?.photoId) && photoCopy?.photoId !== source.slides[1].layers[0].photoId, `the photo layer points at Part 2's own copy (${source.slides[1].layers[0].photoId} -> ${photoCopy?.photoId})`)
  const rendered = (await rpc('tools/call', { name: 'get_frame', arguments: { carouselId: part2, frameId: photoImport.frameIds[0] } })) as unknown as { content: { type: string; data?: string }[] }
  const jpeg = rendered.content.find((b) => b.type === 'image')
  if (jpeg?.data) writeFileSync(join(OUT_DIR, 'mcp-imported-photo-frame.jpg'), Buffer.from(jpeg.data, 'base64'))
  expect(Boolean(jpeg?.data), 'get_frame renders the imported photo frame')

  expect(JSON.stringify(await call('import_frames', { carouselId: part2, sourceCarouselId: other, slides: [1] })) === '{"ok":false,"error":"source_not_found"}', 'a carousel of another brand is refused: source_not_found')
  await call('undo_carousel', { carouselId: part2, revision: photoImport.revision })
  expect((await view(part2)).frames.length === 0, 'undo_carousel takes the photo import back in one step')

  // The editor's Carousels panel.
  const conversionId = (JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--json', '--command', `SELECT conversion_id AS c FROM carousel WHERE id = '${part2}'`], { encoding: 'utf8' })) as [{ results: [{ c: string }] }])[0].results[0].c
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: OUT_DIR, size: { width: 1440, height: 900 } } })
    const page = await context.newPage()
    await page.goto(`${BASE}/login`)
    await hydrated(page, 'button')
    await page.getByRole('button', { name: 'Email me a login code instead' }).click()
    await page.getByLabel('Email').fill('ada-if@example.com')
    const since = serverLog.length
    await submitWhenTurnstileReady(page, 'Email me a code')
    await page.getByLabel('Code').fill(await codeSentTo(() => serverLog, 'ada-if@example.com', since))
    await page.getByRole('button', { name: 'Log in' }).click()
    await page.waitForURL((url) => url.pathname !== '/login')
    await page.goto(`${BASE}/carousels/${conversionId}/${part2}`)
    await page.locator('[data-canvas]').first().waitFor()
    await page.getByRole('navigation', { name: 'Editor tools' }).getByRole('button', { name: 'Carousels' }).click()
    const panel = page.getByRole('complementary', { name: 'Carousels' })
    await panel.getByRole('button', { name: /Part 1/ }).waitFor()
    expect((await panel.getByRole('button', { name: /Other brand/ }).count()) === 0 && (await panel.getByRole('button', { name: /Part 2/ }).count()) === 0, 'the panel lists Part 1, not this carousel or another brand')
    await page.waitForTimeout(500)
    await shot(page, 'ui-1-carousels-panel')
    await panel.getByRole('button', { name: /Part 1/ }).click()
    await panel.getByRole('button', { name: 'Slide 3' }).click()
    await panel.getByRole('button', { name: 'Slide 1' }).click()
    expect((await panel.getByRole('button', { name: 'Slide 3, picked 1' }).count()) === 1 && (await panel.getByRole('button', { name: 'Slide 1, picked 2' }).count()) === 1, 'picked slides are numbered in click order')
    await page.waitForTimeout(300)
    await shot(page, 'ui-2-slides-picked')
    const before = (await view(part2)).slides.length
    await panel.getByRole('button', { name: 'Import 2 slides' }).click()
    await page.getByRole('status').filter({ hasText: 'Imported 2 slides' }).waitFor()
    target = await view(part2)
    expect(target.slides.length === before + 2 && target.slides.at(-2)?.layers[0].html === source.slides[2].layers[0].html, 'Import 2 slides adds the CTA then the hook to the end of the Final Carousel, in pick order')
    expect(await panel.isVisible(), 'the panel stays open after the import')
    await page.waitForTimeout(800)
    await shot(page, 'ui-3-imported-with-undo')
    await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
    for (let i = 0; i < 30 && (await view(part2)).slides.length !== before; i++) await page.waitForTimeout(200)
    expect((await view(part2)).slides.length === before, 'Undo on the toast takes both slides back')

    // Drag the photo slide onto empty board space.
    const tile = panel.getByRole('button', { name: /^Slide 2/ })
    const canvas = page.getByRole('region', { name: 'Carousel workspace' })
    const box = (await canvas.boundingBox())!
    await tile.dragTo(canvas, { targetPosition: { x: box.width - 260, y: box.height - 200 } })
    for (let i = 0; i < 30 && (await view(part2)).frames.length === 0; i++) await page.waitForTimeout(200)
    target = await view(part2)
    expect(target.frames.length === 1 && Boolean(target.frames[0].layers[0].photoId), 'dragging a slide onto the board adds it as a board frame with its photo')
    await page.waitForTimeout(800)
    await shot(page, 'ui-4-dragged-frame')

    const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await phone.context().addCookies(await context.cookies())
    await phone.goto(`${BASE}/carousels/${conversionId}/${part2}`)
    await phone.locator('[data-canvas]').first().waitFor()
    await phone.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name: 'Carousels' }).click()
    await phone.getByRole('button', { name: /Part 1/ }).click()
    await phone.getByRole('button', { name: 'Slide 3' }).click()
    await phone.waitForTimeout(500)
    await phone.screenshot({ path: join(OUT_DIR, 'ui-5-phone-sheet.png') })
    console.log(`screenshot ${join(OUT_DIR, 'ui-5-phone-sheet.png')}`)
    await context.close()
  } catch (error) {
    await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(OUT_DIR, 'failure.png') })
    throw error
  } finally {
    await browser.close()
  }
  console.log(`ALL PASS (media in ${OUT_DIR})`)
} finally {
  if (server.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
  if (createdDevVars) rmSync('.dev.vars', { force: true })
}
