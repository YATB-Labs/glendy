// Drives external agent (MCP) call billing in headless Chrome + real JSON-RPC MCP against the Glendy Stripe sandbox on a
// fresh local state with BILLING_ENABLED=true:
// 1. Free tier: a new user's /billing shows 0 / 100 free MCP calls this week. list_brands and unowned targets are
//    unmetered; a brand call that fails inside the tool does not count; the 100th brand call is admitted, the 101st is refused
//    with weekly_free_limit_reached (100 / 100, the Monday 00:00 UTC reset, a /billing link). A second brand of the same user shares the exhausted allowance. /billing and /mcp
//    show the block. Moving the count into last week's row (a new UTC week) admits calls again from 0.
// 2. Monthly plan ($20/month per 100,000 MCP calls, the sandbox price STRIPE_CALL_PLAN_PRICE_ID from .dev.vars): subscribe Brand 1
//    through Stripe Checkout, which offers the quantity, at quantity 1 with card 4242. Every later change is made in the real
//    Stripe Customer Portal. With the free allowance spent, subscribed calls are admitted from the plan and never touch the
//    free count. /mcp says the plan brands keep working while Brand 2 has no plan, and shows no free-limit banner once every
//    brand has one.
//    100k and >1M weekly Slack alerts land once each on a local mock of Slack's chat.postMessage; a Slack ok:false leaves
//    the MCP call unharmed. The call that reaches 100,000 is admitted; the next is refused with monthly_limit_reached, the
//    owner is emailed once, and /billing shows the blocked banner. "Add calls" raises the quantity to 2 in the portal, which
//    charges Stripe's proration and unblocks at once; reaching 200,000 blocks and emails again. A decrease in the portal is
//    scheduled at period end, so the plan keeps 2 units. A Stripe billing-cycle reset starts a fresh period count. Cancel
//    and renew in the portal, then canceling in Stripe puts Brand 1 back on the (spent) free allowance.
// 3. No SLACK_ALERTS_CHANNEL_ID secret: calls are counted, nothing is posted.
// 4. Billing off (self-hosted): no Billing sidebar item, /billing returns 404, MCP calls succeed unmetered past the free limit.
// 2i. The billing funnel (docs/billing-funnel.md) on a local PostHog receiver: each step above sends its event once, a
//    second delivery of every webhook adds none, and nothing arrives with billing off.
// Usage: npm run verify:billing
//
// Promotion codes (npm run verify:billing-promo, its own state): a sandbox 100%-off code redeemed in the monthly plan's
// Checkout, which then asks for no card. The plan turns on, takes a unit and renews at $0. The coupon and customer are
// deleted at the end. Run it after verify:billing, not alongside: both rewrite .dev.vars and hear every event of the one
// sandbox account.
//
// Wallet (npm run verify:billing-wallet, its own state): a top-up below $5 is refused; a $5 top-up is paid in the sandbox's
// Checkout and credited by its webhook, once; the MCP generate_image tool saves images from the fake AI server to Uploads
// at what the gateway's log says they cost; a failed image is refunded; 12 requests at once never overdraw the wallet, and the next is refused; an
// expired Checkout credits nothing. The customer is deleted at the end.
//
// Real images (npm run verify:billing-wallet-real, its own state): the same top-up, then one image from each model through
// the real AI Gateway, which spends about $0.15 of Unified Billing credits, and a blocked prompt, which is refunded. Needs
// CLOUDFLARE_ACCOUNT_ID, a Wrangler login and AI_GATEWAY_TOKEN. The uploads it makes are deleted at the end, with their
// search vectors, which are in the deployed index.
//
// The auto-reply add-on (npm run verify:billing-addon, its own state): needs STRIPE_AUTO_REPLY_ADDON_PRICE_ID too. With the
// monthly plan alone the rule editor keeps the watermark on and offers the add-on. Bought there, it goes on the same
// subscription as a second item, a calls unit is added beside it, a declined card changes nothing, and a removal made in
// Stripe or on /billing, or a canceled subscription, locks the watermark again. Then the same pages with the auto-reply flag
// off (nothing about it shows) and with billing off (the watermark is free to turn off).
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { chromium, type Browser, type FrameLocator, type Page } from 'playwright-core'
import { FREE_WEEKLY_MCP_LIMIT, mcpWeekWindow, WEEK_MS } from '../src/lib/billing.ts'
import { FAKE_AI_PORT, startFakeAi, type FakeAiRequest } from './fake-ai.ts'
import { checksPassed, codeSentTo, d1Rows, expectEqual, hydrated, ok, pickOption, finishWelcomeStory, sleep, submitWhenTurnstileReady, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const SPENT = `${FREE_WEEKLY_MCP_LIMIT} / ${FREE_WEEKLY_MCP_LIMIT}`
const origDevVars = readFileSync('.dev.vars', 'utf8')
const parsedDevVars = parseEnv(origDevVars) as Record<string, string | undefined>
const stripeKey = parsedDevVars.STRIPE_SECRET_KEY ?? ''
const webhookSecret = parsedDevVars.STRIPE_WEBHOOK_SECRET ?? ''
if (!/^(sk|rk)_test_/.test(stripeKey) || !webhookSecret) {
  throw new Error('Put the Glendy Stripe sandbox keys in .dev.vars (npm run env:pull): a test key and a webhook secret')
}

const priceId = parsedDevVars.STRIPE_CALL_PLAN_PRICE_ID?.trim() ?? ''
if (!priceId) throw new Error('Put the sandbox call plan Price ID (STRIPE_CALL_PLAN_PRICE_ID) in .dev.vars: a $20 USD monthly price')
// The configured price must be the call plan's: active, test mode, USD, 2000 cents, billed every month.
const priceRes = await fetch(`https://api.stripe.com/v1/prices/${encodeURIComponent(priceId)}?expand[]=product`, {
  headers: { authorization: `Bearer ${stripeKey}` },
})
const price = (await priceRes.json()) as {
  active?: boolean
  livemode?: boolean
  currency?: string
  unit_amount?: number
  recurring?: { interval?: string; interval_count?: number } | null
  product?: { name?: string }
  error?: { message?: string }
}
if (
  !priceRes.ok ||
  !price.active ||
  price.livemode !== false ||
  price.currency !== 'usd' ||
  price.unit_amount !== 2000 ||
  price.recurring?.interval !== 'month' ||
  price.recurring.interval_count !== 1 ||
  !price.product?.name
) {
  throw new Error(`STRIPE_CALL_PLAN_PRICE_ID must be an active sandbox price of $20 USD per month, once a month: ${price.error?.message ?? JSON.stringify(price)}`)
}
const productName = price.product.name

const rawAuthUrl = parsedDevVars.BETTER_AUTH_URL?.trim() || 'http://localhost:3145'
const needsLocalOverride = !rawAuthUrl.startsWith('http://localhost:') && !rawAuthUrl.startsWith('http://127.0.0.1:')
const BASE = needsLocalOverride ? `http://localhost:${process.env.VERIFY_PORT ?? '3145'}` : new URL(rawAuthUrl).origin
const PORT = new URL(BASE).port || '80'
// The internal Slack bot posts to a local mock of Slack's Web API, never to Slack.
const SLACK_TOKEN = `xoxb-verify-${randomBytes(8).toString('hex')}`
const SLACK_CHANNEL = 'C0000000000'
type SlackPost = { path: string; authorization: string; contentType: string; channel: string; text: string; blocks: unknown[] }
const slackPosts: SlackPost[] = []
// Kept apart from the weekly usage alerts, which are counted.
const freeLimitPosts: SlackPost[] = []
let slackAnswer: Record<string, unknown> = { ok: true }
const slack = createServer((req, res) => {
  let body = ''
  req.on('data', (d: Buffer) => (body += d.toString()))
  req.on('end', () => {
    const sent = JSON.parse(body) as { channel: string; text: string; blocks: unknown[] }
    ;(sent.text.includes('Free weekly MCP limit reached') ? freeLimitPosts : slackPosts).push({ path: req.url ?? '', authorization: req.headers.authorization ?? '', contentType: req.headers['content-type'] ?? '', ...sent })
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(slackAnswer.ok ? { ok: true, channel: sent.channel, ts: `${Date.now() / 1000}` } : slackAnswer))
  })
})
await new Promise<void>((r) => slack.listen(0, r))
const SLACK_API = `http://localhost:${(slack.address() as AddressInfo).port}/api`

// The billing funnel's PostHog events land on a local receiver, never in a real project.
type PostHogEvent = { event: string; distinct_id: string; properties: Record<string, unknown> }
const BILLING_EVENT = /^(auto_reply_addon_|checkout_|subscription_|billing_portal_|free_weekly_limit_)/
const billingEvents: PostHogEvent[] = []
const posthog = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    try {
      const sent = JSON.parse((body[0] === 0x1f ? gunzipSync(body) : body).toString()) as { batch?: PostHogEvent[] }
      billingEvents.push(...(sent.batch ?? []).filter((e) => BILLING_EVENT.test(e.event)))
    } catch {
      // posthog-js also asks for flags and scripts; only the Worker sends billing events.
    }
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }).end('{"results":{}}')
  })
})
await new Promise<void>((r) => posthog.listen(0, '127.0.0.1', r))
const eventNames = () => billingEvents.map((e) => (e.event === 'checkout_canceled' ? `${e.event}:${e.properties.reason}` : e.event))
const withoutSlack = origDevVars.replace(/^(SLACK_BOT_TOKEN|SLACK_ALERTS_CHANNEL_ID|SLACK_BILLING_ALERTS_CHANNEL_ID|SLACK_API_BASE_URL)=.*\n?/gm, '')
// SLACK_ALERTS_CHANNEL_ID is an optional secret: vite.config.ts passes it from .dev.vars, and a missing one sends nothing.
function writeDevVars(channel: boolean, autoReplies = false) {
  const local = needsLocalOverride ? withoutSlack.replace(/^BETTER_AUTH_URL=.*$/m, `BETTER_AUTH_URL=${BASE}`) : withoutSlack
  const base = `${local.replace(/^COMMENT_AUTO_REPLY_ENABLED=.*\n?/m, '')}\nCOMMENT_AUTO_REPLY_ENABLED=${autoReplies}`
  const slackLines = [`SLACK_BOT_TOKEN=${SLACK_TOKEN}`, ...(channel ? [`SLACK_ALERTS_CHANNEL_ID=${SLACK_CHANNEL}`] : []), `SLACK_API_BASE_URL=${SLACK_API}`]
  writeFileSync('.dev.vars', `${base}\n${slackLines.join('\n')}\n`, { mode: 0o600 })
}
// `promo`, `addon`, `wallet` and `wallet-real` each run only their own journey, on its own state.
const MODE = process.argv[2]
if (MODE === 'addon' && !parsedDevVars.STRIPE_AUTO_REPLY_ADDON_PRICE_ID?.trim()) {
  throw new Error('Put the sandbox add-on Price ID (STRIPE_AUTO_REPLY_ADDON_PRICE_ID) in .dev.vars: a $20 USD monthly price')
}
writeDevVars(true, MODE === 'addon')
const WALLET_REAL = MODE === 'wallet-real'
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
    GLENDY_LOCAL_BINDINGS: WALLET_REAL ? undefined : '1',
    VERIFY_STATE: stateDir,
    BILLING_ENABLED: billing ? 'true' : 'false',
    VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_local_receiver_only',
    VITE_PUBLIC_POSTHOG_HOST: `http://127.0.0.1:${(posthog.address() as AddressInfo).port}`,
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
  // A full-page shot of a scrolled page draws the sticky header over its content.
  await page.evaluate(() => scrollTo(0, 0))
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.screenshot({ path: join(MEDIA, `${String(++shotCount).padStart(2, '0')}-${name}.png`), fullPage: true })
}

