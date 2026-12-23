// Checks that nothing on the landing page is cut off, in Playwright's WebKit (Safari's engine) and installed Chrome at
// 1440, 1280 and 390 px. The headline's pill is read on every animation frame through all of its agents, so the slot's
// width transition counts too, in English and, on a phone, in a few long and right-to-left languages. Then the agents'
// pointers on the boards, every agent logo in its tile, and every image, icon, badge and text against whatever clips it.
// `npm run verify:landing` runs it. Alone, against a server that is already running:
//   LANDING_URL=<url> node scripts/verify-landing-fit.ts [<out-dir>]
// With an output dir it saves a screenshot of the headline for every agent, and one of the whole page, per engine and
// width. Needs WebKit once: `npx playwright-core install webkit`.
import { mkdirSync } from 'node:fs'
import { chromium, webkit, type Browser, type Page } from 'playwright-core'
import { heroAgents } from '../src/lib/site.ts'

const VIEWPORTS = [[1440, 900], [1280, 800], [390, 844]] as const
// Long words, words after the name, and right to left.
const PHONE_LANGUAGES = ['de', 'fi', 'hu', 'ar', 'ur']
const agents = heroAgents.map((name) => name.toLowerCase())
type Check = (ok: boolean, msg: string) => void

/** Every frame of a full turn of the headline: how far each agent's logo, name or pill sticks out of its frame while it can be seen, in px (0 or less fits). */
function watchHeadline() {
  type Seen = { frames: number; out: number; slot: number }
  const seen: Record<string, Seen> = {}
  const started = performance.now()
  return new Promise<Record<string, Seen>>((resolve) => {
    let shown = ''
    let since = 0
    function frame(now: number) {
      const id = document.querySelector<HTMLElement>('h1 [data-shown]')!.dataset.agent!
      if (id !== shown) [shown, since] = [id, now]
      // Two names overlap while one fades out and the next fades in.
      for (const pill of document.querySelectorAll<HTMLElement>('h1 [data-agent]')) {
        if (Number(getComputedStyle(pill).opacity) < 0.05) continue
        const text = document.createRange()
        text.selectNodeContents(pill.lastChild!)
        const box = pill.getBoundingClientRect()
        const parts = [pill.querySelector('img')!.getBoundingClientRect(), ...text.getClientRects()]
        const s = (seen[pill.dataset.agent!] ??= { frames: 0, out: -Infinity, slot: 0 })
        s.frames++
        // scrollWidth and clientWidth are whole pixels, each rounded on its own, so they may differ by 1.
        s.out = Math.max(s.out, pill.scrollWidth - pill.clientWidth - 1, -box.left, box.right - innerWidth, ...parts.flatMap((p) => [box.left - p.left, p.right - box.right]))
        // Once the 500 ms transition is over, the slot is the pill's width, rounded up.
        if (now - since > 1000) s.slot = Math.max(s.slot, Math.abs(pill.parentElement!.getBoundingClientRect().width - box.width))
      }
      if (now - started < 2400 * 8) requestAnimationFrame(frame)
      else resolve(seen)
    }
    requestAnimationFrame(frame)
  })
}

/** Every frame for a while: how far each agent's name on the boards sticks out of the slide that clips it, or under step 4's chat bar. */
function watchPointers() {
  const out: Record<string, number> = {}
  const started = performance.now()
  return new Promise<Record<string, number>>((resolve) => {
    requestAnimationFrame(function frame(now) {
      for (const pointer of document.querySelectorAll<HTMLElement>('[data-cursor-actor]')) {
        const slot = pointer.getBoundingClientRect()
        const bar = pointer.closest('[role=img]')!.nextElementSibling?.firstElementChild?.getBoundingClientRect()
        const name = pointer.querySelector('.rounded-full')!.getBoundingClientRect()
        const id = pointer.dataset.cursorActor!
        out[id] = Math.max(out[id] ?? -Infinity, slot.left - name.left, name.right - slot.right, slot.top - name.top, name.bottom - slot.bottom, bar ? name.bottom - bar.top : -Infinity)
      }
      if (now - started < 6000) requestAnimationFrame(frame)
      else resolve(out)
    })
  })
}

