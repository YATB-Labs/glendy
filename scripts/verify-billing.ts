// Drives prepaid carousels in headless Chrome against the Glendy Stripe sandbox, on a fresh local state with
// BILLING_ENABLED=true: the Billing page at rest, buying 15 through Checkout with card 4242, the return before and after
// the webhook, a canceled Checkout, a new carousel taking one, running out, and billing off. `stripe listen` delivers the
// sandbox's webhooks through a gate that holds them until the page has shown the purchase still adding.
// Screenshots and a recording land in VERIFY_MEDIA (default: a temp folder). Usage: npm run verify:billing
import { spawn, type ChildProcess } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { chromium, type Page } from 'playwright-core'
import { checksPassed, codeSentTo, d1Rows, expectEqual, hydrated, ok, pickOption, submitWhenTurnstileReady, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const devVars = parseEnv(readFileSync('.dev.vars', 'utf8')) as Record<string, string | undefined>
const authUrl = devVars.BETTER_AUTH_URL?.trim()
if (!authUrl) throw new Error('BETTER_AUTH_URL missing from .dev.vars')
const stripeKey = devVars.STRIPE_SECRET_KEY ?? ''
const webhookSecret = devVars.STRIPE_WEBHOOK_SECRET ?? ''
if (!stripeKey.startsWith('sk_test_') || !webhookSecret) throw new Error('Put the Glendy Stripe sandbox keys in .dev.vars (npm run env:pull): an sk_test_ key and a webhook secret')
const BASE = new URL(authUrl).origin
const PORT = new URL(authUrl).port || '80'
const run = Date.now()
const MEDIA = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `billing-${run}`)
const user = { email: `billing+${run}@example.com`, password: 'verify-password-123', name: 'Bill Payer' }
rmSync(MEDIA, { recursive: true, force: true })
mkdirSync(MEDIA, { recursive: true })
process.env.VERIFY_STATE = freshState(run)

let serverLog = ''
let server: ChildProcess | undefined
async function startServer(billing: boolean) {
  // vite.config.ts turns billing on for this dev server when BILLING_ENABLED is set; empty leaves wrangler.jsonc's off.
  const childEnv = { ...process.env, BILLING_ENABLED: billing ? 'true' : '' } as unknown as NodeJS.ProcessEnv
  const child = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: childEnv })
  child.stdout.on('data', (d: Buffer) => (serverLog += d.toString()))
  child.stderr.on('data', (d: Buffer) => (serverLog += d.toString()))
  server = child
  await until('dev server', async () => (await fetch(BASE).catch(() => null))?.ok || null, 90_000)
}
async function stopServer() {
  if (!server?.pid) return
  const exited = new Promise((r) => server!.once('exit', r))
  process.kill(-server.pid)
  await exited
  server = undefined
}

let shotCount = 0
async function shot(page: Page, name: string) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.screenshot({ path: join(MEDIA, `${String(++shotCount).padStart(2, '0')}-${name}.png`), fullPage: true })
}

const sql = (value: string) => `'${value.replaceAll("'", "''")}'`
const userId = () => String(d1Rows(`select id from user where email = ${sql(user.email)}`)[0].id)
const purchases = () => d1Rows(`select quantity, status, subtotal_cents as subtotal, total_cents as total, tax_cents as tax from carousel_purchase where user_id = ${sql(userId())} order by created_at`)
const left = (page: Page) => page.getByTestId('carousels-left').innerText()
const navBadge = (page: Page) => page.getByRole('navigation', { name: 'App' }).getByRole('link', { name: /^Billing/ }).innerText()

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

/** Two ready videos on the brand with no carousel yet, as if converted earlier, so Make slides can start one. */
function seedConversions() {
  const brand = String(d1Rows(`select id from brand where owner_user_id = ${sql(userId())}`)[0].id)
  const now = Date.now()
  d1Rows(`insert into social_account (id, platform, platform_account_id, handle) values ('sa-${run}', 'tiktok', 'bill-${run}', 'bill.payer')`)
  d1Rows(
    `insert into social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) values ('sc-${run}', ${sql(brand)}, 'sa-${run}', 'tiktok', 'active', 'user.info.basic video.list', ${sql(userId())}, ${now})`,
  )
  for (const n of [1, 2]) {
    d1Rows(
      `insert into post (id, platform, social_account_id, platform_post_id, permalink, media_type, caption, duration_ms, posted_at) values ('p${n}-${run}', 'tiktok', 'sa-${run}', 'v${n}-${run}', 'https://www.tiktok.com/@bill.payer/video/${n}', 'video', 'Video ${n}', 17000, ${now})`,
    )
    d1Rows(`insert into video_conversion (id, brand_id, post_id, created_by_user_id, status) values ('vc${n}-${run}', ${sql(brand)}, 'p${n}-${run}', ${sql(userId())}, 'ready')`)
  }
}

