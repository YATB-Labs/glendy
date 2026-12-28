// Proof run for the monthly plan's calls per $20: real sign-up, real MCP calls, real pages in headless Chrome, then every
// language's server-rendered billing and landing page. No Stripe: the plan is a row in the local D1.
// cp proof-paid-tier.ts scripts/ && node scripts/proof-paid-tier.ts <out-dir> <port>
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync } from 'node:fs'
import { chromium, type Locator, type Page } from 'playwright-core'
import { LOCALES } from '../src/i18n/config.ts'
import { CALLS_PER_PLAN_UNIT as LIMIT, FREE_WEEKLY_MCP_LIMIT as FREE, mcpWeekWindow } from '../src/lib/billing.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { d1Rows, expectEqual, hydrated, signUpAndOnboard, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'
const [OUT, PORT] = process.argv.slice(2)
mkdirSync(OUT, { recursive: true })
const BASE = `http://localhost:${PORT}`
const langs = Object.keys(LOCALES)

// What each language said on the commit before the change: the longest run of words between placeholders, per message.
const OLD_BASE = '40f80413'
const OLD_KEYS = { billing: ['planUnits', 'planAddUnit', 'cardPrice', 'cardSubscribe', 'freeExhausted'], landing: ['pricingMonthlyNote', 'faq10A'] }
const oldWords = (lang: string) =>
  Object.fromEntries(Object.entries(OLD_KEYS).map(([file, keys]) => {
    const source = execFileSync('git', ['show', `${OLD_BASE}:src/i18n/locales/${lang}/${file}.ts`], { encoding: 'utf8' })
    return [file, keys.map((key) => {
      const [, , words] = source.match(new RegExp(`^ {2}${key}: (['"\`])(.*)\\1,$`, 'm')) ?? []
      if (!words) throw new Error(`${lang} ${file}.${key} not found`)
      return { key, words: words.replaceAll("\\'", "'").split(/\{\w+\}/).sort((a, b) => b.length - a.length)[0].trim() }
    })]
  })) as Record<keyof typeof OLD_KEYS, { key: string; words: string }[]>
const flat = (s: string) => s.replace(/[\u2066-\u2069\u200e\u200f]/g, '').replace(/\s+/g, ' ')
const entities = (s: string) => s.replaceAll('&#x27;', "'").replaceAll('&quot;', '"').replaceAll('&amp;', '&')
/** The words a visitor reads, and the page's structured data; not its scripts. */
const visible = (html: string) => {
  const ld = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)?.[1] ?? ''
  return flat(entities(html.replace(/<(script|style|svg)\b.*?<\/\1>/gs, ' ').replace(/<!--.*?-->/gs, '').replace(/<[^>]+>/g, ' ')) + ' ' + ld)
}
const MILLION = /1[.,\s\u00a0\u202f’'٬]?000[.,\s\u00a0\u202f’'٬]?000|10,00,000|(?<![\d.,])1 ?M\b|(?<![\d.,])100 ?[万萬만]|10 (ಲಕ್ಷ|ലക്ഷം)/