/** What is cut off on screen right now, each as "<what> by <px> in <the box that cuts it>", and how many things it looked at. */
function findCuts() {
  const cuts: string[] = []
  const label = (el: Element) => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').split(' ').slice(0, 4).join('.')}`
  const report = (what: string, by: number, box: Element) => by > 1 && cuts.push(`${what} by ${by.toFixed(1)}px in ${label(box)}`)
  const things: { el: Element; rect: DOMRect; what: string }[] = []
  for (const el of document.querySelectorAll('body img, body svg')) things.push({ el, rect: el.getBoundingClientRect(), what: el.getAttribute('src') ?? label(el) })
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const el = node.parentElement!
    if (!node.textContent!.trim() || el.closest('script, style, .sr-only')) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const what = `"${node.textContent!.trim().slice(0, 40)}"`
    for (const rect of range.getClientRects()) things.push({ el, rect, what })
    // A badge's own round box, not only the words in it.
    const badge = el.closest('.rounded-full')
    if (badge) things.push({ el: badge, rect: badge.getBoundingClientRect(), what: `badge ${what}` })
  }
  let looked = 0
  // Sliding in or folding open, a thing is cut only on the way.
  const moving = (el: Element | null): boolean => !!el && (el.getAnimations().some((a) => a instanceof CSSTransition) || moving(el.parentElement))
  for (const { el, rect, what } of things) {
    if (!rect.width || !rect.height || rect.bottom < 0 || rect.top > innerHeight || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    // Cropped on purpose: a slide's own layers, and the slides of step 5's carousel waiting their turn.
    if (el.closest('[data-layer-box], [class~="transition-transform"]:has(> img)') || moving(el)) continue
    looked++
    // Step 1's rows drift past and fade at both ends, so only their top and bottom count.
    let sideways = !el.closest('[class*="animate-marquee"]')
    for (let box: Element | null = el; box && box !== document.body; box = box.parentElement) {
      const style = getComputedStyle(box)
      // Ends in an ellipsis instead.
      if (style.textOverflow === 'ellipsis') sideways = false
      const by = box.getBoundingClientRect()
      if (box !== el && sideways && style.overflowX !== 'visible') report(what, Math.max(by.left - rect.left, rect.right - by.right), box)
      if (box !== el && style.overflowY !== 'visible') report(what, Math.max(by.top - rect.top, rect.bottom - by.bottom), box)
    }
    if (sideways) report(what, Math.max(-rect.left, rect.right - innerWidth), document.body)
    if (!what.startsWith('/agents/')) continue
    // A logo clears its tile's edges and round corners.
    const tile = el.parentElement!
    const by = tile.getBoundingClientRect()
    const radius = Math.min(parseFloat(getComputedStyle(tile).borderTopLeftRadius) * (by.width / (tile as HTMLElement).offsetWidth), by.width / 2, by.height / 2)
    const corner = Math.hypot(Math.max(0, by.left + radius - rect.left), Math.max(0, by.top + radius - rect.top)) - radius
    if (!tile.matches('h1 *')) report(what, Math.max(by.left - rect.left, rect.right - by.right, by.top - rect.top, rect.bottom - by.bottom, corner) + 1, tile)
    // Nothing lies over it, but for step 1's URL card on the drifting rows. (The headline stacks its names, faded out.)
    const over = [[rect.left + 1, rect.top + 1], [rect.right - 1, rect.top + 1], [rect.left + 1, rect.bottom - 1], [rect.right - 1, rect.bottom - 1]].map(([x, y]) => document.elementFromPoint(x, y)).find((top) => top && top !== el)
    if (over && !el.closest('h1, [class*="animate-marquee"]')) cuts.push(`${what} is under ${label(over)}`)
    // In the pricing row it clears the next tile's ring too.
    const next = tile.nextElementSibling
    if (next?.matches('.ring-2')) report(what, rect.right - (next.getBoundingClientRect().left - 2) + 0.5, next)
  }
  return { cuts, looked }
}

async function open(browser: Browser, url: string, [width, height]: readonly [number, number], lang = 'en', reducedMotion?: 'reduce') {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion })
  await context.addCookies([{ name: 'glendy_locale', value: lang, url }])
  const page = await context.newPage()
  await page.goto(url, { waitUntil: 'load', timeout: 60_000 })
  // Hydrated: only React sets the slot's width.
  await page.waitForFunction(() => document.querySelector<HTMLElement>('h1 [data-shown]')?.parentElement?.style.width)
  return page
}

async function checkHeadline(page: Page, where: string, check: Check) {
  const seen = await page.evaluate(watchHeadline)
  const worst = agents.map((id) => ({ id, ...(seen[id] ?? { frames: 0, out: Infinity, slot: Infinity }) }))
  const bad = worst.filter((a) => a.frames < 30 || a.out > 0 || a.slot > 1)
  check(!bad.length, `${where}: on every frame each of the headline's ${agents.length} agents fits its pill, and the pill the screen${bad.length ? ` (cut: ${bad.map((a) => `${a.id} by ${a.out.toFixed(1)}px, slot off by ${a.slot.toFixed(1)}px, ${a.frames} frames`).join('; ')})` : ` (${Math.min(...worst.map((a) => a.frames))}+ frames each)`}`)
}

