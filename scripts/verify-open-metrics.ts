// Drives the public metrics at /open in installed Chrome against a real local Worker: the first read on an empty
// database, the midnight cron through the Worker's `scheduled` handler, the D1 rows and the KV snapshot it leaves, the
// page and /api/open on a desktop and phones, the links to it, that one copy is safe to cache for every visitor, and a
// deployment that hasn't turned it on.
// Usage: `npm run verify:open-metrics [-- <out-dir>]` starts its own `vite dev` on port 3157 (VERIFY_PORT) on a fresh
// state and the fake .dev.vars. With an output dir it saves screenshots and recordings as mp4 and GIF (needs ffmpeg).
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { chromium, type Page } from 'playwright-core'
import { LOCALE_COOKIE } from '../src/i18n/config.ts'
import { checksPassed, d1Rows, expectEqual, hydrated, ok, signUpAndOnboard, until } from './verify-harness.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3157'}`
const OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
const STATE = (process.env.VERIFY_STATE ??= freshState(Date.now()))
// vite.config.ts hands it to the Worker.
Object.assign(process.env, { OPEN_METRICS_EXCLUDE: 'example.com' })
const DAY_MS = 86_400_000
const midnight = Date.parse(new Date().toISOString().slice(0, 10))
/** Noon UTC, `n` days ago. */
const daysAgo = (n: number) => midnight - n * DAY_MS + DAY_MS / 2
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const DAYS = 45
const SINCE = iso(daysAgo(DAYS))
const CRON = '0 0 * * *'

const insert = (table: string, row: Record<string, string | number>) =>
  d1Rows(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map((v) => (typeof v === 'number' ? v : `'${v}'`)).join(', ')})`)

/** Made-up creators, and two accounts at the excluded domain. Returns what the page must show. */
function seed() {
  // The rows these point at (conversions, accounts, rules) say nothing the metrics read.
  d1Rows('PRAGMA foreign_keys = OFF')
  const want = { signups: 0, carousels: 0, posts: 0, autoReplies: 0 }
  let n = 0
  const person = (id: string, email: string, at: number) => {
    insert('user', { id, name: 'Verify Person', email, created_at: at })
    insert('brand', { id: `brand-${id}`, owner_user_id: id, name: `Verify ${id}` })
  }
  const design = (userId: string, at: number) => {
    const carousel = `carousel-${++n}`
    for (const revision of [1, 2]) insert('carousel_revision', { carousel_id: carousel, revision, batch_id: `${carousel}-${revision}`, actor_via: 'web', actor_user_id: userId, ops: '[]', inverse: '[]', created_at: at + revision })
  }
  const post = (userId: string, at: number, status = 'published') =>
    insert('publish_job', { id: `job-${++n}`, brand_id: `brand-${userId}`, social_account_id: 'x', platform: 'tiktok', created_by_user_id: userId, caption: '', settings: '{}', status, updated_at: at })
  person('team-1', 'verify-one@example.com', daysAgo(40))
  person('team-2', 'verify-two@Example.com', daysAgo(40))
  for (let d = DAYS; d >= 1; d--) {
    const signups = 1 + ((d * 7) % 5) + (d % 9 === 0 ? 6 : 0)
    for (let i = 0; i < signups; i++) person(`creator-${d}-${i}`, `creator-${d}-${i}@creators.example`, daysAgo(d))
    want.signups += signups
    const designs = (d * 5) % 7
    for (let i = 0; i < designs; i++) design(`creator-${d}-${i % signups}`, daysAgo(d))
    want.carousels += designs
    const replies = d <= 29 ? 20 + ((d * 37) % 90) : 0
    for (let i = 0; i < replies; i++) {
      const id = `reply-${++n}`
      insert('reply_event', { id, brand_id: 'brand-team-1', connection_id: 'x', rule_id: 'x', comment_id: id, media_id: 'x', commenter_id: id, comment_text: 'verify', received_at: daysAgo(d), reply_state: 'sent' })
    }
    want.autoReplies += replies
  }
  // Not counted: today, a blank board, a failed post, and what the excluded accounts did.
  person('today', 'today@creators.example', midnight + 1000)
  insert('carousel_revision', { carousel_id: 'blank', revision: 1, batch_id: 'blank', actor_via: 'web', actor_user_id: 'creator-3-0', ops: '[]', inverse: '[]', created_at: daysAgo(3) })
  post('creator-3-0', daysAgo(3), 'failed')
  design('team-1', daysAgo(3))
  post('team-1', daysAgo(3))
  for (const [user, d] of [['creator-3-0', 3], ['creator-3-0', 2], ['creator-9-0', 8]] as const) {
    post(user, daysAgo(d))
    want.posts++
  }
  const subscribe = (userId: string, status: string, quantity: number) =>
    insert('agent_call_subscription', { stripe_subscription_id: `sub-${userId}`, brand_id: `brand-${userId}`, user_id: userId, stripe_customer_id: 'x', status, quantity, stripe_synced_at: 0 })
  subscribe('creator-3-0', 'active', 1)
  subscribe('creator-9-0', 'active', 2)
  subscribe('creator-9-1', 'canceled', 1)
  subscribe('team-1', 'active', 1)
  const week = midnight - 14 * DAY_MS
  insert('agent_call_weekly_usage', { brand_id: 'brand-creator-3-0', week_start_ms: week, call_count: 4321 })
  insert('agent_call_weekly_usage', { brand_id: 'brand-team-1', week_start_ms: week, call_count: 999 })
  return want
}