const sql = (value: string) => `'${value.replaceAll("'", "''")}'`
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const userId = () => String(d1Rows(`select id from user where email = ${sql(user.email)}`)[0].id)
const navBilling = (page: Page) => page.getByRole('navigation', { name: 'App' }).getByRole('link', { name: /^Billing/ })

const mcpPost = (token: string, id: number, method: string, params: object = {}) =>
  fetch(`${BASE}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  })

async function mcpCall(token: string, id: number, name: string, args: Record<string, unknown>) {
  const post = () => mcpPost(token, id, 'tools/call', { name, arguments: args })
  let res = await post()
  // MCP_LIMITER allows 120 calls a minute per grant; the free-tier walk makes more, so back off like a client would.
  for (let wait = 0; res.status === 429 && wait < 70; wait += 5) {
    await new Promise((r) => setTimeout(r, 5000))
    res = await post()
  }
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
  await finishWelcomeStory(page, BASE)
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
  const delivered: string[] = []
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
      delivered.push(body)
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
    'customer.subscription.created',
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
    /** Delivers every webhook of the run a second time, as Stripe may. */
    redeliver: async () => {
      for (const body of [...delivered]) await deliver(body)
      return delivered.length
    },
    close: () => {
      listen.kill()
      srv.close()
    },
  }
}
let gate: Awaited<ReturnType<typeof startWebhookGate>>

// Stripe's page resizes the form's iframe late, so a click can miss the button: click again while it still waits for one.
async function submitCheckout(page: Page, form: FrameLocator) {
  const submit = form.getByTestId('payment-form-submit-button')
  const returned = (timeout: number) => page.waitForURL(`${BASE}/billing?*`, { timeout })
  for (let i = 0; i < 2; i++) {
    await submit.click()
    if (await returned(15_000).then(() => true, () => false)) return
    if (!(await submit.isEnabled({ timeout: 1_000 }).catch(() => false))) break
  }
  await returned(60_000)
}

/** Pays the open Checkout with card 4242, by default after a card that Stripe declines. */
async function payWithCard(page: Page, { declineFirst = true } = {}) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 })
  const form = page.frameLocator('iframe[title="Secure embedded form frame"]')
  await form.getByText('Card', { exact: true }).first().click()
  await form.locator('#payment-numberInput').fill(declineFirst ? '4000000000000002' : '4242424242424242')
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
  if ((await link.count()) && (await link.isChecked())) {
    await link.uncheck()
    // Link's phone field collapses after the uncheck; a click during that layout shift misses the button.
    await form.locator('input[type=tel]').first().waitFor({ state: 'hidden' })
  }
  if (!declineFirst) return submitCheckout(page, form)
  await form.getByTestId('payment-form-submit-button').click()
  await form.getByText(/declined/i).first().waitFor({ timeout: 30_000 })
  ok('Checkout declines the first card and stays open')
  await form.locator('#payment-numberInput').fill('4242424242424242')
  await submitCheckout(page, form)
}

async function cancelCheckout(page: Page) {
  await page.getByTestId('business-link').click()
  await page.waitForURL(`${BASE}/billing?*`, { timeout: 30_000 })
}

async function stripeGet<T>(path: string) {
  const res = await fetch(`https://api.stripe.com${path}`, { headers: { authorization: `Bearer ${stripeKey}` } })
  if (!res.ok) throw new Error(`Stripe GET ${path} answered ${res.status}`)
  return (await res.json()) as T
}

async function stripeWrite<T>(method: 'POST' | 'DELETE', path: string, params: Record<string, string> = {}) {
  const res = await fetch(`https://api.stripe.com${path}`, { method, headers: { authorization: `Bearer ${stripeKey}` }, body: new URLSearchParams(params) })
  if (!res.ok) throw new Error(`Stripe ${method} ${path} answered ${res.status}: ${await res.text()}`)
  return (await res.json()) as T
}

/** Redeems a 100%-off code on the open Checkout, which then asks for no card, and completes it. */
async function redeemFree(page: Page, code: string, name: string) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 })
  const form = page.frameLocator('iframe[title="Secure embedded form frame"]')
  const cardOption = form.getByText('Card', { exact: true }).first()
  await cardOption.waitFor()
  const box = page.locator('#promotionCode')
  const apply = page.getByTestId('promotion-code-apply-button')
  await box.fill('NOTACODE')
  await shot(page, `${name}-promo-box`)
  await apply.click()
  await page.getByText(/code is invalid/i).waitFor()
  await sleep(500) // Stripe fades the message in
  await shot(page, `${name}-promo-invalid`)
  await box.fill(code)
  await apply.click()
  await page.getByText('100% off').first().waitFor()
  await cardOption.waitFor({ state: 'hidden' })
  ok(`${name}: Checkout takes the code and stops asking for a card`)
  await shot(page, `${name}-promo-applied`)
  await submitCheckout(page, form)
}

// The Customer Portal's controls are links styled as buttons, so match either role.
const portalButton = (page: Page, name: RegExp) => page.getByRole('button', { name }).or(page.getByRole('link', { name })).first()

async function openPortalPlan(page: Page) {
  await page.getByRole('button', { name: 'Manage subscription' }).click()
  await page.waitForURL(/billing\.stripe\.com/, { timeout: 30_000 })
  await page.locator('a[data-testid^="overview-active-plan-sub_"]').click()
  await page.getByTestId('update-subscription-button').waitFor()
}

async function changeUnits(page: Page, step: 'increment' | 'decrement', confirm: RegExp) {
  await page.getByText('Adjust plan').click()
  await page.getByTestId(`quantity-input-${step}-button`).click()
  await portalButton(page, confirm).click()
}

async function backFromPortal(page: Page) {
  await page.getByTestId('return-url-link').click()
  await page.waitForURL(`${BASE}/billing?*portal=returned*`, { timeout: 30_000 })
  await hydrated(page, 'button')
}

const weekStartMs = () => mcpWeekWindow().startMs
const freeUsed = () =>
  Number(d1Rows(`select call_count as n from agent_call_free_weekly_usage where user_id = ${sql(userId())} and week_start_ms = ${weekStartMs()}`)[0]?.n ?? 0)
const weekCount = (brandId: string) => Number(d1Rows(`select coalesce(sum(call_count), 0) as n from agent_call_weekly_usage where brand_id = ${sql(brandId)}`)[0].n)
const subStatus = (brandId: string) => d1Rows(`select status from agent_call_subscription where brand_id = ${sql(brandId)}`)[0]?.status
const copyPlanRow = (fromBrandId: string, toBrandId: string) => {
  const id = `sub_verify_copy_${toBrandId}`
  d1Rows(
    `insert into agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, quantity, current_period_start, current_period_end, stripe_synced_at) select ${sql(id)}, ${sql(toBrandId)}, user_id, stripe_customer_id, status, quantity, current_period_start, current_period_end, stripe_synced_at from agent_call_subscription where brand_id = ${sql(fromBrandId)}`,
  )
  return () => d1Rows(`delete from agent_call_subscription where stripe_subscription_id = ${sql(id)}`)
}
const planRow = (brandId: string) => d1Rows(`select quantity, current_period_start from agent_call_subscription where brand_id = ${sql(brandId)}`)[0]
const periodUsed = (brandId: string, periodStartMs?: number) =>
  Number(
    d1Rows(
      `select call_count as n from agent_call_period_usage where brand_id = ${sql(brandId)} ${periodStartMs === undefined ? '' : `and period_start_ms = ${periodStartMs}`} order by period_start_ms desc limit 1`,
    )[0]?.n ?? 0,
  )
const limitAlerts = (brandId: string) =>
  d1Rows(`select limit_calls, sent_at is not null as sent from agent_call_limit_alert where brand_id = ${sql(brandId)} order by limit_calls`)
    .map((r) => `${r.limit_calls}:${r.sent}`)
    .join(',')
const text = async (page: Page, testId: string) => (await page.getByTestId(testId).innerText()).replace(/\s+/g, ' ').trim()

