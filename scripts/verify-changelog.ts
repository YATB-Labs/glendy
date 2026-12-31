// Drives the public changelog and the app's What's new drawer in installed Chrome: both empty at first, then entries
// published to the run's own D1 with `npm run changelog:publish`: /changelog signed out, its category filters and video
// tabs, the RSS feed and the sitemap, then the drawer opening by itself, once, for a user with an unread release, on a
// desktop and a phone, and never for a new sign-up or on a public page. Then /es/changelog, /ar/changelog and the Arabic
// app's drawer with the entry content/changelog translates, and that only that launch entry (v1.0) shows its version. With an output dir it saves screenshots and recordings as mp4 and GIF (needs ffmpeg).
// Usage: `npm run verify:changelog [-- <out-dir>]` starts its own `vite dev` on port 3153 (VERIFY_PORT) on a fresh state
// and the fake .dev.vars.
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type BrowserContext, type Locator, type Page } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { parseBody } from '../src/lib/changelog.ts'
import { DEFAULT_LOCALE, LOCALE_CODES, LOCALES } from '../src/i18n/config.ts'
import { CHANGELOG, readEntry, translationFiles } from './content-translations.ts'
import { d1Rows, hydrated, signUpAndOnboard, until } from './verify-harness.ts'
import { misread, unmirrored } from './verify-mirror.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3153'}`
const OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
const STATE = (process.env.VERIFY_STATE ??= freshState(Date.now()))
// Newest first. One has a YouTube long-form and an mp4 short-form; five are in the app, one more than the drawer shows.
const FIXTURES = [
  { slug: 'verify-videos', category: 'Editor', inApp: true, short: 'https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_320x180.mp4', long: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' },
  { slug: 'verify-no-videos', category: 'MCP & Agents', inApp: true },
  { slug: 'verify-web-only', category: 'Publishing', inApp: false },
  { slug: 'verify-four', category: 'Editor', inApp: true },
  { slug: 'verify-five', category: 'MCP & Agents, Editor', inApp: true },
  { slug: 'verify-six', category: 'Editor', inApp: true },
]
const ENTRIES = FIXTURES.length
const IMAGE_ALT = 'The social card'
const IMAGE = '/site/changelog/v0-6/card.png'
const DRAFT_SLUG = 'verify-secret-draft'
const DRAFT_TITLE = 'secret draft title'
const DRAFT_ALT = 'Draft screenshot'
const DRAFT_PUBLIC = '/site/changelog/v9-9/card.png'
const DRAFT_MEDIA = '/changelog-draft-media/v9-9/card.png'
const LINKS = '- our [**numbers**](https://glendy.ai/open), a [guide](https://example.com/guide) and [not a link](javascript:alert(1)).\n'
const drafts = mkdtempSync(join(tmpdir(), 'glendy-changelog-'))
mkdirSync(join(drafts, 'v0-6'))
copyFileSync('public/og-image.png', join(drafts, 'v0-6/card.png'))
const publish = (summary: string, fixtures = FIXTURES) => {
  const files = fixtures.map(({ slug, category, inApp, short = '', long = '' }) => {
    const n = ENTRIES - FIXTURES.findIndex((f) => f.slug === slug)
    const file = join(drafts, `2026-01-0${n}-${slug}.md`)
    const extras = slug === 'verify-videos' ? `${LINKS}\n![${IMAGE_ALT}](${IMAGE} =1200x630)\n` : ''
    writeFileSync(file, `---\ntitle: ${slug}\ndate: 2026-01-0${n}\nversion: v0.${n}\ncategory: [${category}]\nsummary: ${summary}\nshortVideoUrl: ${short}\nlongVideoUrl: ${long}\nprNumbers: [1]\ninApp: ${inApp}\n---\n- it's a bullet; with \`code\` and **bold**.\n${extras}`)
    return file
  })
  execFileSync('npm', ['run', '-s', 'changelog:publish', '--', ...files, '--persist-to', STATE], { stdio: 'inherit' })
}
const saveDraft = () => {
  mkdirSync(join(drafts, 'v9-9'))
  copyFileSync('public/og-image.png', join(drafts, 'v9-9/card.png'))
  const file = join(drafts, `2026-12-29-${DRAFT_SLUG}.md`)
  writeFileSync(
    file,
    `---\ntitle: ${DRAFT_TITLE}\ndate: 2026-12-29\nversion: v9.9\ncategory: [Editor]\nsummary: not public yet.\nshortVideoUrl:\nlongVideoUrl:\nprNumbers: []\ninApp: true\n---\n![${DRAFT_ALT}](${DRAFT_PUBLIC} =1200x630)\n`,
  )
  execFileSync('npm', ['run', '-s', 'changelog:publish', '--', file, '--draft', '--persist-to', STATE], { stdio: 'inherit' })
}
let failed = 0
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  failed += +!ok
}
// Lets the recording show each state; a plain run doesn't wait.
const linger = (page: Page) => (OUT ? page.waitForTimeout(1200) : Promise.resolve())
const shot = async (target: Page | Locator, name: string) => {
  if (OUT) await target.screenshot({ path: `${OUT}/${name}.png` })
}

