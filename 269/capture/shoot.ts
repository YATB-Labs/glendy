// Shoots the changelog's app graphics at 2x from serve.ts + seed.ts. Usage: node shoot.ts [mcp] [editor] [preview] [calendar]
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { codeSentTo, hydrated, submitWhenTurnstileReady } from '../../scripts/verify-harness.ts'
const BASE = 'http://localhost:3977'
const DIR = '.pr-artifacts/capture'
const OUT = `${DIR}/raw`
mkdirSync(OUT, { recursive: true })
const only = process.argv.slice(2)
const want = (n: string) => !only.length || only.includes(n)
const log = () => readFileSync(`${DIR}/server.log`, 'utf8')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const session = `${DIR}/session.json`
const options = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'en-US', colorScheme: 'light' as const, reducedMotion: 'reduce' as const }
if (!existsSync(session)) {
  const c = await browser.newContext(options)
  const p = await c.newPage()
  await p.goto(`${BASE}/login`)
  await hydrated(p, 'button')
  await p.getByRole('button', { name: 'Email me a login code instead' }).click()
  await p.getByLabel('Email').fill('mara@example.com')
  const since = log().length
  await submitWhenTurnstileReady(p, 'Email me a code')
  await p.getByLabel('Code').fill(await codeSentTo(log, 'mara@example.com', since))
  await p.getByRole('button', { name: 'Log in' }).click()
  await p.waitForURL((u) => u.pathname !== '/login')
  await c.storageState({ path: session })
  await c.close()
}
const context = await browser.newContext({ ...options, storageState: session })
context.setDefaultTimeout(10_000)
const open = async (path: string, ready: string) => {
  const p = await context.newPage()
  p.on('response', (r) => r.status() >= 400 && console.log(r.status(), r.url()))
  await p.goto(BASE + path)
  await hydrated(p, ready)
  await p.waitForLoadState('networkidle').catch(() => {})
  return p
}
const openCarousel = async (p: Page) => {
  const href = await p.locator('a[href*="/carousels/"]').filter({ hasText: /overwatering/ }).first().getAttribute('href')
  await p.goto(BASE + href)
  await p.getByRole('button', { name: 'Preview', exact: true }).waitFor()
  await hydrated(p, '[data-board-frame]')
  await p.waitForTimeout(2000)
  // A click on the empty canvas closes the Layers panel.
  const { height } = p.viewportSize()!
  await p.mouse.click(340, height - 20)
  await p.getByRole('heading', { name: 'Layers' }).waitFor({ state: 'detached' })
  await p.waitForTimeout(300)
}
await Promise.all([
  want('mcp') && (async () => {
    const p = await open('/mcp', 'main button')
    await p.waitForTimeout(800)
    // The local server's address would be wrong for a reader: show the one glendy.ai shows.
    await p.getByText(`${BASE}/api/mcp`, { exact: true }).evaluate((el) => (el.textContent = 'https://glendy.ai/api/mcp'))
    const card = (await p.locator('section[aria-labelledby=mcp-server-heading]').boundingBox())!
    await p.screenshot({ path: `${OUT}/mcp.png`, clip: { x: card.x + 10, y: card.y + 10, width: card.width - 20, height: card.height - 20 } })
  })(),
  want('calendar') && (async () => {
    const p = await open('/calendar', 'main a')
    await p.setViewportSize({ width: 1440, height: 800 })
    await p.waitForTimeout(1200)
    await p.screenshot({ path: `${OUT}/calendar.png`, clip: { x: 256, y: 12, width: 1168, height: 788 } })
  })(),
  want('editor') && (async () => {
    const p = await open('/carousels', 'main a, main button')
    // As narrow as it can be with five slides in the strip, so the words stay big in the changelog.
    const view = { width: 1200, height: 860 }
    await p.setViewportSize(view)
    await openCarousel(p)
    const canvas = (await p.getByRole('group', { name: 'Zoom', exact: true }).locator('xpath=../..').boundingBox())!
    const mid = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 }
    await p.mouse.move(mid.x, mid.y)
    const zoom = async () => parseInt(await p.getByLabel('Zoom level').innerText()) / 100
    for (let i = 0; i < 10 && Math.abs((await zoom()) - 0.35) > 0.005; i++) {
      await p.keyboard.down('Control')
      await p.mouse.wheel(0, -Math.log(0.35 / (await zoom())) * 100)
      await p.keyboard.up('Control')
      await p.waitForTimeout(200)
    }
    const frames = async () => {
      const boxes = (await Promise.all((await p.locator('[data-board-frame]').all()).map((f) => f.boundingBox()))).map((b) => b!)
      return { n: boxes.length, left: Math.min(...boxes.map((b) => b.x)), right: Math.max(...boxes.map((b) => b.x + b.width)), top: Math.min(...boxes.map((b) => b.y)), bottom: Math.max(...boxes.map((b) => b.y + b.height)) }
    }
    // Until it settles: a frame out of view isn't drawn, so an early look can miss some.
    for (let i = 0; i < 12; i++) {
      const at = await frames()
      if (Math.abs((at.left + at.right) / 2 - mid.x) < 1 && Math.abs(at.top - canvas.y - 36) < 1) break
      await p.mouse.wheel((at.left + at.right) / 2 - mid.x, at.top - canvas.y - 36)
      await p.waitForTimeout(300)
    }
    await p.mouse.move(mid.x, view.height - 5)
    await p.waitForTimeout(1200)
    const now = await frames()
    const height = Math.round(now.bottom + 36)
    if (now.n !== 10 || now.left < canvas.x || now.right > view.width) throw new Error(`frames cut: ${JSON.stringify(now)}`)
    const last = (await p.getByText('Slide 5', { exact: true }).first().boundingBox())!
    if (last.x + last.width > view.width) throw new Error('slide 5 is cut in the strip')
    // Right of the app's menu, and above the floating zoom controls.
    const controls = (await p.getByRole('group', { name: 'Zoom', exact: true }).boundingBox())!
    if (height > controls.y - 4) throw new Error(`the clip reaches the zoom controls: ${height} > ${controls.y}`)
    await p.screenshot({ path: `${OUT}/editor.png`, clip: { x: 241, y: 0, width: view.width - 241, height } })
  })(),
  want('preview') && (async () => {
    const p = await open('/carousels', 'main a, main button')
    await p.setViewportSize({ width: 1440, height: 1000 })
    await openCarousel(p)
    // Only empty canvas behind the modal: the strip folded, the frames out of view.
    await p.getByRole('button', { name: /Final Carousel/ }).first().click()
    await p.mouse.move(700, 700)
    await p.mouse.wheel(0, 6000)
    await p.waitForTimeout(500)
    await p.getByRole('button', { name: 'Preview', exact: true }).click()
    const dialog = p.getByRole('dialog', { name: 'Preview' })
    await dialog.waitFor()
    await p.waitForTimeout(1500)
    const text = await dialog.innerText()
    if (!text.includes('Instagram') || text.includes('TikTok')) throw new Error(`not the Instagram preview: ${text}`)
    if (!(await dialog.getByRole('switch').isChecked())) await dialog.getByRole('switch').click()
    const box = (await dialog.boundingBox())!
    await p.screenshot({ path: `${OUT}/preview-full.png` })
    await p.screenshot({ path: `${OUT}/preview.png`, clip: { x: 326, y: box.y - 34, width: 788, height: box.height + 68 } })
  })(),
])
await browser.close()
