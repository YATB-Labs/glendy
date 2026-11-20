// Drives the landing page at `/` in installed Chrome at desktop (1280) and phone (390) widths: the headline and
// every section from src/lib/site.ts render, nothing scrolls sideways, the CTAs and footer links go where they
// should, and the art holds still under reduced motion. With an output dir it also saves full-page screenshots
// and a scroll-through recording per width as mp4 and GIF (recording needs ffmpeg).
// Usage: start `npm run dev`, then `npm run verify:landing [-- <out-dir>]`. LANDING_URL overrides the dev server origin.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { landingCopy as copy } from '../src/lib/site.ts'

const BASE = process.env.LANDING_URL ?? 'http://localhost:3000'
const OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
const WIDTHS = [
  ['desktop', 1280, 800],
  ['mobile', 390, 844],
] as const
const errors: string[] = []
let failed = 0
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  failed += +!ok
}

async function scrollThrough(page: Page) {
  const height = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)
  for (let y = 0; y <= height; y += 24) {
    await page.evaluate((top) => scrollTo(0, top), y)
    await page.waitForTimeout(16)
  }
  await page.waitForTimeout(800)
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const [name, width, height] of WIDTHS) {
    const viewport = { width, height }
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, ...(OUT ? { recordVideo: { dir: `${OUT}/raw-${name}`, size: viewport } } : {}) })
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    const res = await page.goto(BASE, { waitUntil: 'networkidle' })
    check(res?.status() === 200, `${name}: / renders`)
    const { lead, middle, punch } = copy.hero.headline
    check((await page.locator('h1').innerText()).replace(/\s+/g, ' ') === `${lead}${middle}${punch}`, `${name}: headline reads "${lead}${middle}${punch}"`)
    const headings = await page.locator('h2, h3').allInnerTexts()
    const expected = [copy.how.title, ...copy.how.steps.map((s) => s.title), copy.why.title, copy.why.pockets.title, copy.why.wave.title, copy.why.twoForOne.title, copy.why.autopilot.title, copy.proof.title, copy.final.title]
    check(expected.every((h) => headings.includes(h)), `${name}: every section heading from landingCopy is on the page`)
    check((await page.getByText('Placeholder', { exact: true }).count()) === copy.proof.quotes.length, `${name}: each social-proof card is badged as a placeholder`)
    check(await page.getByRole('img', { name: copy.split.label }).isVisible(), `${name}: the video-to-carousel art has a text alternative`)
    check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0, `${name}: nothing scrolls sideways`)
    const ctas = page.getByRole('link', { name: copy.hero.cta })
    check((await ctas.count()) === 2 && (await ctas.evaluateAll((a) => a.every((l) => l.getAttribute('href') === '/signup'))), `${name}: both "${copy.hero.cta}" CTAs link to /signup`)
    const howLink = page.getByRole('link', { name: copy.hero.secondary })
    check((await howLink.isVisible()) === (name === 'desktop'), `${name}: "${copy.hero.secondary}" shows only on wider screens`)
    if (OUT) {
      await page.waitForTimeout(1200)
      await page.screenshot({ path: `${OUT}/landing-${name}.png`, fullPage: true })
      await scrollThrough(page)
    }
    await ctas.first().click()
    await page.waitForURL(`${BASE}/signup`)
    check(true, `${name}: the hero CTA opens /signup`)
    for (const legal of ['privacy', 'terms']) {
      check((await page.goto(`${BASE}/${legal}`))?.status() === 200, `${name}: /${legal} still renders`)
    }
    await context.close()
    if (OUT) {
      const raw = await page.video()!.path()
      const mp4 = `${OUT}/landing-${name}-scroll.mp4`
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4])
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', `fps=10,scale=${Math.min(width, 640)}:-1`, `${OUT}/landing-${name}-scroll.gif`])
      rmSync(`${OUT}/raw-${name}`, { recursive: true, force: true })
    }
  }

  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    const page = await browser.newPage({ reducedMotion })
    await page.goto(BASE, { waitUntil: 'networkidle' })
    const running = await page.evaluate(() => document.getAnimations().length)
    check(reducedMotion === 'reduce' ? running === 0 : running > 0, `CSS animations ${reducedMotion === 'reduce' ? 'are off under reduced motion' : 'play by default'} (${running} running)`)
    const panels = copy.how.steps.length + 4
    const pinned = await page.evaluate(() => [...document.querySelectorAll('main ol > li')].filter((li) => getComputedStyle(li).position === 'sticky').length)
    check(pinned === (reducedMotion === 'reduce' ? 0 : panels), `the ${panels} how and why panels ${reducedMotion === 'reduce' ? 'stack plainly under reduced motion' : 'pin as you scroll'} (${pinned} pinned)`)
    await page.close()
  }
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join('; ')}` : ''}`)
} finally {
  await browser.close()
}
process.exit(failed ? 1 : 0)
