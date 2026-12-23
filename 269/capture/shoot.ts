// Shoots the changelog's app graphics at 2x from serve.ts + seed.ts. Usage: node shoot.ts [mcp] [preview] [calendar]
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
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
const open = async (path: string, ready: string) => {
  const p = await context.newPage()
  p.on('response', (r) => r.status() >= 400 && console.log(r.status(), r.url()))
  await p.goto(BASE + path)
  await hydrated(p, ready)
  await p.waitForLoadState('networkidle').catch(() => {})
  return p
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
  want('preview') && (async () => {
    const p = await open('/carousels', 'main a, main button')
    const href = await p.locator('a[href*="/carousels/"]').filter({ hasText: /overwatering/ }).first().getAttribute('href')
    await p.goto(BASE + href)
    await p.getByRole('button', { name: 'Preview', exact: true }).waitFor()
    await hydrated(p, '[data-canvas]')
    await p.waitForTimeout(2500)
    await p.screenshot({ path: `${OUT}/editor-full.png` })
    await p.getByRole('button', { name: 'Preview', exact: true }).click()
    await p.getByRole('dialog', { name: 'Preview' }).waitFor()
    await p.waitForTimeout(1500)
    await p.screenshot({ path: `${OUT}/preview.png`, clip: { x: 326, y: 60, width: 788, height: 776 } })
  })(),
])
await browser.close()
