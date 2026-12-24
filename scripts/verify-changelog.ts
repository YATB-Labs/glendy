// Drives the public changelog and the app's What's new drawer in installed Chrome: both empty at first, then entries
// published to the run's own D1 with `npm run changelog:publish`: /changelog signed out, its category filters and video
// tabs, the RSS feed and the sitemap, then a new user's sidebar pill with its unread dot, the drawer, and the dot staying
// cleared, then /es/changelog, /ar/changelog and the Arabic app's drawer with the entry content/changelog translates, and
// that only that launch entry (v1.0) shows its version, on a desktop and a phone. With an output dir it saves screenshots and recordings as mp4 and GIF (needs ffmpeg).
// Usage: `npm run verify:changelog [-- <out-dir>]` starts its own `vite dev` on port 3153 (VERIFY_PORT) on a fresh state
// and the fake .dev.vars.
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { parseBody } from '../src/lib/changelog.ts'
import { readEntry } from './content-translations.ts'
import { hydrated, signUpAndOnboard, until } from './verify-harness.ts'
import { misread, unmirrored } from './verify-mirror.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3153'}`
const OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
const STATE = process.env.VERIFY_STATE ?? freshState(Date.now())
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
const drafts = mkdtempSync(join(tmpdir(), 'glendy-changelog-'))
mkdirSync(join(drafts, 'v0-6'))
copyFileSync('public/og-image.png', join(drafts, 'v0-6/card.png'))
const publish = (summary: string, fixtures = FIXTURES) => {
  const files = fixtures.map(({ slug, category, inApp, short = '', long = '' }) => {
    const n = ENTRIES - FIXTURES.findIndex((f) => f.slug === slug)
    const file = join(drafts, `2026-01-0${n}-${slug}.md`)
    const image = slug === 'verify-videos' ? `\n![${IMAGE_ALT}](${IMAGE} =1200x630)\n` : ''
    writeFileSync(file, `---\ntitle: ${slug}\ndate: 2026-01-0${n}\nversion: v0.${n}\ncategory: [${category}]\nsummary: ${summary}\nshortVideoUrl: ${short}\nlongVideoUrl: ${long}\nprNumbers: [1]\ninApp: ${inApp}\n---\n- it's a bullet; with \`code\` and **bold**.\n${image}`)
    return file
  })
  execFileSync('npm', ['run', '-s', 'changelog:publish', '--', ...files, '--persist-to', STATE], { stdio: 'inherit' })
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
// Lazy images load only once scrolled to.
const imageLoads = async (img: Locator) => {
  await img.scrollIntoViewIfNeeded()
  return img.evaluate((el: HTMLImageElement) => el.decode().then(() => el.naturalWidth > 0, () => false))
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
let log = ''
let server: ReturnType<typeof spawn> | undefined
try {
  installFakeDevVarsForVerify(BASE)
  server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: STATE },
  })
  server.stdout!.on('data', (d: Buffer) => (log += d.toString()))
  server.stderr!.on('data', (d: Buffer) => (log += d.toString()))
  await until('the local Worker', () => fetch(`${BASE}/changelog`).then((r) => (r.ok ? true : null), () => null), 90_000)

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
  check(links.length === ENTRIES, `the feed has an item per entry (${links.length} of ${ENTRIES})`)
  check(links[0] === 'https://glendy.ai/changelog#verify-videos' && links.every((l) => l.startsWith('https://glendy.ai/changelog#')), 'items link to https://glendy.ai/changelog#<slug>, newest first')
  check(feed.includes(`<img src="https://glendy.ai${IMAGE}" alt="${IMAGE_ALT}"`), 'the feed gives an image its absolute URL')
  const image = await fetch(BASE + IMAGE)
  check(image.ok && image.headers.get('content-type') === 'image/png', `publishing puts the entry's image in R2, served at ${IMAGE}`)
  check((await (await fetch(`${BASE}/sitemap.xml`)).text()).includes('<loc>https://glendy.ai/changelog</loc>'), 'sitemap.xml lists /changelog')
  const html = await (await fetch(`${BASE}/changelog`)).text()
  check(html.includes('<link rel="canonical" href="https://glendy.ai/changelog"/>') && html.includes('<meta property="og:url" content="https://glendy.ai/changelog"/>'), 'signed out, /changelog renders with its canonical and og:url')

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
  await withVideos.scrollIntoViewIfNeeded()
  await linger(page)
  await shot(withVideos, 'video-long')
  check(await imageLoads(imageIn(withVideos)), '/changelog loads an entry\'s image, with its alt text')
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

  await page.goto(`${BASE}/posts`)
  await hydrated(page, 'aside button[aria-haspopup=dialog]')
  const pill = page.getByRole('button', { name: /What's new/ })
  const dot = page.getByRole('img', { name: 'Unread' })
  check(await dot.isVisible(), 'a new user sees the Unread dot on the What\'s new pill')
  await page.waitForTimeout(800)
  await shot(page.locator('aside'), 'sidebar-unread')
  await pill.click()
  const drawer = page.getByRole('dialog', { name: "What's new" })
  await drawer.waitFor()
  await page.waitForTimeout(1500)
  check(new URL(page.url()).pathname === '/posts' && (await drawer.locator('ol > li').count()) === 4 && !(await drawer.innerText()).includes('verify-web-only'), 'the drawer opens over /posts with the 4 newest in-app releases')
  check((await drawer.locator('button[aria-expanded=true]').count()) === 1 && (await drawer.locator('iframe').count()) === 1, 'the newest is expanded, with its long-form video')
  check((await dot.count()) === 0, 'opening the drawer clears the dot')
  await linger(page)
  await shot(page, 'drawer-open')
  check(await imageLoads(imageIn(drawer)), 'the drawer loads the image too')
  await shot(page, 'drawer-image')
  const second = drawer.locator('ol > li').nth(1).getByRole('button')
  await second.click()
  await page.waitForTimeout(800)
  check((await second.getAttribute('aria-expanded')) === 'true' && (await drawer.locator('button[aria-expanded=true]').count()) === 1, 'tapping another release expands it instead')
  await linger(page)
  await shot(page, 'drawer-expanded')
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'detached' })
  check(await pill.evaluate((el) => el === document.activeElement), 'Escape closes the drawer and focus returns to the pill')
  await linger(page)
  await shot(page.locator('aside'), 'sidebar-read')
  await page.reload()
  await hydrated(page, 'aside button[aria-haspopup=dialog]')
  check((await dot.count()) === 0, 'the dot stays cleared after a reload')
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
  await m.goto(`${BASE}/posts`)
  await hydrated(m, 'aside button[aria-haspopup=dialog]')
  await m.getByRole('button', { name: /What's new/ }).click()
  const phoneDrawer = m.getByRole('dialog', { name: "What's new" })
  await phoneDrawer.waitFor()
  await m.waitForTimeout(1500)
  check((await phoneDrawer.evaluate((el) => el.getBoundingClientRect().width)) === 390, 'on a phone the drawer is full width')
  await shot(m, 'drawer-mobile')
  await phone.close()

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

  const LANGS = { ar: 'rtl', es: 'ltr' } as const
  const versions = ['ar', 'en', 'es'].map((l) => `${l} ${url(l === 'en' ? '/changelog' : `/${l}/changelog`)}`)
  const same = (found: string[]) => found.length === 4 && [...versions, `x-default ${url('/changelog')}`].every((l) => found.includes(l))
  const englishPage = await read('/changelog', { cookie: 'glendy_locale=es', 'accept-language': 'ar' })
  check(englishPage.html.includes('<html lang="en"') && englishPage.html.includes(english.title) && canonical(englishPage.html) === url('/changelog') && same(alternates(englishPage.html)), '/changelog is English whatever the cookie and Accept-Language say, with hreflang links to its translations')
  for (const [lang, dir] of Object.entries(LANGS)) {
    const { title } = readEntry(`content/changelog/${SLUG}/${lang}.md`)
    const { html } = await read(`/${lang}/changelog`, { cookie: 'glendy_locale=en' })
    check(html.includes(`<html lang="${lang}" dir="${dir}"`) && html.includes(title) && !html.includes(english.title) && !html.includes('noindex'), `/${lang}/changelog shows the entry in its language and can be indexed`)
    check(canonical(html) === url(`/${lang}/changelog`) && html.includes(`<meta property="og:locale" content="${lang}_`) && same(alternates(html)), `/${lang}/changelog: its own canonical and og:locale, and the same hreflang links`)
    check(/<h2 lang="en" dir="ltr"[^>]*>verify-videos</.test(html), `/${lang}/changelog: an entry with no translation is there in English, marked as English`)
  }
  const redirect = await read('/en/changelog')
  check(redirect.status === 301 && redirect.location === `${BASE}/changelog`, '/en/changelog is a 301 to /changelog')
  check((await read('/xx/changelog')).status === 404 && (await read('/es/changelog/rss.xml')).status === 404, '/xx/changelog and /es/changelog/rss.xml are 404s')
  const sitemap = (await read('/sitemap.xml')).html
  check(['/changelog', '/es/changelog', '/ar/changelog'].every((p) => sitemap.includes(`<loc>${url(p)}</loc>`)) && !sitemap.includes(url('/ja/')), 'sitemap.xml lists /changelog in the languages it is translated into')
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
    await v.goto(`${BASE}/posts`)
    await hydrated(v, 'aside button[aria-haspopup=dialog]')
    await v.getByRole('button', { name: /What's new/ }).click()
    const notes = v.getByRole('dialog', { name: "What's new" })
    await notes.waitFor()
    await v.waitForTimeout(1500)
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
  await l.goto(`${BASE}/posts`)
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

  if (OUT) {
    const encode = (raw: string, name: string, filter: string) => {
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/${name}.mp4`])
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/${name}.mp4`, '-vf', `${filter}:flags=lanczos`, `${OUT}/${name}.gif`])
    }
    encode(await l.video()!.path(), 'languages', 'fps=6,scale=800:-1')
    encode(await page.video()!.path(), 'walkthrough', 'fps=8,scale=960:-1')
    encode(versionsVideo!, 'versions', 'fps=8,scale=960:-1')
    for (const dir of ['raw', 'raw-languages', 'raw-versions']) rmSync(`${OUT}/${dir}`, { recursive: true, force: true })
  }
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
