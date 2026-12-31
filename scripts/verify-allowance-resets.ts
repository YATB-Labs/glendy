// Drives the two emails about MCP calls that came back, on the real local Worker and D1, over a fake Loops and a fake Stripe:
// 1. Free: the weekday cron sends Loops one `free_calls_reset` for who used free calls last week, and a second run none.
//    Who opted out, isn't in Loops, used none, or has every brand on a plan is left out.
// 2. Monthly plan: a signed `invoice.paid` for a renewal emails the owner once. The new period alone, a failed payment, a plan
//    change and a second delivery send nothing.
// Usage: npm run verify:allowance-resets. VERIFY_SHOTS=<dir> saves the email and the privacy policy's line about Loops.
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chromium } from 'playwright-core'
import { mcpWeekWindow, WEEK_MS } from '../src/lib/billing.ts'
import { FAKE_LOOPS_KEY, startFakeLoops } from './fake-loops.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { checksPassed, d1Rows, emailTo, expectEqual, section, sleep, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3157'}`
if (await fetch(BASE).then(() => true, () => false)) throw new Error(`${BASE} is already in use: set VERIFY_PORT to a free port`)
const WEBHOOK_SECRET = 'whsec_verify_allowance_resets'
const PRICE = 'price_verify_call_plan'
const DAY_S = 86_400
const nowS = Math.floor(Date.now() / 1000)
const { startMs: thisWeek } = mcpWeekWindow()

/** The subscription as Stripe would answer it now. */
const subscription = {
  id: 'sub_verify',
  customer: 'cus_verify',
  status: 'active',
  livemode: false,
  current_period_start: nowS - 30 * DAY_S,
  current_period_end: nowS - 3600,
  metadata: { kind: 'agent_call_plan', brand_id: 'paid-brand', user_id: 'paid' },
  items: { data: [{ id: 'si_1', quantity: 2, price: { id: PRICE, currency: 'usd', unit_amount: 2000, recurring: { interval: 'month', interval_count: 1 } } }] },
}
const stripe = createServer((_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(subscription)))
await new Promise<void>((resolve) => stripe.listen(0, resolve))
const loops = await startFakeLoops(0)
const urlOf = (server: { address(): unknown }) => `http://localhost:${(server.address() as AddressInfo).port}`

process.env.VERIFY_STATE = freshState(Date.now())
installFakeDevVarsForVerify(BASE, {
  LOOPS_API_KEY: FAKE_LOOPS_KEY,
  LOOPS_API_BASE_URL: urlOf(loops),
  STRIPE_SECRET_KEY: 'sk_test_verify',
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_CALL_PLAN_PRICE_ID: PRICE,
})
let log = ''
const server = spawn('npx', ['vite', 'dev', '--config', 'scripts/vite-fake-stripe.config.ts', '--port', new URL(BASE).port, '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
  env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', GLENDY_DISABLE_CONTAINERS: '1', BILLING_ENABLED: 'true', FAKE_STRIPE_URL: urlOf(stripe) } as unknown as NodeJS.ProcessEnv,
})
for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk: Buffer) => (log += chunk.toString()))

const show = (what: string, value: unknown) => console.log(`    ${what}: ${JSON.stringify(value)}`)
const claims = () => d1Rows(`select event_key from billing_analytics_event where event_key like 'email:%' or event_key like 'loops:%' order by event_key`).map((row) => row.event_key)
const emails = () => log.match(/Subject: .* has its full monthly MCP calls again/g)?.length ?? 0

let events = 0
/** Delivers an event the way Stripe does, signed. */
async function stripeSends(type: string, object: object) {
  const body = JSON.stringify({ id: `evt_${++events}`, type, livemode: false, created: Math.floor(Date.now() / 1000), data: { object } })
  const t = Math.floor(Date.now() / 1000)
  const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${body}`).digest('hex')
  const { status } = await fetch(`${BASE}/api/webhooks/stripe`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` }, body })
  if (status !== 200) throw new Error(`the webhook answered ${status} to ${type}`)
  // The email goes out after the response.
  await sleep(500)
}
const invoice = (billing_reason: string) => ({ id: `in_${billing_reason}`, created: nowS, billing_reason, subscription: subscription.id })

