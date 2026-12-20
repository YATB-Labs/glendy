// Drives brand-scoped prepaid external agent calls in headless Chrome + real JSON-RPC MCP against the Glendy Stripe
// sandbox on a fresh local state with BILLING_ENABLED=true:
// 1. New user signup -> first brand receives 1,000 one-time free external agent calls.
// 2. Real MCP calls: list_brands is unmetered; create_carousel decrements Brand 1 to 999.
// 3. Exhaust Brand 1 -> MCP returns out_of_calls pointing to /billing while list_brands keeps working; /mcp shows banner.
// 4. Cancel one test Checkout, then pay $5 (5,000 external agent calls) with card 4242 through `stripe listen` gate.
// 5. Balance jumps to 5,000, receipt & saved card appear, and MCP calls against Brand 1 work again (4,999 left).
// 6. Monthly plan ($20/month per 1M MCP calls): pick units with the stepper, subscribe Brand 1 at quantity 1 with card
//    4242, MCP calls skip the prepaid balance and count toward the period limit and the weekly monitor, 100k and >1M
//    Slack alerts land once each on a local mock of Slack's chat.postMessage (bot token, channel), a Slack ok:false
//    leaves the MCP call unharmed. The call that reaches 1M is admitted from the plan; the next spills into the prepaid
//    balance (no block, no email, /billing shows the spillover notice). With the prepaid balance spent too, the call is
//    refused with monthly_limit_reached, the owner is emailed once, and /billing shows the banner offering a unit or a
//    pack. Buying a $5 pack unblocks MCP at once. Raising the quantity to 2 charges Stripe's proration with the saved
//    card, the plan takes calls first again and the prepaid balance stays put; reaching 2M and spending the prepaid
//    balance blocks and emails again; a decrease below usage is refused. A Stripe billing-cycle reset starts a fresh
//    period count. Then cancel at period end and resume, the Stripe portal opens, and canceling in Stripe hands
//    Brand 1 back to its prepaid balance.
// 7. Second brand created by the same user starts at 0 calls on /billing and /mcp and is blocked on MCP.
// 8. Billing off (self-hosted): no Billing sidebar item, /billing returns 404, MCP on Brand 2 succeeds unmetered.
// Usage: npm run verify:billing
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { chromium, type Page } from 'playwright-core'
import { checksPassed, codeSentTo, d1Rows, expectEqual, hydrated, ok, pickOption, submitWhenTurnstileReady, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const origDevVars = readFileSync('.dev.vars', 'utf8')
const parsedDevVars = parseEnv(origDevVars) as Record<string, string | undefined>
const stripeKey = parsedDevVars.STRIPE_SECRET_KEY ?? ''
const webhookSecret = parsedDevVars.STRIPE_WEBHOOK_SECRET ?? ''
if (!/^(sk|rk)_test_/.test(stripeKey) || !webhookSecret) {
  throw new Error('Put the Glendy Stripe sandbox keys in .dev.vars (npm run env:pull): a test key and a webhook secret')
}

const rawAuthUrl = parsedDevVars.BETTER_AUTH_URL?.trim() || 'http://localhost:3145'
const needsLocalOverride = !rawAuthUrl.startsWith('http://localhost:') && !rawAuthUrl.startsWith('http://127.0.0.1:')
const BASE = needsLocalOverride ? `http://localhost:${process.env.VERIFY_PORT ?? '3145'}` : new URL(rawAuthUrl).origin
const PORT = new URL(BASE).port || '80'
// The internal Slack bot posts to a local mock of Slack's Web API, never to Slack.
const SLACK_TOKEN = `xoxb-verify-${randomBytes(8).toString('hex')}`
const SLACK_CHANNEL = 'C0CU8GFTRV4'
type SlackPost = { path: string; authorization: string; contentType: string; channel: string; text: string; blocks: unknown[] }
const slackPosts: SlackPost[] = []
let slackAnswer: Record<string, unknown> = { ok: true }
const slack = createServer((req, res) => {
  let body = ''
  req.on('data', (d: Buffer) => (body += d.toString()))
  req.on('end', () => {
    const sent = JSON.parse(body) as { channel: string; text: string; blocks: unknown[] }
    slackPosts.push({ path: req.url ?? '', authorization: req.headers.authorization ?? '', contentType: req.headers['content-type'] ?? '', ...sent })
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(slackAnswer.ok ? { ok: true, channel: sent.channel, ts: `${Date.now() / 1000}` } : slackAnswer))
  })
})
await new Promise<void>((r) => slack.listen(0, r))
const SLACK_API = `http://localhost:${(slack.address() as AddressInfo).port}/api`
const withoutSlack = origDevVars.replace(/^(SLACK_BOT_TOKEN|SLACK_ALERTS_CHANNEL_ID|SLACK_API_BASE_URL)=.*\n?/gm, '')
// SLACK_ALERTS_CHANNEL_ID is an optional secret: vite.config.ts passes it from .dev.vars, and a missing one sends nothing.
function writeDevVars(channel: boolean) {
  const base = needsLocalOverride ? withoutSlack.replace(/^BETTER_AUTH_URL=.*$/m, `BETTER_AUTH_URL=${BASE}`) : withoutSlack
  const slackLines = [`SLACK_BOT_TOKEN=${SLACK_TOKEN}`, ...(channel ? [`SLACK_ALERTS_CHANNEL_ID=${SLACK_CHANNEL}`] : []), `SLACK_API_BASE_URL=${SLACK_API}`]
  writeFileSync('.dev.vars', `${base}\n${slackLines.join('\n')}\n`, { mode: 0o600 })
}
writeDevVars(true)