async function journey(page: Page) {
  await signUp(page)
  const brand1Id = String(d1Rows(`select id from brand where owner_user_id = ${sql(userId())}`)[0].id)
  const token = seedMcpToken()
  const billingUrl1 = `${BASE}/billing?brand=${encodeURIComponent(brand1Id)}`
  const { resetsAt } = mcpWeekWindow()

  console.log(`\n1. Free tier: 0 / ${FREE_WEEKLY_MCP_LIMIT} free MCP calls this week`)
  await page.goto(`${BASE}/calendar`)
  expectEqual('sidebar shows Billing with no badge', (await navBilling(page).innerText()).trim(), 'Billing')
  await navBilling(page).click()
  await page.waitForURL(`${BASE}/billing`)
  await page.getByRole('heading', { name: 'Billing', level: 1 }).waitFor()
  await hydrated(page, 'button')
  expectEqual('free card shows no calls used', await text(page, 'free-tier-usage'), `0 / ${FREE_WEEKLY_MCP_LIMIT} free MCP calls this week`)
  expectEqual('free card names the Monday 00:00 UTC reset', /^Resets Mon, \w{3} \d{1,2} · 00:00 UTC$/.test(await text(page, 'free-tier-reset')), true)
  expectEqual('no pay-as-you-go calls on /billing', await page.getByText(/pay[- ]as[- ]you[- ]go|backup calls|prepaid/i).count(), 0)
  await page.getByRole('button', { name: 'Subscribe · $20/mo per 100,000 calls' }).waitFor()

  console.log('\n1b. Real MCP calls: list_brands and unowned targets are free, brand calls count')
  expectEqual('list_brands succeeds', (await mcpCall(token, 1, 'list_brands', {})).isError, false)
  const notOwned = await mcpCall(token, 2, 'get_carousel', { carouselId: 'does_not_exist' })
  expectEqual('unowned target answers not_found', notOwned.structuredContent.error, 'not_found')
  expectEqual('neither counts against the free allowance', freeUsed(), 0)
  const created = await mcpCall(token, 3, 'create_carousel', { brandId: brand1Id, title: 'Free Carousel' })
  expectEqual('create_carousel succeeds on Brand 1', created.isError, false)
  expectEqual('it counts 1 free call', freeUsed(), 1)
  const failedRun = await mcpCall(token, 4, 'get_frame', { carouselId: (created.structuredContent.carousel as { id: string }).id, slide: 99 })
  expectEqual('get_frame of a missing slide fails inside the tool', `${failedRun.isError}:${failedRun.structuredContent.error !== 'invalid_input'}`, 'true:true')
  expectEqual('the failed run does not count a free call', freeUsed(), 1)
  for (let i = 0; i < 99; i++) {
    const res = await mcpCall(token, 100 + i, 'list_styles', { brandId: brand1Id })
    if (res.isError) throw new Error(`free call ${i + 2} refused: ${JSON.stringify(res.structuredContent)}`)
  }
  ok('free calls 2 to 100 admitted')
  // MCP_LIMITER allows 120 calls a minute, so jump to the last free call instead of making every one.
  d1Rows(`update agent_call_free_weekly_usage set call_count = ${FREE_WEEKLY_MCP_LIMIT - 1} where user_id = ${sql(userId())} and week_start_ms = ${weekStartMs()}`)
  expectEqual('the last free call is admitted', (await mcpCall(token, 299, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('every free call counted', freeUsed(), FREE_WEEKLY_MCP_LIMIT)
  await page.reload()
  await hydrated(page, 'button')
  expectEqual('/billing shows every free call used', await text(page, 'free-tier-usage'), `${SPENT} free MCP calls this week`)

  console.log('\n1c. The next call is refused with the reset time and an upgrade link')
  const blocked = await mcpCall(token, 300, 'list_styles', { brandId: brand1Id })
  expectEqual('next call isError', blocked.isError, true)
  expectEqual('with weekly_free_limit_reached', blocked.structuredContent.error, 'weekly_free_limit_reached')
  expectEqual('naming used and limit', `${blocked.structuredContent.used}/${blocked.structuredContent.limit}`, `${FREE_WEEKLY_MCP_LIMIT}/${FREE_WEEKLY_MCP_LIMIT}`)
  expectEqual('naming the Monday 00:00 UTC reset', blocked.structuredContent.resetsAt, resetsAt)
  expectEqual('pointing to /billing', blocked.structuredContent.billingUrl, billingUrl1)
  const message = String(blocked.structuredContent.message)
  expectEqual(
    'the message says how many are used, when it resets, and how to subscribe',
    [SPENT, 'Monday 00:00 UTC', resetsAt, `${BASE}/billing/upgrade?brand=${encodeURIComponent(brand1Id)}`, '$20/mo'].filter((part) => !message.includes(part)).join(', '),
    '',
  )
  expectEqual('the refused call is not counted', freeUsed(), FREE_WEEKLY_MCP_LIMIT)
  await until('the free limit Slack alert', async () => freeLimitPosts.length || null, 10_000)
  expectEqual('Slack hears once that the user reached the free limit', freeLimitPosts.filter((p) => p.text.includes(userId())).length, 1)
  expectEqual('list_brands still works when blocked', (await mcpCall(token, 301, 'list_brands', {})).isError, false)

  const brand2Id = `b2-${run}`
  d1Rows(`insert into brand (id, owner_user_id, name, created_at, updated_at) values (${sql(brand2Id)}, ${sql(userId())}, 'Second Studio', ${Date.now() + 5000}, ${Date.now() + 5000})`)
  const b2 = await mcpCall(token, 302, 'create_carousel', { brandId: brand2Id, title: 'Second Brand' })
  expectEqual("a second brand shares the user's spent allowance", b2.structuredContent.error, 'weekly_free_limit_reached')

  await page.goto(billingUrl1)
  await hydrated(page, 'button')
  await page.getByTestId('free-tier-blocked').waitFor()
  expectEqual(
    'blocked banner on /billing',
    await text(page, 'free-tier-blocked'),
    `All ${FREE_WEEKLY_MCP_LIMIT} free MCP calls used this week. Subscribe below for 100,000 calls/mo, or wait for Monday's reset.`,
  )
  await shot(page, 'free-blocked')
  await page.goto(`${BASE}/mcp`)
  await page.getByTestId('mcp-quota-exhausted-banner').waitFor()
  expectEqual('/mcp pill shows every free call used', (await text(page, 'mcp-usage-pill')).startsWith(SPENT), true)
  await shot(page, 'mcp-free-blocked')

  console.log('\n1d. A new UTC week starts at 0')
  d1Rows(`update agent_call_free_weekly_usage set week_start_ms = week_start_ms - ${WEEK_MS} where user_id = ${sql(userId())}`)
  expectEqual('the first call of the new week is admitted', (await mcpCall(token, 303, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('the new week counts from 1', freeUsed(), 1)
  expectEqual(
    "last week's row keeps its count",
    Number(d1Rows(`select call_count as n from agent_call_free_weekly_usage where user_id = ${sql(userId())} and week_start_ms = ${weekStartMs() - WEEK_MS}`)[0].n),
    FREE_WEEKLY_MCP_LIMIT,
  )
  await page.goto(billingUrl1)
  await hydrated(page, 'button')
  expectEqual('/billing shows 1 call used', await text(page, 'free-tier-usage'), `1 / ${FREE_WEEKLY_MCP_LIMIT} free MCP calls this week`)
  await shot(page, 'free-usage')

  await planJourney(page, token, brand1Id, brand2Id)
  return { token, brand1Id, brand2Id }
}

async function planJourney(page: Page, token: string, brand1Id: string, brand2Id: string) {
  console.log('\n2. Monthly plan: $20/month per 100,000 calls with card 4242')
  const billingUrl1 = `${BASE}/billing?brand=${encodeURIComponent(brand1Id)}`
  expectEqual('weekly monitor counted the successful free calls on Brand 1', weekCount(brand1Id), 102)
  d1Rows(`update agent_call_free_weekly_usage set call_count = ${FREE_WEEKLY_MCP_LIMIT} where user_id = ${sql(userId())} and week_start_ms = ${weekStartMs()}`)
  await page.goto(billingUrl1)
  await hydrated(page, 'button')
  await page.getByText('$20/mo per 100,000 MCP calls').waitFor()
  await shot(page, 'plan-subscribe')
  await page.getByRole('button', { name: 'Subscribe · $20/mo per 100,000 calls' }).click()
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 })
  await page.getByTestId('line-item-adjustable-qty').waitFor()
  expectEqual('Stripe Checkout offers the quantity, starting at 1', await text(page, 'line-item-adjustable-qty'), 'Qty 1')
  await shot(page, 'stripe-checkout')
  await cancelCheckout(page)
  await page.getByText('No charge. The monthly plan is still available below.').waitFor()
  expectEqual('a canceled Checkout subscribes nothing', subStatus(brand1Id), undefined)
  await page.reload()
  await hydrated(page, 'button')
  // A second Checkout, left open without its cancel link. Both sessions then expire, as Stripe does after 24 hours.
  await page.getByRole('button', { name: 'Subscribe · $20/mo per 100,000 calls' }).click()
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 })
  const { id: customer } = d1Rows('select stripe_customer_id as id from brand_billing_customer')[0]
  const open = await stripeGet<{ data: { id: string }[] }>(`/v1/checkout/sessions?customer=${customer}&status=open`)
  expectEqual('two Checkouts are open in Stripe', open.data.length, 2)
  for (const { id } of open.data) await stripeWrite('POST', `/v1/checkout/sessions/${id}/expire`)
  await page.goto(billingUrl1)
  await hydrated(page, 'button')
  await page.getByRole('button', { name: 'Subscribe · $20/mo per 100,000 calls' }).click()
  await payWithCard(page)
  await page.getByText(/The monthly plan is on for|Turning on the monthly plan/).first().waitFor()
  await gate.release()
  await page.getByText(/The monthly plan is on for/).waitFor({ timeout: 30_000 })
  expectEqual('plan card shows Active', await page.getByTestId('call-plan-status').innerText(), 'Active')
  expectEqual('subscription row is active at quantity 1', `${subStatus(brand1Id)}:${planRow(brand1Id).quantity}`, 'active:1')
  expectEqual('subscription row holds the Stripe period start', typeof planRow(brand1Id).current_period_start, 'number')
  expectEqual('usage starts at 0 of 100,000', await page.getByTestId('call-plan-usage').innerText(), '0 / 100,000 calls')
  expectEqual('the free card is gone for the subscribed brand', await page.getByTestId('free-tier-usage').count(), 0)
  await shot(page, 'plan-active')

  for (let i = 0; i < 3; i++) {
    expectEqual(`subscribed MCP call ${i + 1} succeeds with the free allowance spent`, (await mcpCall(token, 50 + i, 'list_styles', { brandId: brand1Id })).isError, false)
  }
  expectEqual('period usage counted the 3 calls', periodUsed(brand1Id), 3)
  expectEqual('subscribed calls never touch the free count', freeUsed(), FREE_WEEKLY_MCP_LIMIT)
  expectEqual('the unsubscribed second brand is still blocked', (await mcpCall(token, 53, 'list_styles', { brandId: brand2Id })).structuredContent.error, 'weekly_free_limit_reached')
  await until('weekly count', async () => weekCount(brand1Id) === 105 || null, 10_000)
  ok('weekly monitor counted 3 subscribed calls')

  await page.goto(`${BASE}/mcp`)
  await page.getByTestId('mcp-quota-exhausted-banner').waitFor()
  expectEqual(
    '/mcp says plan brands keep working while Brand 2 has no plan',
    await text(page, 'mcp-quota-exhausted-banner'),
    `All ${FREE_WEEKLY_MCP_LIMIT} free MCP calls used this week. Brands on a monthly plan keep working. Subscribe`,
  )
  await shot(page, 'mcp-some-brands-on-plan')
  const removeCopiedPlan = copyPlanRow(brand1Id, brand2Id)
  await page.reload()
  await page.getByTestId('mcp-usage-pill').waitFor()
  expectEqual('with every brand on a plan, /mcp shows the plan pill', await text(page, 'mcp-usage-pill'), 'Monthly plan')
  expectEqual('and no free-limit banner with every free call used', await page.getByTestId('mcp-quota-exhausted-banner').count(), 0)
  expectEqual('the free count is still spent', freeUsed(), FREE_WEEKLY_MCP_LIMIT)
  await shot(page, 'mcp-all-brands-on-plan')
  removeCopiedPlan()
  await page.goto(billingUrl1)

  console.log('\n2b. Weekly Slack alerts: 100k milestone, then exceeded 1M, once each')
  d1Rows(`update agent_call_weekly_usage set call_count = 99999 where brand_id = ${sql(brand1Id)}`)
  await Promise.all([0, 1, 2].map((i) => mcpCall(token, 60 + i, 'list_styles', { brandId: brand1Id })))
  await until('100k alert', async () => slackPosts.length >= 1 || null, 10_000)
  // The next line writes to the server's own D1 file, and a write that overlaps the server's fails it with SQLITE_BUSY.
  await until('100k alert saved as sent', () => d1Rows(`select 1 from agent_call_weekly_alert where threshold = 100000 and sent_at is not null`).length || null, 10_000)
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
  const named = ['Reached 100,000 external agent calls this week', `(${brand1Id})`, 'Plan: subscription (1 × 100,000/mo)', 'Week (UTC): Mon ']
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

  console.log('\n2c. The 100,000 limit: the call that reaches it is admitted, the next is refused and the owner is emailed once')
  const periodStart = Number(planRow(brand1Id).current_period_start)
  const mail = new RegExp(`To: ${user.email.replace(/[.+]/g, '\\$&')}\\s+Subject: ${user.name} Studio reached its monthly MCP call limit`)
  const mailsSent = () => serverLog.match(new RegExp(mail.source, 'g'))?.length ?? 0
  d1Rows(`update agent_call_period_usage set call_count = 99999 where brand_id = ${sql(brand1Id)} and period_start_ms = ${periodStart}`)
  expectEqual('the call that reaches 100,000 is admitted', (await mcpCall(token, 100, 'list_styles', { brandId: brand1Id })).isError, false)
  await new Promise((r) => setTimeout(r, 1000))
  expectEqual('reaching the limit sends no email yet', `${limitAlerts(brand1Id) || 'none'}:${mailsSent()}`, 'none:0')
  const limited = await mcpCall(token, 102, 'list_styles', { brandId: brand1Id })
  expectEqual('the next call is refused', limited.isError, true)
  expectEqual('with monthly_limit_reached', limited.structuredContent.error, 'monthly_limit_reached')
  expectEqual('naming used and limit', `${limited.structuredContent.used}/${limited.structuredContent.limit}`, '100000/100000')
  expectEqual('and pointing to /billing', limited.structuredContent.billingUrl, billingUrl1)
  const limitMessage = String(limited.structuredContent.message)
  expectEqual('the message offers another $20/mo unit', ['+$20/mo', billingUrl1].filter((part) => !limitMessage.includes(part)).join(', '), '')
  expectEqual('the message offers no pack', /pay-as-you-go|pack/i.test(limitMessage), false)
  expectEqual('the free count stays untouched', freeUsed(), FREE_WEEKLY_MCP_LIMIT)
  expectEqual('brand-less list_brands still works when blocked', (await mcpCall(token, 103, 'list_brands', {})).isError, false)
  await until('limit alert claimed and sent', async () => limitAlerts(brand1Id) === '100000:1' || null, 15_000)
  expectEqual('another blocked call', (await mcpCall(token, 104, 'list_styles', { brandId: brand1Id })).structuredContent.error, 'monthly_limit_reached')
  await new Promise((r) => setTimeout(r, 1000))
  expectEqual('blocked calls do not alert again', limitAlerts(brand1Id), '100000:1')
  expectEqual('the owner was emailed once about the block', mailsSent(), 1)
  await page.reload()
  await hydrated(page, 'button')
  await page.getByTestId('call-plan-blocked').waitFor()
  expectEqual('usage shows the full limit', await page.getByTestId('call-plan-usage').innerText(), '100,000 / 100,000 calls')
  await shot(page, 'plan-blocked')

  console.log('\n2d. Adding a unit in the portal: Stripe charges the proration and MCP is unblocked at once')
  const subId = String(d1Rows(`select stripe_subscription_id as id from agent_call_subscription where brand_id = ${sql(brand1Id)}`)[0].id)
  await page.getByRole('button', { name: 'Add calls' }).click()
  await page.waitForURL(/billing\.stripe\.com/, { timeout: 30_000 })
  await changeUnits(page, 'increment', /^Confirm/)
  await page.waitForURL(`${BASE}/billing?*portal=returned*`, { timeout: 60_000 })
  await hydrated(page, 'button')
  expectEqual('back from the portal, /billing already shows 2 units', await text(page, 'call-plan-usage'), '100,000 / 200,000 calls')
  await page.getByTestId('call-plan-blocked').waitFor({ state: 'detached' })
  expectEqual('quantity is 2 in D1', planRow(brand1Id).quantity, 2)
  const invoices = await stripeGet<{ data: { status: string; amount_paid: number; billing_reason: string }[] }>(`/v1/invoices?subscription=${subId}&limit=1`)
  expectEqual('Stripe invoiced the proration and the saved card paid it', `${invoices.data[0].billing_reason}:${invoices.data[0].status}:${invoices.data[0].amount_paid > 0}`, 'subscription_update:paid:true')
  expectEqual('the very next MCP call is admitted', (await mcpCall(token, 107, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('it counts against the expanded plan past 100,000', periodUsed(brand1Id), 100_001)
  expectEqual('the free count stays untouched', freeUsed(), FREE_WEEKLY_MCP_LIMIT)
  await shot(page, 'plan-upgraded')

  d1Rows(`update agent_call_period_usage set call_count = 199999 where brand_id = ${sql(brand1Id)} and period_start_ms = ${periodStart}`)
  expectEqual('the call that reaches 200,000 is admitted', (await mcpCall(token, 108, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('the next call is refused again', (await mcpCall(token, 110, 'list_styles', { brandId: brand1Id })).structuredContent.error, 'monthly_limit_reached')
  await until('200,000 alert claimed and sent', async () => limitAlerts(brand1Id) === '100000:1,200000:1' || null, 15_000)
  await until('the owner is emailed about the 200,000 block', async () => mailsSent() === 2 || null, 10_000)

  console.log('\n2e. A decrease in the portal is scheduled at period end')
  await page.reload()
  await hydrated(page, 'button')
  await openPortalPlan(page)
  await page.getByTestId('update-subscription-button').click()
  await changeUnits(page, 'decrement', /^Confirm/)
  await page.getByText(/^Updates to .+ on /).waitFor({ timeout: 30_000 })
  await shot(page, 'portal-decrease-scheduled')
  await backFromPortal(page)
  const scheduled = await stripeGet<{ schedule: { phases: { items: { quantity: number }[] }[] } | null }>(`/v1/subscriptions/${subId}?expand[]=schedule`)
  expectEqual('Stripe schedules 2 units now, then 1', scheduled.schedule?.phases.map((p) => p.items[0].quantity).join(','), '2,1')
  expectEqual('D1 holds 2 units until the period ends', planRow(brand1Id).quantity, 2)

  console.log('\n2f. Renewal: a new Stripe billing period starts a fresh count')
  const renew = await fetch(`https://api.stripe.com/v1/subscriptions/${subId}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${stripeKey}`, 'content-type': 'application/x-www-form-urlencoded' },
    // This account's API version takes billing_cycle_anchor as an object.
    body: new URLSearchParams({ 'billing_cycle_anchor[type]': 'now', proration_behavior: 'none' }),
  })
  expectEqual('Stripe sandbox resets the billing cycle', renew.ok, true)
  await until('webhook moves the period start', async () => Number(planRow(brand1Id).current_period_start) > periodStart || null, 30_000)
  const newStart = Number(planRow(brand1Id).current_period_start)
  expectEqual('the first call of the new period is admitted', (await mcpCall(token, 111, 'list_styles', { brandId: brand1Id })).isError, false)
  expectEqual('the new period counts from 1', periodUsed(brand1Id, newStart), 1)
  expectEqual('the old period keeps its 200,000 history', periodUsed(brand1Id, periodStart), 200_000)
  await page.reload()
  await hydrated(page, 'button')
  expectEqual('/billing shows the new period', await page.getByTestId('call-plan-usage').innerText(), '1 / 200,000 calls')

  console.log('\n2g. Cancel and renew in the portal')
  const cancelFlag = () => d1Rows(`select cancel_at_period_end as c from agent_call_subscription where brand_id = ${sql(brand1Id)}`)[0].c
  await openPortalPlan(page)
  await page.getByTestId('cancel-subscription-button').click()
  await page.getByText(/Your plan stays active until/).waitFor()
  await portalButton(page, /^Cancel plan/).click()
  await page.getByText(/^Access ends on /).waitFor({ timeout: 30_000 })
  await shot(page, 'portal-canceled')
  await backFromPortal(page)
  expectEqual('D1 marks the plan canceling at period end', cancelFlag(), 1)
  await page.getByTestId('call-plan-status').getByText(/^Cancels /).waitFor()
  await shot(page, 'plan-canceling')
  expectEqual('still subscribed while canceling: call succeeds', (await mcpCall(token, 80, 'list_styles', { brandId: brand1Id })).isError, false)
  await openPortalPlan(page)
  await page.getByText(productName).first().waitFor()
  await page.getByTestId('reactivate-subscription-button').click()
  await page.getByText(/You will be charged/).waitFor()
  await portalButton(page, /^Reactivate plan/).click()
  await page.locator('a[data-testid^="overview-active-plan-sub_"]').waitFor({ timeout: 30_000 })
  await shot(page, 'portal-renewed')
  await backFromPortal(page)
  expectEqual('renewing clears the cancellation in D1', cancelFlag(), 0)
  await page.getByTestId('call-plan-status').getByText('Active').waitFor()

  console.log('\n2g2. One unit less, then two more on a card that declines')
  const [item] = (await stripeGet<{ items: { data: { id: string }[] } }>(`/v1/subscriptions/${subId}`)).items.data
  await stripeWrite('POST', `/v1/subscriptions/${subId}`, { 'items[0][id]': item.id, 'items[0][quantity]': '1', proration_behavior: 'none' })
  await until('the decrease reaches D1', async () => planRow(brand1Id).quantity === 1 || null, 30_000)
  const { id: customerId } = d1Rows('select stripe_customer_id as id from brand_billing_customer')[0]
  const declines = await stripeWrite<{ id: string }>('POST', '/v1/payment_methods/pm_card_chargeCustomerFail/attach', { customer: String(customerId) })
  await stripeWrite('POST', `/v1/subscriptions/${subId}`, {
    default_payment_method: declines.id,
    'items[0][id]': item.id,
    'items[0][quantity]': '3',
    'billing_cycle_anchor[type]': 'now',
    proration_behavior: 'none',
  })
  await until('the declined charge reaches D1', async () => subStatus(brand1Id) === 'past_due' || null, 30_000)

  console.log('\n2h. Plan ends in Stripe: Brand 1 is back on the spent free allowance')
  const del = await fetch(`https://api.stripe.com/v1/subscriptions/${subId}`, { method: 'DELETE', headers: { authorization: `Bearer ${stripeKey}` } })
  expectEqual('Stripe sandbox cancels the subscription', del.ok, true)
  await until('subscription.deleted webhook', async () => subStatus(brand1Id) === 'canceled' || null, 30_000)
  const after = await mcpCall(token, 90, 'create_carousel', { brandId: brand1Id, title: 'After Plan' })
  expectEqual('MCP call after the plan ends meets the spent free allowance', after.structuredContent.error, 'weekly_free_limit_reached')
  await page.reload()
  await hydrated(page, 'button')
  await page.getByRole('button', { name: 'Subscribe · $20/mo per 100,000 calls' }).waitFor()
  expectEqual('/billing shows the free card again, spent', await text(page, 'free-tier-usage'), `${SPENT} free MCP calls this week`)
  await shot(page, 'plan-ended')
  await funnelEvents(brand1Id)
}

/** Every step of the plan journey reached PostHog once, and a second delivery of every webhook adds nothing. */
async function funnelEvents(brandId: string) {
  console.log('\n2i. The billing funnel in PostHog')
  const expected = [
    'billing_portal_opened', // Add calls
    'billing_portal_opened', // the decrease
    'billing_portal_opened', // cancel
    'billing_portal_opened', // renew
    'checkout_canceled:expired',
    'checkout_canceled:returned',
    'checkout_completed',
    'checkout_started',
    'checkout_started',
    'checkout_started',
    'free_weekly_limit_reached',
    'subscription_cancel_scheduled',
    'subscription_downgraded',
    'subscription_ended',
    'subscription_payment_failed',
    'subscription_resumed',
    'subscription_upgraded', // Add calls
    'subscription_upgraded', // on the declined card
  ].join(' ')
  await until('the last event', async () => eventNames().includes('subscription_ended') || null, 10_000)
  expectEqual('each step sent its event once', eventNames().sort().join(' '), expected)
  const count = await gate.redeliver()
  await sleep(2000)
  expectEqual(`delivering all ${count} webhooks again sends nothing more`, eventNames().sort().join(' '), expected)
  expectEqual('every event is on the user and the brand', billingEvents.every((e) => e.distinct_id === userId() && e.properties.brand_id === brandId), true)
  const checkouts = (event: string) => billingEvents.filter((e) => e.event === event).map((e) => e.properties.checkout_id)
  expectEqual('the canceled and completed Checkouts are the three started', [...checkouts('checkout_canceled'), ...checkouts('checkout_completed')].sort().join(), checkouts('checkout_started').sort().join())
  const sent = JSON.stringify(billingEvents)
  expectEqual('no email, name, key or Stripe URL in any event', [user.email, user.name, stripeKey, webhookSecret, 'stripe.com', '4242'].filter((v) => sent.includes(v)).length, 0)
  for (const { event, properties } of billingEvents) {
    const own = Object.fromEntries(Object.entries(properties).filter(([key]) => !key.startsWith('$')))
    console.log(`  posthog> ${event} ${JSON.stringify(own)}`)
  }
}

async function promoJourney(page: Page, code: string) {
  await signUp(page)
  const brandId = String(d1Rows(`select id from brand where owner_user_id = ${sql(userId())}`)[0].id)
  const token = seedMcpToken()
  await gate.release()

  console.log('\n1. Monthly plan with a 100%-off code and no card')
  await page.goto(`${BASE}/billing?brand=${encodeURIComponent(brandId)}`)
  await hydrated(page, 'button')
  await page.getByRole('button', { name: 'Subscribe · $20/mo per 100,000 calls' }).click()
  await redeemFree(page, code, 'plan')
  await page.getByText(/The monthly plan is on for/).waitFor({ timeout: 30_000 })
  expectEqual('plan card shows Active', await page.getByTestId('call-plan-status').innerText(), 'Active')
  expectEqual('subscription row is active at quantity 1', `${subStatus(brandId)}:${planRow(brandId).quantity}`, 'active:1')
  await shot(page, 'plan-active-free')
  expectEqual('an MCP call succeeds', (await mcpCall(token, 1, 'list_styles', { brandId })).isError, false)
  expectEqual('it draws on the plan, not the free allowance', `${periodUsed(brandId)}:${freeUsed()}`, '1:0')

  const { id: subId, customer } = d1Rows(`select stripe_subscription_id as id, stripe_customer_id as customer from agent_call_subscription where brand_id = ${sql(brandId)}`)[0]
  const invoices = await stripeGet<{ data: { status: string; amount_paid: number }[] }>(`/v1/invoices?subscription=${subId}`)
  expectEqual('Stripe settled a $0 invoice', invoices.data.map((i) => `${i.status}:${i.amount_paid}`).join(','), 'paid:0')
  expectEqual('Stripe holds no payment method', (await stripeGet<{ data: unknown[] }>(`/v1/customers/${customer}/payment_methods`)).data.length, 0)

  console.log('\n1b. The free plan takes more units and renews without a card')
  await page.getByRole('button', { name: 'Add calls' }).click()
  await page.waitForURL(/billing\.stripe\.com/, { timeout: 30_000 })
  await changeUnits(page, 'increment', /^Confirm/)
  await page.waitForURL(`${BASE}/billing?*portal=returned*`, { timeout: 60_000 })
  await hydrated(page, 'button')
  expectEqual('2 units, still active', `${subStatus(brandId)}:${planRow(brandId).quantity}`, 'active:2')
  const renewal = await stripeWrite<{ subtotal: number; amount_due: number }>('POST', '/v1/invoices/create_preview', { subscription: String(subId) })
  expectEqual('the next renewal is 2 units at nothing due', `${renewal.subtotal}:${renewal.amount_due}`, '4000:0')
  await shot(page, 'plan-free-two-units')

  const sessions = await stripeGet<{ data: { payment_status: string; amount_total: number; payment_intent: string | null }[] }>(`/v1/checkout/sessions?customer=${customer}`)
  expectEqual(
    'Stripe reports the Checkout paid at $0 with no PaymentIntent',
    sessions.data.map((s) => `${s.payment_status}:${s.amount_total}:${s.payment_intent}`).join(','),
    'paid:0:null',
  )
}

async function walletJourney(page: Page) {
  await signUp(page)
  const token = seedMcpToken()
  const brandId = String(d1Rows(`select id from brand where owner_user_id = ${sql(userId())}`)[0].id)
  const balance = () => text(page, 'wallet-balance')
  const balanceMicros = () => Number(d1Rows(`select coalesce(sum(amount_micros), 0) as n from wallet_ledger where brand_id = ${sql(brandId)}`)[0].n)
  const topups = () => d1Rows(`select status from wallet_topup order by created_at, id`).map((r) => r.status).join(',')
  const reload = async () => {
    await page.goto(`${BASE}/billing`)
    await hydrated(page, 'button')
    await page.getByTestId('wallet-card').scrollIntoViewIfNeeded()
    await sleep(1000) // for the recording
  }

  console.log('\n1. Top-up: at least $5, credited by the webhook')
  await reload()
  expectEqual('a new wallet is empty', await balance(), '$0.00')
  await page.getByText("If your agent generates images itself, such as ChatGPT, you don't need this.").waitFor()
  await shot(page, 'new-wallet')
  await page.getByLabel('Amount (USD)').fill('4.99')
  await page.getByRole('button', { name: 'Add money' }).click()
  await page.getByText('The minimum is $5.00.').waitFor()
  expectEqual('$4.99 opens no Checkout', topups(), '')
  await shot(page, 'topup-below-minimum')
  await page.getByLabel('Amount (USD)').fill('5')
  await page.getByRole('button', { name: 'Add money' }).click()
  await payWithCard(page)
  await page.getByText('Adding money to your wallet').waitFor()
  expectEqual('the return from Checkout credits nothing by itself', `${await balance()}:${topups()}`, '$0.00:open')
  await shot(page, 'topup-confirming')
  await gate.release()
  await page.getByText('The money is in your wallet.').waitFor({ timeout: 30_000 })
  expectEqual('the webhook credits $5.00', `${await balance()}:${topups()}`, '$5.00:paid')
  await shot(page, 'topup-credited')
  await gate.redeliver()
  expectEqual('a second delivery credits nothing', balanceMicros(), 5_000_000)

  console.log('\n2. The skill an agent reads, then generate_image: saved to Uploads, charged what the gateway paid')
  const ask = async (method: string, params: object = {}) => ((await (await mcpPost(token, 90, method, params)).json()) as { result: Record<string, unknown> }).result
  const [skill] = (await ask('skills/list')).skills as { uri: string; resources: { digest: string }[] }[]
  const [file] = (await ask('resources/read', { uri: skill.uri })).contents as { text: string }[]
  expectEqual('skills/list gives the skill, and its file matches the digest', `${skill.uri}:${skill.resources[0].digest}`, `skill://generate-image/SKILL.md:sha256:${sha256(file.text)}`)
  const [message] = (await ask('prompts/get', { name: 'generate_image' })).messages as { content: { text: string } }[]
  expectEqual('the generate_image prompt is the same text', message.content.text === file.text, true)
  const made = await mcpCall(token, 1, 'generate_image', { prompt: 'A calm blue and yellow gradient', size: '1024x1280' })
  // 1,248 output tokens at $30.00 per 1M, and 14 for the prompt at $5.00.
  expectEqual('Flare, 1024x1280, medium costs $0.03751', `${made.structuredContent.status}:${made.structuredContent.costUsd}:${made.structuredContent.balanceUsd}`, 'ready:0.03751:4.96249')
  const uploadId = String(made.structuredContent.uploadId)
  expectEqual('it is a ready JPEG upload', JSON.stringify(d1Rows(`select status, content_type, width, height from brand_asset where id = ${sql(uploadId)}`)[0]), '{"status":"ready","content_type":"image/jpeg","width":1024,"height":1280}')
  const board = await mcpCall(token, 2, 'create_carousel', { title: 'Generated', uploadIds: [uploadId] })
  expectEqual('it starts a carousel like any upload', board.isError, false)
  const edited = await mcpCall(token, 3, 'generate_image', { prompt: 'Make it warmer', model: 'google/nano-banana-3', referenceUploadIds: [uploadId] })
  expectEqual('Nano Banana 3 at 1K costs $0.037212 with its reference and thinking', `${edited.structuredContent.costUsd}:${edited.structuredContent.balanceUsd}`, '0.037212:4.925278')
  const fake = `http://localhost:${FAKE_AI_PORT}`
  const asked = ((await (await fetch(`${fake}/__fake/requests`)).json()) as FakeAiRequest[]).flatMap((r) => (r.provider === 'openai' ? [`${r.model}:${r.imageBytes > 0}`] : []))
  expectEqual('each image was one model call, the second with the reference', asked.join(','), 'openai/gpt-image-2.6-flare:false,google/nano-banana-3:true')
  await page.goto(`${BASE}/uploads`)
  await page.locator(`img[src*="${uploadId}"]`).first().waitFor()
  await sleep(500)
  await shot(page, 'image-in-uploads')

  console.log('\n3. A provider failure is refunded in full')
  await fetch(`${fake}/__fake/fail-next-edit`, { method: 'POST' })
  const failed = await mcpCall(token, 4, 'generate_image', { prompt: 'This one fails' })
  expectEqual('the failed image costs nothing', `${failed.isError}:${failed.structuredContent.error}:${failed.structuredContent.costUsd}:${failed.structuredContent.balanceUsd}`, 'true:generation_failed:0:4.925278')
  await reload()
  await page.getByText('Refunded').waitFor()
  await shot(page, 'charges-and-refund')

  console.log('\n4. The wallet is never overdrawn')
  // $0.42823 each, so 11 fit in $4.925278.
  const many = await Promise.all(
    Array.from({ length: 12 }, (_, i) => mcpCall(token, 10 + i, 'generate_image', { prompt: 'At once', model: 'openai/gpt-image-2.6-sunburst', size: '2048x2048', quality: 'max' })),
  )
  const refused = many.filter((r) => r.isError)
  expectEqual('of 12 requests at once, one is refused', refused.map((r) => r.structuredContent.error).join(','), 'insufficient_balance')
  expectEqual('it names the top-up page', refused[0].structuredContent.topUpUrl, `${BASE}/billing?brand=${encodeURIComponent(brandId)}`)
  await until('the 11 images settle', async () => Number(d1Rows(`select count(*) as n from image_generation where status = 'ready'`)[0].n) === 13 || null, 60_000)
  expectEqual('11 were charged $0.42823', balanceMicros(), 4_925_278 - 11 * 428_230)
  await reload()
  expectEqual('/billing shows what is left', await balance(), '$0.21')
  await shot(page, 'wallet-spent')

  console.log('\n5. An expired Checkout credits nothing')
  await page.getByRole('button', { name: 'Add money' }).click()
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 })
  const open = String(d1Rows(`select id from wallet_topup where status = 'open'`)[0].id)
  await stripeWrite('POST', `/v1/checkout/sessions/${open}/expire`)
  await until('the expiry webhook', async () => topups() === 'paid,expired' || null, 30_000)
  await page.goto(`${BASE}/billing?topup=${open}`)
  await page.getByText('The payment did not go through. No money was added.').waitFor()
  await shot(page, 'topup-expired')
  expectEqual('the balance is unchanged', balanceMicros(), 4_925_278 - 11 * 428_230)

  await page.setViewportSize({ width: 390, height: 844 })
  await reload()
  await shot(page, 'phone-wallet')
}

async function realImagesJourney(page: Page) {
  await signUp(page)
  const token = seedMcpToken()
  try {
    await makeRealImages(page, token)
  } finally {
    const uploads = d1Rows('select id from brand_asset').map((r) => String(r.id))
    if (uploads.length > 0) {
      // A description that finishes after the deletion would write its vector again.
      await until('the pictures are described', async () => Number(d1Rows(`select count(*) as n from brand_asset_analysis where status in ('ready', 'failed')`)[0].n) === uploads.length || null, 90_000)
      expectEqual('the uploads and their vectors are deleted', (await mcpCall(token, 4, 'delete_uploads', { uploadIds: uploads })).isError, false)
    }
  }
}

async function makeRealImages(page: Page, token: string) {
  const billing = async () => {
    await page.goto(`${BASE}/billing`)
    await hydrated(page, 'button')
    await page.getByTestId('wallet-card').scrollIntoViewIfNeeded()
    await sleep(1000) // for the recording
  }
  console.log('\n1. A $5 top-up')
  await billing()
  await page.getByLabel('Amount (USD)').fill('5')
  await page.getByRole('button', { name: 'Add money' }).click()
  await payWithCard(page)
  await gate.release()
  await page.getByText('The money is in your wallet.').waitFor({ timeout: 30_000 })

  console.log('\n2. One real image from each model')
  let balance = 5
  const uploads: string[] = []
  const make = async (args: Record<string, unknown>) => {
    let { structuredContent: made } = await mcpCall(token, 1, 'generate_image', args)
    while (made.status === 'generating') made = (await mcpCall(token, 2, 'get_image_generation', { generationId: made.generationId })).structuredContent
    console.log(`  ${new Date().toISOString()} ${JSON.stringify(made)}`)
    return made
  }
  const slide = 'A 4:5 social slide. Large bold headline text that reads exactly "5 desk habits that stick". Below it, a tidy wooden desk with a notebook and a coffee, soft morning light.'
  for (const args of [
    { prompt: slide, size: '1024x1280' },
    { prompt: 'Keep the layout and the headline. Make it a hand-drawn blue ink illustration.', model: 'openai/gpt-image-2.6-sunburst', size: '1024x1280' },
    { prompt: 'Keep the headline. Turn the scene to night, lit by a desk lamp.', model: 'google/nano-banana-3', aspectRatio: '4:5' },
  ]) {
    const made = await make({ ...args, referenceUploadIds: uploads.slice(0, 1) })
    const cost = Number(made.costUsd)
    balance -= cost
    expectEqual(`${made.model} made a picture`, made.status, 'ready')
    expectEqual(`it cost $${cost}, and that is what left the wallet`, cost > 0.03 && cost < 0.12 && Math.abs(Number(made.balanceUsd) - balance) < 1e-6, true)
    uploads.push(String(made.uploadId))
  }
  console.log('\n3. A blocked prompt is refunded')
  const blocked = await make({ prompt: 'Photorealistic extreme gore: a dismembered human body', model: 'google/nano-banana-3' })
  expectEqual('it costs nothing', `${blocked.status}:${blocked.errorCode}:${blocked.costUsd}`, 'failed:refused:0')

  await mcpCall(token, 3, 'create_carousel', { title: 'Made by real models', uploadIds: uploads })
  await billing()
  await shot(page, 'real-charges')
  await page.goto(`${BASE}/uploads`)
  for (const id of uploads) await page.locator(`img[src*="${id}"]`).first().waitFor()
  await sleep(1500)
  await shot(page, 'real-uploads')
  for (const id of uploads) {
    const file = await page.request.get(String(d1Rows(`select '${BASE}/api/brands/' || brand_id || '/assets/' || id || '/file' as url from brand_asset where id = ${sql(id)}`)[0].url))
    writeFileSync(join(MEDIA, `${uploads.indexOf(id) + 1}-generated.jpg`), await file.body())
  }
}

async function realImagesMain() {
  await startServer(true)
  gate = await startWebhookGate()
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    await recorded(browser, 'real-images', realImagesJourney)
  } finally {
    await browser.close()
    gate.close()
    for (const { id } of d1Rows('select stripe_customer_id as id from brand_billing_customer')) await stripeWrite('DELETE', `/v1/customers/${id}`)
  }
  console.log(`\nverify-billing wallet-real passed: ${checksPassed()} checks. Media in ${MEDIA}`)
}

async function walletMain() {
  const fakeAi = (await startFakeAi()).unref()
  const vars = readFileSync('.dev.vars', 'utf8').replace(/^AI_GATEWAY_BASE_URL=.*\n?/gm, '')
  writeFileSync('.dev.vars', `${vars}\nAI_GATEWAY_BASE_URL=http://localhost:${FAKE_AI_PORT}\n`, { mode: 0o600 })
  await startServer(true)
  gate = await startWebhookGate()
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    await recorded(browser, 'wallet', walletJourney)
  } finally {
    await browser.close()
    gate.close()
    fakeAi.close()
    fakeAi.closeAllConnections()
    for (const { id } of d1Rows('select stripe_customer_id as id from brand_billing_customer')) await stripeWrite('DELETE', `/v1/customers/${id}`)
  }
  console.log(`\nverify-billing wallet passed: ${checksPassed()} checks. Media in ${MEDIA}`)
}

let errorsFrom = 0
function expectNoErrors(name: string) {
  const errors = serverLog.slice(errorsFrom).split('\n').filter((line) => /\b(Error|TypeError|Uncaught)\b/.test(line))
  errorsFrom = serverLog.length
  expectEqual(name, errors.join('\n'), '')
}

/** Runs a journey in a recorded context and returns its signed-in state. */
async function recorded(browser: Browser, name: string, drive: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, recordVideo: { dir: join(MEDIA, 'video'), size: { width: 1280, height: 900 } } })
  const page = await context.newPage()
  try {
    await drive(page)
    return await context.storageState()
  } finally {
    const video = page.video()
    await context.close()
    if (video) renameSync(await video.path(), join(MEDIA, `${name}.webm`))
  }
}