const imageIn = (scope: Locator) => scope.getByRole('img', { name: IMAGE_ALT })
const linksIn = (scope: Locator) => scope.locator('ul a').evaluateAll((as) => as.map((a) => [a.textContent, ...['href', 'target', 'rel'].map((name) => a.getAttribute(name))].join(' ').trim()).join(' | '))
const LINKED = 'numbers https://glendy.ai/open | guide https://example.com/guide _blank noopener noreferrer'
// Lazy images load only once scrolled to.
const imageLoads = async (img: Locator) => {
  await img.scrollIntoViewIfNeeded()
  return img.evaluate((el: HTMLImageElement) => el.decode().then(() => el.naturalWidth > 0, () => false))
}

const PHONE = { width: 390, height: 844 }
const SEEN_KEY = 'glendy:whats-new-seen'
const drawerOf = (page: Page) => page.getByRole('dialog', { name: "What's new" })
const pillOf = (page: Page) => page.getByRole('button', { name: /What's new/ })
const dotOf = (page: Page) => page.getByRole('img', { name: 'Unread' })
const focused = (target: Locator) => target.evaluate((el) => el === document.activeElement)
/** Notes the path in sessionStorage if the drawer is ever in the page, even for a moment. */
const watchDrawer = (context: BrowserContext) =>
  context.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('[role=dialog][aria-label="What\'s new"]')) sessionStorage.setItem('drawer-seen', location.pathname)
    }).observe(document, { childList: true, subtree: true })
  })
const drawerSeen = (page: Page) => page.evaluate(() => sessionStorage.getItem('drawer-seen'))
/** The app has loaded and has had the time to open the drawer. */
const settled = async (page: Page) => {
  await hydrated(page, 'aside button[aria-haspopup=dialog]')
  await page.waitForTimeout(1500)
}
const closedAndRead = async (page: Page) => (await drawerOf(page).count()) === 0 && (await dotOf(page).count()) === 0
// The first user to sign up is the one every context below is signed in as.
const seenAt = () => d1Rows('SELECT whats_new_seen_at AS at FROM profile ORDER BY created_at LIMIT 1')[0].at
const unsee = () => d1Rows('UPDATE profile SET whats_new_seen_at = NULL')