installFakeDevVarsForVerify(BASE)
process.env.VERIFY_STATE = freshState(Date.now())
let log = ''
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', BILLING_ENABLED: 'true' } })
for (const s of [server.stdout, server.stderr]) s.on('data', (d: Buffer) => (log += d))
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const VIEW = { width: 1280, height: 860 }
try {
  await until('server', () => fetch(BASE).then((r) => (r.ok ? true : null), () => null), 90_000)
  const setup = await browser.newContext({ viewport: VIEW, locale: 'en-US' })
  await signUpAndOnboard(await setup.newPage(), BASE, () => log, 'Paid Tier')
  const { id: user } = d1Rows('select id from user')[0]
  const { id: free } = d1Rows('select id from brand')[0]
  const now = Date.now()
  const [start, end] = [now - 86_400_000, now + 29 * 86_400_000]
  const token = `glendy_at_${randomBytes(24).toString('hex')}`
  const sha = (v: string) => createHash('sha256').update(v).digest('hex')
  d1Rows(`insert into mcp_oauth_client (id, name, redirect_uris) values ('cli', 'Claude', '["http://localhost/cb"]')`)
  d1Rows(`insert into mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) values ('gr', '${user}', 'cli', 'localhost', 'mcp', '${BASE}/api/mcp', '${sha(token)}', ${now + 3600_000}, '${sha(token)}r', ${now + 3600_000})`)
  const plan = (id: string, name: string, quantity: number, addon: 0 | 1) => {
    d1Rows(`insert into brand (id, owner_user_id, name) values ('${id}', '${user}', '${name}')`)
    d1Rows(`insert into agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, quantity, auto_reply_addon, current_period_start, current_period_end, stripe_synced_at) values ('sub_${id}', '${id}', '${user}', 'cus_local', 'active', ${quantity}, ${addon}, ${start}, ${end}, ${now})`)
  }
  plan('one', 'One Unit', 1, 0)
  plan('three', 'Three Units', 3, 1)
  const used = (id: string) => Number(d1Rows(`select coalesce(sum(call_count), 0) as n from agent_call_period_usage where brand_id = '${id}'`)[0].n)
  const setUsed = (id: string, n: number) => d1Rows(`insert into agent_call_period_usage (brand_id, period_start_ms, call_count, updated_at) values ('${id}', ${start}, ${n}, ${now}) on conflict (brand_id, period_start_ms) do update set call_count = ${n}`)
  const setFree = (n: number) => d1Rows(`insert into agent_call_free_weekly_usage (user_id, week_start_ms, call_count, updated_at) values ('${user}', ${mcpWeekWindow().startMs}, ${n}, ${now}) on conflict (user_id, week_start_ms) do update set call_count = ${n}`)
  const call = async (brandId: string) => {
    const r = await fetch(`${BASE}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_styles', arguments: { brandId } } }) })
    return ((await r.json()) as { result: { isError: boolean; structuredContent: Record<string, unknown> } }).result
  }

  const context = await browser.newContext({ viewport: VIEW, storageState: await setup.storageState(), recordVideo: { dir: OUT, size: VIEW } })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const show = async (path: string, name: string) => {
    await page.goto(`${BASE}${path}`)
    await hydrated(page, 'button')
    await page.waitForTimeout(700)
    await page.screenshot({ path: `${OUT}/${name}.png` })
  }
  const say = async (id: string) => flat(await page.getByTestId(id).innerText())
  const refusal = async (title: string, result: unknown, name: string) => {
    await page.setContent(`<body style="font:15px/1.6 ui-monospace,monospace;background:#18181b;color:#e4e4e7;padding:32px;margin:0"><div style="color:#a1a1aa"></div><pre style="white-space:pre-wrap;overflow-wrap:anywhere"></pre></body>`)
    await page.locator('div').evaluate((el, text) => { el.textContent = text }, title)
    await page.locator('pre').evaluate((el, text) => { el.textContent = text }, JSON.stringify(result, null, 2))
    await page.waitForTimeout(1200)
    await page.screenshot({ path: `${OUT}/${name}.png` })
  }
  const n = (v: number) => v.toLocaleString('en-US')

  console.log(`\nCALLS PER $20 UNIT: ${n(LIMIT)}`)
  await show(`/billing?brand=${free}`, 'billing-no-plan')
  console.log(`/billing, no plan: ${await say('call-plan-card')}`)
  await show('/billing?brand=one', 'billing-plan-0')
  console.log(`/billing, 1 unit: ${await say('call-plan-card')}`)
  expectEqual('/billing, 1 unit, no calls used', await say('call-plan-usage'), `0 / ${n(LIMIT)} calls`)

  setUsed('one', 100_000)
  const at100k = await call('one')
  console.log(`a 1-unit brand already at 100,000 makes a call -> isError=${at100k.isError} ${at100k.structuredContent.error ?? ''}; counter ${n(used('one'))}`)
  expectEqual('it is refused only when a unit is 100,000', at100k.isError, LIMIT === 100_000)
  setUsed('one', LIMIT - 1)
  expectEqual(`1 unit: call ${n(LIMIT)} is admitted`, (await call('one')).isError, false)
  const over = await call('one')
  expectEqual(`1 unit: call ${n(LIMIT + 1)} is refused`, `${over.structuredContent.error} ${over.structuredContent.used}/${over.structuredContent.limit}`, `monthly_limit_reached ${LIMIT}/${LIMIT}`)
  expectEqual('the counter stays at the limit', used('one'), LIMIT)
  const mail = await until("the owner's email", async () => log.match(/monthly MCP call limit\s+Text: (\S+)/)?.[1] ?? null, 15_000)
  console.log(`the owner's email: ${readFileSync(mail, 'utf8').trim()}`)
  await show('/billing?brand=one', 'billing-plan-blocked')
  console.log(`/billing, blocked: ${await say('call-plan-blocked')} | ${await say('call-plan-usage')}`)
  await refusal(`POST /api/mcp  tools/call list_styles  (call ${n(LIMIT + 1)} of a 1-unit plan)`, over, 'mcp-refusal-plan')

  setUsed('three', 3 * LIMIT - 1)
  expectEqual(`3 units: call ${n(3 * LIMIT)} is admitted`, (await call('three')).isError, false)
  expectEqual(`3 units: call ${n(3 * LIMIT + 1)} is refused`, (await call('three')).structuredContent.limit, 3 * LIMIT)
  await show('/billing?brand=three', 'billing-3-units-addon')
  console.log(`/billing, 3 units and the add-on: ${await say('call-plan-card')}`)

  setFree(FREE)
  const freeOver = await call(free)
  console.log(`free refusal: ${freeOver.structuredContent.message}`)
  await refusal(`POST /api/mcp  tools/call list_styles  (free call ${FREE + 1} this week)`, freeOver, 'mcp-refusal-free')
  await show(`/billing?brand=${free}`, 'billing-free-spent')
  console.log(`/billing, free calls spent: ${await say('free-tier-blocked')}`)
  await show('/mcp', 'mcp')
  console.log(`/mcp: ${await say('mcp-quota-exhausted-banner')}`)
  for (const lang of ['de', 'ja', 'ar']) {
    await context.addCookies([{ name: 'glendy_locale', value: lang, url: BASE }])
    await show(`/billing?brand=${free}`, `billing-${lang}`)
    await show('/billing?brand=three', `billing-3-units-${lang}`)
    await show('/mcp', `mcp-${lang}`)
  }

  const anon = await browser.newContext({ viewport: VIEW, recordVideo: { dir: OUT, size: VIEW } })
  const land = await anon.newPage()
  land.on('pageerror', (e) => errors.push(e.message))
  const shoot = async (p: Page, box: Locator, name: string) => { await box.scrollIntoViewIfNeeded(); await p.waitForTimeout(700); await box.screenshot({ path: `${OUT}/${name}.png` }) }
  for (const lang of ['en', 'de', 'ar']) {
    await anon.addCookies([{ name: 'glendy_locale', value: lang, url: BASE }])
    await land.goto(BASE)
    await hydrated(land, 'button')
    await shoot(land, land.locator('#pricing'), `landing-pricing-${lang}`)
    console.log(`${lang} pricing: ${flat(await land.locator('[data-tier=monthly]').innerText())}`)
    await land.locator('#faq details').nth(9).locator('summary').click()
    await shoot(land, land.locator('#faq'), `landing-faq-${lang}`)
    console.log(`${lang} faq: ${flat(await land.locator('#faq details').nth(9).innerText())}`)
  }

  // Every language, as the server renders it for a signed-in and a signed-out visitor.
  const session = (await context.cookies()).filter((c) => c.name !== 'glendy_locale').map((c) => `${c.name}=${c.value}`).join('; ')
  const read = async (path: string, lang: string, cookie = '') => {
    const r = await fetch(BASE + path, { headers: { cookie: `glendy_locale=${lang}; ${cookie}` } })
    const html = await r.text()
    if (r.status !== 200 || !html.includes(`<html lang="${lang}"`)) throw new Error(`${path} in ${lang}: ${r.status} ${html.match(/<html[^>]*>/)?.[0]}`)
    return visible(html)
  }
  const stale: string[] = []
  const missing: string[] = []
  await Promise.all(Array.from({ length: 5 }, async (_, k) => {
    for (const lang of langs.filter((_, i) => i % 5 === k)) {
      const old = oldWords(lang)
      const money = new Intl.NumberFormat(lang, { numberingSystem: 'latn' }).format(LIMIT)
      const billing = (await read(`/billing?brand=${free}`, lang, session)) + (await read('/billing?brand=three', lang, session)) + (await read('/mcp', lang, session))
      const landing = await read('/', lang)
      for (const [file, text] of [['billing', billing], ['landing', landing]] as const) {
        for (const { key, words } of old[file]) if (text.includes(flat(words))) stale.push(`${lang} ${file}.${key}`)
        if (MILLION.test(text)) stale.push(`${lang} ${file}: ${text.match(MILLION)![0]}`)
        if (!text.includes(flat(money))) missing.push(`${lang} ${file} ${money}`)
      }
    }
  }))
  console.log(`\nswept /, /mcp and /billing (no plan, 3 units) in ${langs.length} languages`)
  console.log(`old words shown: ${stale.length} (${new Set(stale.map((s) => s.split(' ')[0])).size} languages) ${stale.slice(0, 12).join('; ')}`)
  console.log(`pages that don't state the unit in the language's own digits: ${missing.length} ${missing.join('; ')}`)
  // On the old code the sweep must find the old words, or it can't be trusted to find none on the new.
  expectEqual(LIMIT === 100_000 ? 'no language shows the old number' : 'the sweep finds all 7 old messages in every language', LIMIT === 100_000 ? stale.length : stale.filter((s) => !s.includes(':')).length, LIMIT === 100_000 ? 0 : langs.length * 7)
  expectEqual('page errors', errors.join('; '), '')
  // The changelog. Its English lives in D1, so this starts from the live words and runs the update that production needs.
  const oldEntry = execFileSync('git', ['show', `${OLD_BASE}:content/changelog/glendy-is-here/en.md`], { encoding: 'utf8' })
  const [, title, summary, body] = oldEntry.match(/^---\ntitle: (.*)\nsummary: (.*)\nsourceHash: \w+\n---\n(.*)\n$/s)!
  const q = (v: string) => `'${v.replaceAll("'", "''")}'`
  d1Rows(`insert into changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body) values ('glendy-is-here', ${q(title)}, '2026-12-22', 'v1.0', '["Editor"]', ${q(summary)}, '[]', 1, ${q(body)})`)
  const line = (text: string) => text.match(/.{60}(?:1,000,000|100,000) calls/)?.[0]
  console.log(`\n/changelog with the live D1 entry: ${line(await read('/changelog', 'en'))}`)
  d1Rows("UPDATE changelog_entry SET body = replace(body, '1,000,000 calls', '100,000 calls') WHERE slug = 'glendy-is-here'")
  console.log(`/changelog after the update: ${line(await read('/changelog', 'en'))}`)
  const feed = await (await fetch(`${BASE}/changelog/rss.xml`)).text()
  const old: string[] = MILLION.test(feed) ? ['rss'] : []
  for (const lang of langs) if (MILLION.test(await read(lang === 'en' ? '/changelog' : `/${lang}/changelog`, lang))) old.push(lang)
  for (const lang of ['en', 'es', 'kn']) {
    await land.goto(`${BASE}${lang === 'en' ? '' : `/${lang}`}/changelog`)
    await land.getByText(/\$20|20 USD/).first().scrollIntoViewIfNeeded()
    await land.waitForTimeout(600)
    await land.screenshot({ path: `${OUT}/changelog-${lang}.png` })
  }
  console.log(`changelog pages in ${langs.length} languages and the feed that show the old number: ${old.length} ${old.join(' ')}`)
  expectEqual('no changelog page shows the old number', old.length, 0)
  const videos = [page.video()!, land.video()!]
  await context.close()
  await anon.close()
  renameSync(await videos[0].path(), `${OUT}/app.webm`)
  renameSync(await videos[1].path(), `${OUT}/landing.webm`)
  console.log('PROOF PASS')
} catch (e) {
  console.error(e, log.slice(-3000))
  process.exitCode = 1
} finally {
  await browser.close()
  try { process.kill(-server.pid!, 'SIGTERM') } catch { /* gone */ }
  restoreDevVarsAfterVerify()
}
process.exit()