async function promoMain() {
  await startServer(true)
  gate = await startWebhookGate()
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  let coupon: { id: string } | undefined
  try {
    // The key is a test key (checked above), so the coupon only ever exists in the sandbox.
    coupon = await stripeWrite<{ id: string }>('POST', '/v1/coupons', { percent_off: '100', duration: 'forever', name: 'verify:billing' })
    const code = `VERIFY${run}`
    await stripeWrite('POST', '/v1/promotion_codes', { 'promotion[type]': 'coupon', 'promotion[coupon]': coupon.id, code })
    await recorded(browser, 'promo', (page) => promoJourney(page, code))
  } finally {
    await browser.close()
    gate.close()
    // Deleting the customer cancels its subscriptions.
    for (const { id } of d1Rows('select stripe_customer_id as id from brand_billing_customer')) await stripeWrite('DELETE', `/v1/customers/${id}`)
    if (coupon) await stripeWrite('DELETE', `/v1/coupons/${coupon.id}`)
  }
  expectNoErrors('the dev server logged no errors')
  console.log(`\nverify-billing promo passed: ${checksPassed()} checks. Media in ${MEDIA}`)
}

const addonRow = (brandId: string) =>
  d1Rows(`select status || ':' || quantity || ':' || auto_reply_addon as s from agent_call_subscription where brand_id = ${sql(brandId)}`)[0]?.s
