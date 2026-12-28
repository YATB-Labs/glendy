// Drives the public metrics at /open in installed Chrome against a real local Worker: the first read on an empty
// database, the midnight cron through the Worker's `scheduled` handler, the D1 rows and the KV snapshot it leaves, a
// launch six days ago with its ranges still closed, then one 200 days ago with every range and comparison, the page and
// /api/open on a desktop and phones, the links to it, that one copy is safe to cache for every visitor, and a deployment
// that hasn't turned it on.
// Usage: `npm run verify:open-metrics [-- <out-dir>]` starts its own `vite dev` on port 3157 (VERIFY_PORT) on a fresh
// state and the fake .dev.vars. With an output dir it saves screenshots and recordings as mp4 and GIF (needs ffmpeg).
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { chromium, type Page } from 'playwright-core'
import { DEFAULT_LOCALE, LOCALE_CODES, LOCALE_COOKIE, LOCALES } from '../src/i18n/config.ts'
import { RANGES, changeText, type RangeId } from '../src/lib/open-metrics.ts'
import { checksPassed, d1Rows, expectEqual, hydrated, ok, signUpAndOnboard, until } from './verify-harness.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { misread, unmirrored } from './verify-mirror.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3157'}`
const OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
const STATE = (process.env.VERIFY_STATE ??= freshState(Date.now()))
const DAY_MS = 86_400_000
const midnight = Date.parse(new Date().toISOString().slice(0, 10))
/** Noon UTC, `n` days ago. */
const daysAgo = (n: number) => midnight - n * DAY_MS + DAY_MS / 2
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const DAYS = 200
const SINCE = iso(daysAgo(DAYS))
const EARLY_DAYS = 6
const EARLY = iso(daysAgo(EARLY_DAYS))
const CRON = '0 0 * * *'

/** What happened on each day, oldest first: made-up creators, more of them as time goes by. */
const HISTORY = Array.from({ length: DAYS }, (_, i) => {
  const grown = i / DAYS
  const signups = 2 + ((i * 7) % 5) + Math.round(grown * 14) + (i % 9 === 0 ? 4 : 0)
  // Creators who signed up on an earlier day come back, so days can't be added up to different creators.
  const creators = (n: number, step: number) => Array.from({ length: n }, (_, k) => `creator-${Math.max(0, i - ((k * step + i) % 11))}-0`)
  return { day: iso(daysAgo(DAYS - i)), noon: daysAgo(DAYS - i), signups, designers: creators(((i * 5) % 4) + Math.round(grown * 6), 3), posters: creators((i % 3) + Math.round(grown * 2), 4), replies: i % 6 === 0 ? 0 : 5 + ((i * 37) % 30) + Math.round(grown * 60), customers: Math.floor(i / 12), calls: 20 * i * (i + 5) }
})
type Day = (typeof HISTORY)[number]
type Period = { from: string; to: string }
type Compared = { value: number; previous: number | null }
type Range = Period & Record<'signups' | 'carousels' | 'posts' | 'autoReplies' | 'activeCreators' | 'mcpCalls' | 'payingCustomers' | 'mrrCents', Compared> & { previous: Period | null; carouselCreators: number; postCreators: number; bars: Period[]; daysPerBar: number }
type Snapshot = { since: string; updatedAt: number; ranges: Record<RangeId, Range & { opensOn?: string }> }

/** What a range must say, added up from the history. */
function expected({ from, to }: Period, before: Period | null) {
  const days = (p: Period) => HISTORY.filter((d) => d.day >= p.from && d.day <= p.to)
  const compare = (count: (list: Day[]) => number): Compared => ({ value: count(days({ from, to })), previous: before && count(days(before)) })
  const total = (count: (d: Day) => number) => compare((list) => list.reduce((n, d) => n + count(d), 0))
  const different = (pick: (d: Day) => string[]) => compare((list) => new Set(list.flatMap(pick)).size)
  return {
    signups: total((d) => d.signups),
    carousels: total((d) => d.designers.length),
    posts: total((d) => d.posters.length),
    autoReplies: total((d) => d.replies),
    activeCreators: different((d) => d.designers),
    mcpCalls: compare((list) => list.at(-1)!.calls - (HISTORY[HISTORY.indexOf(list[0]!) - 1]?.calls ?? 0)),
    payingCustomers: compare((list) => list.at(-1)!.customers),
    mrrCents: compare((list) => list.at(-1)!.customers * 2000),
    carouselCreators: different((d) => d.designers).value,
    postCreators: different((d) => d.posters).value,
  }
}