async function shootHeadline(page: Page, path: string, ids = agents) {
  for (const id of ids) {
    await page.waitForFunction((want) => document.querySelector<HTMLElement>('h1 [data-shown]')?.dataset.agent === want, id)
    await page.waitForTimeout(700)
    const box = (await page.locator('h1').boundingBox())!
    await page.screenshot({ path: `${path}-${id}.png`, clip: { x: 0, y: box.y - 20, width: page.viewportSize()!.width, height: box.height + 40 } })
  }
}

async function checkPage(page: Page, where: string, check: Check) {
  const boards = page.locator('[role=img]:has(> div section)')
  for (const [i, name] of ['the hero board', 'step 4'].entries()) {
    await boards.nth(i).evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await page.waitForTimeout(500)
    const out = await page.evaluate(watchPointers)
    const bad = Object.entries(out).filter(([, by]) => by > 0)
    // The agents its rows list: all three from 600px of room, two a row below.
    const listed = new Set((await boards.nth(i).locator('ul > li').allInnerTexts()).map((label) => label.toLowerCase()))
    check(listed.size > 1 && listed.size === Object.keys(out).length && !bad.length, `${where}: ${Object.keys(out).join(', ')} keep their whole name on ${name}, on every frame${bad.length ? ` (cut: ${bad.map(([id, by]) => `${id} by ${by.toFixed(1)}px`).join(', ')})` : ''}`)
  }
  const cuts = new Set<string>()
  let looked = 0
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  for (let y = 0; y < height; y += page.viewportSize()!.height * 0.75) {
    await page.evaluate((top) => scrollTo(0, top), y)
    // Each demo steps through its states while it is on screen.
    for (let i = 0; i < 4; i++) {
      await page.waitForTimeout(500)
      const found = await page.evaluate(findCuts)
      looked += found.looked
      for (const cut of found.cuts) cuts.add(cut)
    }
  }
  check(looked > 1000 && !cuts.size, `${where}: no image, icon, badge or text on the page is cut off (${looked} looked at)${[...cuts].map((c) => `\n    ${c}`).join('')}`)
}

export async function checkFit(url: string, check: Check, out?: string) {
  if (out) mkdirSync(out, { recursive: true })
  const browsers = { webkit: await webkit.launch(), chrome: await chromium.launch({ channel: 'chrome' }) }
  const engines = Object.entries(browsers)
  try {
    const widths = engines.flatMap(([engine, browser]) => VIEWPORTS.map(async (size) => {
      const page = await open(browser, url, size)
      const where = `${engine} ${size[0]}`
      await checkHeadline(page, where, check)
      if (out) await shootHeadline(page, `${out}/${engine}-${size[0]}`)
      await checkPage(page, where, check)
      if (out) {
        await page.evaluate(() => scrollTo(0, 0))
        await page.screenshot({ path: `${out}/${engine}-${size[0]}-page.png`, fullPage: true, scale: 'css' })
      }
      await page.context().close()
    }))
    const languages = engines.flatMap(([engine, browser]) => PHONE_LANGUAGES.map(async (lang) => {
      const page = await open(browser, url, [390, 844], lang)
      await checkHeadline(page, `${engine} 390 ${lang}`, check)
      // The widest name.
      if (out) await shootHeadline(page, `${out}/${engine}-390-${lang}`, ['antigravity'])
      await page.context().close()
    }))
    await Promise.all([...widths, ...languages])
    // Reduced motion holds on one agent, so only a resize can change the slot.
    for (const [engine, browser] of engines) {
      const page = await open(browser, url, [1280, 800], 'en', 'reduce')
      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(300)
      const [slot, pill] = await page.locator('h1 [data-shown]').evaluate((el) => [el.parentElement!, el].map((e) => e.getBoundingClientRect().width))
      check(Math.abs(slot - pill) <= 1, `${engine}: the headline's slot follows its pill across a resize (${slot.toFixed(1)} and ${pill.toFixed(1)}px)`)
      await page.context().close()
    }
  } finally {
    await Promise.all(engines.map(([, browser]) => browser.close()))
  }
}

if (import.meta.main) {
  let failed = 0
  await checkFit(process.env.LANDING_URL!, (ok, msg) => {
    console.log(`${ok ? '✓' : '✗'} ${msg}`)
    failed += +!ok
  }, process.argv[2])
  process.exit(failed ? 1 : 0)
}