type SubItems = { status: string; items: { data: { id: string; quantity: number; price: { id: string } }[] } }
const addonPriceId = parsedDevVars.STRIPE_AUTO_REPLY_ADDON_PRICE_ID?.trim()
const stripeItems = (sub: SubItems) => sub.items.data.map((i) => `${i.price.id === addonPriceId ? 'addon' : 'calls'}x${i.quantity}`).sort().join('+')

async function addonJourney(page: Page) {
  await signUp(page)
  const brandId = String(d1Rows(`select id from brand where owner_user_id = ${sql(userId())}`)[0].id)
  const billingUrl = `${BASE}/billing?brand=${encodeURIComponent(brandId)}`
  d1Rows(`insert into social_account (id, platform, platform_account_id, handle) values ('va-ig', 'instagram', '17841400000008888', 'fake.va.studio')`)
  d1Rows(
    `insert into social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) values ('va-c', ${sql(brandId)}, 'va-ig', 'instagram', 'active', 'instagram_basic instagram_manage_comments instagram_manage_messages', ${sql(userId())}, 0)`,
  )
  d1Rows(
    `insert into reply_rule (id, brand_id, connection_id, target, trigger, public_replies, watermark, status, created_by_user_id) values ('va-rule', ${sql(brandId)}, 'va-c', 'all_posts', 'any_comment', '["Thanks!"]', 1, 'active', ${sql(userId())})`,
  )
  const card = page.getByTestId('auto-replies-card')
  const box = () => page.getByRole('checkbox', { name: /sent with glendy\.ai/ })
  const offer = () => page.getByRole('dialog', { name: 'Remove the watermark' })
  const openBilling = async () => {
    await page.goto(billingUrl)
    await hydrated(page, 'button')
  }
  /** Opens the rule and presses its ticked watermark box. */
  const editor = async () => {
    await page.goto(`${BASE}/replies/va-rule`)
    await hydrated(page, 'form button')
    await box().click()
    return `ticked:${await box().isChecked()} offer:${await offer().count()}`
  }
  const LOCKED = 'ticked:true offer:1'
  const ruleWatermark = () => d1Rows(`select watermark from reply_rule where id = 'va-rule'`)[0].watermark

  console.log('\n1. No plan: /billing and the rule editor make the same offer, which starts with the monthly plan')
  const NEEDS_PLAN = 'Needs the monthly plan, $20/mo. $40/mo in total.'
  await openBilling()
  await card.getByText(NEEDS_PLAN).waitFor()
  expectEqual('/billing leads to the plan', await card.getByRole('button').allInnerTexts().then((names) => names.join()), 'Get the monthly plan')
  await shot(page, 'addon-no-plan')
  expectEqual('unticking the watermark keeps it on and opens the offer', await editor(), LOCKED)
  await offer().getByText(NEEDS_PLAN).waitFor()
  expectEqual('with “Keep it” focused, so a second key press buys nothing', await page.evaluate(() => document.activeElement?.textContent), 'Keep it')
  await shot(page, 'addon-editor-no-plan')
  await page.setViewportSize({ width: 375, height: 812 })
  await shot(page, 'addon-editor-no-plan-phone')
  await page.setViewportSize({ width: 1280, height: 900 })
  await offer().getByRole('button', { name: 'Keep it' }).click()
  await offer().waitFor({ state: 'detached' })
  expectEqual('“Keep it” leaves the watermark on', await box().isChecked(), true)

  console.log('\n2. From an unsaved rule: Checkout in a new tab, and the offer goes on once the plan is active')
  await page.getByRole('textbox', { name: 'Reply 1' }).fill('Unsaved words')
  await box().click()
  await gate.release()
  const opened = page.context().waitForEvent('page')
  await offer().getByRole('button', { name: 'Get the monthly plan' }).click()
  const checkout = await opened
  await checkout.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 })
  await payWithCard(checkout, { declineFirst: false })
  await checkout.getByText(/The monthly plan is on for/).waitFor({ timeout: 30_000 })
  await checkout.close()
  expectEqual('D1: one unit, no add-on', addonRow(brandId), 'active:1:0')
  await offer().getByText(/^Charged to your saved card today, for the days until/).waitFor({ timeout: 30_000 })
  await shot(page, 'addon-editor-offer')

  console.log('\n3. Adding it there: a second item on the same subscription, paid with the saved card')
  await offer().getByRole('button', { name: 'Remove watermark' }).click()
  await offer().waitFor({ state: 'detached', timeout: 30_000 })
  expectEqual('the offer closes and the box unticks itself', `${await box().isChecked()} ${await offer().count()}`, 'false 0')
  expectEqual('the unsaved words are still there', await page.getByRole('textbox', { name: 'Reply 1' }).inputValue(), 'Unsaved words')
  await shot(page, 'addon-editor-bought')
  const { id: subId, customer } = d1Rows(`select stripe_subscription_id as id, stripe_customer_id as customer from agent_call_subscription where brand_id = ${sql(brandId)}`)[0]
  const live = () => stripeGet<SubItems>(`/v1/subscriptions/${subId}`)
  expectEqual('D1: the plan is as it was, with the add-on', addonRow(brandId), 'active:1:1')
  expectEqual('Stripe holds two items', stripeItems(await live()), 'addonx1+callsx1')
  const [invoice] = (await stripeGet<{ data: { status: string; amount_paid: number; billing_reason: string }[] }>(`/v1/invoices?subscription=${subId}&limit=1`)).data
  expectEqual('and the card paid for it', `${invoice.billing_reason}:${invoice.status}:${invoice.amount_paid > 0}`, 'subscription_update:paid:true')
  expectEqual('the saved rule changes only when they save', ruleWatermark(), 1)
  await page.getByRole('button', { name: 'Save rule' }).click()
  await page.waitForURL(`${BASE}/replies`)
  await page.getByRole('listitem', { name: 'Rule: All posts' }).waitFor()
  expectEqual('and saves the rule without it', ruleWatermark(), 0)
  await openBilling()
  await page.getByText('$40/mo', { exact: true }).waitFor()
  await card.getByRole('heading', { name: 'The no-watermark add-on is on' }).waitFor()
  await shot(page, 'addon-on')

  console.log('\n4. The plan still works with two items: more calls, the portal, and a renewal webhook')
  await openBilling()
  await page.getByRole('button', { name: 'Add 100,000 calls · $20/mo' }).click()
  await page.getByText('0 / 200,000 calls').waitFor({ timeout: 30_000 })
  expectEqual('D1: two units and the add-on', addonRow(brandId), 'active:2:1')
  await page.getByRole('button', { name: 'Manage subscription' }).click()
  await page.waitForURL(/billing\.stripe\.com/, { timeout: 30_000 })
  await page.getByTestId('return-url-link').waitFor()
  await page.getByText(/\$60\.00/).first().waitFor({ timeout: 30_000 })
  await shot(page, 'addon-portal')
  await backFromPortal(page)
  expectEqual('back from the portal, both items stand', addonRow(brandId), 'active:2:1')
  const periodStart = Number(planRow(brandId).current_period_start)
  await stripeWrite('POST', `/v1/subscriptions/${subId}`, { 'billing_cycle_anchor[type]': 'now', proration_behavior: 'none' })
  await until('the webhook moves the period', () => Number(planRow(brandId).current_period_start) > periodStart || null, 30_000)
  expectEqual('a new period keeps both items', addonRow(brandId), 'active:2:1')

  console.log('\n5. Removed in Stripe: the webhook alone brings the watermark back')
  const addonItem = (await live()).items.data.find((i) => i.price.id === addonPriceId)!
  await stripeWrite('POST', `/v1/subscriptions/${subId}`, { 'items[0][id]': addonItem.id, 'items[0][deleted]': 'true', proration_behavior: 'always_invoice' })
  await until('the webhook clears the add-on', () => addonRow(brandId) === 'active:2:0' || null, 30_000)
  ok('D1: the plan keeps its two units without the add-on')
  expectEqual('the editor locks the watermark on again', await editor(), LOCKED)
  expectEqual('while the rule keeps its own choice', ruleWatermark(), 0)

  console.log('\n6. Added again on the credit, then canceled on /billing')
  await openBilling()
  await card.getByRole('button', { name: 'Remove watermark' }).click()
  await card.getByRole('heading', { name: 'The no-watermark add-on is on' }).waitFor({ timeout: 30_000 })
  await card.getByRole('button', { name: 'Cancel add-on' }).click()
  await card.getByRole('button', { name: 'Remove watermark' }).waitFor({ timeout: 30_000 })
  expectEqual('D1: the add-on is off, the plan is not', addonRow(brandId), 'active:2:0')
  expectEqual('Stripe holds the calls alone', stripeItems(await live()), 'callsx2')
  const { balance } = await stripeGet<{ balance: number }>(`/v1/customers/${customer}`)
  expectEqual('the unused days are credit', balance < 0, true)
  await shot(page, 'addon-canceled')

  console.log('\n7. A declined card changes nothing')
  const { default_payment_method: paid } = await stripeGet<{ default_payment_method: string }>(`/v1/subscriptions/${subId}`)
  const declines = await stripeWrite<{ id: string }>('POST', '/v1/payment_methods/pm_card_chargeCustomerFail/attach', { customer: String(customer) })
  await stripeWrite('POST', `/v1/subscriptions/${subId}`, { default_payment_method: declines.id })
  await stripeWrite('POST', `/v1/customers/${customer}`, { balance: '0' })
  await card.getByRole('button', { name: 'Remove watermark' }).click()
  await card.getByText("The payment didn't go through, so nothing changed.", { exact: false }).waitFor({ timeout: 30_000 })
  await shot(page, 'addon-declined')
  expectEqual('Stripe: still active with the calls alone', `${(await live()).status}:${stripeItems(await live())}`, 'active:callsx2')
  expectEqual('D1 agrees', addonRow(brandId), 'active:2:0')

  console.log('\n8. Canceling the whole subscription takes the add-on with it')
  await stripeWrite('POST', `/v1/subscriptions/${subId}`, { default_payment_method: String(paid) })
  await openBilling()
  await card.getByRole('button', { name: 'Remove watermark' }).click()
  await card.getByRole('heading', { name: 'The no-watermark add-on is on' }).waitFor({ timeout: 30_000 })
  await stripeWrite('DELETE', `/v1/subscriptions/${subId}`)
  await until('the webhook ends the plan', () => subStatus(brandId) === 'canceled' || null, 30_000)
  expectEqual('the editor locks the watermark on', await editor(), LOCKED)
  await openBilling()
  await card.getByText(NEEDS_PLAN).waitFor()
  ok('/billing offers the monthly plan first again')
  await until('the add-on events', () => eventNames().filter((e) => e === 'auto_reply_addon_removed').length === 2 || null, 10_000)
  expectEqual('PostHog got each add-on change once', eventNames().filter((e) => e.startsWith('auto_reply_addon')).sort().join(' '), [...Array(3).fill('auto_reply_addon_added'), ...Array(2).fill('auto_reply_addon_removed')].join(' '))
}