function seed() {
  // The rows these point at (conversions, accounts, rules) say nothing the metrics read.
  d1Rows('PRAGMA foreign_keys = OFF')
  const tables: Record<string, Record<string, string | number>[]> = {}
  const insert = (table: string, row: Record<string, string | number>) => (tables[table] ??= []).push(row)
  let n = 0
  const person = (id: string, at: number, email = `${id}@creators.example`) => {
    insert('user', { id, name: 'Verify Person', email, created_at: at })
    insert('brand', { id: `brand-${id}`, owner_user_id: id, name: `Verify ${id}` })
  }
  const revision = (carousel: string, rev: number, who: string, at: number) =>
    insert('carousel_revision', { carousel_id: carousel, revision: rev, batch_id: `${carousel}-${rev}`, actor_via: 'web', actor_user_id: who, ops: '[]', inverse: '[]', created_at: at })
  const post = (who: string, at: number, status = 'published') =>
    insert('publish_job', { id: `job-${++n}`, brand_id: `brand-${who}`, social_account_id: 'x', platform: 'tiktok', created_by_user_id: who, caption: '', settings: '{}', status, updated_at: at })
  HISTORY.forEach(({ noon, signups, designers, posters, replies }, i) => {
    // One a day signs up with a test address. Every account counts.
    for (let k = 0; k < signups; k++) person(`creator-${i}-${k}`, noon, k === 1 ? `verify-${i}@example.com` : undefined)
    for (const who of designers) {
      const carousel = `carousel-${++n}`
      for (const rev of [1, 2]) revision(carousel, rev, who, noon + rev)
    }
    for (const who of posters) post(who, noon)
    for (let k = 0; k < replies; k++) {
      const id = `reply-${++n}`
      insert('reply_event', { id, brand_id: 'brand-creator-0-0', connection_id: 'x', rule_id: 'x', comment_id: id, media_id: 'x', commenter_id: id, comment_text: 'verify', received_at: noon, reply_state: 'sent' })
    }
  })
  // Not counted: today, a blank board, a failed post and a canceled plan.
  person('today', midnight + 1000)
  revision('blank', 1, HISTORY[DAYS - 3]!.designers[0]!, daysAgo(3))
  post('creator-0-0', daysAgo(3), 'failed')
  const subscribe = (who: string, status: string) =>
    insert('agent_call_subscription', { stripe_subscription_id: `sub-${who}`, brand_id: `brand-${who}`, user_id: who, stripe_customer_id: 'x', status, quantity: 1, stripe_synced_at: 0 })
  const { customers, calls } = HISTORY.at(-1)!
  for (let i = 0; i < customers; i++) subscribe(`creator-${i}-0`, 'active')
  subscribe('creator-50-0', 'canceled')
  insert('agent_call_weekly_usage', { brand_id: 'brand-creator-0-0', week_start_ms: midnight - DAY_MS, call_count: calls })
  for (const [table, rows] of Object.entries(tables)) {
    const values = rows.map((row) => `(${Object.values(row).map((v) => (typeof v === 'number' ? v : `'${v}'`)).join(', ')})`)
    for (let i = 0; i < values.length; i += 500) d1Rows(`INSERT INTO ${table} (${Object.keys(rows[0]!).join(', ')}) VALUES ${values.slice(i, i + 500).join(', ')}`)
  }
}

