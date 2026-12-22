// Drives the landing page at `/` in installed Chrome at desktop (1280) and phone (390) widths: the headline and
// every section from src/lib/site.ts render, nothing scrolls sideways, the CTAs and footer links go where they
// should, and the art holds still under reduced motion. With an output dir it also saves full-page screenshots
// and a scroll-through recording per width as mp4 and GIF (recording needs ffmpeg).
// Usage: `npm run verify:landing [-- <out-dir>]` starts its own `vite dev` on port 3152 (VERIFY_PORT) on a fresh state and the
// fake .dev.vars. LANDING_URL drives a server that is already running instead.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { founderPhoto, landingCopy as copy } from '../src/lib/site.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = process.env.LANDING_URL ?? `http://localhost:${process.env.VERIFY_PORT ?? '3152'}`
let server: ReturnType<typeof spawn> | undefined
if (!process.env.LANDING_URL) {
  installFakeDevVarsForVerify(BASE)
  const env = { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: process.env.VERIFY_STATE ?? freshState(Date.now()) }
  // The founder photo is not in the repo; the mascot stands in for it in this run's local R2.
  const put = ['r2', 'object', 'put', `glendy-media${founderPhoto}`, '--file', 'public/brand/glendy-1024.png', '--content-type', 'image/png', '--local', '--persist-to', env.VERIFY_STATE]
  execFileSync('npx', ['wrangler', ...put], { stdio: 'ignore' })
  server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], { stdio: 'ignore', detached: true, env })
  await until('the local Worker', () => fetch(BASE).then((r) => (r.ok ? true : null), () => null), 60_000)
}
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
  // Back to the top: from the bottom, scrolling up to step 1 leaves the pinned step 2 and 3 cards over it.
  await page.evaluate(() => scrollTo(0, 0))
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const [name, width, height] of WIDTHS) {
    const viewport = { width, height }
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, ...(OUT ? { recordVideo: { dir: `${OUT}/raw-${name}`, size: viewport } } : {}) })
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    // networkidle never comes: the waitlist form's Turnstile frame keeps polling. Load, then let the demos fetch.
    const res = await page.goto(BASE, { waitUntil: 'load' })
    await page.waitForTimeout(1500)
    check(res?.status() === 200, `${name}: / renders`)
    check((await page.locator('h1').innerText()).replace(/\s+/g, ' ').trim() === copy.hero.headline, `${name}: headline reads "${copy.hero.headline}"`)
    const headings = await page.locator('h2, h3').allInnerTexts()
    const expected = [copy.how.title, ...copy.how.steps.map((s) => s.title), copy.buildIt.title, copy.founder.heading, copy.final.title]
    check(expected.every((h) => headings.includes(h)), `${name}: every section heading from landingCopy is on the page`)
    check((await page.getByText('Placeholder', { exact: true }).count()) === 0, `${name}: no placeholder cards are left`)
    const broken = await page.evaluate(() => [...document.images].filter((img) => img.complete && img.naturalWidth === 0).map((img) => img.src))
    check(broken.length === 0, `${name}: every image loads${broken.length ? ` (broken: ${broken.join(', ')})` : ''}`)
    const letterPhoto = await page.locator('#founder').getByRole('img', { name: copy.founder.byline }).getAttribute('src')
    const photos = await page.locator(`img[src="${founderPhoto}"]`).count()
    const photo = await page.request.get(new URL(founderPhoto, BASE).href)
    check(letterPhoto === founderPhoto && photos === 3 && photo.ok() && /immutable/.test(photo.headers()['cache-control'] ?? ''), `${name}: the founder letter, the hero's proof line and its feed avatar show ${founderPhoto} from R2, cached as immutable (${photos} on the page)`)
    const hero = page.getByRole('figure', { name: copy.heroArt.label })
    check(await hero.isVisible(), `${name}: the video-to-carousel art has a text alternative`)
    // The page clips sideways overflow, so a too-wide hero would not scroll; it would run off the screen instead.
    check(await hero.evaluate((el) => [...el.querySelectorAll('figure > *')].every((c) => c.getBoundingClientRect().right <= innerWidth)), `${name}: all three hero panels fit the screen`)
    const heroTrack = hero.locator('[tabindex="0"]')
    const slides = await heroTrack.getByRole('img', { name: /^Slide \d+ of / }).count()
    await heroTrack.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: 'instant' }))
    await page.waitForTimeout(300)
    check(slides > 1 && (await heroTrack.evaluate((el) => el.scrollLeft)) > 0, `${name}: the hero's ${slides} carousel slides scroll sideways`)
    check(await page.getByText(copy.hero.proof).isVisible(), `${name}: the hero says who builds it`)
    check((await page.getByRole('link', { name: copy.waitlist.cta, exact: true }).getAttribute('href')) === '#waitlist', `${name}: the header's "${copy.waitlist.cta}" goes to the hero's form`)
    check((await page.getByLabel(copy.waitlist.label, { exact: true }).count()) === 2, `${name}: the hero and the closing section each have a waitlist form`)
    check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0, `${name}: nothing scrolls sideways`)
    const howLink = page.getByRole('link', { name: copy.hero.secondary })
    check((await howLink.isVisible()) && (await howLink.getAttribute('href')) === '#how', `${name}: "${copy.hero.secondary}" links to the steps`)
    if (OUT) {
      await page.waitForTimeout(1200)
      await page.screenshot({ path: `${OUT}/landing-${name}.png`, fullPage: true })
      await scrollThrough(page)
    }
    // The three how-it-works demos run the app's own components on the showcase, live or from the bundled snapshot.
    const [pickStep, buildStep, swipeStep] = copy.how.steps
    const picker = page.getByRole('region', { name: pickStep.demo })
    await picker.scrollIntoViewIfNeeded()
    const showcase = await picker.locator('img[src^="/api/showcase/"]').count()
    console.log(`  (${name}: picker shows ${showcase ? `${showcase} live showcase covers` : 'the snapshot posts'})`)
    // The hero plays the bundled clip of the source video, and the snapshot carousel's cover is a bundled photo.
    const media = await hero.locator('video, img[data-slide-photo]').evaluateAll((els) => els.flatMap((el) => [el.getAttribute('src'), el.getAttribute('poster')]).filter((src) => src !== null))
    const loaded = await Promise.all([...new Set(media)].map(async (src) => (await page.request.get(new URL(src, BASE).href)).ok()))
    check(loaded.length >= 2 && loaded.every(Boolean), `${name}: the hero's video, its poster and its slides' photos load (${[...new Set(media)].join(', ')})`)
    const second = picker.locator('button[aria-pressed="false"]').first()
    const caption = (await second.locator('p').first().innerText()).trim()
    await second.click()
    check((await picker.getByText(caption, { exact: true }).count()) === 2, `${name}: picking "${caption.slice(0, 40)}" in the picker demo shows it in the phone preview`)
    const stepTwoTop = await page.locator('#how > ol').evaluate((ol) => ol.getBoundingClientRect().top + scrollY + (ol.children[0] as HTMLElement).offsetHeight)
    await picker.getByRole('button', { name: 'Convert to carousel' }).click()
    await page.waitForFunction((top) => Math.abs(scrollY - top) < 4, stepTwoTop, { timeout: 5000 }).catch(() => {})
    check(Math.abs((await page.evaluate(() => scrollY)) - stepTwoTop) < 4, `${name}: Convert in the picker demo scrolls to step 2`)
    const builder = page.getByRole('img', { name: buildStep.demo })
    // The replay starts with the request and Glendy's first notes; wait for its first layer, then for more.
    await builder.locator('[data-layer-box]').first().waitFor({ state: 'attached', timeout: 30000 }).catch(() => {})
    const before = await builder.locator('[data-layer-box]').count()
    // Between slides it reads a reply and checks the slide, so the next layers can take several seconds.
    let after = before
    for (let i = 0; i < 40 && after <= before; i++) {
      await page.waitForTimeout(500)
      after = await builder.locator('[data-layer-box]').count()
    }
    check(before > 0 && after > before, `${name}: the build demo draws more layers as it plays (${before}, then ${after})`)
    const swiper = page.getByRole('region', { name: swipeStep.demo })
    await swiper.scrollIntoViewIfNeeded()
    await swiper.getByRole('button', { name: 'Next slide' }).click()
    await page.waitForTimeout(800)
    const moved = await swiper.locator('[tabindex="0"]').evaluate((el) => el.scrollLeft)
    check(moved > 0 && (await swiper.getByRole('img', { name: /^Slide 1 of / }).count()) === 1, `${name}: Next scrolls the swipe demo's slides`)
    await page.evaluate(() => scrollTo(0, 0))
    const form = page.locator('#waitlist')
    await form.getByLabel(copy.waitlist.label).fill(`landing+${Date.now()}-${name}@example.com`)
    const join = form.getByRole('button', { name: copy.waitlist.cta })
    await join.waitFor()
    for (let i = 0; i < 50 && !(await join.isEnabled()); i++) await page.waitForTimeout(200)
    await join.click()
    const joined = await page.getByRole('status').filter({ hasText: copy.waitlist.joined }).waitFor({ timeout: 10_000 }).then(() => true, () => false)
    check(joined, `${name}: joining the waitlist from the hero shows "${copy.waitlist.joined}"`)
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
    await page.goto(BASE, { waitUntil: 'load' })
    await page.waitForTimeout(1500)
    const running = await page.evaluate(() => document.getAnimations().length)
    check(reducedMotion === 'reduce' ? running === 0 : running > 0, `CSS animations ${reducedMotion === 'reduce' ? 'are off under reduced motion' : 'play by default'} (${running} running)`)
    const panels = copy.how.steps.length
    const pinned = await page.evaluate(() => [...document.querySelectorAll('main ol > li')].filter((li) => getComputedStyle(li).position === 'sticky').length)
    check(pinned === (reducedMotion === 'reduce' ? 0 : panels), `the ${panels} how-it-works panels ${reducedMotion === 'reduce' ? 'stack plainly under reduced motion' : 'pin as you scroll'} (${pinned} pinned)`)
    if (reducedMotion === 'reduce') {
      const builder = page.getByRole('img', { name: copy.how.steps[1].demo })
      const slides = await page.getByRole('region', { name: copy.how.steps[2].demo }).getByRole('img', { name: /^Slide \d+ of / }).count()
      const shown = await builder.locator('[role="img"][aria-label^="Slide "]').count()
      check(shown === slides && (await builder.locator('[data-cursor]').count()) === 0, `the build demo shows the finished ${slides} slides, still, under reduced motion (${shown} shown)`)
    }
    await page.close()
  }
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join('; ')}` : ''}`)
} finally {
  await browser.close()
  if (server?.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
  if (server) restoreDevVarsAfterVerify()
}
process.exit(failed ? 1 : 0)