const run = Date.now()
const MEDIA = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `billing-${run}`)
const user = { email: `billing+${run}@example.com`, password: 'verify-password-123', name: 'Bill Payer' }
rmSync(MEDIA, { recursive: true, force: true })
mkdirSync(MEDIA, { recursive: true })
const stateDir = freshState(run)
process.env.VERIFY_STATE = stateDir

let serverLog = ''
let server: ChildProcess | undefined
async function startServer(billing: boolean) {
  const childEnv = {
    ...process.env,
    GLENDY_LOCAL_BINDINGS: '1',
    VERIFY_STATE: stateDir,
    BILLING_ENABLED: billing ? 'true' : 'false',
    AI_WALLET_ENABLED: 'false',
    BYOM_ENABLED: 'false',
  } as unknown as NodeJS.ProcessEnv
  const child = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: childEnv })
  child.stdout.on('data', (d: Buffer) => (serverLog += d.toString()))
  child.stderr.on('data', (d: Buffer) => (serverLog += d.toString()))
  server = child
  await until('dev server', async () => (await fetch(BASE).catch(() => null))?.ok || null, 90_000)
}
async function stopServer() {
  if (!server?.pid) return
  const exited = new Promise((r) => server!.once('exit', r))
  try {
    process.kill(-server.pid, 'SIGTERM')
  } catch {
    // already exited
  }
  await exited
  server = undefined
}

let shotCount = 0
async function shot(page: Page, name: string) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.screenshot({ path: join(MEDIA, `${String(++shotCount).padStart(2, '0')}-${name}.png`), fullPage: true })
}

const sql = (value: string) => `'${value.replaceAll("'", "''")}'`
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const userId = () => String(d1Rows(`select id from user where email = ${sql(user.email)}`)[0].id)
const balanceText = (page: Page) => page.getByTestId('agent-calls-balance').innerText()
const navBilling = (page: Page) => page.getByRole('navigation', { name: 'App' }).getByRole('link', { name: /^Billing/ })

async function mcpCall(token: string, id: number, name: string, args: Record<string, unknown>) {
  const res = await fetch(`${BASE}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
  })
  if (!res.ok) throw new Error(`MCP HTTP ${res.status}: ${await res.text()}`)
  const body = (await res.json()) as { result: { isError: boolean; structuredContent: Record<string, unknown> } }
  return body.result
}

async function signUp(page: Page) {
  await page.goto(`${BASE}/signup`)
  await page.getByLabel('Email').fill(user.email)
  await page.getByLabel('Password').fill(user.password)
  const since = serverLog.length
  await submitWhenTurnstileReady(page, 'Create account')
  await page.getByText('Check your email').waitFor()
  await page.getByLabel('Code').fill(await codeSentTo(() => serverLog, user.email, since))
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.waitForURL(`${BASE}/onboarding/you`)
  await hydrated(page, 'input[name=displayName]')
  await page.getByLabel('Your name').fill(user.name)
  await page.getByRole('radio', { name: /Myself/ }).check()
  await pickOption(page, 'How did you hear about Glendy?', 'A friend or colleague')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/brand`)
  await hydrated(page, 'input[name=brandName]')
  await page.getByLabel('Brand name').fill(`${user.name} Studio`)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/connect`)
  d1Rows(`update profile set onboarding_completed_at = ${Date.now()} where user_id = ${sql(userId())}`)
  ok(`signed up ${user.email} and finished onboarding`)
}

function seedMcpToken() {
  const accessToken = `glendy_at_${randomBytes(24).toString('hex')}`
  const refreshToken = `glendy_rt_${randomBytes(24).toString('hex')}`
  const future = Date.now() + 3600_000
  d1Rows(`insert into mcp_oauth_client (id, name, redirect_uris) values ('cli-billing', 'Billing Verify Agent', '["http://localhost/cb"]')`)
  d1Rows(
    `insert into mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) values ('gr-billing', ${sql(userId())}, 'cli-billing', 'localhost', 'mcp', ${sql(`${BASE}/api/mcp`)}, ${sql(sha256(accessToken))}, ${future}, ${sql(sha256(refreshToken))}, ${future})`,
  )
  return accessToken
}

async function startWebhookGate() {
  const queue: string[] = []
  let held = true
  const deliver = async (body: string) => {
    const t = Math.floor(Date.now() / 1000)
    const v1 = createHmac('sha256', webhookSecret).update(`${t}.${body}`).digest('hex')
    await fetch(`${BASE}/api/webhooks/stripe`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` } })
  }
  const srv = createServer((req, res) => {
    let body = ''
    req.on('data', (d: Buffer) => (body += d.toString()))
    req.on('end', () => {
      if (held) queue.push(body)
      else void deliver(body)
      res.end()
    })
  })
  await new Promise<void>((r) => srv.listen(0, r))
  const port = (srv.address() as AddressInfo).port
  let listenLog = ''
  const events = [
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed',
    'checkout.session.expired',
    'customer.subscription.updated',
    'customer.subscription.deleted',
    'invoice.paid',
    'invoice.payment_failed',
  ].join(',')
  const listen = spawn('stripe', ['listen', '--api-key', stripeKey, '--events', events, '--forward-to', `http://localhost:${port}/`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  listen.stdout.on('data', (d: Buffer) => (listenLog += d.toString()))
  listen.stderr.on('data', (d: Buffer) => (listenLog += d.toString()))
  await until('stripe listen', async () => listenLog.includes('Ready!') || null, 30_000)
  return {
    release: async () => {
      held = false
      for (const body of queue.splice(0)) await deliver(body)
    },
    close: () => {
      listen.kill()
      srv.close()
    },
  }
}
let gate: Awaited<ReturnType<typeof startWebhookGate>>

async function payWithCard(page: Page) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 })
  const form = page.frameLocator('iframe[title="Secure embedded form frame"]')
  await form.getByText('Card', { exact: true }).first().click()
  await form.locator('#payment-numberInput').fill('4242424242424242')
  await form.locator('#payment-expiryInput').fill('12 / 34')
  await form.locator('#payment-cvcInput').fill('123')
  const nameInput = form.locator('#payment-nameInput')
  if (await nameInput.isVisible()) await nameInput.fill(user.name)
  const addr1 = form.locator('#payment-addressLine1Input')
  if (await addr1.isVisible()) {
    await addr1.fill('1 Verify St')
    await page.keyboard.press('Escape')
    await form.locator('#payment-localityInput').fill('Chicago')
    await form.locator('#payment-administrativeAreaInput').selectOption('IL')
  }
  const zip = form.locator('#payment-postalCodeInput')
  if (await zip.isVisible()) await zip.fill('60614')
  const link = form.locator('#payment-linkOptInInput')
  if ((await link.count()) && (await link.isChecked())) await link.uncheck()
  await form.getByTestId('payment-form-submit-button').click()
  await page.waitForURL(`${BASE}/billing?*`, { timeout: 60_000 })
}