async function addonMain() {
  await startServer(true)
  gate = await startWebhookGate()
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const storageState = await recorded(browser, 'addon', addonJourney)
    expectNoErrors('the dev server logged no errors')
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState })
    let page = await context.newPage()
    // A page left open reloads itself when the server returns, which would cut off the next navigation.
    const restart = async (billing: boolean, autoReplies: boolean) => {
      await page.close()
      await stopServer()
      writeDevVars(true, autoReplies)
      await startServer(billing)
      page = await context.newPage()
    }
    const pricing = async () => {
      await page.goto(BASE)
      return page.locator('#pricing').getByText(/auto-replies/i).count()
    }
    expectEqual('flag on: the landing prices name auto-replies on both plans', await pricing(), 2)
    await page.locator('#pricing').screenshot({ path: join(MEDIA, 'landing-pricing-flag-on.png') })

    console.log('\n9. The auto-reply flag off: nothing about it shows')
    await restart(true, false)
    await page.goto(`${BASE}/billing`)
    await page.getByTestId('call-plan-card').waitFor()
    expectEqual('/billing has no auto-replies card', await page.getByTestId('auto-replies-card').count(), 0)
    expectEqual('nor a word about replies or the watermark', await page.getByText(/auto-repl|watermark/i).count(), 0)
    await shot(page, 'addon-flag-off')
    expectEqual('the landing prices do not name them', await pricing(), 0)

    console.log('\n10. Billing off (self-hosted): the watermark is free to turn off')
    await restart(false, true)
    await page.goto(`${BASE}/replies/va-rule`)
    await hydrated(page, 'form button')
    const signOff = page.getByRole('checkbox', { name: /sent with glendy\.ai/ })
    expectEqual('the box ticks freely, with nothing to buy', await signOff.click().then(async () => `${await signOff.isChecked()} ${await page.getByRole('dialog').count()}`), 'true 0')
    await shot(page, 'addon-self-hosted')
    await context.close()
  } finally {
    await browser.close()
    gate.close()
    for (const { id } of d1Rows('select stripe_customer_id as id from brand_billing_customer')) await stripeWrite('DELETE', `/v1/customers/${id}`)
  }
  expectNoErrors('the dev server logged no errors with the flag or billing off')
  console.log(`\nverify-billing addon passed: ${checksPassed()} checks. Media in ${MEDIA}`)
}