/** Miniflare's own copy of the KV snapshot. */
function snapshot(): Record<string, unknown> | null {
  const root = join(STATE, 'v3/kv')
  const dir = join(root, 'miniflare-KVNamespaceObject')
  const file = readdirSync(dir).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')!
  const db = new DatabaseSync(join(dir, file), { readOnly: true, timeout: 10_000 })
  const row = db.prepare("SELECT blob_id AS blob FROM _mf_entries WHERE key = 'open-metrics:v1'").get() as { blob: string } | undefined
  db.close()
  if (!row) return null
  const namespace = readdirSync(root).find((d) => d !== 'miniflare-KVNamespaceObject')!
  return JSON.parse(readFileSync(join(root, namespace, 'blobs', row.blob), 'utf8'))
}

const runCron = async () => {
  const response = await fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent(CRON)}`)
  expectEqual(`the Worker's scheduled handler runs "${CRON}"`, response.status, 200)
}
const api = async () => (await fetch(`${BASE}/api/open`)).json() as Promise<Record<string, number>>
const card = (page: Page, label: string) => page.locator('main div').filter({ has: page.getByRole('heading', { name: label, exact: true }) }).last()
const shows = async (page: Page, label: string, ...words: string[]) => {
  const scope = label === 'Comments auto-replied' ? page.locator('main') : card(page, label).locator('xpath=..')
  const text = (await scope.innerText()).replace(/\s+/g, ' ')
  for (const w of words) if (!text.includes(w)) throw new Error(`${label}: "${w}" is not in "${text.slice(0, 300)}"`)
  ok(`${label} shows ${words.map((w) => `"${w}"`).join(' and ')}`)
}
const fits = async (page: Page, what: string) => expectEqual(`${what} does not scroll sideways`, await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
const shot = async (page: Page, name: string) => {
  if (OUT) await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
}
const linger = (page: Page, ms = 1200) => (OUT ? page.waitForTimeout(ms) : Promise.resolve())
const CHART = '[role=group][tabindex="0"]'

let server: ReturnType<typeof spawn> | undefined
let log = ''
async function serve(since: string) {
  const child = (server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: STATE, VITE_PUBLIC_OPEN_METRICS_SINCE: since },
  }))
  child.stdout!.on('data', (d: Buffer) => (log += d.toString()))
  child.stderr!.on('data', (d: Buffer) => (log += d.toString()))
  await until('the local Worker', () => fetch(`${BASE}/privacy`).then((r) => (r.ok ? true : null), () => null), 90_000)
}
async function stop() {
  if (!server?.pid || server.exitCode !== null) return
  const exited = new Promise((resolve) => server!.once('exit', resolve))
  try {
    process.kill(-server.pid, 'SIGTERM')
    await exited
  } catch {
    // Already gone.
  }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  installFakeDevVarsForVerify(BASE)
  await serve(SINCE)
  const errors: string[] = []
  const open = async (size: { width: number; height: number }, video?: string) => {
    const context = await browser.newContext({ viewport: size, hasTouch: size.width < 600, ...(OUT && video ? { recordVideo: { dir: `${OUT}/raw-${video}`, size } } : {}) })
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(String(e)))
    // The landing page's pictures are in R2, which starts empty here.
    page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith(`${BASE}/site/`) && errors.push(`${m.text()} ${m.location().url}`))
    return page
  }

  console.log('\nThe first read, before any job has run')
  const empty = await open({ width: 1280, height: 900 })
  await empty.goto(`${BASE}/open`)
  await hydrated(empty, CHART)
  await shows(empty, 'Creators signed up', '0')
  expectEqual('it leaves the snapshot in KV', snapshot()?.since, SINCE)
  expectEqual('and a row per day in D1', d1Rows('SELECT count(*) AS n FROM open_metrics_day')[0]!.n, DAYS)
  await shot(empty, 'empty-desktop')
  // This browser may show its copy for five minutes, so the rest needs another.
  await empty.context().close()

  console.log('\nThe midnight job')
  const want = seed()
  expectEqual('a page view reads the snapshot, not D1: new rows don’t show', (await api()).signups, 0)
  await runCron()
  const saved = snapshot()!
  for (const [key, value] of Object.entries({ ...want, payingCustomers: 2, mrrCents: 6000, mcpCalls: 4321, postCreators: 2, autoRepliesInternal: want.autoReplies })) {
    expectEqual(`the snapshot's ${key} is ${value}`, saved[key], value)
  }
  const days = saved.days as { day: string }[]
  expectEqual('its charts end yesterday', days.at(-1)!.day, iso(daysAgo(1)))
  expectEqual('and hold 30 days', days.length, 30)
  const words = JSON.stringify(saved)
  expectEqual('it holds only numbers and dates', /@|verify|creator-\d|brand|team|today/i.test(words), false)
  const [row] = d1Rows(`SELECT paying_customers, mrr_cents, mcp_calls, weekly_active_creators FROM open_metrics_day WHERE day = '${iso(daysAgo(1))}'`)
  expectEqual("yesterday's D1 row keeps the levels", JSON.stringify([row!.paying_customers, row!.mrr_cents, row!.mcp_calls, row!.weekly_active_creators]), JSON.stringify([2, 6000, 4321, saved.weeklyActiveCreators]))

  // What the 30-day prune will do to replies.
  d1Rows(`DELETE FROM reply_event WHERE received_at < ${daysAgo(10)}`)
  await runCron()
  expectEqual('pruned replies stay counted', (await api()).autoReplies, want.autoReplies)
  if (process.env.VERIFY_TABLE) console.table(d1Rows('SELECT * FROM open_metrics_day ORDER BY day DESC LIMIT 5'))

  console.log('\nThe page')
  const number = (n: number) => n.toLocaleString('en-US')
  const page = await open({ width: 1280, height: 900 }, 'desktop')
  await page.goto(BASE)
  const landing = page.getByRole('link', { name: 'See our open metrics' })
  await hydrated(page, 'a[href="/open"]')
  await landing.evaluate((link) => link.scrollIntoView({ block: 'center' }))
  await linger(page)
  if (OUT) await page.screenshot({ path: `${OUT}/landing-link.png` })
  await landing.click()
  await page.waitForURL(`${BASE}/open`)
  ok('the landing page’s open-source panel links to it')
  await hydrated(page, CHART)
  await shows(page, 'Creators signed up', number(want.signups), 'Since launch on')
  await shows(page, 'Paying customers', '2', '$60 in monthly recurring revenue')
  await shows(page, 'MCP calls', '4,321')
  await shows(page, 'Posts published', '3', 'By 2 creators')
  await shows(page, 'Carousels designed', number(want.carousels))
  await shows(page, 'Active creators', number(saved.weeklyActiveCreators as number), 'In the last 7 days')
  await shows(page, 'Comments auto-replied', number(want.autoReplies), 'In testing', 'All on Thomas’s own account')
  expectEqual('it says how fresh it is', /^Updated (this minute|\d+ minutes? ago)$/.test((await page.getByText(/^Updated /).innerText()).trim()), true)
  expectEqual('it has no funnel', await page.getByText('How far creators get').count(), 0)
  expectEqual('it has four charts', await page.locator(CHART).count(), 4)
  await fits(page, 'the desktop page')
  await shot(page, 'open-desktop')

  const bars = page.locator(CHART).first().locator('li')
  for (const i of [0, 12, 29]) {
    await bars.nth(i).hover()
    await linger(page, 700)
  }
  const tip = (chart: number) => page.locator(CHART).nth(chart).locator('> span.bg-zinc-900')
  expectEqual('hovering a bar shows its day and value', await tip(0).innerText(), await bars.nth(29).locator('.sr-only').innerText())
  if (OUT) await page.screenshot({ path: `${OUT}/tooltip-desktop.png` })
  await page.mouse.move(0, 0)
  await page.locator(CHART).nth(3).focus()
  await page.keyboard.press('ArrowLeft')
  expectEqual('the arrow keys read a chart', await tip(3).innerText(), await page.locator(CHART).nth(3).locator('li').nth(28).locator('.sr-only').innerText())
  await linger(page)
  const how = page.locator('summary')
  await how.scrollIntoViewIfNeeded()
  await how.click()
  await linger(page, 700)
  expectEqual('How we count folds away', await page.getByText('Blank boards don’t.').isVisible(), false)
  await how.click()
  await linger(page)
  await page.goto(`${BASE}/changelog`)
  await page.locator('footer').getByRole('link', { name: 'Open metrics' }).click()
  await page.waitForURL(`${BASE}/open`)
  ok('the footer links to it')
  await shows(page, 'Creators signed up', number(want.signups))
  await linger(page)
  await page.context().close()

  // As a copy cached three hours ago would look.
  const late = await open({ width: 1280, height: 900 })
  await late.clock.setFixedTime(Date.now() + 3 * 3_600_000)
  await late.goto(`${BASE}/open`)
  await hydrated(late, CHART)
  expectEqual('a cached copy tells its age by the visitor’s clock', (await late.getByText(/^Updated /).innerText()).trim(), 'Updated 3 hours ago')
  await late.context().close()

  for (const width of [390, 360]) {
    const phone = await open({ width, height: 844 }, width === 390 ? 'phone' : undefined)
    await phone.goto(`${BASE}/open`)
    await hydrated(phone, CHART)
    await fits(phone, `at ${width}px, the page`)
    if (width === 390) await shot(phone, 'open-mobile')
    for (const chart of await phone.locator(CHART).all()) {
      await chart.scrollIntoViewIfNeeded()
      for (const i of [0, 29]) {
        await chart.locator('li').nth(i).tap()
        const box = (await chart.locator('> span.bg-zinc-900').boundingBox())!
        if (box.x < 0 || box.x + box.width > width) throw new Error(`at ${width}px, a tooltip sticks out: ${JSON.stringify(box)}`)
        if (width === 390) await linger(phone, 600)
      }
    }
    ok(`at ${width}px, a tapped bar's tooltip stays on the screen in every chart`)
    if (width === 390 && OUT) await phone.screenshot({ path: `${OUT}/tooltip-mobile.png` })
    await phone.context().close()
  }

  console.log('\nFor machines')
  expectEqual('/api/open answers the snapshot', JSON.stringify(await api()), JSON.stringify(snapshot()))
  expectEqual('/sitemap.xml lists /open', (await (await fetch(`${BASE}/sitemap.xml`)).text()).includes('/open</loc>'), true)
  expectEqual('/open names its canonical URL', /<link rel="canonical" href="https:\/\/[^"]+\/open"/.test(await (await fetch(`${BASE}/open`)).text()), true)
  expectEqual('no page errors', errors.join('; '), '')

  console.log('\nOne copy for every visitor')
  const member = await browser.newContext()
  await signUpAndOnboard(await member.newPage(), BASE, () => log, 'Open Check')
  const cookie = [...(await member.cookies()), { name: LOCALE_COOKIE, value: 'es' }].map((c) => `${c.name}=${c.value}`).join('; ')
  await member.close()
  const userId = String(d1Rows('SELECT id FROM user ORDER BY created_at DESC LIMIT 1')[0]!.id)
  const visitor = { cookie, 'accept-language': 'fr', authorization: 'Bearer verify' }
  const read = async (path: string, headers: Record<string, string> = {}) => (await (await fetch(BASE + path, { headers })).text()).replace(/\b1\d{12}\b/g, 'TIME')
  expectEqual('a signed-in visitor’s other pages carry their id', (await read('/changelog', visitor)).includes(userId), true)
  const [signedIn, anonymous] = [await read('/open?utm_source=x', visitor), await read('/open')]
  expectEqual('their /open does not', signedIn.includes(userId), false)
  expectEqual('it is the page everyone gets, whatever the cookie, language or query', signedIn === anonymous, true)
  expectEqual('/open is English', /<html lang="en"/.test(anonymous), true)
  expectEqual('/es/open is Spanish, at its own URL', /<html lang="es"/.test(await read('/es/open')), true)
  for (const path of ['/open', '/es/open', '/api/open']) {
    for (const method of ['GET', 'HEAD']) {
      const { status, headers } = await fetch(BASE + path, { method, headers: visitor })
      expectEqual(`${method} ${path} may be cached by browsers for 5 minutes`, `${status} ${headers.get('cache-control')}`, '200 public, max-age=300')
      expectEqual('and by the edge for an hour, then while it refreshes', headers.get('cloudflare-cdn-cache-control'), 'public, max-age=3600, stale-while-revalidate=3600, stale-if-error=86400')
      expectEqual('with no cookie', headers.get('set-cookie'), null)
      expectEqual('and no Vary on the visitor', /cookie|authorization|language|\*/i.test(headers.get('vary') ?? ''), false)
    }
  }
  if (OUT) writeFileSync(`${OUT}/headers.txt`, ['/open', '/api/open'].map((path) => `$ curl -sI ${BASE}${path}\n${execFileSync('curl', ['-sI', BASE + path], { encoding: 'utf8' }).replaceAll('\r', '')}`).join(''))

  console.log('\nA deployment without a launch day')
  await stop()
  await serve('')
  expectEqual('/open is a 404', (await fetch(`${BASE}/open`)).status, 404)
  const off = await fetch(`${BASE}/api/open`)
  expectEqual('/api/open is a 404', `${off.status} ${await off.text()}`, '404 {"error":"disabled"}')
  expectEqual('and is never cached', off.headers.get('cache-control'), 'no-store')
  expectEqual('nothing links to it', (await Promise.all(['/', '/privacy', '/sitemap.xml'].map(async (path) => (await fetch(BASE + path)).text()))).some((html) => /href="\/open"|\/open<\/loc>/.test(html)), false)
  const before = d1Rows('SELECT count(*) AS n, max(day) AS day, sum(signups) AS signups FROM open_metrics_day')
  await runCron()
  expectEqual('and the job writes nothing', JSON.stringify(d1Rows('SELECT count(*) AS n, max(day) AS day, sum(signups) AS signups FROM open_metrics_day')), JSON.stringify(before))
  const gone = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await gone.goto(`${BASE}/open`)
  await shot(gone, 'off-404')

  if (OUT) {
    for (const [name, width] of [['desktop', 960], ['phone', 390]] as const) {
      const dir = `${OUT}/raw-${name}`
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(dir, readdirSync(dir)[0]!), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/${name}.mp4`])
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/${name}.mp4`, '-vf', `fps=8,scale=${width}:-1:flags=lanczos`, `${OUT}/${name}.gif`])
      rmSync(dir, { recursive: true, force: true })
    }
  }
  console.log(`\nPASS: ${checksPassed()} checks`)
} catch (error) {
  console.error(`\nFAIL after ${checksPassed()} passing checks:\n  ${error instanceof Error ? error.message : String(error)}`)
  console.error(`\n--- last dev server output ---\n${log.slice(-3000)}`)
  process.exitCode = 1
} finally {
  await browser.close()
  await stop()
  restoreDevVarsAfterVerify()
}