const browser = await chromium.launch({ channel: 'chrome', headless: true })
let log = ''
let server: ReturnType<typeof spawn> | undefined
try {
  installFakeDevVarsForVerify(BASE, { INTERNAL_ADMIN_EMAILS: 'changelog-staff@example.com' })
  server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', GLENDY_DISABLE_CONTAINERS: '1', VERIFY_STATE: STATE },
  })
  server.stdout!.on('data', (d: Buffer) => (log += d.toString()))
  server.stderr!.on('data', (d: Buffer) => (log += d.toString()))
  await until('the local Worker', () => fetch(`${BASE}/changelog`).then((r) => (r.ok ? true : null), () => null), 180_000)

  check((await (await fetch(`${BASE}/changelog`)).text()).includes('No releases yet.'), 'before the first entry, /changelog says there are no releases yet')

  // A finished new user, set up off the recording.
  const setup = await browser.newContext()
  const s = await setup.newPage()
  await signUpAndOnboard(s, BASE, () => log, 'Changelog Check')
  await hydrated(s, 'aside button')
  check((await s.getByRole('button', { name: /What's new/ }).count()) === 0, "before the first entry, the app has no What's new pill")
  const storageState = await setup.storageState()
  await setup.close()

  publish('first draft.')
  publish('republished.', FIXTURES.slice(0, 1))
  saveDraft()

  // What a feed reader, a crawler and a signed-out visitor fetch.
  const rss = await fetch(`${BASE}/changelog/rss.xml`)
  const feed = await rss.text()
  check(rss.headers.get('content-type') === 'application/rss+xml; charset=utf-8', 'the feed is served as application/rss+xml')
  const lint = (() => {
    try {
      execFileSync('xmllint', ['--noout', '-'], { input: feed, stdio: ['pipe', 'ignore', 'pipe'] })
      return 'ok'
    } catch (e) {
      return String(e)
    }
  })()
  check(lint === 'ok', `the feed is well-formed XML (xmllint: ${lint})`)
  const links = [...feed.matchAll(/<item><title>[^<]*<\/title><link>([^<]+)<\/link>/g)].map((m) => m[1])
  check(links.length === ENTRIES && !feed.includes(DRAFT_TITLE), `the feed has an item per published entry (${links.length} of ${ENTRIES}) and omits drafts`)
  check(links[0] === 'https://glendy.ai/changelog#verify-videos' && links.every((l) => l.startsWith('https://glendy.ai/changelog#')), 'items link to https://glendy.ai/changelog#<slug>, newest first')
  check(feed.includes(`<img src="https://glendy.ai${IMAGE}" alt="${IMAGE_ALT}"`), 'the feed gives an image its absolute URL')
  check(feed.includes('<a href="https://glendy.ai/open"><strong>numbers</strong></a>, a <a href="https://example.com/guide">guide</a> and [not a link](javascript:alert(1)).'), 'the feed links what the page links, and keeps an unsafe URL as text')
  const image = await fetch(BASE + IMAGE)
  check(image.ok && image.headers.get('content-type') === 'image/png', `publishing puts the entry's image in R2, served at ${IMAGE}`)
  check((await (await fetch(`${BASE}/sitemap.xml`)).text()).includes('<loc>https://glendy.ai/changelog</loc>'), 'sitemap.xml lists /changelog')
  const html = await (await fetch(`${BASE}/changelog`)).text()
  check(html.includes('<link rel="canonical" href="https://glendy.ai/changelog"/>') && html.includes('<meta property="og:url" content="https://glendy.ai/changelog"/>'), 'signed out, /changelog renders with its canonical and og:url')
  check(!html.includes(DRAFT_TITLE), 'signed out, /changelog omits drafts')
  check(!(await (await fetch(`${BASE}/es/changelog`)).text()).includes(DRAFT_TITLE), 'signed out, /es/changelog omits drafts')
  const draftImg = await fetch(BASE + DRAFT_MEDIA)
  check(draftImg.status === 404 && draftImg.headers.get('cache-control') === 'private, no-store', 'a direct draft image request is denied')

  const viewport = { width: 1280, height: 800 }
  const context = await browser.newContext({ viewport, storageState, ...(OUT ? { recordVideo: { dir: `${OUT}/raw`, size: viewport } } : {}) })
  const page = await context.newPage()
  await page.goto(`${BASE}/changelog`)
  await hydrated(page, 'button[aria-pressed]')
  await page.waitForTimeout(1500)
  await shot(page, 'changelog-desktop')
  const withVideos = page.locator('li#verify-videos')
  const noVideos = page.locator('li#verify-no-videos')
  check((await withVideos.getByRole('group', { name: 'Video format' }).count()) === 1, 'an entry with both videos gets Long-form and Short-form tabs')
  check((await withVideos.locator('iframe[loading=lazy][src="https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ"]').count()) === 1, 'Long-form is the default, a lazy YouTube embed')
  check((await noVideos.locator('iframe, video, [role=group]').count()) === 0, 'an entry with no videos has no tabs and no player')
  check((await withVideos.innerText()).includes('republished.') && (await noVideos.innerText()).includes("it's a bullet; with code and bold."), 'publishing a slug again updates its entry, and the text survives the SQL')
  check((await page.getByText(DRAFT_TITLE).count()) === 0, 'a signed-in customer does not see drafts on /changelog')
  await withVideos.scrollIntoViewIfNeeded()
  await linger(page)
  await shot(withVideos, 'video-long')
  check(await imageLoads(imageIn(withVideos)), '/changelog loads an entry\'s image, with its alt text')
  const linked = await linksIn(withVideos)
  check(linked === LINKED && (await withVideos.innerText()).includes('[not a link](javascript:alert(1))'), `/changelog shows its links, only the one to another site in a new tab, and an unsafe URL as text (${linked})`)
  await withVideos.getByRole('button', { name: 'Short-form · 9:16' }).click()
  await page.waitForTimeout(800)
  check((await withVideos.locator('video[controls]').count()) === 1, 'Short-form plays the mp4 in a 9:16 <video controls>')
  await linger(page)
  await shot(withVideos, 'video-short')
  await shot(noVideos, 'video-none')
  const entries = page.locator('main ol > li')
  await page.getByRole('button', { name: 'MCP & Agents' }).click()
  await page.waitForTimeout(800)
  const mcp = await entries.count()
  const tagged = await entries.evaluateAll((lis) => lis.every((li) => li.querySelector('[aria-label=Categories]')?.textContent?.includes('MCP & Agents')))
  check(mcp > 0 && mcp < ENTRIES && tagged, `the MCP & Agents filter shows only its ${mcp} entries`)
  await linger(page)
  await shot(page, 'changelog-filter')
  await page.getByRole('button', { name: 'All' }).click()
  check((await entries.count()) === ENTRIES, 'All shows every entry again')
  await linger(page)

  // Public pages, with the release still unread.
  for (const path of ['/', '/blog', '/terms', '/changelog']) {
    await page.goto(BASE + path)
    await page.waitForTimeout(1500)
    check(new URL(page.url()).pathname === path && (await drawerOf(page).count()) === 0, `${path} does not open the drawer for a signed-in user with an unread release`)
    if (path === '/') await shot(page, 'public-landing-desktop')
  }
  check(seenAt() === null, 'and leaves the release unread')

  check((await (await page.request.get(`${BASE}/accounts`)).text()).includes('aria-label="Unread"'), "the server's own HTML has the Unread dot")
  const pill = pillOf(page)
  const dot = dotOf(page)
  const drawer = drawerOf(page)
  await page.goto(`${BASE}/accounts`)
  await drawer.waitFor()
  await page.waitForTimeout(1500)
  check(await focused(drawer.getByRole('button', { name: 'Close' })), 'with an unread release, loading the app opens the drawer by itself and moves focus into it')
  check(seenAt() !== null, 'and saves it as read on the server')
  await shot(page, 'auto-open-desktop')
  check(new URL(page.url()).pathname === '/accounts' && (await drawer.locator('ol > li').count()) === 4 && !(await drawer.innerText()).includes('verify-web-only'), 'the drawer opens over /accounts with the 4 newest in-app releases')
  check((await drawer.locator('button[aria-expanded=true]').count()) === 1 && (await drawer.locator('iframe').count()) === 1, 'the newest is expanded, with its long-form video')
  check((await dot.count()) === 0, 'the dot is cleared')
  await linger(page)
  await shot(page, 'drawer-open')
  check(await imageLoads(imageIn(drawer)), 'the drawer loads the image too')
  await shot(page, 'drawer-image')
  check((await linksIn(drawer)) === LINKED, 'and the same links')
  const second = drawer.locator('ol > li').nth(1).getByRole('button')
  await second.click()
  await page.waitForTimeout(800)
  check((await second.getAttribute('aria-expanded')) === 'true' && (await drawer.locator('button[aria-expanded=true]').count()) === 1, 'tapping another release expands it instead')
  await linger(page)
  await shot(page, 'drawer-expanded')
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'detached' })
  check(await focused(pill), 'Escape closes the drawer and focus returns to the pill')
  await linger(page)
  await shot(page, 'escape-desktop')
  await page.reload()
  await settled(page)
  check(await closedAndRead(page), 'after a reload the drawer stays closed and the dot cleared')
  await linger(page)
  await shot(page, 'reload-desktop')
  await pill.click()
  await drawer.waitFor()
  await page.mouse.click(500, 400)
  await drawer.waitFor({ state: 'detached' })
  check(true, 'a click on the workspace closes the drawer')
  await pill.click()
  await drawer.getByRole('link', { name: 'See full changelog' }).click()
  await page.waitForURL(`${BASE}/changelog`)
  check(true, 'See full changelog opens /changelog')
  await page.waitForTimeout(800)
  await context.close()

  // Headless Chrome draws cross-origin iframes at 1x in 2x screenshots, so phones shoot at 1x.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState })
  const m = await phone.newPage()
  await m.goto(`${BASE}/changelog`)
  await hydrated(m, 'button[aria-pressed]')
  check((await m.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0, 'on a phone, /changelog does not scroll sideways')
  await shot(m, 'changelog-mobile')
  const phoneImage = m.locator('li#verify-videos')
  check((await imageLoads(imageIn(phoneImage))) && (await imageIn(phoneImage).evaluate((el) => el.getBoundingClientRect().right <= innerWidth)), 'on a phone the image loads and fits the screen')
  await shot(m, 'image-mobile')
  await m.goto(`${BASE}/accounts`)
  await settled(m)
  check(await closedAndRead(m), 'another device of the user, a phone, does not open it again')
  await shot(m, 'read-mobile')
  await phone.close()

  // The same on a phone, unread again. The drawer's own link leaves the app shell with the loader data of the first load.
  unsee()
  const unreadPhone = await browser.newContext({ viewport: PHONE, storageState, ...(OUT ? { recordVideo: { dir: `${OUT}/raw-phone`, size: PHONE } } : {}) })
  const p = await unreadPhone.newPage()
  await p.goto(`${BASE}/accounts`)
  await drawerOf(p).waitFor()
  await p.waitForTimeout(1500)
  check((await drawerOf(p).evaluate((el) => el.getBoundingClientRect().width)) === 390 && (await focused(drawerOf(p).getByRole('button', { name: 'Close' }))), 'on a phone an unread release opens it too, full width, with focus inside')
  await shot(p, 'auto-open-mobile')
  await linger(p)
  await drawerOf(p).getByRole('link', { name: 'See full changelog' }).click()
  await p.waitForURL(`${BASE}/changelog`)
  await p.locator('aside').waitFor({ state: 'detached' })
  await p.goBack()
  await settled(p)
  check(await closedAndRead(p), 'leaving for /changelog and going back does not open it again')
  await p.reload()
  await settled(p)
  check(await closedAndRead(p), 'nor does a reload on the phone')
  await shot(p, 'reload-mobile')
  await linger(p)
  await pillOf(p).click()
  await drawerOf(p).waitFor()
  await linger(p)
  await p.keyboard.press('Escape')
  await drawerOf(p).waitFor({ state: 'detached' })
  check(await focused(pillOf(p)), 'on a phone the pill opens it and Escape closes it')
  await linger(p)
  await unreadPhone.close()

  // What the browser kept before the server did. Only the newest release counts: an older one leaves something unread.
  for (const [kept, opens] of [['verify-no-videos', true], ['verify-videos', false]] as const) {
    unsee()
    const old = await browser.newContext({ viewport, storageState })
    const o = await old.newPage()
    await o.goto(`${BASE}/terms`)
    await o.evaluate(([key, slug]) => localStorage.setItem(key, slug), [SEEN_KEY, kept] as const)
    await o.goto(`${BASE}/accounts`)
    await settled(o)
    check((await drawerOf(o).count()) === Number(opens), `a browser that had seen ${opens ? 'only an older release opens the drawer' : 'the newest release does not open the drawer'}`)
    check(seenAt() !== null && (await dotOf(o).count()) === 0 && (await o.evaluate((key) => localStorage.getItem(key), SEEN_KEY)) === null, 'and moves to the server: saved there, gone from the browser')
    await old.close()
  }

  // Back from connecting an account, /accounts opens the Accounts sheet over the page. The drawer waits behind it.
  unsee()
  const connecting = await browser.newContext({ viewport, storageState })
  const c = await connecting.newPage()
  await c.goto(`${BASE}/accounts?platform=tiktok&error=denied`)
  await settled(c)
  const sheet = c.locator('dialog:modal')
  check((await sheet.count()) === 1 && (await drawerOf(c).count()) === 1, 'after an account connect, the Accounts sheet opens over the drawer')
  await shot(c, 'accounts-sheet')
  await sheet.getByRole('heading').first().click()
  await c.keyboard.press('Escape')
  await c.waitForTimeout(600)
  check((await sheet.count()) === 0 && (await drawerOf(c).isVisible()), 'a click in the sheet and Escape close only the sheet, and the drawer is there to read')
  await shot(c, 'accounts-sheet-closed')
  await c.keyboard.press('Escape')
  await drawerOf(c).waitFor({ state: 'detached' })
  await connecting.close()

  // Someone who signs up now has everything published so far behind them.
  const signUp = async (device: string, size: typeof viewport) => {
    const fresh = await browser.newContext({ viewport: size, ...(OUT ? { recordVideo: { dir: `${OUT}/raw-signup-${device}`, size } } : {}) })
    await watchDrawer(fresh)
    const n = await fresh.newPage()
    await signUpAndOnboard(n, BASE, () => log, `New Creator ${device}`, async () => {
      await n.waitForTimeout(1500)
      await shot(n, `signup-welcome-${device}`)
    })
    await settled(n)
    check((await closedAndRead(n)) && (await drawerSeen(n)) === null, `${device}: a new sign-up never sees the drawer, from the form through the welcome story and onboarding to the app`)
    await shot(n, `signup-app-${device}`)
    await n.goto(`${BASE}/accounts`)
    await settled(n)
    check((await closedAndRead(n)) && (await drawerSeen(n)) === null, `${device}: nor on their next load of the app`)
    await pillOf(n).click()
    await drawerOf(n).waitFor()
    await until('the drawer watcher', () => drawerSeen(n))
    check(true, `${device}: the pill still opens it, and the watcher these checks rely on sees it`)
    await fresh.close()
  }

  // Signed out, on the pages a visitor meets.
  const visit = async () => {
    const visitor = await browser.newContext({ viewport: PHONE })
    await watchDrawer(visitor)
    const out = await visitor.newPage()
    for (const path of ['/', '/changelog', '/login', '/signup']) {
      await out.goto(BASE + path)
      await out.waitForTimeout(1500)
      if (path !== '/signup') await shot(out, `public-${path.slice(1) || 'landing'}-mobile`)
      check(new URL(out.url()).pathname === path && (await drawerSeen(out)) === null, `signed out, ${path} does not open the drawer`)
    }
    await visitor.close()
  }
  await Promise.all([signUp('desktop', viewport), signUp('mobile', PHONE), visit()])

  // The languages: the entry that content/changelog/ translates, on top of the others, which stay English.
  const url = (path: string) => `https://glendy.ai${path}`
  const read = async (path: string, headers = {}) => {
    const res = await fetch(BASE + path, { headers, redirect: 'manual' })
    return { status: res.status, location: res.headers.get('location'), html: await res.text() }
  }
  const canonical = (html: string) => /<link rel="canonical" href="([^"]*)"/.exec(html)?.[1]
  const alternates = (html: string) => [...html.matchAll(/<link rel="alternate" hrefLang="([^"]*)" href="([^"]*)"/gi)].map((m) => `${m[1]} ${m[2]}`)
  const before = await read('/es/changelog')
  check(before.status === 200 && before.html.includes('content="noindex, follow"') && canonical(before.html) === url('/changelog') && !alternates(before.html).length, 'with no translated entry, /es/changelog is out of the index and names /changelog')

  const SLUG = 'glendy-is-here'
  const english = readEntry(`content/changelog/${SLUG}/en.md`)
  for (const block of parseBody(english.body)) {
    if (block.kind !== 'image') continue
    const name = block.src.replace('/site/changelog/', '')
    mkdirSync(join(drafts, name, '..'), { recursive: true })
    // The entry's own pictures, when they are still beside its draft.
    const own = join('content/changelog', name)
    copyFileSync(existsSync(own) ? own : 'public/og-image.png', join(drafts, name))
  }
  const file = join(drafts, `2026-12-22-${SLUG}.md`)
  writeFileSync(file, `---\ntitle: ${english.title}\ndate: 2026-12-22\nversion: v1.0\ncategory: [MCP & Agents, Editor, Publishing]\nsummary: ${english.summary}\nprNumbers: []\ninApp: true\n---\n${english.body}\n`)
  const newer = join(drafts, '2026-12-23-verify-newer.md')
  writeFileSync(newer, `---\ntitle: verify-newer\ndate: 2026-12-23\nversion: v1.1\ncategory: [Editor]\nsummary: a later release.\nprNumbers: []\ninApp: true\n---\n- one small fix.\n`)
  execFileSync('npm', ['run', '-s', 'changelog:publish', '--', file, newer, '--persist-to', STATE], { stdio: 'inherit' })

  const files = translationFiles(CHANGELOG)
  const LANGS = LOCALE_CODES.filter((l) => l !== DEFAULT_LOCALE && files.some((f) => f.slug === SLUG && f.lang === l))
  const versions = [`en ${url('/changelog')}`, ...LANGS.map((l) => `${l} ${url(`/${l}/changelog`)}`)]
  const same = (found: string[]) => found.length === versions.length + 1 && [...versions, `x-default ${url('/changelog')}`].every((l) => found.includes(l))
  const englishPage = await read('/changelog', { cookie: 'glendy_locale=es', 'accept-language': 'ar' })
  check(englishPage.html.includes('<html lang="en"') && englishPage.html.includes(english.title) && canonical(englishPage.html) === url('/changelog') && same(alternates(englishPage.html)), '/changelog is English whatever the cookie and Accept-Language say, with hreflang links to its translations')
  for (const lang of LANGS) {
    const { dir } = LOCALES[lang]
    const { title } = readEntry(`content/changelog/${SLUG}/${lang}.md`)
    const { html } = await read(`/${lang}/changelog`, { cookie: 'glendy_locale=en' })
    check(html.includes(`<html lang="${lang}" dir="${dir}"`) && html.includes(title) && !html.includes(english.title) && !html.includes('noindex'), `/${lang}/changelog shows the entry in its language and can be indexed`)
    check(canonical(html) === url(`/${lang}/changelog`) && html.includes(`<meta property="og:locale" content="${lang.split('-')[0]}_`) && same(alternates(html)), `/${lang}/changelog: its own canonical and og:locale, and the same hreflang links`)
    check(/<h2 lang="en" dir="ltr"[^>]*>verify-videos</.test(html), `/${lang}/changelog: an entry with no translation is there in English, marked as English`)
  }
  const redirect = await read('/en/changelog')
  check(redirect.status === 301 && redirect.location === `${BASE}/changelog`, '/en/changelog is a 301 to /changelog')
  check((await read('/xx/changelog')).status === 404 && (await read('/es/changelog/rss.xml')).status === 404, '/xx/changelog and /es/changelog/rss.xml are 404s')
  const sitemap = (await read('/sitemap.xml')).html
  check(['/changelog', ...LANGS.map((l) => `/${l}/changelog`)].every((p) => sitemap.includes(`<loc>${url(p)}</loc>`)) && sitemap.split('/changelog</loc>').length === LANGS.length + 2, `sitemap.xml lists /changelog in English and the ${LANGS.length} languages it is translated into`)
  const versionedFeed = (await read('/changelog/rss.xml')).html
  check(versionedFeed.includes(`<title>${english.title}</title>`), 'the feed stays English')
  check(!/v\d+\.\d+/.test(versionedFeed), 'the feed shows no version')

  // Only the launch release shows its version; the later one published with it does not.
  let versionsVideo: string | undefined
  for (const [device, size] of [['desktop', { width: 1280, height: 800 }], ['mobile', { width: 390, height: 844 }]] as const) {
    const record = OUT && device === 'desktop' ? { recordVideo: { dir: `${OUT}/raw-versions`, size } } : {}
    const sized = await browser.newContext({ viewport: size, storageState, ...record })
    const v = await sized.newPage()
    await v.goto(`${BASE}/changelog`)
    await hydrated(v, 'button[aria-pressed]')
    // The later entry at the top, so the launch entry is in the same shot.
    await v.locator('li#verify-newer').evaluate((el) => el.scrollIntoView())
    check((await v.locator(`li#${SLUG} > div`).innerText()).includes('v1.0'), `${device}: /changelog shows v1.0 on the launch entry`)
    const others = await v.locator(`main ol > li:not(#${SLUG})`).allTextContents()
    check(others.length === ENTRIES + 1 && !others.some((text) => /v\d+\.\d+/.test(text)), `${device}: /changelog shows no version on the other ${others.length} entries`)
    await linger(v)
    await shot(v, `version-changelog-${device}`)
    if (device === 'mobile') unsee()
    await v.goto(`${BASE}/accounts`)
    const notes = drawerOf(v)
    await notes.waitFor()
    await v.waitForTimeout(1500)
    if (device === 'desktop') check(true, 'a newer release opens the drawer again for a user who had read the last one')
    const dates = await notes.locator('ol > li > button > span:first-child').allTextContents()
    check(dates.join(' | ') === 'Dec 23, 2026 | Dec 22, 2026 · v1.0 | Jan 6, 2026 | Jan 5, 2026', `${device}: in the drawer only the launch entry has a version (${dates.join(' | ')})`)
    await linger(v)
    await shot(v, `version-drawer-${device}`)
    await sized.close()
    if (record.recordVideo) versionsVideo = await v.video()!.path()
  }

  const wide = { width: 1280, height: 800 }
  const languages = await browser.newContext({ viewport: wide, storageState, ...(OUT ? { recordVideo: { dir: `${OUT}/raw-languages`, size: wide } } : {}) })
  const l = await languages.newPage()
  const errors: string[] = []
  l.on('pageerror', (e) => errors.push(e.message))
  await l.goto(`${BASE}/changelog`)
  for (const [option, lang] of [['Español', 'es'], ['العربية', 'ar']] as const) {
    await hydrated(l, 'footer [role=combobox]')
    await l.locator('footer [role=combobox]').click()
    await linger(l)
    await l.getByRole('option', { name: option }).click()
    await l.waitForURL(`${BASE}/${lang}/changelog`)
    await hydrated(l, 'footer [role=combobox]')
    await linger(l)
    await shot(l, `${lang}-changelog-desktop`)
    check((await linksIn(l.locator('li#verify-videos'))) === LINKED, `/${lang}/changelog shows an entry's links`)
    const entry = l.locator(`li#${SLUG}`)
    const pictures = await entry.locator('img').all()
    let loaded = 0
    for (const picture of pictures) loaded += +(await imageLoads(picture))
    check(pictures.length > 0 && loaded === pictures.length, `/${lang}/changelog loads the entry’s ${pictures.length} pictures`)
    await shot(entry, `${lang}-changelog-entry`)
    const off = [...(await unmirrored(l)), ...(await misread(l))]
    check(off.length === 0, `the footer’s language list opens /${lang}/changelog, where every box mirrors${off.map((b) => `\n    ${b}`).join('')}`)
    await l.mouse.wheel(0, 900)
    await linger(l)
  }
  // The list also set the cookie, so the app is in Arabic now.
  await l.goto(`${BASE}/accounts`)
  await hydrated(l, 'aside button[aria-haspopup=dialog]')
  await l.locator('aside button[aria-haspopup=dialog]').click()
  const arabic = l.getByRole('dialog')
  await arabic.waitFor()
  await l.waitForTimeout(800)
  check((await arabic.innerText()).includes(readEntry(`content/changelog/${SLUG}/ar.md`).title), 'the Arabic app’s drawer shows the entry in Arabic')
  await shot(l, 'ar-drawer')
  await arabic.locator('a[href="/ar/changelog"]').click()
  await l.waitForURL(`${BASE}/ar/changelog`)
  await l.locator(`li#${SLUG}`).waitFor()
  check(true, 'its link to the full changelog opens /ar/changelog')
  await l.setViewportSize({ width: 390, height: 844 })
  await l.waitForTimeout(400)
  check((await l.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0, 'on a phone, /ar/changelog does not scroll sideways')
  await shot(l, 'ar-changelog-mobile')
  check(errors.length === 0, `no page errors in any language${errors.length ? `: ${errors.join('; ')}` : ''}`)
  await languages.close()

  const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const staff = await staffCtx.newPage()
  await signUpAndOnboard(staff, BASE, () => log, 'Changelog Staff', undefined, 'changelog-staff@example.com')
  await staff.goto(`${BASE}/changelog`)
  await hydrated(staff, 'button[aria-pressed]')
  const draftEntry = staff.locator(`li#${DRAFT_SLUG}`)
  await draftEntry.waitFor()
  check((await draftEntry.getByText('Draft', { exact: true }).count()) === 1, 'an internal admin sees a labeled draft on /changelog')
  check(await imageLoads(draftEntry.getByRole('img', { name: DRAFT_ALT })), 'the admin draft loads its private image')
  const staffImage = await staff.request.get(BASE + DRAFT_MEDIA)
  check(staffImage.ok() && (staffImage.headers()['cache-control'] ?? '').includes('private'), 'the admin can fetch the draft image')
  await shot(staff, 'draft-admin')
  await staffCtx.close()
  execFileSync('npm', ['run', '-s', 'changelog:publish', '--', '--release', DRAFT_SLUG, '--persist-to', STATE], { stdio: 'inherit' })
  const after = await (await fetch(`${BASE}/changelog`)).text()
  const afterFeed = await (await fetch(`${BASE}/changelog/rss.xml`)).text()
  check(after.includes(DRAFT_TITLE), 'publishing the stored draft makes it public on /changelog')
  check(afterFeed.includes(DRAFT_TITLE), 'the feed includes the entry after it is published')
  check((await fetch(BASE + DRAFT_PUBLIC)).ok, 'the published image is at /site/changelog/')
  check((await fetch(BASE + DRAFT_MEDIA)).status === 404, 'the draft image URL stays denied for anonymous visitors')
  const publicPage = await browser.newPage()
  await publicPage.goto(`${BASE}/changelog`)
  await hydrated(publicPage, 'button[aria-pressed]')
  check((await publicPage.locator(`li#${DRAFT_SLUG}`).getByText('Draft', { exact: true }).count()) === 0, 'the published entry is not labeled Draft')
  await shot(publicPage, 'draft-public')
  await publicPage.close()

  if (OUT) {
    const encode = (raw: string, name: string, filter: string) => {
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/${name}.mp4`])
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/${name}.mp4`, '-vf', `${filter}:flags=lanczos`, `${OUT}/${name}.gif`])
    }
    encode(await l.video()!.path(), 'languages', 'fps=6,scale=800:-1')
    encode(await page.video()!.path(), 'walkthrough', 'fps=8,scale=960:-1')
    encode(versionsVideo!, 'versions', 'fps=8,scale=960:-1')
    encode(await p.video()!.path(), 'phone', 'fps=8,scale=390:-1')
    for (const device of ['desktop', 'mobile']) {
      const dir = `${OUT}/raw-signup-${device}`
      encode(join(dir, readdirSync(dir)[0]), `signup-${device}`, `fps=6,scale=${device === 'mobile' ? 390 : 800}:-1`)
      rmSync(dir, { recursive: true, force: true })
    }
    for (const dir of ['raw', 'raw-languages', 'raw-versions', 'raw-phone']) rmSync(`${OUT}/${dir}`, { recursive: true, force: true })
  }
} catch (e) {
  console.error(log.slice(-12_000))
  throw e
} finally {
  await browser.close()
  try {
    if (server?.pid) process.kill(-server.pid, 'SIGTERM')
  } catch {
    // Already gone.
  }
  rmSync(drafts, { recursive: true, force: true })
  restoreDevVarsAfterVerify()
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll changelog checks passed')
process.exitCode = failed ? 1 : 0