try {
  await until('the local Worker', async () => (await fetch(BASE).catch(() => null))?.ok || null, 90_000)

  const people = ['free', 'opted-out', 'not-in-loops', 'idle', 'paid']
  for (const id of people) {
    d1Rows(`insert into user (id, name, email, email_verified) values ('${id}', '${id}', '${id}@example.com', 1)`)
    d1Rows(`insert into profile (user_id, display_name, use_case, product_updates) values ('${id}', '${id}', 'creator', ${id === 'opted-out' ? 0 : 1})`)
    d1Rows(`insert into brand (id, owner_user_id, name) values ('${id}-brand', '${id}', '${id} Studio')`)
    if (id !== 'idle') d1Rows(`insert into agent_call_free_weekly_usage (user_id, week_start_ms, call_count) values ('${id}', ${thisWeek - WEEK_MS}, 100)`)
    if (id !== 'not-in-loops') loops.contacts.set(id, { userId: id, subscribed: true })
  }
  await stripeSends('customer.subscription.created', subscription)
  expectEqual('the plan is saved from Stripe', d1Rows('select status from agent_call_subscription')[0].status, 'active')

  section('1. Free weekly calls came back')
  const weekdayCron = async () => {
    const { status } = await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('0 15 * * mon-fri')}`)
    if (status !== 200) throw new Error(`the cron answered ${status}`)
    return JSON.stringify(loops.events)
  }
  const told = JSON.stringify([{ userId: 'free', eventName: 'free_calls_reset', eventProperties: { brandNames: 'free Studio' } }])
  expectEqual('the cron tells Loops about the one person on the free tier who used calls last week, and names their brand', await weekdayCron(), told)
  show('sent to Loops', loops.events)
  show('D1 claims', claims())
  expectEqual('a second run sends nothing more', await weekdayCron(), told)
  expectEqual('and the claim is still one row', claims().length, 1)

  section('2. The monthly plan renewed')
  subscription.current_period_start = nowS - 3600
  subscription.current_period_end = nowS + 30 * DAY_S
  await stripeSends('customer.subscription.updated', subscription)
  expectEqual('the new period reaches D1', d1Rows('select current_period_start as at from agent_call_subscription')[0].at, subscription.current_period_start * 1000)
  expectEqual('it sends nothing before the payment', emails(), 0)
  subscription.status = 'past_due'
  await stripeSends('invoice.payment_failed', invoice('subscription_cycle'))
  expectEqual('a failed payment sends nothing', emails(), 0)
  subscription.status = 'active'
  await stripeSends('invoice.paid', invoice('subscription_update'))
  expectEqual('a paid plan change sends nothing', emails(), 0)
  await stripeSends('invoice.paid', invoice('subscription_cycle'))
  show('email to paid@example.com', await emailTo(() => log, 'paid@example.com', 'paid Studio has its full monthly MCP calls again', 0))
  expectEqual('the paid renewal emails the owner once', emails(), 1)
  show('D1 claims', claims())
  await stripeSends('invoice.paid', invoice('subscription_cycle'))
  expectEqual('a second delivery sends nothing more', emails(), 1)
  expectEqual('the weekday cron adds nothing for the plan', await weekdayCron(), told)
  expectEqual('and there is one claim for each email', claims().length, 2)
  if (process.env.VERIFY_SHOTS) {
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    const page = await browser.newPage({ viewport: { width: 900, height: 300 }, deviceScaleFactor: 2 })
    const [, html] = [...log.matchAll(/has its full monthly MCP calls again[\s\S]*?HTML: (\S+)/g)].at(-1)!
    await page.setContent(readFileSync(html, 'utf8'))
    await page.screenshot({ path: `${process.env.VERIFY_SHOTS}/plan-renewed-email.png` })
    await page.goto(`${BASE}/privacy`)
    await page.locator('li', { hasText: 'sends our product updates' }).screenshot({ path: `${process.env.VERIFY_SHOTS}/privacy-loops.png` })
    await browser.close()
  }
  console.log(`\n${checksPassed()} checks passed`)
} catch (error) {
  console.error(log.slice(-3000))
  throw error
} finally {
  if (server.pid) process.kill(-server.pid, 'SIGTERM')
  stripe.close()
  loops.close()
  restoreDevVarsAfterVerify()
}
