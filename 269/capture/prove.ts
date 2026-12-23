// Proof for the 1.0 entry: before and after on /changelog, the What's new drawer, a phone, and the feed. Checks every image.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { chromium, type Locator, type Page } from 'playwright-core'
import { hydrated } from '../../scripts/verify-harness.ts'
type Win = Window & { cls?: number }
const BASE = 'http://localhost:3977'
const OUT = '.pr-artifacts/proof'
mkdirSync(OUT, { recursive: true })
const ENTRY = 'content/changelog/2026-12-22-glendy-is-here.md'
const publish = (f: string) => execFileSync('npm', ['run', '-s', 'changelog:publish', '--', f, '--persist-to', '.wrangler/verify/run-capture'], { stdio: 'ignore' })
const FILES = [...readFileSync(ENTRY, 'utf8').matchAll(/\]\((\S+) =(\d+)x(\d+)\)/g)].map((m) => ({ src: m[1], w: +m[2], h: +m[3] }))
let failed = 0
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); failed += +!ok }
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const storageState = '.pr-artifacts/capture/session.json'
const context = (width: number, height: number, extra = {}) => browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, locale: 'en-US', storageState, ...extra })
const settle = async (scope: Locator) => {
  for (const img of await scope.locator('img[src^="/site/changelog/"]').all()) {
    await img.scrollIntoViewIfNeeded()
    await img.evaluate((el: HTMLImageElement) => el.decode())
  }
}
const verify = async (page: Page, scope: Locator, where: string) => {
  await settle(scope)
  const got = await scope.locator('img[src^="/site/changelog/"]').evaluateAll((els) => (els as HTMLImageElement[]).map((e) => {
    const r = e.getBoundingClientRect()
    return { src: e.getAttribute('src'), nw: e.naturalWidth, nh: e.naturalHeight, w: r.width, h: r.height, left: r.left, right: r.right, alt: e.alt, lazy: e.loading, dec: e.decoding, crisp: e.naturalWidth / (r.width * devicePixelRatio) }
  }))
  check(got.length === FILES.length && got.every((g, i) => g.src === FILES[i].src && g.nw === FILES[i].w && g.nh === FILES[i].h && g.alt && g.lazy === 'lazy' && g.dec === 'async'), `${where}: ${got.length} images load at their declared sizes, lazy, async, with alt text`)
  check(got.every((g) => Math.abs(g.w / g.h - g.nw / g.nh) < 0.01 && g.left >= 0 && g.right <= page.viewportSize()!.width), `${where}: no stretching or clipping (${got.map((g) => `${g.w.toFixed(0)}x${g.h.toFixed(0)}`).join(', ')})`)
  console.log(`     pixels per device pixel at 2x: ${got.map((g) => g.crisp.toFixed(2)).join(', ')}`)
  check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `${where}: no sideways scroll`)
}
const statuses = (page: Page, seen: Map<string, number>) => page.on('response', (r) => { const p = new URL(r.url()).pathname; if (p.startsWith('/site/changelog/v1-0/')) seen.set(p, r.status()) })
const entry = (p: Page) => p.locator('li#glendy-is-here')

