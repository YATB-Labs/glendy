// Drives the landing page at `/` in installed Chrome at desktop (1280) and phone (390) widths: the headline and
// every section of the landing catalog renders, the agent board and the step demos work, nothing scrolls sideways, the
// CTAs and footer links go where they should, and the art holds still under reduced motion. It starts with
// scripts/verify-landing-fit.ts, which checks in WebKit too that nothing is cut off. With an output dir it also saves full-page screenshots
// and a scroll-through recording per width as mp4 and GIF (recording needs ffmpeg).
// Usage: `npm run verify:landing [-- <out-dir>]` starts its own `vite dev` on port 3152 (VERIFY_PORT) on a fresh state and the
// fake .dev.vars. LANDING_URL drives a server that is already running instead.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { AUTO_REPLY_ADDON_PRICE } from '../src/lib/billing.ts'
import { YATB_REELS, YATB_STYLES, YATB_TAKES } from '../src/lib/landing-yatb.ts'
import words from '../src/i18n/locales/en/landing.ts'
import { demoHeadline, founder, founderPhoto, pricingTiers, siteConfig } from '../src/lib/site.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { until } from './verify-harness.ts'
import { checkFit } from './verify-landing-fit.ts'
import { freshState } from './verify-state.ts'

const counted = (n: number) => new Intl.NumberFormat('en-US', { notation: 'compact' }).format(n)
const proof = words.heroProof.replace(/\{(tiktok|instagram|youtube)\}/g, (_, p: keyof typeof founder.counts) => counted(founder.counts[p].followers))
const steps = [words.how1ConnectTitle, words.how2Title, words.how3Title, words.how4Title, words.how5Title].map((title, i) => ({ title, demo: words[`how${i + 1}Demo` as 'how1Demo'] }))
const faqs = Array.from({ length: 17 }, (_, i) => ({ q: words[`faq${i + 1}Q` as 'faq1Q'], a: words[`faq${i + 1}A` as 'faq1A'] ?? words[`faq${i + 1}Answer` as 'faq7Answer'] }))
const tiers = pricingTiers.map((t) => {
  const monthly = t.id === 'monthly'
  return {
    name: monthly ? words.pricingMonthlyName : words.pricingFreeName,
    price: t.price ?? words.pricingFreePrice,
    per: monthly ? words.pricingSeatPer : words.pricingFreePer,
    calls: t.calls === null ? words.pricingUnlimitedCalls.replace(/<\/?strong>/g, '') : `${t.calls.toLocaleString('en-US')} ${words.pricingFreeCalls}`,
    // The fake .dev.vars turns the auto-reply flag on.
    replies: monthly ? words.pricingMonthlyReplies.replace('{price}', AUTO_REPLY_ADDON_PRICE) : words.pricingFreeReplies,
  }
})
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
  await page.evaluate(() => scrollTo(0, 0))
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  await checkFit(BASE, check, OUT && `${OUT}/fit`)
  for (const [name, width, height] of WIDTHS) {
    const viewport = { width, height }
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, permissions: ['clipboard-read', 'clipboard-write'], ...(OUT ? { recordVideo: { dir: `${OUT}/raw-${name}`, size: viewport } } : {}) })
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    // Load, then let the demos fetch.
    const res = await page.goto(BASE, { waitUntil: 'load' })
    await page.waitForTimeout(1500)
    check(res?.status() === 200, `${name}: / renders`)
    check(await page.getByText(words.heroPluginHint, { exact: true }).locator('..').getByText(siteConfig.name, { exact: true }).isVisible(), `${name}: subscription card shows the product name`)
    for (const label of [words.heroSubscription, words.heroPluginHint, words.needFree, words.pricingSubscription]) {
      check(await page.getByText(label, { exact: true }).isVisible(), `${name}: shows "${label}"`)
    }
    check((await page.getByRole('heading', { level: 1, name: words.heroHeadlineLabel }).count()) === 1, `${name}: headline reads "${words.heroHeadlineLabel}" to screen readers`)
    const shown = () => page.locator('h1 [data-shown]').getAttribute('data-agent')
    const firstAgent = await shown()
    await page.waitForTimeout(2600)
    check(firstAgent !== (await shown()), `${name}: the headline's agent changes (${firstAgent}, then ${await shown()})`)
    const headings = await page.locator('h2, h3').allInnerTexts()
    const cards = [words.featureBoardTitle, words.featureSavedStylesTitle, words.featureUploadsTitle]
    const expected = [words.needTitle, words.howTitle, ...steps.map((s) => s.title), words.featuresTitle, ...cards, words.pricingTitle, words.buildItTitle, words.faqTitle, words.founderHeading, words.finalTitle]
    check(expected.every((h) => headings.includes(h)), `${name}: every section heading from the landing catalog is on the page`)
    check((await page.getByText('Placeholder', { exact: true }).count()) === 0, `${name}: no placeholder cards are left`)
    const broken = await page.evaluate(() => [...document.images].filter((img) => img.complete && img.naturalWidth === 0).map((img) => img.src))
    check(broken.length === 0, `${name}: every image loads${broken.length ? ` (broken: ${broken.join(', ')})` : ''}`)
    const letterPhoto = await page.locator('#founder').getByRole('img', { name: founder.byline }).getAttribute('src')
    const photos = await page.locator(`img[src="${founderPhoto}"]`).count()
    const photo = await page.request.get(new URL(founderPhoto, BASE).href)
    check(letterPhoto === founderPhoto && photos === 2 && photo.ok() && /immutable/.test(photo.headers()['cache-control'] ?? ''), `${name}: the founder letter and the hero's proof line show ${founderPhoto} from R2, cached as immutable (${photos} on the page)`)
    // The hero board: the founder's two AI-Native Dev carousels, a row each, with Claude, ChatGPT and Cursor drawing slides of both.
    const board = page.getByRole('img', { name: words.heroBoard })
    check(await board.isVisible(), `${name}: the agent board has a text alternative`)
    // The page clips sideways overflow, so a too-wide board would not scroll; it would run off the screen instead.
    check(await board.evaluate((el) => el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().left >= 0), `${name}: the agent board fits the screen`)
    // It plays only once 30% of it is on screen, which on a laptop is below the hero's fold.
    await board.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await page.waitForTimeout(1000)
    const actors = await board.locator('[data-cursor-actor]').evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute('data-cursor-actor')))].sort())
    check(actors.join() === 'chatgpt,claude,cursor', `${name}: Claude, ChatGPT and Cursor each have a pointer on the board (${actors.join(', ')})`)
    const perTake = await board.locator('section').evaluateAll((rows) => rows.map((r) => new Set([...r.querySelectorAll('[data-cursor-actor]')].map((e) => e.getAttribute('data-cursor-actor'))).size))
    check(perTake.length === YATB_TAKES.length && perTake.every((n) => n > 1), `${name}: several agents build each of the ${YATB_TAKES.length} carousels at once (${perTake.join(', ')} per row)`)
    const drawn = () => board.locator('[data-cursor-layer]').evaluateAll((els) => els.map((e) => `${e.closest('li')?.querySelector('p')?.textContent}:${e.getAttribute('data-cursor-layer')}`).join())
    const before = await drawn()
    await page.waitForTimeout(1500)
    const after = await drawn()
    check(before !== after, `${name}: the agents' pointers move from layer to layer as they draw (${before} → ${after})`)
    check(await page.getByText(proof).isVisible(), `${name}: the hero says who builds it`)
    const header = page.locator('header')
    check((await header.getByRole('link', { name: words.ctaSignup, exact: true }).getAttribute('href')) === '/signup' && (await header.getByRole('link', { name: words.ctaLogin, exact: true }).getAttribute('href')) === '/login', `${name}: the header's "${words.ctaSignup}" goes to /signup and "${words.ctaLogin}" to /login`)
    const starts = await page.getByRole('main').getByRole('link', { name: words.ctaStart, exact: true }).evaluateAll((links) => links.map((a) => a.getAttribute('href')))
    check(starts.length === 2 + pricingTiers.length && starts.every((href) => href === '/signup'), `${name}: the hero, each pricing tier and the closing section have "${words.ctaStart}" to /signup (${starts.length})`)
    check((await page.locator('input[type=email]').count()) === 0, `${name}: no waitlist form is left`)
    check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0, `${name}: nothing scrolls sideways`)
    const howLink = page.getByRole('link', { name: words.heroSecondary })
    check((await howLink.isVisible()) && (await howLink.getAttribute('href')) === '#how', `${name}: "${words.heroSecondary}" links to the steps`)
    if (OUT) {
      // Scrolled through first, so the lazy images below the fold are in the screenshot.
      await scrollThrough(page)
      await page.waitForTimeout(1200)
      // CSS scale: at 2x a phone-width page runs past Chrome's 16384px capture limit and repeats its top.
      await page.screenshot({ path: `${OUT}/landing-${name}.png`, fullPage: true, scale: 'css' })
    }
    const [connectStep, pickStep, styleStep, buildStep, shareStep] = steps
    const connect = page.getByRole('group', { name: connectStep.demo })
    await connect.scrollIntoViewIfNeeded()
    check((await connect.getByTestId('mcp-endpoint-url').innerText()) === `${siteConfig.url}/api/mcp`, `${name}: step 1 shows ${siteConfig.url}/api/mcp over the agent apps`)
    await connect.getByRole('button', { name: 'Copy URL' }).click()
    const copied = await connect.getByRole('button', { name: 'Copied' }).waitFor({ timeout: 3000 }).then(() => page.evaluate(() => navigator.clipboard.readText()), () => '')
    check(copied === `${siteConfig.url}/api/mcp`, `${name}: Copy URL in step 1 copies the server URL and says Copied`)
    // The step demos' insides are aria-hidden; each reads as its one text alternative.
    const picker = page.getByRole('img', { name: pickStep.demo })
    await picker.scrollIntoViewIfNeeded()
    const reels = await picker.locator('img').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('src')))
    const pickerText = await picker.innerText()
    check(reels.join() === YATB_REELS.join() && pickerText.includes(words.pickScratch) && pickerText.includes(words.pickMake), `${name}: step 2 shows Start from scratch, the ${YATB_REELS.length} real Reels and "${words.pickMake}"`)
    const styles = page.getByRole('img', { name: styleStep.demo })
    await styles.scrollIntoViewIfNeeded()
    const rows = await styles.locator('li').allInnerTexts()
    check(rows.length === YATB_STYLES.length && rows[0].includes(words.styleYours), `${name}: step 3 lists ${rows.length} styles, the creator's own first and marked "${words.styleYours}"`)
    const build = page.getByRole('img', { name: buildStep.demo })
    await build.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const ask = () => build.locator('xpath=..').locator('[aria-hidden] img[src^="/agents/"]').getAttribute('src')
    const firstAsk = await ask()
    await page.waitForTimeout(2900)
    check((await build.locator('[data-cursor-actor]').count()) > 1 && firstAsk !== (await ask()), `${name}: step 4's board is building while a different agent asks for a change (${firstAsk}, then ${await ask()})`)
    const share = page.getByRole('img', { name: shareStep.demo })
    await share.scrollIntoViewIfNeeded()
    // TikTok's row: its badge (the TikTok glyph's path), Soon, and no check mark (its path starts m3.5 8.5).
    const soon = await share.locator('li').evaluateAll((rows, word) => rows.filter((r) => r.textContent?.includes(word)).map((r) => r.innerHTML.includes('M11.4 3.2') && !r.innerHTML.includes('m3.5 8.5')), 'Soon')
    const outcomes = new Set<string>()
    for (let t = 0; t < 10 && outcomes.size < 2; t++) {
      const text = await share.innerText()
      if (text.includes(words.sharePosted)) outcomes.add('posted')
      if (text.includes(words.shareScheduled)) outcomes.add('scheduled')
      await page.waitForTimeout(900)
    }
    check(soon.length === 1 && soon[0], `${name}: step 5 shows TikTok as "Soon", not as a place it posts`)
    check(outcomes.size === 2, `${name}: step 5 posts now and schedules for later (${[...outcomes].join(', ')})`)
    check((await page.locator('header a[href="#pricing"]').textContent()) === words.navPricing, `${name}: the header's "${words.navPricing}" goes to the pricing`)
    // Pricing: free and monthly, with their prices.
    const pricing = await page.locator('#pricing').innerText()
    check(tiers.every((t) => [t.name, t.price, t.per, t.calls, t.replies].every((text) => pricing.includes(text))), `${name}: pricing shows ${tiers.map((t) => `${t.name} at ${t.price} ${t.per} with ${t.calls} and "${t.replies}"`).join(', ')}`)
    const star = await page.getByRole('link', { name: words.buildItStar }).getAttribute('href')
    check(star === siteConfig.repo, `${name}: "${words.buildItStar}" links to the repo (${star})`)
    // FAQ: every question, closed until clicked, and the same questions in the FAQPage structured data.
    const faq = page.locator('#faq')
    check((await page.locator('header a[href="#faq"]').textContent()) === words.navFaq, `${name}: the header's "${words.navFaq}" goes to the FAQ`)
    const questions = await faq.locator('summary').allInnerTexts()
    check(faqs.every((f) => questions.some((q) => q.startsWith(f.q))), `${name}: the FAQ asks all ${faqs.length} questions`)
    const first = faqs[0]
    const answer = faq.getByText(first.a)
    const hiddenBefore = !(await answer.isVisible())
    await faq.getByText(first.q).click()
    check(hiddenBefore && (await answer.isVisible()), `${name}: "${first.q}" opens to its answer`)
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents()
    const faqLd = ld.flatMap((t) => JSON.parse(t)['@graph'] ?? []).find((n: { '@type': string }) => n['@type'] === 'FAQPage')
    check(faqLd?.mainEntity?.length === faqs.length, `${name}: the FAQPage structured data lists ${faqLd?.mainEntity?.length} questions`)
    // The shared board: you and Claude each have a pointer; Claude rewrites the headline, then sees the photo you moved.
    const sharedBoard = page.getByRole('img', { name: words.sharedBoardDemo })
    await sharedBoard.scrollIntoViewIfNeeded()
    const pointers = await sharedBoard.locator('span.rounded-full.whitespace-nowrap').allInnerTexts()
    const seen = new Set<string>()
    for (let t = 0; t < 14 && seen.size < 2; t++) {
      const text = await sharedBoard.evaluate((el) => [...el.querySelectorAll('p, div')].filter((e) => getComputedStyle(e).opacity !== '0').map((e) => e.textContent).join('|'))
      if (text.includes(demoHeadline.after[1])) seen.add('rewrote')
      if (text.includes(words.sharedBoardSaw)) seen.add('saw')
      await page.waitForTimeout(700)
    }
    check(pointers.length === 2 && pointers.includes('You') && pointers.includes('Claude'), `${name}: the shared board has your pointer and Claude's (${pointers.join(', ')})`)
    check(seen.size === 2, `${name}: on the shared board Claude rewrites the headline, then sees the photo you moved (${[...seen].join(', ')})`)
    // Comment auto-replies: a band marked Coming soon, with a phone where the reply and the DM come in.
    const phone = page.getByRole('img', { name: words.repliesDemo })
    await phone.scrollIntoViewIfNeeded()
    const band = phone.locator('xpath=..')
    check((await band.getByText(words.repliesBadge, { exact: true }).isVisible()) && (await band.getByText(words.repliesTitle, { exact: true }).isVisible()), `${name}: comment auto-replies show only as ${words.repliesBadge}`)
    const ratio = await phone.locator('div').first().evaluate((el) => el.getBoundingClientRect().height / el.getBoundingClientRect().width)
    check(ratio > 2 && ratio < 2.3, `${name}: the auto-replies phone has a phone's proportions (${ratio.toFixed(2)}:1)`)
    let dm = false
    for (let t = 0; t < 12 && !dm; t++) {
      dm = await phone.getByText(words.repliesDm).evaluate((el) => getComputedStyle(el.parentElement!.parentElement!).opacity === '1')
      await page.waitForTimeout(600)
    }
    check(dm && (await phone.getByText(words.repliesReply).isVisible()), `${name}: the phone shows the reply to the comment and the DM`)
    await page.evaluate(() => scrollTo(0, 0))
    await page.getByRole('main').getByRole('link', { name: words.ctaStart, exact: true }).first().click()
    const signup = await page.getByRole('heading', { name: 'Create your account' }).waitFor({ timeout: 10_000 }).then(() => true, () => false)
    check(signup && page.url() === `${BASE}/signup`, `${name}: the hero's "${words.ctaStart}" opens sign-up`)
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
    const panels = steps.length
    const pinned = await page.evaluate(() => [...document.querySelectorAll('main ol > li')].filter((li) => getComputedStyle(li).position === 'sticky').length)
    check(pinned === 0, `the ${panels} how-it-works steps scroll as plain sections (${pinned} pinned)`)
    if (reducedMotion === 'reduce') {
      const board = page.getByRole('img', { name: words.heroBoard })
      await board.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await page.waitForTimeout(500)
      const layers = () => board.locator('[data-layer-box]').count()
      const first = await layers()
      await page.waitForTimeout(1500)
      const held = await page.locator('h1 [data-shown]').getAttribute('data-agent')
      await page.waitForTimeout(2600)
      check(held === 'claude' && (await page.locator('h1 [data-shown]').getAttribute('data-agent')) === held, `the headline holds on Claude under reduced motion`)
      const resting = await board.locator('section').evaluateAll((rows) => rows.map((r) => r.querySelectorAll('[data-cursor-actor]').length))
      check(first > 0 && (await layers()) === first && resting.length === YATB_TAKES.length && resting.every((n) => n > 1), `the agent board holds still under reduced motion, its slides whole and several pointers resting on each take (${resting.join(', ')}; ${first} layers)`)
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
