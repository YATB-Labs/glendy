// Drives the public landing page (/) in installed Chrome at desktop (1280x800) and phone (390x844) widths.
// Checks layout bounds (no horizontal overflow), lowercase brand copy, the interactive video-to-carousel splitter
// (niche switching, slide navigation, wrap-around edge states, keyboard arrows, mascot mood reaction, reduced motion),
// and auth/legal links. With an output dir, also saves full-page screenshots and a scroll + click-through mp4 + gif.
// Usage: start `npm run dev`, then `npm run verify:landing [-- <out-dir>]`. LANDING_URL overrides http://localhost:3000.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { siteConfig } from '../src/lib/site.ts'

const BASE = process.env.LANDING_URL ?? 'http://localhost:3000'
const OUT = process.argv[2]
const errors: string[] = []
let failed = 0
let passed = 0

function check(ok: boolean, msg: string) {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  if (ok) passed++
  else failed++
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const [label, width, height] of [
    ['desktop 1280px', 1280, 800],
    ['mobile 390px', 390, 844],
  ] as const) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 })
    page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`))
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    check(overflow <= 0, `${label}: zero horizontal overflow (delta ${overflow}px)`)

    const h1 = (await page.locator('h1').textContent())?.replace(/\s+/g, ' ').trim() ?? ''
    check(h1 === `${siteConfig.tagline}.`, `${label}: hero h1 renders verbatim positioning`)

    const bodyText = await page.evaluate(() => document.body.innerText)
    check(!/\bGlendy\b/.test(bodyText), `${label}: brand stays lowercase in rendered text`)
    check(!/\d+%/.test(bodyText), `${label}: no unsourced percentage claims rendered`)

    if (OUT) {
      mkdirSync(OUT, { recursive: true })
      const slug = width === 1280 ? 'after-desktop-1280.png' : 'after-mobile-390.png'
      await page.screenshot({ path: `${OUT}/${slug}`, fullPage: true })
    }
    await page.close()
  }

  // Interactive splitter + edge states + route links
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 })
  page.on('pageerror', (e) => errors.push(`interactive: ${e.message}`))
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  // Wait for React hydration before clicking interactive controls.
  await page.waitForFunction(() => {
    const btn = document.querySelector('#the-split button')
    return !!btn && Object.keys(btn).some((k) => k.startsWith('__reactProps'))
  })

  const bridgeMascot = page.locator('#the-split svg[data-mood]')
  check((await bridgeMascot.getAttribute('data-mood')) === 'idle', 'splitter mascot starts in idle bean pose')

  // Edge case: Prev on slide 1 wraps cleanly to slide 5
  await page.getByRole('button', { name: 'Previous slide' }).click()
  check(await page.getByText('TikTok Photo Mode · 5/5').isVisible(), 'Prev from slide 1 wraps to slide 5/5')
  check((await bridgeMascot.getAttribute('data-mood')) === 'happy', 'flipping slides shifts splitter mascot to happy')

  // Edge case: Next on slide 5 wraps back to slide 1
  await page.getByRole('button', { name: 'Next slide' }).click()
  check(await page.getByText('TikTok Photo Mode · 1/5').isVisible(), 'Next from slide 5 wraps back to slide 1/5')

  // Switch creator niche preset and drive slides with keyboard arrow
  await page.getByRole('button', { name: '30s recipe' }).click()
  check(await page.getByText('Instagram Carousel · 1/5').isVisible(), 'switching niche updates format and resets to 1/5')
  const deck = page.locator('#the-split [tabindex="0"]')
  await deck.focus()
  await page.keyboard.press('ArrowRight')
  check(await page.getByText('Instagram Carousel · 2/5').isVisible(), 'ArrowRight advances carousel deck to 2/5')

  if (OUT) {
    await page.waitForTimeout(250)
    await page.locator('#the-split').screenshot({ path: `${OUT}/splitter-interactive-state.png` })
  }

  // Verify primary CTA, Log in, Privacy, and Terms routes stay intact
  await page.getByRole('link', { name: 'Get started' }).click()
  await page.waitForURL(`${BASE}/signup`)
  check(new URL(page.url()).pathname === '/signup', 'Get started CTA navigates to /signup')

  for (const [path, expectedTitle] of [
    ['/login', 'Log in'],
    ['/privacy', 'Privacy Policy | glendy'],
    ['/terms', 'Terms of Service | glendy'],
  ] as const) {
    const res = await page.goto(`${BASE}${path}`, { waitUntil: 'load' })
    check(res?.status() === 200 && (await page.title()) === expectedTitle, `${path} serves 200 (${expectedTitle})`)
  }
  await page.close()

  // Reduced motion check
  const reducedPage = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
  await reducedPage.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  const d1 = await reducedPage.locator('#the-split svg[data-mood] path').first().getAttribute('d')
  await reducedPage.waitForTimeout(450)
  const d2 = await reducedPage.locator('#the-split svg[data-mood] path').first().getAttribute('d')
  check(d1 === d2, 'splitter mascot holds still under prefers-reduced-motion')
  await reducedPage.close()

  // Record desktop + mobile scroll-through & interactive walkthrough videos when OUT is given
  if (OUT) {
    for (const [name, width, height] of [
      ['landing-desktop-walkthrough', 1280, 800],
      ['landing-mobile-walkthrough', 390, 844],
    ] as const) {
      const videoTmp = `${OUT}/.video-tmp-${name}`
      rmSync(videoTmp, { recursive: true, force: true })
      mkdirSync(videoTmp, { recursive: true })
      const ctx = await browser.newContext({
        viewport: { width, height },
        recordVideo: { dir: videoTmp, size: { width, height } },
      })
      const recPage = await ctx.newPage()
      await recPage.goto(`${BASE}/`, { waitUntil: 'networkidle' })
      await recPage.waitForFunction(() => {
        const btn = document.querySelector('#the-split button')
        return !!btn && Object.keys(btn).some((k) => k.startsWith('__reactProps'))
      })
      await recPage.waitForTimeout(600)

      // Scroll smoothly to splitter, interact with slides and niche tabs, then scroll through the full page
      await recPage.locator('#the-split').scrollIntoViewIfNeeded()
      await recPage.waitForTimeout(500)
      await recPage.getByRole('button', { name: 'Next slide' }).click()
      await recPage.waitForTimeout(450)
      await recPage.getByRole('button', { name: 'Next slide' }).click()
      await recPage.waitForTimeout(450)
      await recPage.getByRole('button', { name: '30s recipe' }).click()
      await recPage.waitForTimeout(500)
      await recPage.getByRole('button', { name: 'Next slide' }).click()
      await recPage.waitForTimeout(450)

      const maxScroll = await recPage.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)
      const currentScroll = await recPage.evaluate(() => window.scrollY)
      const steps = 18
      for (let i = 1; i <= steps; i++) {
        const y = Math.round(currentScroll + ((maxScroll - currentScroll) * i) / steps)
        await recPage.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y)
        await recPage.waitForTimeout(140)
      }
      await recPage.waitForTimeout(700)
      await ctx.close()

      const webm = readdirSync(videoTmp).find((f) => f.endsWith('.webm'))
      if (!webm) throw new Error(`No .webm recorded in ${videoTmp}`)
      const mp4 = `${OUT}/${name}.mp4`
      const gif = `${OUT}/${name}-preview.gif`
      const gifScale = width > 800 ? 800 : width
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${videoTmp}/${webm}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4])
      execFileSync('ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-i',
        mp4,
        '-vf',
        `fps=10,scale=${gifScale}:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse`,
        gif,
      ])
      rmSync(videoTmp, { recursive: true, force: true })
      console.log(`wrote ${mp4} and ${gif}`)
    }
  }

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
} finally {
  await browser.close()
}

console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'}: ${passed} checks${failed ? `, ${failed} failed` : ''}`)
if (failed) process.exit(1)