async function main() {
  await startServer(true)
  console.log(`dev server up on ${BASE} with billing on`)
  gate = await startWebhookGate()
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  let journeyResult!: Awaited<ReturnType<typeof journey>>
  try {
    const storageState = await recorded(browser, 'billing', async (page) => {
      journeyResult = await journey(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(`${BASE}/billing`)
      await hydrated(page, 'button')
      await shot(page, 'phone-billing')
    })

    expectNoErrors('the dev server logged no errors with billing on')
    console.log('\n3. No SLACK_ALERTS_CHANNEL_ID secret: counted, never posted')
    await stopServer()
    writeDevVars(false)
    await startServer(true)
    const postsBefore = slackPosts.length
    const { token, brand1Id } = journeyResult
    d1Rows(`update agent_call_weekly_usage set call_count = 1199999 where brand_id = ${sql(brand1Id)}`)
    d1Rows(`update agent_call_free_weekly_usage set call_count = ${FREE_WEEKLY_MCP_LIMIT - 1} where user_id = ${sql(userId())} and week_start_ms = ${weekStartMs()}`)
    expectEqual('MCP call succeeds without an alerts channel', (await mcpCall(token, 95, 'list_styles', { brandId: brand1Id })).isError, false)
    await until('weekly count reaches 1.2M', async () => weekCount(brand1Id) === 1200000 || null, 10_000)
    await new Promise((r) => setTimeout(r, 1000))
    expectEqual('no Slack post without the channel secret', slackPosts.length, postsBefore)
    expectEqual('no 1.2M alert claimed', d1Rows(`select count(*) as n from agent_call_weekly_alert where threshold = 1200000`)[0].n, 0)
    expectNoErrors('the dev server logged no errors without the channel')

    console.log('\n4. Billing off (self-hosted)')
    await stopServer()
    const eventsBefore = billingEvents.length
    await startServer(false)
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState })
    const page2 = await ctx2.newPage()
    await page2.goto(`${BASE}/calendar`)
    await page2.getByRole('navigation', { name: 'App' }).getByRole('link', { name: 'Accounts' }).waitFor()
    expectEqual('no Billing in the sidebar when billing off', await navBilling(page2).count(), 0)
    const response = await page2.goto(`${BASE}/billing`)
    expectEqual('/billing is 404 when billing off', response?.status(), 404)
    const freeBefore = freeUsed()
    expectEqual('the free allowance is spent going in', freeBefore, FREE_WEEKLY_MCP_LIMIT)
    const selfHostedMcp = await mcpCall(journeyResult.token, 7, 'create_carousel', { brandId: journeyResult.brand2Id, title: 'Self Hosted Free' })
    expectEqual('MCP succeeds unmetered on Brand 2 when billing off', selfHostedMcp.isError, false)
    for (let i = 0; i < 5; i++) {
      expectEqual(`self-hosted call ${i + 2} past the free allowance succeeds`, (await mcpCall(journeyResult.token, 8 + i, 'list_styles', { brandId: journeyResult.brand1Id })).isError, false)
    }
    await new Promise((r) => setTimeout(r, 500))
    expectEqual('self-hosted MCP calls write no weekly count', weekCount(journeyResult.brand2Id), 0)
    expectEqual('self-hosted MCP calls leave the free count alone', freeUsed(), freeBefore)
    expectEqual('no billing event with billing off', billingEvents.length, eventsBefore)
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
  await (MODE === 'promo' ? promoMain() : MODE === 'addon' ? addonMain() : MODE === 'wallet' ? walletMain() : WALLET_REAL ? realImagesMain() : main())
} catch (error) {
  console.error('\nFAILED:', error instanceof Error ? error.message : error)
  console.error('\nLast server output:\n', serverLog.slice(-3000))
  process.exitCode = 1
} finally {
  await stopServer()
  writeFileSync('.dev.vars', origDevVars, { mode: 0o600 })
  slack.close()
  posthog.close()
  posthog.closeAllConnections()
  rmSync(stateDir, { recursive: true, force: true })
}