async function cancelCheckout(page: Page) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 })
  await page.getByTestId('business-link').click()
  await page.waitForURL(`${BASE}/billing?*`, { timeout: 30_000 })
}

async function journey(page: Page) {
  await signUp(page)
  const brand1Id = String(d1Rows(`select id from brand where owner_user_id = ${sql(userId())}`)[0].id)
  const token = seedMcpToken()

  console.log('\n1. First visit: 1,000 starter external agent calls on first brand')
  await page.goto(`${BASE}/calendar`)
  expectEqual('sidebar shows Billing with 1k badge', (await navBilling(page).innerText()).replace(/\s+/g, ' '), 'Billing 1k')
  await navBilling(page).click()
  await page.waitForURL(`${BASE}/billing`)
  await page.getByRole('heading', { name: 'Billing', level: 1 }).waitFor()
  await hydrated(page, 'button')
  expectEqual('first brand starts with 1,000 calls', await balanceText(page), '1,000')
  await page.getByText('Starter grant').waitFor()
  await page.getByRole('button', { name: 'Buy 5,000 external agent calls · $5' }).waitFor()
  await shot(page, 'first-visit-1000')

  console.log('\n2. Real MCP calls: list_brands free, create_carousel decrements to 999')
  const listRes = await mcpCall(token, 1, 'list_brands', {})
  expectEqual('list_brands succeeds unmetered', listRes.isError, false)
  expectEqual('balance still 1000 after list_brands', Number(d1Rows(`select calls from agent_call_balance where brand_id = ${sql(brand1Id)}`)[0].calls), 1000)

  const createRes = await mcpCall(token, 2, 'create_carousel', { brandId: brand1Id, title: 'Metered Carousel' })
  expectEqual('create_carousel succeeds on Brand 1', createRes.isError, false)
  expectEqual('balance decrements to 999', Number(d1Rows(`select calls from agent_call_balance where brand_id = ${sql(brand1Id)}`)[0].calls), 999)

  console.log('\n3. Exhaust Brand 1 -> MCP returns out_of_calls pointing to /billing')
  d1Rows(`insert into agent_call_ledger (id, brand_id, kind, calls, idempotency_key) values ('drain-${run}', ${sql(brand1Id)}, 'adjustment', -999, 'adj:drain-${run}')`)
  const blocked = await mcpCall(token, 3, 'create_carousel', { brandId: brand1Id, title: 'Should Block' })
  expectEqual('exhausted MCP call isError', blocked.isError, true)
  expectEqual('exhausted MCP call returns out_of_calls', blocked.structuredContent.error, 'out_of_calls')
  expectEqual('exhausted MCP call points to /billing', blocked.structuredContent.billingUrl, `${BASE}/billing?brand=${encodeURIComponent(brand1Id)}`)
  expectEqual('list_brands still succeeds at 0 balance', (await mcpCall(token, 4, 'list_brands', {})).isError, false)

  await page.goto(`${BASE}/mcp`)
  await page.getByTestId('mcp-out-of-calls-banner').waitFor()
  await shot(page, 'mcp-exhausted')
  await page.getByRole('link', { name: 'Buy calls' }).click()
  await page.waitForURL(new RegExp(`/billing\\?brand=`))
  await hydrated(page, 'button')
  expectEqual('/billing shows 0 calls left', await balanceText(page), '0')

  console.log('\n4. Custom input validation and canceled Checkout keeps the pick')
  await page.getByRole('button', { name: 'Custom', exact: true }).click()
  await page.getByLabel('Custom dollar amount').fill('3')
  await page.getByRole('button', { name: 'Choose at least $5 (5,000 calls)' }).waitFor()
  await page.getByRole('button', { name: '$5 · 5,000' }).click()
  await page.getByRole('button', { name: 'Buy 5,000 external agent calls · $5' }).click()
  await cancelCheckout(page)
  await page.getByText('No charge. 5,000 external agent calls ($5) is still selected below.').waitFor()
  expectEqual('balance still 0 after cancel', await balanceText(page), '0')
  await shot(page, 'canceled')

  console.log('\n5. Real Stripe test-mode top-up: $5 / 5,000 external agent calls with card 4242')
  await page.getByRole('button', { name: 'Buy 5,000 external agent calls · $5' }).click()
  await payWithCard(page)
  await page.getByText('Adding 5,000 external agent calls').waitFor()
  await shot(page, 'adding-before-webhook')
  ok('back from Stripe Checkout before webhook: "Adding 5,000 external agent calls"')

  await gate.release()
  await page.getByText('5,000 external agent calls added.').waitFor({ timeout: 20_000 })
  expectEqual('balance credited to 5,000', await balanceText(page), '5,000')
  expectEqual('sidebar badge updates to 5k', (await navBilling(page).innerText()).replace(/\s+/g, ' '), 'Billing 5k')
  await page.getByText('Visa •••• 4242').waitFor()
  await page.getByRole('link', { name: 'Receipt' }).waitFor()
  await shot(page, 'credited-5000')

  const afterTopup = await mcpCall(token, 5, 'create_carousel', { brandId: brand1Id, title: 'After Topup' })
  expectEqual('MCP call succeeds again after top-up', afterTopup.isError, false)
  expectEqual('Brand 1 balance decrements to 4999', Number(d1Rows(`select calls from agent_call_balance where brand_id = ${sql(brand1Id)}`)[0].calls), 4999)

  await planJourney(page, token, brand1Id)

  console.log('\n7. Second brand created by the same user starts at 0 calls')
  const brand2Id = `b2-${run}`
  d1Rows(`insert into brand (id, owner_user_id, name, created_at, updated_at) values (${sql(brand2Id)}, ${sql(userId())}, 'Second Studio', ${Date.now() + 5000}, ${Date.now() + 5000})`)
  const b2Blocked = await mcpCall(token, 6, 'create_carousel', { brandId: brand2Id, title: 'Second Brand Blocked' })
  expectEqual('second brand starts at 0 and is blocked on MCP', b2Blocked.structuredContent.error, 'out_of_calls')

  await page.goto(`${BASE}/billing?brand=${encodeURIComponent(brand2Id)}`)
  await hydrated(page, 'button')
  expectEqual('second brand displays 0 calls on /billing', await balanceText(page), '0')
  expectEqual('sidebar omits single-brand badge for 2+ brands', (await navBilling(page).innerText()).trim(), 'Billing')
  await shot(page, 'second-brand-0')

  await page.goto(`${BASE}/mcp`)
  await page.getByTestId('mcp-brand-balances').waitFor()
  expectEqual('/mcp shows Brand 1 at 4,996 left', await page.getByTestId(`mcp-brand-balance-${brand1Id}`).innerText(), '4,996 left')
  expectEqual('/mcp shows Brand 2 at 0 left', await page.getByTestId(`mcp-brand-balance-${brand2Id}`).innerText(), '0 left')
  await shot(page, 'mcp-two-brands')

  return { token, brand1Id, brand2Id }
}

