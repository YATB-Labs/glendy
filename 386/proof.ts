// GE-94 proof. `node .pr-artifacts/ge-94/proof.ts before|after` from the repo root, on a fresh local Worker (port 3231).
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { chromium, type BrowserContext, type Page } from 'playwright-core'
const MODE = process.argv[2] as 'before' | 'after'
const OUT = `.pr-artifacts/ge-94/${MODE}`
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
process.env.FAKE_PORT_BASE ??= '3231'
const { codeSentTo, d1Rows, hydrated, submitWhenTurnstileReady, until, ACCOUNT } = await import('../../scripts/verify-harness.ts')
const { startMcpWorker } = await import('../../scripts/verify-mcp-worker.ts')
const w = await startMcpWorker('3231', 'bk')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let failed = 0
const check = (ok: boolean, what: string, detail?: unknown) => { console.log(`${ok ? '✓' : '✗'} ${what}${ok || detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 600)}`}`); failed += +!ok }
const after = MODE === 'after'
const size = { width: 1440, height: 900 }
let page: Page | undefined
async function login(n: number) {
  const guest = await browser.newContext()
  const p = (page = await guest.newPage())
  await p.goto(`${w.base}/login`)
  await hydrated(p, 'button')
  await p.getByRole('button', { name: 'Email me a login code instead' }).click()
  await p.getByLabel('Email').fill(`bk-${n}@example.com`)
  const since = w.log().length
  await submitWhenTurnstileReady(p, 'Email me a code')
  await p.getByLabel('Code').fill(await codeSentTo(w.log, `bk-${n}@example.com`, since))
  await p.getByRole('button', { name: 'Log in', exact: true }).click()
  await p.waitForURL((to) => !to.pathname.startsWith('/login'))
  const s = await guest.storageState()
  await guest.close()
  return s
}
const record = async (c: BrowserContext, p: Page, name: string) => {
  await c.close()
  const raw = await p.video()!.path()
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-movflags', '+faststart', `${OUT}/${name}.mp4`])
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/${name}.mp4`, '-vf', 'fps=8,scale=800:-1', `${OUT}/${name}.gif`])
}
try {
  // User 1 has a kit saved from before, and is also in user 2's brand.
  d1Rows(`INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('bk_u1', 'Dana', 'creator', 1)`)
  d1Rows(`UPDATE brand SET colors = '["#7c3aed","#ea580c"]', fonts = '["Caveat","Anton"]' WHERE id = 'bk_b1'`)
  d1Rows(`INSERT INTO brand_member (brand_id, user_id, role, created_at) VALUES ('bk_b2', 'bk_u1', 'member', 9999999999999)`)
  const png = readFileSync('public/brand/glendy-1024.png').toString('base64')
  await w.call('upload_media', { brandId: 'bk_b1', dataBase64: png, name: 'mascot of brand one' })
  await w.call('upload_media', { brandId: 'bk_b2', dataBase64: png, name: 'mascot of brand two' })
  const carouselId = crypto.randomUUID()
  const made = await w.call('create_carousel', { brandId: 'bk_b1', title: 'Made with the brand kit', requestId: carouselId })
  const text = { type: 'text', text: 'Batch a week of posts', x: 0.08, y: 0.3, w: 0.84, size: 0.12, font: 'Caveat', weight: 700, align: 'left', color: '#7c3aed', rotation: 0, opacity: 1, background: null, outline: null }
  const [frame] = (await w.call('create_frame', { carouselId, batchId: crypto.randomUUID(), frames: [{ background: '#fef3c7', layers: [text] }] })).frameIds as string[]
  const empty = ((await w.call('get_carousel', { carouselId })).slides as { id: string }[]).map((x) => x.id)
  await w.call('update_carousel', { carouselId, batchId: crypto.randomUUID(), ops: [{ op: 'slide.link', slideId: frame, toIndex: 0, swap: false }, ...empty.map((slideId) => ({ op: 'slide.remove', slideId }))] })
  const doc = () => String(d1Rows(`SELECT doc FROM carousel WHERE id = '${carouselId}'`)[0].doc)

  // MCP over HTTP
  const tools = ((await w.rpc(1, 'tools/list')).result?.tools as { name: string; description?: string }[])
  const names = tools.map((t) => t.name)
  const carousel = await w.call('get_carousel', { carouselId })
  const brands = await w.call('list_brands', {})
  const unknown = await w.rpc(1, 'tools/call', { name: 'get_brand_kit', arguments: { brandId: 'bk_b1' } })
  const init = await w.rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'proof', version: '1' } })
  const guide = await w.rpc(1, 'prompts/get', { name: 'getting_started' })
  const { images: _i, slides: _s, ...rest } = carousel
  writeFileSync(`${OUT}/mcp.json`, JSON.stringify({ 'tools/list': { count: names.length, brandKitTools: names.filter((n) => /brand_kit/.test(n)), names }, 'get_carousel keys': Object.keys(rest), 'get_carousel.brandKit': carousel.brandKit ?? null, list_brands: brands.brands, 'tools/call get_brand_kit': unknown.error ?? unknown.result?.structuredContent }, null, 2))
  check(names.some((n) => /brand_kit/.test(n)) !== after, `tools/list (${names.length} tools): brand kit tools ${after ? 'gone' : 'present'}`)
  check(!/brand.?kit/i.test(JSON.stringify([tools, init, guide])) === after, `tools, instructions and guide ${after ? 'do not name' : 'name'} the brand kit`)
  check('brandKit' in carousel !== after, `get_carousel ${after ? 'has no' : 'has'} brandKit`)
  check((brands.brands as object[]).every((b) => ('colors' in b || 'fonts' in b) !== after), `list_brands ${after ? 'has no' : 'has'} colors and fonts`, brands)
  if (after) check(unknown.error?.code === -32602, 'tools/call get_brand_kit is -32602', unknown)

  const parts = await Promise.allSettled([appPart(), lookPart()])
  for (const r of parts) if (r.status === 'rejected') { failed++; console.error(r.reason) }

  async function appPart() {
  // App
  const state = await login(1)
  const context = await browser.newContext({ viewport: size, storageState: state, locale: 'en-US', recordVideo: { dir: `${OUT}/raw`, size } })
  context.setDefaultTimeout(15_000)
  const p = (page = await context.newPage())
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await p.goto(`${w.base}/posts`)
  await hydrated(p, ACCOUNT)
  const nav = await p.locator('aside nav a').evaluateAll((els) => els.map((e) => e.getAttribute('href')))
  check(nav.includes('/brand') !== after, `sidebar links: ${nav.join(' ')}`)
  await p.waitForTimeout(600)
  await p.screenshot({ path: `${OUT}/01-sidebar.png` })
  await p.goto(`${w.base}/brand`)
  await hydrated(p, ACCOUNT)
  check(new URL(p.url()).pathname === (after ? '/posts' : '/brand'), `/brand lands on ${new URL(p.url()).pathname}`)
  if (!after) await p.screenshot({ path: `${OUT}/02-brand-page.png` })

  // Uploads: the first brand with no choice made, the chosen one, and a brand the user isn't in
  const uploads = async (cookie: string | null, shows: string, shot: string) => {
    if (cookie) await context.addCookies([{ name: 'glendy_active_brand', value: cookie, url: w.base }])
    await p.goto(`${w.base}/uploads`)
    await hydrated(p, ACCOUNT)
    const images = () => p.locator('main img').count()
    await until('an upload', async () => ((await images()) > 0 ? true : null))
    await p.waitForTimeout(500)
    const body = await p.locator('main').innerHTML()
    check(body.includes(`mascot of brand ${shows}`) && !body.includes(`mascot of brand ${shows === 'one' ? 'two' : 'one'}`), `Uploads with active brand ${cookie ?? 'unset'} shows brand ${shows}'s photo`)
    await p.screenshot({ path: `${OUT}/${shot}.png` })
  }
  await uploads(null, 'one', '03-uploads')
  await uploads('bk_b2', 'two', '04-uploads-other-brand')
  await uploads('not_mine', 'one', '05-uploads-fallback')

  // Editor
  const saved = doc()
  await p.goto(String(made.url))
  await hydrated(p, '[data-workspace]')
  const slide = p.locator(`[data-board-frame="${frame}"]`)
  await slide.waitFor()
  await p.waitForTimeout(1200)
  check(doc() === saved, 'opening the carousel leaves its document as saved')
  await p.locator('[data-layer]').first().click()
  const inspector = p.getByRole('region', { name: 'Inspector' })
  const font = inspector.getByRole('combobox', { name: /^Font/ })
  await font.waitFor()
  check((await font.innerText()).includes('Caveat'), `the text layer keeps its font, Caveat`)
  const swatches = await inspector.getByRole('radiogroup', { name: 'Text color', exact: true }).first().getByRole('radio').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  const defaults = ['#ffffff', '#000000', '#548cff', '#facc15', '#f472b6', '#22c55e']
  check((swatches.join() === defaults.join()) === after, `swatches: ${swatches.join(' ')}`)
  await inspector.getByRole('radiogroup', { name: 'Text color', exact: true }).first().scrollIntoViewIfNeeded()
  await p.waitForTimeout(500)
  await p.screenshot({ path: `${OUT}/06-editor-colors.png` })
  await font.click()
  const options = await p.getByRole('option').evaluateAll((els) => els.map((e) => e.textContent!.replace(/^Aa/, '')))
  check((options[0] === 'TikTok Sans' && options.length === 16) === after, `fonts: ${options.join(', ')}`)
  await p.waitForTimeout(500)
  await p.screenshot({ path: `${OUT}/07-editor-fonts.png` })
  await p.getByRole('option', { name: /Oswald/ }).click()
  await until('Oswald in D1', () => (doc().includes('"font":"Oswald"') ? true : null))
  await inspector.getByRole('radio', { name: '#f472b6' }).first().click()
  await until('pink in D1', () => (doc().includes('"color":"#f472b6"') ? true : null))
  check(true, 'picking Oswald and #f472b6 saves both')
  await p.waitForTimeout(500)
  await p.screenshot({ path: `${OUT}/08-editor-picked.png` })
  await p.keyboard.press('Escape')
  check(errors.length === 0, 'no page or console error', errors)
  await record(context, p, 'app')

  const kept = d1Rows(`SELECT colors, fonts FROM brand WHERE id = 'bk_b1'`)[0]
  check(JSON.stringify(kept) === JSON.stringify({ colors: '["#7c3aed","#ea580c"]', fonts: '["Caveat","Anton"]' }), `the brand row still holds ${JSON.stringify(kept)}`)

  }

  async function lookPart() {
  // Welcome story's look scene, as user 2, who is new
  const fresh = await login(2)
  await Promise.all(([['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]] as const).map(async ([name, viewport]) => {
    const c = await browser.newContext({ viewport, storageState: fresh, locale: 'en-US', recordVideo: { dir: `${OUT}/raw`, size: viewport } })
    c.setDefaultTimeout(15_000)
    const q = (page = await c.newPage())
    await q.goto(`${w.base}/onboarding/welcome`)
    await hydrated(q, 'main button')
    while (!(await q.getByRole('heading', { name: 'Save your look once' }).isVisible())) await q.keyboard.press('ArrowRight').then(() => q.waitForTimeout(400))
    for (let i = 0; i < 5; i++) { await q.screenshot({ path: `${OUT}/09-look-${name}-${i}.png` }); await q.waitForTimeout(900) }
    const label = await q.getByRole('img', { name: /Carousel Style/ }).getAttribute('aria-label')
    check(/Brand kit/.test(label! + (await q.locator('main').innerText())) !== after, `look scene (${name}): ${label}`)
    await record(c, q, `look-${name}`)
  }))
  }
} catch (e) {
  failed++
  console.error(e)
  await page?.screenshot({ path: `${OUT}/failure.png` }).catch(() => {})
  console.error(w.log().slice(-1500))
} finally {
  rmSync(`${OUT}/raw`, { recursive: true, force: true })
  await browser.close()
  w.stop()
  console.log(failed ? `FAIL: ${failed}` : 'PASS', readdirSync(OUT).join(' '))
}
process.exit(failed ? 1 : 0)
