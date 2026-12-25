// Proof run for the free weekly limit: real sign-up, real MCP calls, real pages, in headless Chrome. No Stripe.
// node scripts/proof-free-tier.ts <out-dir> <port>
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, renameSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { LOCALES } from '../src/i18n/config.ts'
import { FREE_WEEKLY_MCP_LIMIT as LIMIT, mcpWeekWindow } from '../src/lib/billing.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { d1Rows, expectEqual, hydrated, signUpAndOnboard, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'
const [OUT, PORT] = process.argv.slice(2)
mkdirSync(OUT, { recursive: true })
const BASE = `http://localhost:${PORT}`
installFakeDevVarsForVerify(BASE)
process.env.VERIFY_STATE = freshState(Date.now())
let log = ''
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', BILLING_ENABLED: 'true' } })
for (const s of [server.stdout, server.stderr]) s.on('data', (d: Buffer) => (log += d))
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  await until('server', () => fetch(BASE).then((r) => (r.ok ? true : null), () => null), 90_000)
  const setup = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US' })
  const p0 = await setup.newPage()
  await signUpAndOnboard(p0, BASE, () => log, 'Free Tier')
  const { id: user } = d1Rows('select id from user')[0]
  const { id: brandId } = d1Rows('select id from brand')[0]
  const token = `glendy_at_${randomBytes(24).toString('hex')}`
  const sha = (v: string) => createHash('sha256').update(v).digest('hex')
  const future = Date.now() + 3600_000
  d1Rows(`insert into mcp_oauth_client (id, name, redirect_uris) values ('cli', 'Claude', '["http://localhost/cb"]')`)
  d1Rows(`insert into mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) values ('gr', '${user}', 'cli', 'localhost', 'mcp', '${BASE}/api/mcp', '${sha(token)}', ${future}, '${sha(token)}r', ${future})`)
  const call = async () => {
    const r = await fetch(`${BASE}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_styles', arguments: { brandId } } }) })
    return ((await r.json()) as { result: { isError: boolean; structuredContent: Record<string, unknown> } }).result
  }
  const week = mcpWeekWindow().startMs
  const used = () => Number(d1Rows(`select coalesce(sum(call_count), 0) as n from agent_call_free_weekly_usage where week_start_ms = ${week}`)[0].n)
  const set = (n: number) => d1Rows(`insert into agent_call_free_weekly_usage (user_id, week_start_ms, call_count, updated_at) values ('${user}', ${week}, ${n}, ${Date.now()}) on conflict (user_id, week_start_ms) do update set call_count = ${n}`)

  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, storageState: await setup.storageState(), recordVideo: { dir: OUT, size: { width: 1280, height: 860 } } })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const show = async (path: string, name: string) => {
    await page.goto(`${BASE}${path}`)
    await hydrated(page, 'button')
    await page.waitForTimeout(700)
    await page.screenshot({ path: `${OUT}/${name}.png` })
  }
  const say = async (id: string) => (await page.getByTestId(id).innerText()).replace(/\s+/g, ' ')

  console.log(`\nLIMIT ${LIMIT}`)
  await show('/billing', 'billing-0')
  expectEqual('/billing at 0', await say('free-tier-usage'), `0 / ${LIMIT} free MCP calls this week`)
  set(100)
  const at100 = await call()
  console.log(`a user already at 100 this week makes a call -> isError=${at100.isError} ${at100.structuredContent.error ?? ''}; counter ${used()}`)
  expectEqual('it is admitted only when the limit is above 100', at100.isError, LIMIT <= 100)
  set(LIMIT - 1)
  expectEqual(`call ${LIMIT} is admitted`, (await call()).isError, false)
  const over = await call()
  expectEqual(`call ${LIMIT + 1} is refused`, over.structuredContent.error, 'weekly_free_limit_reached')
  console.log(JSON.stringify(over.structuredContent, null, 2))
  expectEqual('the counter stays at the limit', used(), LIMIT)
  await show('/billing', 'billing-spent')
  console.log(`/billing: ${await say('free-tier-blocked')}`)
  await page.setContent(`<body style="font:15px/1.6 ui-monospace,monospace;background:#18181b;color:#e4e4e7;padding:32px;margin:0"><div style="color:#a1a1aa">POST /api/mcp &nbsp;tools/call list_styles &nbsp;(call ${LIMIT + 1} this week)</div><pre style="white-space:pre-wrap;overflow-wrap:anywhere"></pre></body>`)
  await page.locator('pre').evaluate((el, text) => { el.textContent = text }, JSON.stringify(over, null, 2))
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${OUT}/mcp-refusal.png` })
  await show('/mcp', 'mcp-spent')
  console.log(`/mcp: ${await say('mcp-quota-exhausted-banner')}`)
  set(250)
  const at250 = await call()
  console.log(`a user already at 250 this week makes a call -> isError=${at250.isError} ${at250.structuredContent.error ?? ''}; counter ${used()}`)
  await show('/billing', 'billing-at-250')
  console.log(`/billing: ${await say('free-tier-usage')}`)
  const anon = await browser.newContext({ viewport: { width: 1280, height: 860 }, recordVideo: { dir: OUT, size: { width: 1280, height: 860 } } })
  const land = await anon.newPage()
  land.on('pageerror', (e) => errors.push(e.message))
  for (const lang of ['en', 'de', 'ar']) {
    await anon.addCookies([{ name: 'glendy_locale', value: lang, url: BASE }])
    await land.goto(BASE)
    await hydrated(land, 'button')
    const need = land.locator('#need')
    await need.scrollIntoViewIfNeeded()
    await land.waitForTimeout(600)
    await need.screenshot({ path: `${OUT}/landing-need-${lang}.png` })
    const tier = land.locator('[data-tier=free]')
    await tier.scrollIntoViewIfNeeded()
    await land.locator('#pricing').scrollIntoViewIfNeeded()
    await land.waitForTimeout(600)
    await land.locator('#pricing').screenshot({ path: `${OUT}/landing-pricing-${lang}.png` })
    console.log(`${lang} pricing: ${(await tier.innerText()).replace(/\s+/g, ' ')}`)
    for (const n of [6, 7]) await land.locator('#faq details').nth(n).locator('summary').click()
    await land.waitForTimeout(500)
    await land.locator('#faq').screenshot({ path: `${OUT}/landing-faq-${lang}.png` })
    for (const n of [6, 7]) console.log(`${lang} faq: ${await land.locator('#faq details p').nth(n).innerText()}`)
    const html = await (await fetch(BASE, { headers: { cookie: `glendy_locale=${lang}` } })).text()
    const ld = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)?.[1] ?? ''
    console.log(`${lang} JSON-LD answers naming the limit: ${ld.split('"text"').filter((s) => new RegExp(`\\b${LIMIT}\\b`).test(s)).length}`)
  }
  // Every language as the server renders it: text only, so class names and scripts can't match.
  const langs = Object.keys(LOCALES)
  const bad: string[] = []
  await Promise.all(Array.from({ length: 5 }, async (_, k) => {
    for (const lang of langs.filter((_, i) => i % 5 === k)) {
      const html = await (await fetch(BASE, { headers: { cookie: `glendy_locale=${lang}` } })).text()
      const text = html.replace(/<(script|style|svg)\b.*?<\/\1>/gs, ' ').replace(/<!--.*?-->/gs, '').replace(/<[^>]+>/g, ' ')
      const ld = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)?.[1] ?? ''
      const count = (s: string, n: number) => (s.match(new RegExp(`(?<![\\d.,])${n}(?![\\d]|[.,]\\d)`, 'g')) ?? []).length
      const range = (s: string) => /(?<!\d)5(?!\d)[^\d<]{1,18}(?<!\d)10(?!\d)/.test(s)
      const row = `${html.match(/<html[^>]*lang="([^"]+)"/)?.[1]} limit:${count(text, LIMIT)}+${count(ld, LIMIT)} 500:${count(text, 500) + count(ld, 500)} range5-10:${range(text) || range(ld)}`
      if (!row.startsWith(`${lang} `) || count(text, LIMIT) < 4 || count(ld, LIMIT) < 2 || (LIMIT === 100 && (count(text, 500) + count(ld, 500) > 0 || range(text) || range(ld)))) bad.push(`${lang}: ${row}`)
      console.log(`landing ${row}`)
    }
  }))
  expectEqual(`all ${langs.length} landing pages state ${LIMIT} in the need line, pricing, FAQ and JSON-LD`, bad.join('; '), '')
  expectEqual('page errors', errors.join('; '), '')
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