const balanceOf = (brandId: string) => Number(d1Rows(`select calls from agent_call_balance where brand_id = ${sql(brandId)}`)[0].calls)
const weekCount = (brandId: string) => Number(d1Rows(`select coalesce(sum(call_count), 0) as n from agent_call_weekly_usage where brand_id = ${sql(brandId)}`)[0].n)
const subStatus = (brandId: string) => d1Rows(`select status from agent_call_subscription where brand_id = ${sql(brandId)}`)[0]?.status
const planRow = (brandId: string) => d1Rows(`select quantity, current_period_start from agent_call_subscription where brand_id = ${sql(brandId)}`)[0]
// Calls counted in one billing period; the latest by default.
const periodUsed = (brandId: string, periodStartMs?: number) =>
  Number(
    d1Rows(
      `select call_count as n from agent_call_period_usage where brand_id = ${sql(brandId)} ${periodStartMs === undefined ? '' : `and period_start_ms = ${periodStartMs}`} order by period_start_ms desc limit 1`,
    )[0]?.n ?? 0,
  )
// One `limit:sent` pair per limit-reached alert, oldest limit first.
const limitAlerts = (brandId: string) =>
  d1Rows(`select limit_calls, sent_at is not null as sent from agent_call_limit_alert where brand_id = ${sql(brandId)} order by limit_calls`)
    .map((r) => `${r.limit_calls}:${r.sent}`)
    .join(',')

