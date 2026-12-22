// Drives the public changelog and the app's What's new drawer in installed Chrome: /changelog signed out, its category
// filters and video tabs, the RSS feed and the sitemap, then a new user's sidebar pill with its unread dot, the drawer,
// and the dot staying cleared. Release videos are a fixture entry written for the run and removed after, because the
// real entries have none yet. With an output dir it saves screenshots and a recording as mp4 and GIF (needs ffmpeg).
// Usage: `npm run verify:changelog [-- <out-dir>]` starts its own `vite dev` on port 3153 (VERIFY_PORT) on a fresh state
// and the fake .dev.vars.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { chromium, type Locator, type Page } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { codeSentTo, hydrated, pickOption, skipWelcomeStory, submitWhenTurnstileReady, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3153'}`
const OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
const FIXTURE = 'content/changelog/2099-01-01-verify-videos.md'
// Newest of all and in the app, with a YouTube long-form and an mp4 short-form.
const FIXTURE_ENTRY = `---
title: verify fixture with both videos
date: 2099-01-01
version: v999.0
category: [Editor]
summary: written by verify:changelog and removed when it ends.
shortVideoUrl: https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_320x180.mp4
longVideoUrl: https://www.youtube.com/watch?v=aqz-KE-bpKQ
prNumbers: [1]
inApp: true
---
- a bullet with \`code\` and **bold**.
`
const files = readdirSync('content/changelog').filter((f) => f.endsWith('.md'))
const ENTRIES = files.length + 1
// The drawer shows at most 4 in-app releases, the fixture among them.
const IN_DRAWER = Math.min(4, files.filter((f) => /^inApp: true$/m.test(readFileSync(`content/changelog/${f}`, 'utf8'))).length + 1)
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

const browser = await chromium.launch({ channel: 'chrome', headless: true })
let log = ''
let server: ReturnType<typeof spawn> | undefined
try {
  writeFileSync(FIXTURE, FIXTURE_ENTRY)
  installFakeDevVarsForVerify(BASE)
  server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: process.env.VERIFY_STATE ?? freshState(Date.now()) },
  })
  server.stdout!.on('data', (d: Buffer) => (log += d.toString()))
  server.stderr!.on('data', (d: Buffer) => (log += d.toString()))
  await until('the local Worker', () => fetch(`${BASE}/changelog`).then((r) => (r.ok ? true : null), () => null), 90_000)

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
  check((await (await fetch(`${BASE}/sitemap.xml`)).text()).includes('<loc>https://glendy.ai/changelog</loc>'), 'sitemap.xml lists /changelog')
  const html = await (await fetch(`${BASE}/changelog`)).text()
  check(html.includes('<link rel="canonical" href="https://glendy.ai/changelog"/>') && html.includes('<meta property="og:url" content="https://glendy.ai/changelog"/>'), 'signed out, /changelog renders with its canonical and og:url')

  // A finished new user, set up off the recording.
  const email = `changelog+${Date.now()}@example.com`
  const setup = await browser.newContext()
  const s = await setup.newPage()
  await s.goto(`${BASE}/signup`)
  await hydrated(s, 'input[name=email]')
  await s.getByLabel('Email').fill(email)
  await s.getByLabel('Password').fill('verify-password-123')
  const since = log.length
  await submitWhenTurnstileReady(s, 'Create account')
  await s.getByLabel('Code').fill(await codeSentTo(() => log, email, since))
  await s.getByRole('button', { name: 'Create account' }).click()
  await skipWelcomeStory(s, BASE)
  await hydrated(s, 'input[name=displayName]')
  await s.getByLabel('Your name').fill('Changelog Check')
  await s.getByRole('radio', { name: /Creators or brands I manage/ }).check()
  await pickOption(s, 'How did you hear about', 'A friend or colleague')
  await s.getByRole('button', { name: 'Continue' }).click()
  await s.waitForURL(`${BASE}/onboarding/brand`)
  await hydrated(s, 'input[name=brandName]')
  await s.getByLabel('Brand name').fill('Changelog Studio')
  await s.getByRole('button', { name: 'Continue' }).click()
  await s.waitForURL(`${BASE}/onboarding/connect`)
  await s.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
  await s.waitForURL(`${BASE}/mcp`)
  const storageState = await setup.storageState()
  await setup.close()

  const viewport = { width: 1280, height: 800 }
  const context = await browser.newContext({ viewport, storageState, ...(OUT ? { recordVideo: { dir: `${OUT}/raw`, size: viewport } } : {}) })
  const page = await context.newPage()
  await page.goto(`${BASE}/changelog`)
  await hydrated(page, 'button[aria-pressed]')
  await page.waitForTimeout(1500)
  await shot(page, 'changelog-desktop')
  const withVideos = page.locator('li#verify-videos')
  const noVideos = page.locator('li#glendy-is-here')
  check((await withVideos.getByRole('group', { name: 'Video format' }).count()) === 1, 'an entry with both videos gets Long-form and Short-form tabs')
  check((await withVideos.locator('iframe[loading=lazy][src="https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ"]').count()) === 1, 'Long-form is the default, a lazy YouTube embed')
  check((await noVideos.locator('iframe, video, [role=group]').count()) === 0, 'an entry with no videos has no tabs and no player')
  await withVideos.scrollIntoViewIfNeeded()
  await linger(page)
  await shot(withVideos, 'video-long')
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
  check(new URL(page.url()).pathname === '/posts' && (await drawer.locator('ol > li').count()) === IN_DRAWER, `the drawer opens over /posts with the ${IN_DRAWER} newest in-app releases`)
  check((await drawer.locator('button[aria-expanded=true]').count()) === 1 && (await drawer.locator('iframe').count()) === 1, 'the newest is expanded, with its long-form video')
  check((await dot.count()) === 0, 'opening the drawer clears the dot')
  await linger(page)
  await shot(page, 'drawer-open')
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
  await m.goto(`${BASE}/posts`)
  await hydrated(m, 'aside button[aria-haspopup=dialog]')
  await m.getByRole('button', { name: /What's new/ }).click()
  const phoneDrawer = m.getByRole('dialog', { name: "What's new" })
  await phoneDrawer.waitFor()
  await m.waitForTimeout(1500)
  check((await phoneDrawer.evaluate((el) => el.getBoundingClientRect().width)) === 390, 'on a phone the drawer is full width')
  await shot(m, 'drawer-mobile')
  await phone.close()

  if (OUT) {
    const raw = await page.video()!.path()
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/walkthrough.mp4`])
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/walkthrough.mp4`, '-vf', 'fps=8,scale=960:-1:flags=lanczos', `${OUT}/walkthrough.gif`])
    rmSync(`${OUT}/raw`, { recursive: true, force: true })
  }
} finally {
  await browser.close()
  try {
    if (server?.pid) process.kill(-server.pid, 'SIGTERM')
  } catch {
    // Already gone.
  }
  rmSync(FIXTURE, { force: true })
  restoreDevVarsAfterVerify()
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll changelog checks passed')
process.exitCode = failed ? 1 : 0