try {
  const plain = '.pr-artifacts/capture/2026-12-22-glendy-is-here.md'
  writeFileSync(plain, readFileSync(ENTRY, 'utf8').replace(/^!\[.*\n\n/gm, ''))
  publish(plain)
  {
    const c = await context(1440, 900)
    const p = await c.newPage()
    await p.goto(`${BASE}/changelog`); await hydrated(p, 'button[aria-pressed]')
    await p.screenshot({ path: `${OUT}/before-changelog-desktop.png` })
    await c.close()
  }
  publish(ENTRY)
  await Promise.all([[1440, 900, 'desktop'], [390, 844, 'mobile']].map(async ([w, h, name]) => {
    const seen = new Map<string, number>()
    const c = await context(w as number, h as number)
    const p = await c.newPage()
    statuses(p, seen)
    await p.addInitScript(() => { (window as Win).cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries() as (PerformanceEntry & { hadRecentInput: boolean; value: number })[]) if (!e.hadRecentInput) (window as Win).cls! += e.value }).observe({ type: 'layout-shift', buffered: true }) })
    await p.goto(`${BASE}/changelog`); await hydrated(p, 'button[aria-pressed]')
    await verify(p, entry(p), `/changelog ${name}`)
    check([...seen.values()].every((s) => s === 200) && seen.size === FILES.length, `/changelog ${name}: every image returned 200`)
    console.log(`     layout shift ${name}: ${(await p.evaluate(() => (window as Win).cls!)).toFixed(4)}`)
    await p.evaluate(() => scrollTo(0, 0))
    await p.waitForTimeout(300)
    await p.screenshot({ path: `${OUT}/changelog-${name}-top.png` })
    await p.screenshot({ path: `${OUT}/changelog-${name}.png`, fullPage: true })
    await p.goto(`${BASE}/posts`); await hydrated(p, 'aside button[aria-haspopup=dialog]')
    await p.getByRole('button', { name: /What's new/ }).click()
    const drawer = p.getByRole('dialog', { name: "What's new" })
    await drawer.waitFor(); await p.waitForTimeout(600)
    await verify(p, drawer, `drawer ${name}`)
    await drawer.locator('ol').evaluate((el) => el.scrollTo(0, 0)); await p.waitForTimeout(200)
    // The sidebar behind the drawer isn't under test.
    await p.screenshot({ path: `${OUT}/drawer-${name}.png`, ...(name === 'desktop' ? { clip: { x: 620, y: 0, width: 820, height: 900 } } : {}) })
    await drawer.locator('img[src*="feed-preview"]').scrollIntoViewIfNeeded(); await p.waitForTimeout(300)
    await drawer.screenshot({ path: `${OUT}/drawer-${name}-scrolled.png` })
    await c.close()
  }))
  const res = await fetch(`${BASE}/changelog/rss.xml`)
  const feed = await res.text()
  writeFileSync(`${OUT}/rss.xml`, feed)
  execFileSync('xmllint', ['--noout', `${OUT}/rss.xml`])
  const imgs = feed.match(/<img [^>]*>/g) ?? []
  writeFileSync(`${OUT}/rss-images.txt`, imgs.join('\n') + '\n')
  check(res.status === 200 && imgs.length === FILES.length && imgs.every((t, i) => t.includes(`src="https://glendy.ai${FILES[i].src}"`)), `feed: valid XML, ${imgs.length} images with absolute https://glendy.ai URLs`)
  const film = await context(1280, 800, { deviceScaleFactor: 1, recordVideo: { dir: `${OUT}/raw`, size: { width: 1280, height: 800 } } })
  const f = await film.newPage()
  await f.goto(`${BASE}/changelog`); await hydrated(f, 'button[aria-pressed]'); await f.waitForTimeout(700)
  for (let i = 0; i < 28; i++) { await f.mouse.wheel(0, 110); await f.waitForTimeout(140) }
  await f.goto(`${BASE}/posts`); await hydrated(f, 'aside button[aria-haspopup=dialog]')
  await f.getByRole('button', { name: /What's new/ }).click(); await f.waitForTimeout(900)
  await f.mouse.move(1100, 500)
  for (let i = 0; i < 22; i++) { await f.mouse.wheel(0, 110); await f.waitForTimeout(140) }
  const video = f.video()!
  await film.close()
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', await video.path(), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/walkthrough.mp4`])
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/walkthrough.mp4`, '-vf', 'fps=8,scale=800:-1:flags=lanczos', `${OUT}/walkthrough.gif`])
  rmSync(`${OUT}/raw`, { recursive: true })
} finally { await browser.close() }
console.log(failed ? `${failed} failed` : 'all passed')
process.exitCode = failed ? 1 : 0