/**
 * Forwards what `stripe listen` delivers to the local Worker, signed again with .dev.vars' secret (the CLI signs with its
 * own), and holds deliveries while `held` so the page can be caught before the webhook lands.
 */
async function startWebhookGate() {
  const queue: string[] = []
  let held = true
  const deliver = async (body: string) => {
    const t = Math.floor(Date.now() / 1000)
    const v1 = createHmac('sha256', webhookSecret).update(`${t}.${body}`).digest('hex')
    await fetch(`${BASE}/api/webhooks/stripe`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` } })
  }
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d: Buffer) => (body += d.toString()))
    req.on('end', () => {
      if (held) queue.push(body)
      else void deliver(body)
      res.end()
    })
  })
  await new Promise<void>((r) => server.listen(0, r))
  const port = (server.address() as AddressInfo).port
  let listenLog = ''
  const events = 'checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired'
  const listen = spawn('stripe', ['listen', '--api-key', stripeKey, '--events', events, '--forward-to', `http://localhost:${port}/`], { stdio: ['ignore', 'pipe', 'pipe'] })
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
      server.close()
    },
  }
}
let gate: Awaited<ReturnType<typeof startWebhookGate>>

async function payWithCard(page: Page) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 })
  // Stripe's hosted Checkout keeps its payment form in an embedded frame.
  const form = page.frameLocator('iframe[title="Secure embedded form frame"]')
  await form.getByText('Card', { exact: true }).first().click()
  await form.locator('#payment-numberInput').fill('4242424242424242')
  await form.locator('#payment-expiryInput').fill('12 / 34')
  await form.locator('#payment-cvcInput').fill('123')
  await form.locator('#payment-nameInput').fill(user.name)
  await form.locator('#payment-addressLine1Input').fill('1 Verify St')
  await page.keyboard.press('Escape')
  await form.locator('#payment-localityInput').fill('Chicago')
  await form.locator('#payment-administrativeAreaInput').selectOption('IL')
  await form.locator('#payment-postalCodeInput').fill('60614')
  // Link's "save my information" would ask for a phone number.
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
  seedConversions()

  console.log('\nFirst visit: nothing bought, nothing picked')
  await page.goto(`${BASE}/calendar`)
  expectEqual('the sidebar has Billing with the balance', (await navBadge(page)).replace(/\s+/g, ' '), 'Billing 0 left')
  await page.getByRole('navigation', { name: 'App' }).getByRole('link', { name: /^Billing/ }).click()
  await page.waitForURL(`${BASE}/billing`)
  await page.getByRole('heading', { name: 'Billing', level: 1 }).waitFor()
  await hydrated(page, 'button')
  expectEqual('nothing left', await left(page), '0 left')
  expectEqual('at rest, the price ladder is folded away', await page.getByText('Start here').count(), 0)
  await shot(page, 'first-visit')
  await page.getByRole('button', { name: 'See pricing' }).click()
  await page.getByText('Start here').waitFor()
  await page.getByRole('button', { name: 'Hide pricing' }).click()
  expectEqual('Hide pricing folds the ladder again', await page.getByText('Start here').count(), 0)
  await page.getByRole('button', { name: 'See pricing' }).click()
  await page.getByText('No receipts yet').waitFor()
  expectEqual('no saved card before a first purchase', await page.getByRole('region', { name: 'Saved card' }).count(), 0)
  expectEqual('at rest, no Buy button', await page.getByRole('button', { name: /^Buy \d/ }).count(), 0)
  await shot(page, 'pricing-open')

  console.log('\nPicking 15 crosses into the second level')
  await page.getByRole('button', { name: '+10', exact: true }).click()
  for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'One more' }).click()
  await page.getByText('#1–10 · 10 × $5.00').waitFor()
  await page.getByText('#11–15 · 5 × $4.00').waitFor()
  await page.getByText('this order adds 5').waitFor()
  await page.getByRole('button', { name: 'Buy 15 · $70' }).waitFor()
  ok('15 is priced $70 in two tier lines, and the open ladder shows what the order adds')
  await shot(page, 'picked-15')

  console.log('\nCanceling Checkout keeps the pick')
  await page.getByRole('button', { name: 'Buy 15 · $70' }).click()
  await cancelCheckout(page)
  await page.getByText('No charge. Your 15 carousels are still picked.').waitFor()
  await page.getByRole('button', { name: 'Buy 15 · $70' }).waitFor()
  expectEqual('still nothing left after a cancel', await left(page), '0 left')
  await shot(page, 'canceled')

  console.log('\nPaying: back before the webhook, then credited')
  await page.getByRole('button', { name: 'Buy 15 · $70' }).click()
  await payWithCard(page)
  await page.getByText('Adding your 15 carousels').waitFor()
  await shot(page, 'adding')
  ok('back from Checkout before the webhook: "Adding your 15 carousels"')
  await gate.release()
  await page.getByText('15 carousels added').waitFor({ timeout: 15_000 })
  expectEqual('15 left once the webhook lands', await left(page), '15 left')
  expectEqual('the sidebar badge follows', (await navBadge(page)).replace(/\s+/g, ' '), 'Billing 15 left')
  await page.getByText('Visa •••• 4242').waitFor()
  // The sandbox has no tax registrations, so Stripe Tax adds nothing.
  await page.getByText('incl. $0.00 tax').waitFor()
  await page.getByRole('button', { name: 'See pricing' }).click()
  await page.getByText("You're here · 5 of 10 bought").waitFor()
  const paid = purchases().find((p) => p.status === 'paid')
  expectEqual('D1: the purchase is paid at $70 with no tax', JSON.stringify(paid), JSON.stringify({ quantity: 15, status: 'paid', subtotal: 7000, total: 7000, tax: 0 }))
  await shot(page, 'credited')

  console.log('\nThe next 5 are priced from 15 bought')
  await page.getByRole('button', { name: '+5', exact: true }).click()
  await page.getByText('#16–20 · 5 × $4.00').waitFor()
  await page.getByRole('button', { name: 'Buy 5 · $20' }).waitFor()
  ok('5 more at #16–20 cost $20')

  console.log('\nTyping an amount, and 0 to put it back')
  await page.getByLabel('How many carousels').fill('7')
  await page.getByText('#21–22 · 2 × $3.00').waitFor()
  await page.getByRole('button', { name: 'Buy 7 · $26' }).waitFor()
  ok('typed 7 crosses into the third level at $26')
  await page.getByLabel('How many carousels').fill('0')
  await page.getByRole('button', { name: '+1', exact: true }).waitFor()
  expectEqual('0 puts the card back at rest', await page.getByRole('button', { name: /^Buy \d/ }).count(), 0)
  await page.getByRole('button', { name: 'Other' }).click()
  await page.getByLabel('How many carousels').fill('3')
  await page.getByRole('button', { name: 'Buy 3 · $12' }).waitFor()
  ok('Other opens the amount field, and a typed 3 costs $12')
  await page.getByLabel('How many carousels').fill('0')
  await page.getByRole('button', { name: '+1', exact: true }).waitFor()

  console.log('\nA new carousel takes one; running out stops the next')
  await page.goto(`${BASE}/carousels/vc1-${run}`)
  await hydrated(page, 'main button')
  await page.getByRole('button', { name: 'Make slides' }).click()
  await page.waitForURL(new RegExp(`/carousels/vc1-${run}/[\\w-]+$`))
  expectEqual('D1: one charge for the new carousel', Number(d1Rows(`select count(*) as n from carousel_charge where user_id = ${sql(userId())}`)[0].n), 1)
  // A client navigation, as a creator would: page.goto would cut off the editor's loader mid-fetch.
  await page.getByRole('navigation', { name: 'App' }).getByRole('link', { name: /^Billing/ }).click()
  await page.waitForURL(`${BASE}/billing`)
  expectEqual('14 left after making one', await left(page), '14 left')
  // Use up the rest as if 14 more were made.
  for (let i = 0; i < 14; i++) d1Rows(`insert into carousel_charge (carousel_id, user_id) values ('used-${run}-${i}', ${sql(userId())})`)
  await page.goto(`${BASE}/carousels/vc2-${run}`)
  await hydrated(page, 'main button')
  await page.getByRole('button', { name: 'Make slides' }).click()
  await page.getByText("You're out of carousels. Buy more, then try again.").waitFor()
  expectEqual('no carousel saved without a balance', Number(d1Rows(`select count(*) as n from carousel where conversion_id = 'vc2-${run}'`)[0].n), 0)
  await shot(page, 'out-of-carousels')
  await page.getByRole('link', { name: 'Buy carousels' }).click()
  await page.waitForURL(`${BASE}/billing`)
  expectEqual('Buy carousels opens Billing, at 0 left', await left(page), '0 left')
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
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, recordVideo: { dir: join(MEDIA, 'video'), size: { width: 1280, height: 900 } } })
    const page = await context.newPage()
    try {
      await journey(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(`${BASE}/billing`)
      await page.getByRole('button', { name: '+5', exact: true }).click()
      await shot(page, 'phone-picked-5')
    } finally {
      storageState = await context.storageState()
      const video = page.video()
      await context.close()
      if (video) renameSync(await video.path(), join(MEDIA, 'billing.webm'))
    }

    expectNoErrors('the dev server logged no errors with billing on')
    console.log('\nBilling off (self-hosted)')
    await stopServer()
    await startServer(false)
    const page2 = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState })).newPage()
    await page2.goto(`${BASE}/calendar`)
    await page2.getByRole('navigation', { name: 'App' }).getByRole('link', { name: 'Posts' }).waitFor()
    expectEqual('no Billing in the sidebar', await page2.getByRole('navigation', { name: 'App' }).getByRole('link', { name: /^Billing/ }).count(), 0)
    const response = await page2.goto(`${BASE}/billing`)
    expectEqual('/billing is not found', response?.status(), 404)
    await shot(page2, 'billing-off')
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
}