async function planJourney(page: Page, token: string, brand1Id: string) {
  console.log('\n6. Monthly plan: $20/month per 1M calls with card 4242')
  const week = weekCount(brand1Id)
  expectEqual('weekly monitor counted the 2 admitted pay-as-you-go calls (not out_of_calls or list_brands)', week, 2)
  await page.goto(`${BASE}/billing?brand=${encodeURIComponent(brand1Id)}`)
  await hydrated(page, 'button')
  await page.getByRole('heading', { name: 'Pay-as-you-go' }).waitFor()
  await page.getByText('$1 per 1,000 external agent calls · $5 minimum').waitFor()
  await page.getByText('$20/mo per 1M MCP calls').waitFor()
  await page.getByText('$20 × 1/mo · 1 million calls/mo').waitFor()
  await page.getByRole('button', { name: 'Subscribe · $20/mo' }).waitFor()

  // The stepper moves in whole units, accepts typing, and the price follows.
  await page.getByRole('button', { name: 'More units' }).click()
  await page.getByRole('button', { name: 'More units' }).click()
  await page.getByText('$20 × 3/mo · 3 million calls/mo').waitFor()
  await page.getByRole('button', { name: 'Subscribe · $60/mo' }).waitFor()
  await page.getByLabel('Units of 1M calls').fill('25')
  await page.getByText('$20 × 25/mo · 25 million calls/mo').waitFor()
  await shot(page, 'plan-picker')
  await page.getByLabel('Units of 1M calls').fill('2')
  await page.getByRole('button', { name: 'Fewer units' }).click()
  await page.getByRole('button', { name: 'Subscribe · $20/mo' }).click()
  await payWithCard(page)
  await page.getByText(/The monthly plan is on for|Turning on the monthly plan/).first().waitFor()
  await shot(page, 'plan-returned')
  await page.getByText(/The monthly plan is on for/).waitFor({ timeout: 30_000 })
  expectEqual('plan card shows Active', await page.getByTestId('call-plan-status').innerText(), 'Active')
  expectEqual('subscription row is active at quantity 1', `${subStatus(brand1Id)}:${planRow(brand1Id).quantity}`, 'active:1')
  expectEqual('subscription row holds the Stripe period start', typeof planRow(brand1Id).current_period_start, 'number')
  expectEqual('usage starts at 0 of 1M', await page.getByTestId('call-plan-usage').innerText(), '0 / 1,000,000 calls')
  expectEqual('prepaid balance kept while subscribed', await balanceText(page), '4,999')
  await page.getByText('backup calls').waitFor()
  await shot(page, 'plan-active')

  for (let i = 0; i < 3; i++) {
    expectEqual(`subscribed MCP call ${i + 1} succeeds`, (await mcpCall(token, 50 + i, 'list_styles', { brandId: brand1Id })).isError, false)
  }
  expectEqual('subscribed calls leave the prepaid balance at 4,999', balanceOf(brand1Id), 4999)
  await until('weekly count', async () => weekCount(brand1Id) === week + 3 || null, 10_000)
  expectEqual('period usage counted the 3 calls', periodUsed(brand1Id), 3)
  ok('weekly monitor counted 3 subscribed calls')

  console.log('\n6b. Weekly Slack alerts: 100k milestone, then exceeded 1M, once each')
  d1Rows(`update agent_call_weekly_usage set call_count = 99999 where brand_id = ${sql(brand1Id)}`)
  await Promise.all([0, 1, 2].map((i) => mcpCall(token, 60 + i, 'list_styles', { brandId: brand1Id })))
  await until('100k alert', async () => slackPosts.length >= 1 || null, 10_000)
  d1Rows(`update agent_call_weekly_usage set call_count = 1000000 where brand_id = ${sql(brand1Id)}`)
  await Promise.all([0, 1, 2].map((i) => mcpCall(token, 70 + i, 'list_styles', { brandId: brand1Id })))
  await until('1M escalation', async () => slackPosts.length >= 2 || null, 10_000)
  await new Promise((r) => setTimeout(r, 1000))
  expectEqual('exactly two Slack alerts', slackPosts.length, 2)
  expectEqual(
    'each is chat.postMessage with the bot token, JSON and the alerts channel',
    slackPosts.filter((p) => p.path === '/api/chat.postMessage' && p.authorization === `Bearer ${SLACK_TOKEN}` && p.contentType === 'application/json; charset=utf-8' && p.channel === SLACK_CHANNEL).length,
    2,
  )
  const named = ['Reached 100,000 external agent calls this week', `(${brand1Id})`, 'Plan: subscription (1 × 1M/mo)', 'Week (UTC): Mon ']
  expectEqual('100k alert names the milestone, brand, plan and week', named.filter((part) => !slackPosts[0].text.includes(part)).join(', '), '')
  expectEqual('escalation is marked exceeded 1M', slackPosts[1].text.includes('Exceeded 1,000,000') && slackPosts[1].text.includes('Alert: exceeded_1m'), true)
  expectEqual('blocks carry the same text', JSON.stringify(slackPosts[1].blocks), JSON.stringify([{ type: 'section', text: { type: 'mrkdwn', text: slackPosts[1].text } }]))
  const alertRows = d1Rows(`select threshold, kind, sent_at is not null as sent from agent_call_weekly_alert where brand_id = ${sql(brand1Id)} order by threshold`)
  expectEqual('alert log holds one sent row per threshold', alertRows.map((r) => `${r.threshold}:${r.kind}:${r.sent}`).join(','), '100000:milestone:1,1000001:exceeded_1m:1')
  console.log(
    slackPosts
      .map((p) => `  slack> POST ${p.path} channel=${p.channel} authorization=Bearer xoxb-…\n  slack> ${p.text.replaceAll('\n', '\n  slack> ')}`)
      .join('\n'),
  )

  // Slack answers HTTP 200 with ok:false when the bot is not in the channel: the MCP call is unharmed, the claim stays unsent.
  slackAnswer = { ok: false, error: 'not_in_channel' }
  d1Rows(`update agent_call_weekly_usage set call_count = 1099999 where brand_id = ${sql(brand1Id)}`)
  expectEqual('MCP call succeeds while Slack refuses', (await mcpCall(token, 75, 'list_styles', { brandId: brand1Id })).isError, false)
  await until('1.1M attempt', async () => slackPosts.length >= 3 || null, 10_000)
  await until('Slack error logged', async () => serverLog.includes('not_in_channel') || null, 10_000)
  expectEqual('the server log names the Slack error, not the token', serverLog.includes(SLACK_TOKEN), false)
  expectEqual('ok:false leaves the 1.1M claim unsent', d1Rows(`select sent_at from agent_call_weekly_alert where threshold = 1100000`)[0].sent_at, null)
  slackAnswer = { ok: true }

  console.log('\n6c. The 1M limit: the last plan call is admitted, then calls spill into the prepaid balance without a block or an email')
  const periodStart = Number(planRow(brand1Id).current_period_start)
  const mail = new RegExp(`To: ${user.email.replace(/[.+]/g, '\\$&')}\\s+Subject: ${user.name} Studio reached its monthly MCP call limit`)
  const mailsSent = () => serverLog.match(new RegExp(mail.source, 'g'))?.length ?? 0
  d1Rows(`update agent_call_period_usage set call_count = 999999 where brand_id = ${sql(brand1Id)} and period_start_ms = ${periodStart}`)
  const weekBefore = weekCount(brand1Id)
  expectEqual('the call that reaches 1M is admitted from the plan', (await mcpCall(token, 100, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('it leaves the prepaid balance at 4,999', balanceOf(brand1Id), 4999)
  await until('weekly monitor counts the plan call', async () => weekCount(brand1Id) === weekBefore + 1 || null, 10_000)
  const spilled = await mcpCall(token, 101, 'list_styles', { brandId: brand1Id })
  expectEqual('the next call is admitted through the prepaid balance', spilled.isError, false)
  expectEqual('it spends one prepaid call: 4,998', balanceOf(brand1Id), 4998)
  expectEqual('the plan count stays at 1M', periodUsed(brand1Id), 1_000_000)
  await until('weekly monitor counts the spillover call', async () => weekCount(brand1Id) === weekBefore + 2 || null, 10_000)
  await new Promise((r) => setTimeout(r, 1000))
  expectEqual('reaching the limit and spilling over send no email or alert row', `${limitAlerts(brand1Id) || 'none'}:${mailsSent()}`, 'none:0')
  await page.reload()
  await hydrated(page, 'button')
  await page.getByTestId('call-plan-spillover').waitFor()
  expectEqual(
    'notice says calls now use the pay-as-you-go balance',
    (await page.getByTestId('call-plan-spillover').innerText()).replace(/\s+/g, ' '),
    'Monthly calls used up. MCP calls now use your 4,998 pay-as-you-go calls. Add a unit below or buy more calls above.',
  )
  expectEqual('no blocked banner while prepaid calls remain', await page.getByTestId('call-plan-blocked').count(), 0)
  expectEqual('usage shows the full limit', await page.getByTestId('call-plan-usage').innerText(), '1,000,000 / 1,000,000 calls')
  expectEqual('the balance is labeled as backup calls', `${await balanceText(page)} ${await page.getByText('backup calls').count()}`, '4,998 1')
  await shot(page, 'plan-spillover')

  console.log('\n6c2. Prepaid balance spent too: blocked, emailed once, banner offers both ways out')
  d1Rows(`insert into agent_call_ledger (id, brand_id, kind, calls, idempotency_key) values ('drain-plan-${run}', ${sql(brand1Id)}, 'adjustment', -4998, 'adj:drain-plan-${run}')`)
  expectEqual('prepaid balance is 0', balanceOf(brand1Id), 0)
  const limited = await mcpCall(token, 102, 'list_styles', { brandId: brand1Id })
  expectEqual('the next call is refused', limited.isError, true)
  expectEqual('with monthly_limit_reached', limited.structuredContent.error, 'monthly_limit_reached')
  expectEqual('naming used and limit', `${limited.structuredContent.used}/${limited.structuredContent.limit}`, '1000000/1000000')
  expectEqual('and pointing to /billing', limited.structuredContent.billingUrl, `${BASE}/billing?brand=${encodeURIComponent(brand1Id)}`)
  expectEqual(
    'the message offers a monthly unit or a pay-as-you-go pack',
    ['no pay-as-you-go calls left', '+$20/mo per 1M calls', 'pay-as-you-go pack (from $5)'].filter((part) => !String(limited.structuredContent.message).includes(part)).join(', '),
    '',
  )
  expectEqual('prepaid balance stays at 0', balanceOf(brand1Id), 0)
  expectEqual('brand-less list_brands still works when blocked', (await mcpCall(token, 103, 'list_brands', {})).isError, false)
  await until('limit alert claimed and sent', async () => limitAlerts(brand1Id) === '1000000:1' || null, 15_000)
  expectEqual('another blocked call', (await mcpCall(token, 104, 'list_styles', { brandId: brand1Id })).structuredContent.error, 'monthly_limit_reached')
  await new Promise((r) => setTimeout(r, 1000))
  expectEqual('blocked calls do not alert again', limitAlerts(brand1Id), '1000000:1')
  expectEqual('the owner was emailed once about the block', mailsSent(), 1)
  await page.reload()
  await hydrated(page, 'button')
  await page.getByTestId('call-plan-blocked').waitFor()
  expectEqual(
    'banner offers a unit or a pack',
    (await page.getByTestId('call-plan-blocked').innerText()).replace(/\s+/g, ' '),
    `${user.name} Studio used all 1,000,000 monthly MCP calls and has no pay-as-you-go calls left. Add a unit (+$20/mo per 1M) or buy a pack (from $5).`,
  )
  expectEqual('no spillover notice while blocked', await page.getByTestId('call-plan-spillover').count(), 0)
  await shot(page, 'plan-blocked')

  console.log('\n6c3. Buying a pay-as-you-go pack unblocks MCP at once')
  await page.getByRole('button', { name: 'Buy 5,000 external agent calls · $5' }).click()
  await payWithCard(page)
  await page.getByText('5,000 external agent calls added.').waitFor({ timeout: 30_000 })
  expectEqual('pack credited to the prepaid balance', await balanceText(page), '5,000')
  await page.getByTestId('call-plan-spillover').waitFor()
  expectEqual('the blocked banner is gone', await page.getByTestId('call-plan-blocked').count(), 0)
  expectEqual('the very next MCP call is admitted from the pack', (await mcpCall(token, 105, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('the pack pays for it: 4,999', balanceOf(brand1Id), 4999)
  expectEqual('the next MCP call is admitted too', (await mcpCall(token, 106, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('and the pack pays for it: 4,998', balanceOf(brand1Id), 4998)
  expectEqual('the plan count stays at 1M', periodUsed(brand1Id), 1_000_000)
  await new Promise((r) => setTimeout(r, 1000))
  expectEqual('no second email for the same limit', `${limitAlerts(brand1Id)}:${mailsSent()}`, '1000000:1:1')

  console.log('\n6d. Adding a unit: Stripe charges the proration, the plan takes calls first, prepaid calls stay put')
  const subId = String(d1Rows(`select stripe_subscription_id as id from agent_call_subscription where brand_id = ${sql(brand1Id)}`)[0].id)
  await page.getByRole('button', { name: 'More units' }).click()
  await page.getByRole('button', { name: 'Update · $40/mo' }).click()
  await page.getByText('1,000,000 / 2,000,000 calls').waitFor({ timeout: 30_000 })
  await page.getByTestId('call-plan-spillover').waitFor({ state: 'detached' })
  expectEqual('quantity is 2 in D1', planRow(brand1Id).quantity, 2)
  const invoices = (await (await fetch(`https://api.stripe.com/v1/invoices?subscription=${subId}&limit=1`, { headers: { authorization: `Bearer ${stripeKey}` } })).json()) as {
    data: { status: string; amount_paid: number; billing_reason: string }[]
  }
  expectEqual('Stripe invoiced the proration and the saved card paid it', `${invoices.data[0].billing_reason}:${invoices.data[0].status}:${invoices.data[0].amount_paid > 0}`, 'subscription_update:paid:true')
  expectEqual('the very next MCP call is admitted', (await mcpCall(token, 107, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('it counts against the expanded plan past 1M', periodUsed(brand1Id), 1_000_001)
  expectEqual('prepaid calls are untouched: 4,998', balanceOf(brand1Id), 4998)
  await page.reload()
  await hydrated(page, 'button')
  expectEqual('/billing shows the plan with room again and the same backup calls', `${await page.getByTestId('call-plan-usage').innerText()}, ${await balanceText(page)}`, '1,000,001 / 2,000,000 calls, 4,998')
  await shot(page, 'plan-upgraded')

  d1Rows(`update agent_call_period_usage set call_count = 1999999 where brand_id = ${sql(brand1Id)} and period_start_ms = ${periodStart}`)
  expectEqual('the call that reaches 2M is admitted from the plan', (await mcpCall(token, 108, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('the next call spills into the prepaid balance', (await mcpCall(token, 109, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('it spends one prepaid call: 4,997', balanceOf(brand1Id), 4997)
  d1Rows(`insert into agent_call_ledger (id, brand_id, kind, calls, idempotency_key) values ('drain-2m-${run}', ${sql(brand1Id)}, 'adjustment', -4997, 'adj:drain-2m-${run}')`)
  expectEqual('with both spent, the call is refused again', (await mcpCall(token, 110, 'list_styles', { brandId: brand1Id })).structuredContent.error, 'monthly_limit_reached')
  await until('2M alert claimed and sent', async () => limitAlerts(brand1Id) === '1000000:1,2000000:1' || null, 15_000)
  d1Rows(`insert into agent_call_ledger (id, brand_id, kind, calls, idempotency_key) values ('restore-${run}', ${sql(brand1Id)}, 'adjustment', 4997, 'adj:restore-${run}')`)

  await page.reload()
  await hydrated(page, 'button')
  await page.getByRole('button', { name: 'Fewer units' }).click()
  await page.getByRole('button', { name: 'Update · $20/mo' }).click()
  await page.getByText("You've used 2,000,000 calls this month, so the minimum is 2 units.").waitFor()
  expectEqual('a decrease below usage changes nothing', planRow(brand1Id).quantity, 2)
  await shot(page, 'plan-below-usage')

  console.log('\n6e. Renewal: a new Stripe billing period starts a fresh count')
  const renew = await fetch(`https://api.stripe.com/v1/subscriptions/${subId}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${stripeKey}`, 'content-type': 'application/x-www-form-urlencoded' },
    // This account's API version takes billing_cycle_anchor as an object.
    body: new URLSearchParams({ 'billing_cycle_anchor[type]': 'now', proration_behavior: 'none' }),
  })
  expectEqual('Stripe sandbox resets the billing cycle', renew.ok, true)
  await until('webhook moves the period start', async () => Number(planRow(brand1Id).current_period_start) > periodStart || null, 30_000)
  const newStart = Number(planRow(brand1Id).current_period_start)
  expectEqual('the first call of the new period is admitted', (await mcpCall(token, 106, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('the new period counts from 1', periodUsed(brand1Id, newStart), 1)
  expectEqual('the old period keeps its 2M history', periodUsed(brand1Id, periodStart), 2_000_000)
  await page.reload()
  await hydrated(page, 'button')
  expectEqual('/billing shows the new period', await page.getByTestId('call-plan-usage').innerText(), '1 / 2,000,000 calls')

  console.log('\n6f. Cancel at period end, resume, and the Stripe portal')
  await page.getByRole('button', { name: 'Cancel plan' }).click()
  await page.getByTestId('call-plan-status').getByText(/^Cancels /).waitFor()
  await page.getByText('Prepaid calls take over after that').waitFor()
  await shot(page, 'plan-canceling')
  expectEqual('still subscribed while canceling: call succeeds', (await mcpCall(token, 80, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('balance untouched while canceling', balanceOf(brand1Id), 4997)
  await page.getByRole('button', { name: 'Keep plan' }).click()
  await page.getByTestId('call-plan-status').getByText('Active').waitFor()
  await page.getByRole('button', { name: 'Manage subscription' }).click()
  await page.waitForURL(/billing\.stripe\.com/, { timeout: 30_000 })
  await page.getByText(/MCP calls · 1M per month/).first().waitFor({ timeout: 30_000 })
  await shot(page, 'stripe-portal')
  await page.goto(`${BASE}/billing?brand=${encodeURIComponent(brand1Id)}`)
  await hydrated(page, 'button')

  console.log('\n6g. Plan ends in Stripe: prepaid balance is spent again')
  const del = await fetch(`https://api.stripe.com/v1/subscriptions/${subId}`, { method: 'DELETE', headers: { authorization: `Bearer ${stripeKey}` } })
  expectEqual('Stripe sandbox cancels the subscription', del.ok, true)
  await until('subscription.deleted webhook', async () => subStatus(brand1Id) === 'canceled' || null, 30_000)
  expectEqual('MCP call after the plan ends succeeds', (await mcpCall(token, 90, 'create_carousel', { brandId: brand1Id, title: 'After Plan' })).isError, false)
  expectEqual('prepaid balance spent again: 4,996', balanceOf(brand1Id), 4996)
  await page.reload()
  await hydrated(page, 'button')
  await page.getByRole('button', { name: 'Subscribe · $20/mo' }).waitFor()
  expectEqual('/billing shows 4,996 calls left', await balanceText(page), '4,996')
  await shot(page, 'plan-ended')
}

let errorsFrom = 0
function expectNoErrors(name: string) {
  const errors = serverLog.slice(errorsFrom).split('\n').filter((line) => /\b(Error|TypeError|Uncaught)\b/.test(line))
  errorsFrom = serverLog.length
  expectEqual(name, errors.join('\n'), '')
}

async function main() {
  await startServer(true)
  console.log(`dev server up on ${BASE} with billing on`)
  gate = await startWebhookGate()
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  let storageState: Awaited<ReturnType<import('playwright-core').BrowserContext['storageState']>> | undefined
  let journeyResult: { token: string; brand1Id: string; brand2Id: string }
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, recordVideo: { dir: join(MEDIA, 'video'), size: { width: 1280, height: 900 } } })
    const page = await context.newPage()
    try {
      journeyResult = await journey(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(`${BASE}/billing`)
      await hydrated(page, 'button')
      await shot(page, 'phone-billing')
    } finally {
      storageState = await context.storageState()
      const video = page.video()
      await context.close()
      if (video) renameSync(await video.path(), join(MEDIA, 'billing.webm'))
    }

    expectNoErrors('the dev server logged no errors with billing on')
    console.log('\n7b. No SLACK_ALERTS_CHANNEL_ID secret: counted, never posted')
    await stopServer()
    writeDevVars(false)
    await startServer(true)
    const postsBefore = slackPosts.length
    const { token, brand1Id } = journeyResult
    d1Rows(`update agent_call_weekly_usage set call_count = 1199999 where brand_id = ${sql(brand1Id)}`)
    expectEqual('MCP call succeeds without an alerts channel', (await mcpCall(token, 95, 'list_styles', { brandId: brand1Id })).isError, false)
    await until('weekly count reaches 1.2M', async () => weekCount(brand1Id) === 1200000 || null, 10_000)
    await new Promise((r) => setTimeout(r, 1000))
    expectEqual('no Slack post without the channel secret', slackPosts.length, postsBefore)
    expectEqual('no 1.2M alert claimed', d1Rows(`select count(*) as n from agent_call_weekly_alert where threshold = 1200000`)[0].n, 0)
    expectNoErrors('the dev server logged no errors without the channel')

    console.log('\n8. Billing off (self-hosted)')
    await stopServer()
    await startServer(false)
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState })
    const page2 = await ctx2.newPage()
    await page2.goto(`${BASE}/calendar`)
    await page2.getByRole('navigation', { name: 'App' }).getByRole('link', { name: 'Posts' }).waitFor()
    expectEqual('no Billing in the sidebar when billing off', await navBilling(page2).count(), 0)
    const response = await page2.goto(`${BASE}/billing`)
    expectEqual('/billing is 404 when billing off', response?.status(), 404)
    const selfHostedMcp = await mcpCall(journeyResult.token, 7, 'create_carousel', { brandId: journeyResult.brand2Id, title: 'Self Hosted Free' })
    expectEqual('MCP succeeds unmetered on Brand 2 when billing off', selfHostedMcp.isError, false)
    await new Promise((r) => setTimeout(r, 500))
    expectEqual('self-hosted MCP call writes no weekly count', weekCount(journeyResult.brand2Id), 0)
    await shot(page2, 'billing-off')
    await ctx2.close()
  } finally {
    await browser.close()
    gate.close()
  }
  expectNoErrors('the dev server logged no errors with billing off')
  console.log(`\nverify-billing passed: ${checksPassed()} checks. Media in ${MEDIA}`)
}

try {
  await main()
} catch (error) {
  console.error('\nFAILED:', error instanceof Error ? error.message : error)
  console.error('\nLast server output:\n', serverLog.slice(-3000))
  process.exitCode = 1
} finally {
  await stopServer()
  writeFileSync('.dev.vars', origDevVars, { mode: 0o600 })
  slack.close()
  rmSync(stateDir, { recursive: true, force: true })
}