/** Miniflare's own copy of the KV snapshot. */
function snapshot(): Snapshot | null {
  const root = join(STATE, 'v3/kv')
  const dir = join(root, 'miniflare-KVNamespaceObject')
  const file = readdirSync(dir).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')!
  const db = new DatabaseSync(join(dir, file), { readOnly: true, timeout: 10_000 })
  const row = db.prepare("SELECT blob_id AS blob FROM _mf_entries WHERE key = 'open-metrics:v2'").get() as { blob: string } | undefined
  db.close()
  if (!row) return null
  const namespace = readdirSync(root).find((d) => d !== 'miniflare-KVNamespaceObject')!
  return JSON.parse(readFileSync(join(root, namespace, 'blobs', row.blob), 'utf8'))
}

const runCron = async () => {
  const response = await fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent(CRON)}`)
  expectEqual(`the Worker's scheduled handler runs "${CRON}"`, response.status, 200)
}
const api = async () => (await fetch(`${BASE}/api/open`)).json() as Promise<Snapshot>
const card = (page: Page, label: string) => page.locator('main div').filter({ has: page.getByRole('heading', { name: label, exact: true }) }).last()
const shows = async (page: Page, label: string, ...words: string[]) => {
  const text = (await card(page, label).innerText()).replace(/\s+/g, ' ')
  for (const w of words) if (!text.includes(w)) throw new Error(`${label}: "${w}" is not in "${text.slice(0, 300)}"`)
  ok(`${label} shows ${words.map((w) => `"${w}"`).join(' and ')}`)
}
const fits = async (page: Page, what: string) => expectEqual(`${what} does not scroll sideways`, await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
const shot = async (page: Page, name: string) => {
  if (OUT) await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
}
const linger = (page: Page, ms = 1200) => (OUT ? page.waitForTimeout(ms) : Promise.resolve())
/** The words of every card for a range, as the page writes them. */
async function showsRange(page: Page, range: Range, tag: string) {
  const change = ({ value, previous }: Compared, prefix = '') => {
    if (previous === null) return []
    const text = changeText(value, previous, 'en-US')
    return text ? [text, `from ${prefix}${number(previous)}`] : ['No change']
  }
  const by = (n: number) => `By ${number(n)} creator${n === 1 ? '' : 's'}`
  const dollars = { value: range.mrrCents.value / 100, previous: range.mrrCents.previous === null ? null : range.mrrCents.previous / 100 }
  await shows(page, 'Creators signed up', number(range.signups.value), ...change(range.signups))
  await shows(page, 'Paying customers', number(range.payingCustomers.value), ...change(range.payingCustomers), `$${number(dollars.value)} in monthly recurring revenue`, ...change(dollars, '$'))
  const calls = range.mcpCalls.value as number | null
  if (calls === null) await shows(page, 'MCP calls', '–', 'Not counted for this range yet')
  else await shows(page, 'MCP calls', number(calls), ...change(range.mcpCalls))
  await shows(page, 'Posts published', number(range.posts.value), ...change(range.posts), by(range.postCreators))
  await shows(page, 'Carousels designed', number(range.carousels.value), ...change(range.carousels), by(range.carouselCreators))
  await shows(page, 'Active creators', number(range.activeCreators.value), ...change(range.activeCreators))
  await shows(page, 'Comments auto-replied', number(range.autoReplies.value), ...change(range.autoReplies))
  expectEqual(`${tag}: a chart has a bar per period`, await page.locator(CHART).first().locator('li').count(), range.bars.length)
  const unpainted = await page.locator(`${CHART} li > span[aria-hidden]`).evaluateAll((bars) => bars.filter((bar) => getComputedStyle(bar).backgroundColor === 'rgba(0, 0, 0, 0)' || !bar.clientHeight).length)
  expectEqual(`${tag}: every bar is painted`, unpainted, 0)
  expectEqual(`${tag}: nothing on the page is broken`, /NaN|Infinity|undefined|null/.test(await page.locator('main').innerText()), false)
}
const choose = (page: Page, id: RangeId) => page.locator('fieldset label', { hasText: new RegExp(`^${LABEL[id]}$`) }).click()
const LABEL = { day: 'Day', week: 'Week', month: 'Month', '30d': '30 days', '90d': '90 days', all: 'All time' }
const number = (n: number) => n.toLocaleString('en-US')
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
  await serve(EARLY)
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
  expectEqual('it leaves the snapshot in KV', snapshot()?.since, EARLY)
  expectEqual('and a row per day in D1', d1Rows('SELECT count(*) AS n FROM open_metrics_day')[0]!.n, EARLY_DAYS)
  await shot(empty, 'empty-desktop')
  // This browser may show its copy for five minutes, so the rest needs another.
  await empty.context().close()

  console.log('\nSix days after launch')
  seed()
  expectEqual('a page view reads the snapshot, not D1: new rows don’t show', (await api()).ranges.all.signups.value, 0)
  await runCron()
  const early = snapshot()!
  const full = { from: EARLY, to: iso(daysAgo(1)) }
  expectEqual('all time has the days since launch', JSON.stringify([early.ranges.all.from, early.ranges.all.to, early.ranges.all.signups]), JSON.stringify([full.from, full.to, expected(full, null).signups]))
  for (const [id, days] of [['week', 7], ['30d', 30], ['90d', 90]] as const) {
    expectEqual(`${LABEL[id]} opens the night there are ${days} days`, JSON.stringify(early.ranges[id]), JSON.stringify({ opensOn: iso(daysAgo(EARLY_DAYS - days)) }))
  }
  for (const [size, name] of [[{ width: 1280, height: 900 }, 'desktop'], [{ width: 390, height: 844 }, 'mobile']] as const) {
    const page = await open(size, `early-${name}`)
    await page.goto(`${BASE}/open`)
    await hydrated(page, CHART)
    expectEqual(`${name}: closed ranges can't be chosen`, (await page.locator('fieldset label:has(:disabled)').allInnerTexts()).join(), 'Week,30 days,90 days')
    expectEqual('and each says when it opens', (await page.locator('main li[id^=opens-]').allInnerTexts()).every((text) => /^(Week|30 days|90 days) opens on \w+ \d+$/.test(text)), true)
    await shot(page, `early-${name}`)
    await linger(page)
    await choose(page, 'day')
    // The job didn't run the night before, so MCP calls have no count for the day.
    expectEqual('MCP calls have no count for the day yet', early.ranges.day.mcpCalls.value, null)
    await showsRange(page, early.ranges.day, 'Day')
    await shot(page, `early-day-${name}`)
    await linger(page)
    await choose(page, 'month')
    if (!early.ranges.month.previous) expectEqual('the month says it has nothing to compare with', await page.getByText('No earlier period to compare with yet.').count(), 1)
    await fits(page, `the early page on ${name}`)
    await linger(page)
    await page.context().close()
  }

  console.log('\nTwo hundred days after launch')
  await stop()
  await serve(SINCE)
  expectEqual('a moved launch day counts again by itself', (await api()).since, SINCE)
  // The levels each night's run would have left.
  for (const { day, customers, calls } of HISTORY.slice(0, -1)) d1Rows(`UPDATE open_metrics_day SET paying_customers = ${customers}, mrr_cents = ${customers * 2000}, mcp_calls = ${calls} WHERE day = '${day}'`)
  await runCron()
  const saved = snapshot()!
  const back = (from: number, to: number) => ({ from: iso(daysAgo(from)), to: iso(daysAgo(to)) })
  const [first, yesterday] = [`${iso(daysAgo(1)).slice(0, 7)}-01`, iso(daysAgo(1))]
  expectEqual('Month starts on the first', JSON.stringify([saved.ranges.month.from, saved.ranges.month.to]), JSON.stringify([first, yesterday]))
  expectEqual('and is compared from the first of the month before', saved.ranges.month.previous!.from, `${iso(Date.parse(first) - DAY_MS).slice(0, 7)}-01`)
  const periods: Record<RangeId, [Period, Period | null]> = {
    day: [back(1, 1), back(2, 2)],
    week: [back(7, 1), back(14, 8)],
    month: [{ from: first, to: yesterday }, saved.ranges.month.previous],
    '30d': [back(30, 1), back(60, 31)],
    '90d': [back(90, 1), back(180, 91)],
    all: [back(DAYS, 1), null],
  }
  for (const id of RANGES) {
    const [period, previous] = periods[id]
    const range = saved.ranges[id]
    expectEqual(`${LABEL[id]} is ${period.from} to ${period.to}, against ${previous ? `${previous.from} to ${previous.to}` : 'nothing'}`, JSON.stringify([range.from, range.to, range.previous]), JSON.stringify([period.from, period.to, previous]))
    for (const [key, value] of Object.entries(expected(period, previous))) expectEqual(`its ${key} is ${JSON.stringify(value)}`, JSON.stringify(range[key as keyof Range]), JSON.stringify(value))
  }
  const words = JSON.stringify(saved)
  expectEqual('it holds only numbers and dates', /@|verify|creator-\d|brand|team|today/i.test(words), false)
  console.log(`  the snapshot is ${(words.length / 1024).toFixed(1)} KB`)

  // What the 30-day prune will do to replies.
  d1Rows(`DELETE FROM reply_event WHERE received_at < ${daysAgo(10)}`)
  await runCron()
  expectEqual('pruned replies stay counted, in every range', JSON.stringify(RANGES.map((id) => snapshot()!.ranges[id].autoReplies)), JSON.stringify(RANGES.map((id) => saved.ranges[id].autoReplies)))
  if (process.env.VERIFY_TABLE) console.table(d1Rows('SELECT * FROM open_metrics_day ORDER BY day DESC LIMIT 5'))

  console.log('\nThe page')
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
  await showsRange(page, saved.ranges.all, 'All time')
  expectEqual('it starts on all time', await page.getByText(/^Since launch on /).count(), 1)
  expectEqual('it says how fresh it is', /^Updated (this minute|\d+ minutes? ago)$/.test((await page.getByText(/^Updated /).innerText()).trim()), true)
  expectEqual('it has no funnel', await page.getByText('How far creators get').count(), 0)
  expectEqual('it has four charts', await page.locator(CHART).count(), 4)
  await fits(page, 'the desktop page')
  await shot(page, 'open-desktop')

  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))
  await linger(page)
  for (const id of ['day', 'week', 'month', '30d', '90d'] as const) {
    await choose(page, id)
    await showsRange(page, saved.ranges[id], LABEL[id])
    expectEqual(`${LABEL[id]} names both periods`, await page.getByText(/^\w+ \d+.* compared with \w+ \d+/).count(), 1)
    await fits(page, LABEL[id])
    await shot(page, `range-${id}-desktop`)
    await linger(page)
  }
  await page.locator('fieldset :checked').press('ArrowLeft')
  expectEqual('the arrow keys move between ranges', await page.locator('fieldset label:has(:checked)').innerText(), '30 days')
  expectEqual('switching asks the server for nothing', requests.join(), '')
  expectEqual('and leaves the URL alone', page.url(), `${BASE}/open`)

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
  await page.goto(`${BASE}/changelog`)
  await page.locator('footer').getByRole('link', { name: 'Open metrics' }).click()
  await page.waitForURL(`${BASE}/open`)
  ok('the footer links to it')
  await shows(page, 'Creators signed up', number(saved.ranges.all.signups.value))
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
    if (width === 390) await shot(phone, 'open-mobile')
    for (const id of RANGES) {
      await choose(phone, id)
      await fits(phone, `at ${width}px, ${LABEL[id]}`)
      if (width === 390 && id !== 'all') await shot(phone, `range-${id}-mobile`)
      await linger(phone, width === 390 ? 900 : 0)
      for (const chart of await phone.locator(CHART).all()) {
        for (const bar of [chart.locator('li').first(), chart.locator('li').last()]) {
          await bar.tap()
          const box = (await chart.locator('> span.bg-zinc-900').boundingBox())!
          if (box.x < 0 || box.x + box.width > width) throw new Error(`at ${width}px, a tooltip sticks out in ${LABEL[id]}: ${JSON.stringify(box)}`)
        }
      }
    }
    ok(`at ${width}px, a tapped bar's tooltip stays on the screen in every chart and range`)
    if (width === 390 && OUT) await phone.screenshot({ path: `${OUT}/tooltip-mobile.png` })
    await phone.context().close()
  }

  console.log('\nIn every other language')
  const queue = LOCALE_CODES.filter((code) => code !== DEFAULT_LOCALE)
  await Promise.all(
    [1, 2, 3, 4].map(async () => {
      const abroad = await open({ width: 360, height: 844 })
      for (let code = queue.shift(); code; code = queue.shift()) {
        await abroad.goto(`${BASE}/${code}/open`)
        await hydrated(abroad, CHART)
        const { dir } = LOCALES[code]
        const problems = (await abroad.evaluate(() => `${document.documentElement.lang} ${document.documentElement.dir}`)) === `${code} ${dir}` ? [] : ['the wrong language or direction']
        if (await abroad.locator('meta[name=robots]').count()) problems.push('noindex')
        for (const id of RANGES) {
          await abroad.locator('fieldset label').nth(RANGES.indexOf(id)).click()
          const over = await abroad.evaluate(() => document.documentElement.scrollWidth - innerWidth)
          if (over > 0) problems.push(`${id} scrolls ${over} px sideways`)
          const cut = await abroad.locator('fieldset label').evaluateAll((labels) => labels.filter((label) => label.scrollWidth > label.clientWidth).map((label) => label.textContent))
          if (cut.length) problems.push(`${cut.join(', ')} sticks out of the range picker`)
          if (/NaN|Infinity|undefined|null|[{}]/.test(await abroad.locator('main').innerText())) problems.push(`${id} has a broken text`)
        }
        if (dir === 'rtl') {
          await abroad.locator(CHART).first().focus()
          problems.push(...(await misread(abroad)).map((text) => `reads in the wrong order: ${text}`), ...(await unmirrored(abroad)).map((box) => `does not mirror ${box}`))
        }
        expectEqual(`/${code}/open fits a 360 px phone in every range${dir === 'rtl' ? ' and reads right to left' : ''}`, problems.join('; '), '')
      }
      await abroad.context().close()
    }),
  )
  for (const code of ['es', 'ja', 'ar'] as const) {
    for (const [name, size] of [['desktop', { width: 1280, height: 900 }], ['mobile', { width: 390, height: 844 }]] as const) {
      const local = await open(size)
      await local.goto(`${BASE}/${code}/open`)
      await hydrated(local, CHART)
      await local.locator('fieldset label').nth(RANGES.indexOf('30d')).click()
      await shot(local, `${code}-30d-${name}`)
      await local.locator('fieldset label').nth(RANGES.indexOf('all')).click()
      await local.locator(CHART).first().focus()
      await shot(local, `${code}-all-${name}`)
      await local.context().close()
    }
  }

  console.log('\nFor machines')
  expectEqual('/api/open answers the snapshot', JSON.stringify(await api()), JSON.stringify(snapshot()))
  expectEqual('/sitemap.xml lists /open', (await (await fetch(`${BASE}/sitemap.xml`)).text()).includes('/open</loc>'), true)
  const spanish = await (await fetch(`${BASE}/es/open`)).text()
  expectEqual('/es/open is its own canonical page, and names every language', `${/<link rel="canonical" href="https:\/\/[^"]+\/es\/open"/.test(spanish)} ${spanish.match(/hreflang="/gi)?.length}`, `true ${LOCALE_CODES.length + 1}`)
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
    for (const [name, width] of [['desktop', 960], ['phone', 390], ['early-desktop', 960], ['early-mobile', 390]] as const) {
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
