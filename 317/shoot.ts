// node .pr-artifacts/ge-87/shoot.ts before|after   (serve.ts must be up)
import { existsSync, readFileSync, renameSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'

const DIR = '.pr-artifacts/ge-87'
const phase = process.argv[2]
const BASE = 'http://localhost:3287'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const errors: string[] = []
const VIEWS = { desktop: { width: 1440, height: 1240 }, mobile: { width: 390, height: 844 } }
const watch = (p: Page) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && errors.push(m.text())) }
async function open(p: Page) {
  await p.goto(`${BASE}/posts`, { waitUntil: 'networkidle' })
  await p.locator('main section li').first().waitFor()
  await p.evaluate(() => Promise.all([...document.querySelectorAll<HTMLImageElement>('main li img')].map((i) => { i.loading = 'eager'; return i.decode().catch(() => 0) })))
}
/** What each card says and offers, and its box, read from the page. */
const cards = (p: Page) => p.locator('main section li').evaluateAll((els) => els.map((li) => {
  const action = li.querySelector<HTMLButtonElement>('a[href^="/carousels/new"], button')
  const mark = li.querySelector('a [role=img]')
  const cap = li.querySelector('p')!
  const box = li.getBoundingClientRect()
  return { action: action && `${action.textContent}${action.disabled ? ' (disabled)' : ''}`, mark: mark && `${mark.getAttribute('aria-label')}/${mark.getAttribute('title')}`, captionLines: Math.round(cap.getBoundingClientRect().height / 20), top: Math.round(box.top + scrollY), height: box.height }
}))
await Promise.all(Object.entries(VIEWS).map(async ([name, viewport]) => {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, locale: 'en-US', storageState: `${DIR}/auth.json`, reducedMotion: 'reduce' })
  const p = await ctx.newPage(); watch(p)
  await open(p)
  if (name === 'mobile') await p.evaluate(() => scrollBy(0, document.querySelector('main section li')!.getBoundingClientRect().top - 180))
  await p.screenshot({ path: `${DIR}/out/${phase}-${name}.png` })
  if (name === 'mobile') { await p.evaluate(() => scrollBy(0, document.querySelectorAll('main section li')[2].getBoundingClientRect().top - 180)); await p.screenshot({ path: `${DIR}/out/${phase}-${name}-2.png` }) }
  console.log(name); console.table(await cards(p))
  if (phase === 'after') console.log(await p.locator('main section li').nth(1).ariaSnapshot())
}))
if (phase === 'after') {
  // Gap between the icon and the nearest dark pixel of the cover's headline, on the proof cover and the reported one.
  const reported = process.env.REPORTED_COVER
  for (const width of [360, 390, 639, 640, 768, 1024, 1280, 1512]) for (const src of ['proof', ...(reported && existsSync(reported) ? ['reported'] : [])]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-US', storageState: `${DIR}/auth.json` })
    if (src === 'reported') await ctx.route('**/api/posts/carousel/cover', (r) => r.fulfill({ body: readFileSync(reported!), contentType: 'image/png' }))
    const p = await ctx.newPage(); await open(p)
    const gap = await p.locator('main section li').nth(1).evaluate((li) => {
      const img = li.querySelector('img')!, b = img.getBoundingClientRect(), m = li.querySelector('a [role=img]')!.getBoundingClientRect()
      const k = 3, c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k
      const scale = Math.max(c.width / img.naturalWidth, c.height / img.naturalHeight), w = img.naturalWidth * scale, h = img.naturalHeight * scale
      const g = c.getContext('2d')!; g.drawImage(img, (c.width - w) / 2, (c.height - h) / 2, w, h)
      const d = g.getImageData(0, 0, c.width, c.height).data
      const cx = (m.left + m.width / 2 - b.left) * k, cy = (m.top + m.height / 2 - b.top) * k
      let min = Infinity
      // The reported cover is a screenshot whose own right corner is dark: stop at 90% of the width.
      for (let y = 0; y < c.height * 0.4; y++) for (let x = 0; x < c.width * 0.9; x++) { const i = (y * c.width + x) * 4; if (d[i] + d[i + 1] + d[i + 2] < 240) min = Math.min(min, Math.hypot(x - cx, y - cy)) }
      return { cover: Math.round(b.width), icon: m.width, gap: +(min / k - m.width / 2).toFixed(1) }
    })
    console.log(width, src, JSON.stringify(gap)); await ctx.close()
  }
  for (const [name, size] of [['desktop', { width: 1280, height: 900 }], ['mobile', VIEWS.mobile]] as const) {
    const ctx = await browser.newContext({ viewport: size, locale: 'en-US', storageState: `${DIR}/auth.json`, recordVideo: { dir: `${DIR}/out`, size }, hasTouch: name === 'mobile' })
    const p = await ctx.newPage(); watch(p); await open(p)
    const pan = async (to: number) => { await p.evaluate(async (y) => { const from = scrollY; for (let i = 1; i <= 45; i++) { scrollTo(0, from + (y - from) * (1 - (1 - i / 45) ** 3)); await new Promise(requestAnimationFrame) } }, to); await p.waitForTimeout(900) }
    const y = (n: number) => p.locator('main section li').nth(n).evaluate((e) => e.getBoundingClientRect().top + scrollY - 170)
    await p.waitForTimeout(900)
    await pan(await y(0))
    if (name === 'desktop') { await p.locator('main section li').nth(1).hover(); await p.waitForTimeout(600); await p.locator('main section li').nth(2).hover(); await p.waitForTimeout(600) }
    else await pan(await y(2))
    await pan(await y(4)); await pan(await y(0))
    const convert = p.locator('main section li').first().getByRole('link', { name: 'Convert to carousel' })
    if (name === 'desktop') { await convert.hover(); await p.waitForTimeout(500) }
    await convert.click()
    await p.waitForURL((u) => u.pathname === '/carousels/new' && u.searchParams.get('post') === 'video')
    await p.getByRole('button', { name: 'Convert to carousel' }).or(p.getByRole('link', { name: 'Convert to carousel' })).first().waitFor()
    console.log(name, 'Convert on the video opened', new URL(p.url()).pathname + new URL(p.url()).search)
    await p.waitForTimeout(1500)
    const video = p.video()!; await ctx.close(); renameSync(await video.path(), `${DIR}/out/recording-${name}.webm`)
  }
}
await browser.close()
console.log('page errors:', errors.length ? errors : 'none')
