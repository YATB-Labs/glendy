import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))
const getServerPostHog = vi.hoisted(() => vi.fn())
const verifiedUserFromHeaders = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), getServerPostHog }))
vi.mock('#/server/session', async (original) => ({ ...(await original<object>()), verifiedUserFromHeaders }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('not used')) }))
vi.mock('#/server/carousel/browser', () => ({ screenshotPages: async () => [] }))

const {
  admitPlanCall,
  CALL_PLAN_KIND,
  getCallPlan,
  isAutoReplyAddonEntitled,
  isCallPlanEntitled,
  openCallPlanPortal,
  recordCheckoutCanceled,
  refreshCallPlan,
  resolveUpgradeDestination,
  sendCallLimitAlert,
  startCallPlanCheckout,
  syncCallPlanSubscription,
} = await import('./call-plan')
const { admitAgentCall } = await import('./agent-calls')
const { handleUpgradeRequest } = await import('./upgrade-route')
const { receiveStripeWebhook } = await import('./webhook-route')
const { executeMcpTool, MCP_TOOLS } = await import('#/server/mcp/tools')
const { FREE_WEEKLY_MCP_LIMIT, mcpWeekWindow } = await import('#/lib/billing')

const dana = { userId: 'u1' }
const eli = { userId: 'u2' }
const mcpActor = { userId: 'u1', via: 'mcp' as const, runId: 'run_1', grantId: 'grant_1' }
const WEBHOOK_SECRET = 'whsec_call_plan_unit_secret'
const DAY_MS = 86_400_000
const FUTURE_S = Math.floor((Date.now() + 20 * DAY_MS) / 1000)
const PERIOD_START_S = Math.floor((Date.now() - 10 * DAY_MS) / 1000)
const PERIOD_START_MS = PERIOD_START_S * 1000
const UNIT = 100_000
const PRICE_ID = 'price_test_call_plan'
const ADDON_PRICE_ID = 'price_test_addon'
const testEnv = env as unknown as Record<string, unknown>

function webhook(event: Record<string, unknown>) {
  const raw = JSON.stringify({ livemode: false, created: Math.floor(Date.now() / 1000), ...event })
  const t = Math.floor(Date.now() / 1000)
  const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex')
  return receiveStripeWebhook(
    new Request('https://glendy.ai/api/webhooks/stripe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` },
      body: raw,
    }),
  )
}

function makeSub(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sub_unl_1',
    customer: 'cus_dana',
    status: 'active',
    livemode: false,
    cancel_at_period_end: false,
    current_period_start: PERIOD_START_S,
    metadata: { kind: CALL_PLAN_KIND, brand_id: 'b1', user_id: 'u1' },
    items: { data: [makeItem()] },
    ...overrides,
  }
}

function makeItem(overrides: Record<string, unknown> = {}) {
  return { id: 'si_1', quantity: 1, current_period_end: FUTURE_S, price: { id: PRICE_ID, currency: 'usd', unit_amount: 2000, recurring: { interval: 'month' } }, ...overrides }
}

function makeAddon(overrides: Record<string, unknown> = {}) {
  return makeItem({ id: 'si_addon', price: { id: ADDON_PRICE_ID, currency: 'usd', unit_amount: 2000, recurring: { interval: 'month' } }, ...overrides })
}

function stubStripe(subs: Record<string, Record<string, unknown>>, { sessionLivemode = false } = {}) {
  const calls: { method: string; url: string; body: URLSearchParams }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    calls.push({ method, url, body: new URLSearchParams(String(init?.body ?? '')) })
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
    if (url.endsWith('/v1/customers')) return json({ id: 'cus_dana' })
    if (url.endsWith('/v1/checkout/sessions')) return json({ id: 'cs_unl_1', url: 'https://checkout.stripe.com/c/pay/cs_unl_1', livemode: sessionLivemode })
    if (url.endsWith('/v1/billing_portal/sessions')) return json({ url: 'https://billing.stripe.com/p/session/test_1' })
    const subId = url.match(/\/v1\/subscriptions\/([^/?]+)/)?.[1]
    if (subId && subs[subId]) return json(subs[subId])
    return new Response(JSON.stringify({ error: { message: 'unexpected' } }), { status: 404 })
  })
  return calls
}

const insertSub = (id: string, status: string, periodEndMs: number | null, cancelAtPeriodEnd = false, brandId = 'b1', quantity = 1) =>
  sqlite
    .prepare(
      `INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, cancel_at_period_end, current_period_end, current_period_start, quantity, stripe_synced_at)
       VALUES (?, ?, 'u1', 'cus_dana', ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, brandId, status, cancelAtPeriodEnd ? 1 : 0, periodEndMs, PERIOD_START_MS, quantity, Date.now())
const setUsed = (n: number, brandId = 'b1', periodStartMs = PERIOD_START_MS) =>
  sqlite.prepare(`INSERT OR REPLACE INTO agent_call_period_usage (brand_id, period_start_ms, call_count) VALUES (?, ?, ?)`).run(brandId, periodStartMs, n)
const usedNow = (brandId = 'b1', periodStartMs = PERIOD_START_MS) =>
  (sqlite.prepare(`SELECT call_count AS n FROM agent_call_period_usage WHERE brand_id = ? AND period_start_ms = ?`).get(brandId, periodStartMs) as { n: number } | undefined)?.n ?? 0
const alertRows = () =>
  sqlite.prepare(`SELECT brand_id, period_start_ms, limit_calls, sent_at FROM agent_call_limit_alert ORDER BY limit_calls`).all() as {
    brand_id: string
    period_start_ms: number
    limit_calls: number
    sent_at: number | null
  }[]

const subRow = (id = 'sub_unl_1') =>
  sqlite.prepare(`SELECT status, cancel_at_period_end, brand_id, stripe_checkout_session_id, quantity, current_period_start FROM agent_call_subscription WHERE stripe_subscription_id = ?`).get(id) as
    | { status: string; cancel_at_period_end: number; brand_id: string; stripe_checkout_session_id: string | null; quantity: number; current_period_start: number | null }
    | undefined
const weekCount = (brandId = 'b1') =>
  (sqlite.prepare(`SELECT coalesce(sum(call_count), 0) AS n FROM agent_call_weekly_usage WHERE brand_id = ?`).get(brandId) as { n: number }).n
const count = (table: string) => (sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  testEnv.BILLING_ENABLED = 'true'
  testEnv.BETTER_AUTH_URL = 'https://glendy.ai'
  testEnv.STRIPE_SECRET_KEY = 'sk_test_callplan123'
  testEnv.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
  testEnv.STRIPE_CALL_PLAN_PRICE_ID = PRICE_ID
  testEnv.STRIPE_AUTO_REPLY_ADDON_PRICE_ID = ADDON_PRICE_ID
  testEnv.SLACK_BOT_TOKEN = undefined
  testEnv.EMAIL = undefined
  testEnv.EMAIL_FROM = undefined
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1), ('u2', 'Eli', 'eli@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio'), ('b2', 'u2', 'Eli Studio');
    INSERT INTO billing_customer (user_id, stripe_customer_id) VALUES ('u1', 'cus_dana');
  `)
})

afterEach(() => {
  vi.restoreAllMocks()
  getServerPostHog.mockReset()
})

describe('Call plan entitlement', () => {
  const now = Date.now()
  it.each([
    ['active', now + DAY_MS, false, true],
    ['trialing', now + DAY_MS, false, true],
    ['active', now + DAY_MS, true, true], // cancel_at_period_end, still inside the period
    ['active', null, false, true],
    ['past_due', now + DAY_MS, false, false],
    ['unpaid', now + DAY_MS, false, false],
    ['canceled', now + DAY_MS, false, false],
    ['incomplete', now + DAY_MS, false, false],
    ['active', now - 49 * 60 * 60 * 1000, true, false], // period ended past the renewal grace
  ] as const)('%s with period end %s and cancel_at_period_end %s is entitled: %s', async (status, periodEnd, cancel, entitled) => {
    expect(isCallPlanEntitled({ status, currentPeriodEnd: periodEnd === null ? null : new Date(periodEnd) }, now)).toBe(entitled)
    insertSub('sub_x', status, periodEnd, cancel)
    expect((await admitPlanCall('b1', now)).kind !== 'none').toBe(entitled)
    expect((await admitPlanCall('b2', now)).kind).toBe('none')
  })

  it('is off while billing is off', async () => {
    insertSub('sub_x', 'active', Date.now() + DAY_MS)
    testEnv.BILLING_ENABLED = 'false'
    expect((await admitPlanCall('b1')).kind).toBe('none')
    expect(count('agent_call_period_usage')).toBe(0)
  })

  it('leaves a subscription without a synced period start to the free weekly quota', async () => {
    insertSub('sub_x', 'active', Date.now() + DAY_MS)
    sqlite.exec(`UPDATE agent_call_subscription SET current_period_start = NULL`)
    expect((await admitPlanCall('b1')).kind).toBe('none')
  })
})

describe('Call plan Checkout and portal', () => {
  it('opens a $20/unit/month test-mode subscription Checkout for N units tied to the brand, owner only, once per brand', async () => {
    const calls = stubStripe({})
    expect(await startCallPlanCheckout(eli, { brandId: 'b1', quantity: 1 })).toEqual({ ok: false, error: 'not_found' })
    expect(await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 3 })).toEqual({ ok: true, checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_unl_1' })

    const session = calls.find((c) => c.url.endsWith('/v1/checkout/sessions'))!.body
    expect(session.get('mode')).toBe('subscription')
    expect(session.get('line_items[0][quantity]')).toBe('3')
    expect(session.get('line_items[0][price]')).toBe(PRICE_ID)
    expect(session.get('line_items[0][adjustable_quantity][enabled]')).toBe('true')
    expect(session.get('line_items[0][adjustable_quantity][minimum]')).toBe('1')
    expect(session.get('line_items[0][adjustable_quantity][maximum]')).toBe('1000')
    expect([...session.keys()].filter((k) => k.includes('price_data'))).toEqual([])
    expect(session.get('subscription_data[description]')).toBe('glendy MCP calls for Dana Studio')
    expect(session.get('metadata[kind]')).toBe('agent_call_plan')
    expect(session.get('metadata[brand_id]')).toBe('b1')
    expect(session.get('subscription_data[metadata][kind]')).toBe('agent_call_plan')
    expect(session.get('subscription_data[metadata][brand_id]')).toBe('b1')
    expect(session.get('success_url')).toBe('https://glendy.ai/billing?brand=b1&plan=success')
    expect(session.get('allow_promotion_codes')).toBe('true')
    expect(session.get('payment_method_collection')).toBe('if_required')

    insertSub('sub_x', 'active', Date.now() + DAY_MS)
    expect(await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })).toEqual({ ok: false, error: 'already_subscribed' })
    sqlite.exec(`UPDATE agent_call_subscription SET status = 'past_due'`)
    expect(await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })).toEqual({ ok: false, error: 'already_subscribed' })
    sqlite.exec(`UPDATE agent_call_subscription SET status = 'canceled'`)
    expect((await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })).ok).toBe(true)
  })

  it.each([0, -2, 1.5, 1_000_001])('refuses quantity %s before any request', async (quantity) => {
    const calls = stubStripe({})
    await expect(startCallPlanCheckout(dana, { brandId: 'b1', quantity })).rejects.toThrow()
    expect(calls).toHaveLength(0)
  })

  it('starts Checkout at 1 unit when no quantity is given', async () => {
    const calls = stubStripe({})
    expect((await startCallPlanCheckout(dana, { brandId: 'b1' })).ok).toBe(true)
    expect(calls.find((c) => c.url.endsWith('/v1/checkout/sessions'))!.body.get('line_items[0][quantity]')).toBe('1')
  })

  it.each([undefined, '', 'sk_prod_123', 'pk_test_123', 'sk_live_'])('fails closed on the key %j before any request', async (key) => {
    testEnv.STRIPE_SECRET_KEY = key
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect(await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })).toEqual({ ok: false, error: 'checkout_failed' })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect((await webhook({ id: 'evt_k', type: 'invoice.paid', data: { object: { id: 'in_k', subscription: 'sub_unl_1' } } })).status).toBe(500)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('is plan_unavailable without a Price ID, with no Stripe call', async () => {
    const calls = stubStripe({})
    for (const id of [undefined, '', 'prod_123']) {
      testEnv.STRIPE_CALL_PLAN_PRICE_ID = id
      expect(await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })).toEqual({ ok: false, error: 'plan_unavailable' })
    }
    expect(calls).toHaveLength(0)
  })

  it('refuses a Checkout session of the other mode', async () => {
    stubStripe({}, { sessionLivemode: true })
    expect(await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })).toEqual({ ok: false, error: 'checkout_failed' })
  })

  it('opens Checkout, then syncs the webhook end to end with a live key and live objects', async () => {
    testEnv.STRIPE_SECRET_KEY = 'rk_live_callplan123'
    const subs = { sub_unl_1: makeSub({ livemode: true }) }
    stubStripe(subs, { sessionLivemode: true })
    expect((await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })).ok).toBe(true)
    const completed = { type: 'checkout.session.completed', data: { object: { id: 'cs_unl_1', livemode: true, mode: 'subscription', subscription: 'sub_unl_1', metadata: { kind: CALL_PLAN_KIND, brand_id: 'b1', user_id: 'u1' } } } }
    expect((await webhook({ ...completed, id: 'evt_live', livemode: true })).status).toBe(200)
    expect(subRow()).toMatchObject({ status: 'active', brand_id: 'b1' })
    // A test-mode event is refused by a live key, and so is a live one by a test key.
    expect((await webhook({ ...completed, id: 'evt_test_on_live', livemode: false })).status).toBe(400)
    testEnv.STRIPE_SECRET_KEY = 'sk_test_callplan123'
    expect((await webhook({ ...completed, id: 'evt_live_on_test', livemode: true })).status).toBe(400)
  })

  it('is billing_off for self-hosted builds', async () => {
    testEnv.BILLING_ENABLED = 'false'
    expect(await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })).toEqual({ ok: false, error: 'billing_off' })
    expect(await getCallPlan(dana, { brandId: 'b1' })).toEqual({ ok: false, error: 'billing_off' })
    expect(await refreshCallPlan(dana, { brandId: 'b1' })).toEqual({ ok: false, error: 'billing_off' })
  })

  const portalBodies = (calls: { url: string; body: URLSearchParams }[]) =>
    calls.filter((c) => c.url.endsWith('/v1/billing_portal/sessions')).map((c) => Object.fromEntries(c.body))
  const returnUrl = 'https://glendy.ai/billing?brand=b1&portal=returned'

  it('keeps a customer from before teams to its person', async () => {
    stubStripe({})
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    // As the migration leaves a customer that several brands share.
    sqlite.exec(`DELETE FROM brand_billing_customer; INSERT INTO brand_member (brand_id, user_id, role, created_at) VALUES ('b1', 'u2', 'owner', 1)`)
    expect(await openCallPlanPortal(eli, { brandId: 'b1' })).toEqual({ ok: false, error: 'payer_only' })
    // The brand's own customer opens for every manager.
    sqlite.exec(`INSERT INTO brand_billing_customer (brand_id, stripe_customer_id) VALUES ('b1', 'cus_dana')`)
    expect((await openCallPlanPortal(eli, { brandId: 'b1' })).ok).toBe(true)
  })

  it('opens the portal home, or its units change for an entitled plan, for the owner only', async () => {
    const calls = stubStripe({})
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    expect(await openCallPlanPortal(eli, { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })

    expect(await openCallPlanPortal(dana, { brandId: 'b1' })).toEqual({ ok: true, portalUrl: 'https://billing.stripe.com/p/session/test_1' })
    await openCallPlanPortal(dana, { brandId: 'b1', flow: 'update' })
    sqlite.exec(`UPDATE agent_call_subscription SET status = 'past_due'`)
    await openCallPlanPortal(dana, { brandId: 'b1', flow: 'update' })

    // Stripe refuses the units change of a subscription with two products.
    sqlite.exec(`UPDATE agent_call_subscription SET status = 'active', auto_reply_addon = 1`)
    await openCallPlanPortal(dana, { brandId: 'b1', flow: 'update' })

    const home = { customer: 'cus_dana', return_url: returnUrl }
    expect(portalBodies(calls)).toEqual([
      home,
      {
        ...home,
        'flow_data[type]': 'subscription_update',
        'flow_data[subscription_update][subscription]': 'sub_unl_1',
        'flow_data[after_completion][type]': 'redirect',
        'flow_data[after_completion][redirect][return_url]': returnUrl,
      },
      home,
      home,
    ])
  })

  it('refreshes a plan changed in the portal from Stripe, for the owner only', async () => {
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub() }
    const calls = stubStripe(subs)
    await syncCallPlanSubscription(subs.sub_unl_1 as never, { syncedAtMs: Date.now() - 1000 })
    subs.sub_unl_1 = makeSub({ cancel_at_period_end: true, items: { data: [makeItem({ quantity: 3 })] } })

    expect(await refreshCallPlan(eli, { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
    expect(calls).toHaveLength(0)
    expect(await refreshCallPlan(dana, { brandId: 'b1' })).toMatchObject({ ok: true, plan: { quantity: 3, limit: 3 * UNIT, cancelAtPeriodEnd: true } })
    expect(subRow()?.quantity).toBe(3)
  })

  it('answers refresh_failed and keeps the saved plan when Stripe does not answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stubStripe({})
    insertSub('sub_gone', 'active', Date.now() + DAY_MS)
    expect(await refreshCallPlan(dana, { brandId: 'b1' })).toEqual({ ok: false, error: 'refresh_failed' })
    expect(subRow('sub_gone')?.status).toBe('active')
  })
})

describe('Call plan webhooks and sync', () => {
  it('syncs Checkout completion, renewal, payment failure and deletion from Stripe, idempotently', async () => {
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub({ items: { data: [makeItem({ quantity: 2 })] } }) }
    stubStripe(subs)
    const completed = {
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_unl_1', livemode: false, mode: 'subscription', subscription: 'sub_unl_1', metadata: { kind: CALL_PLAN_KIND, brand_id: 'b1', user_id: 'u1' } } },
    }
    expect((await webhook(completed)).status).toBe(200)
    expect((await webhook(completed)).status).toBe(200)
    expect(count('agent_call_subscription')).toBe(1)
    expect(subRow()).toMatchObject({ status: 'active', brand_id: 'b1', stripe_checkout_session_id: 'cs_unl_1', quantity: 2, current_period_start: PERIOD_START_MS })
    expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({
      ok: true,
      plan: { status: 'active', entitled: true, quantity: 2, limit: 2 * UNIT, used: 0, blocked: false },
    })

    subs.sub_unl_1 = makeSub({ status: 'past_due' })
    await webhook({ id: 'evt_2', type: 'invoice.payment_failed', data: { object: { id: 'in_1', subscription: 'sub_unl_1' } } })
    expect(subRow()?.status).toBe('past_due')
    expect((await admitPlanCall('b1')).kind).toBe('none')
    expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({ ok: true, plan: { status: 'past_due', entitled: false } })

    subs.sub_unl_1 = makeSub({ status: 'active' })
    await webhook({ id: 'evt_3', type: 'invoice.paid', data: { object: { id: 'in_2', parent: { subscription_details: { subscription: 'sub_unl_1' } } } } })
    expect(subRow()?.status).toBe('active')

    subs.sub_unl_1 = makeSub({ status: 'canceled', ended_at: Math.floor(Date.now() / 1000) })
    await webhook({ id: 'evt_4', type: 'customer.subscription.deleted', data: { object: makeSub({ status: 'canceled' }) } })
    await webhook({ id: 'evt_5', type: 'customer.subscription.updated', data: { object: makeSub({ status: 'active' }) } })
    expect(subRow()?.status).toBe('canceled')
    expect(await getCallPlan(dana, { brandId: 'b1' })).toEqual({ ok: true, plan: null })
  })

  it('turns the plan on for a 100%-off Checkout with nothing paid and no card', async () => {
    stubStripe({ sub_unl_1: makeSub({ default_payment_method: null, discounts: ['di_free'] }) })
    const session = {
      id: 'cs_free',
      mode: 'subscription',
      livemode: false,
      metadata: { kind: CALL_PLAN_KIND, brand_id: 'b1' },
      subscription: 'sub_unl_1',
      payment_status: 'paid',
      amount_subtotal: 2000,
      amount_total: 0,
      payment_intent: null,
    }
    expect((await webhook({ id: 'evt_free', type: 'checkout.session.completed', data: { object: session } })).status).toBe(200)
    expect(subRow()).toMatchObject({ status: 'active', brand_id: 'b1', quantity: 1, stripe_checkout_session_id: 'cs_free' })
    expect((await admitPlanCall('b1')).kind).toBe('admitted')
  })

  it('records a subscription from customer.subscription.created alone, and answers 500 while the Price ID is unset', async () => {
    const subs = { sub_unl_1: makeSub() }
    stubStripe(subs)
    testEnv.STRIPE_CALL_PLAN_PRICE_ID = undefined
    expect((await webhook({ id: 'evt_c0', type: 'customer.subscription.created', data: { object: makeSub() } })).status).toBe(500)
    expect(subRow()).toBeUndefined()
    testEnv.STRIPE_CALL_PLAN_PRICE_ID = PRICE_ID
    expect((await webhook({ id: 'evt_c1', type: 'customer.subscription.created', data: { object: makeSub() } })).status).toBe(200)
    expect(subRow()).toMatchObject({ status: 'active', brand_id: 'b1', quantity: 1, stripe_checkout_session_id: null })
  })

  it('follows a quantity change made in the Stripe portal', async () => {
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub() }
    stubStripe(subs)
    await syncCallPlanSubscription(subs.sub_unl_1 as never, { syncedAtMs: Date.now() - 1000 })
    expect(subRow()?.quantity).toBe(1)
    subs.sub_unl_1 = makeSub({ items: { data: [makeItem({ quantity: 4 })] } })
    await webhook({ id: 'evt_q', type: 'customer.subscription.updated', data: { object: makeSub() } })
    expect(subRow()?.quantity).toBe(4)
  })

  it('reads a portal cancel, sent as cancel_at on the period end, as canceling at period end, until it is renewed', async () => {
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub() }
    stubStripe(subs)
    const deliver = async (cancelAt: number | null) => {
      subs.sub_unl_1 = makeSub({ cancel_at: cancelAt })
      await webhook({ id: `evt_${cancelAt}`, type: 'customer.subscription.updated', data: { object: makeSub() } })
      return subRow()?.cancel_at_period_end
    }
    expect(await deliver(FUTURE_S)).toBe(1)
    expect(await deliver(null)).toBe(0)
    // A cancel date past this period still renews first.
    expect(await deliver(FUTURE_S + 90 * 86_400)).toBe(0)
  })

  it('stores the period start from the subscription, or from its item on newer Stripe API versions', async () => {
    await syncCallPlanSubscription(makeSub() as never, { syncedAtMs: Date.now() })
    expect(subRow()?.current_period_start).toBe(PERIOD_START_MS)
    const itemStartS = PERIOD_START_S + 3600
    await syncCallPlanSubscription(
      makeSub({ current_period_start: undefined, items: { data: [makeItem({ current_period_start: itemStartS })] } }) as never,
      { syncedAtMs: Date.now() + 1 },
    )
    expect(subRow()?.current_period_start).toBe(itemStartS * 1000)
  })

  it('keeps the newer saved state when an older Stripe read lands late', async () => {
    const t = Date.now()
    await syncCallPlanSubscription(makeSub({ status: 'active', cancel_at_period_end: true }) as never, { syncedAtMs: t })
    await syncCallPlanSubscription(makeSub({ status: 'active', cancel_at_period_end: false }) as never, { syncedAtMs: t - 5000 })
    expect(subRow()?.cancel_at_period_end).toBe(1)
    await syncCallPlanSubscription(makeSub({ status: 'canceled' }) as never, { syncedAtMs: t + 1 })
    expect(subRow()?.status).toBe('canceled')
  })

  it('ignores live objects, a wrong price, a bad quantity, another brand, and other products', async () => {
    const sync = (overrides: Record<string, unknown>, at = Date.now()) => syncCallPlanSubscription(makeSub(overrides) as never, { syncedAtMs: at })
    expect(await sync({ livemode: true })).toBeNull()
    expect(await sync({ livemode: undefined })).toBeNull()
    const priced = (price: Record<string, unknown>) => ({ items: { data: [makeItem({ price: { id: PRICE_ID, currency: 'usd', unit_amount: 2000, recurring: { interval: 'month' }, ...price } })] } })
    expect(await sync(priced({ unit_amount: 100 }))).toBeNull()
    expect(await sync(priced({ id: 'price_other' }))).toBeNull()
    expect(await sync(priced({ currency: 'eur' }))).toBeNull()
    expect(await sync(priced({ recurring: { interval: 'year' } }))).toBeNull()
    expect(await sync(priced({ recurring: { interval: 'month', interval_count: 2 } }))).toBeNull()
    expect(await sync({ items: { data: [makeItem(), makeItem({ id: 'si_2' })] } })).toBeNull()
    for (const quantity of [0, -1, 1.5, null, undefined, 1_000_001]) expect(await sync({ items: { data: [makeItem({ quantity })] } })).toBeNull()
    expect(await sync({ metadata: { kind: 'byom_subscription', user_id: 'u1' } })).toBeNull()
    expect(count('agent_call_subscription')).toBe(0)
    await sync({})
    expect(await sync({ metadata: { kind: CALL_PLAN_KIND, brand_id: 'b2', user_id: 'u1' } }, Date.now() + 1)).toBeNull()
    expect(subRow()?.brand_id).toBe('b1')
  })

  it.each([
    ['first', () => [makeAddon(), makeItem({ quantity: 3 })]],
    ['last', () => [makeItem({ quantity: 3 }), makeAddon()]],
  ])('keeps the plan right with the auto-reply add-on listed %s, and follows it away again', async (_, items) => {
    const planOf = async () => {
      const result = await getCallPlan(dana, { brandId: 'b1' })
      return result.ok ? result.plan : null
    }
    const data = items().map((item) => ({ ...item, current_period_start: item.id === 'si_1' ? PERIOD_START_S : 1, current_period_end: item.id === 'si_1' ? FUTURE_S : 1 }))
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub({ current_period_start: undefined, items: { data } }) }
    stubStripe(subs)
    const updated = (id: string) => webhook({ id, type: 'customer.subscription.updated', data: { object: subs.sub_unl_1 } })
    expect((await updated('evt_on')).status).toBe(200)
    expect(await planOf()).toMatchObject({ status: 'active', entitled: true, quantity: 3, autoReplyAddon: true, currentPeriodStart: new Date(PERIOD_START_MS), currentPeriodEnd: new Date(FUTURE_S * 1000) })
    expect(await isAutoReplyAddonEntitled('b1')).toBe(true)
    expect(await isAutoReplyAddonEntitled('b2')).toBe(false)

    subs.sub_unl_1 = makeSub({ status: 'past_due', items: { data } })
    await updated('evt_due')
    expect(await planOf()).toMatchObject({ status: 'past_due', autoReplyAddon: true })
    expect(await isAutoReplyAddonEntitled('b1')).toBe(false)

    subs.sub_unl_1 = makeSub({ items: { data: [makeItem({ quantity: 3 })] } })
    await updated('evt_off')
    expect(await planOf()).toMatchObject({ entitled: true, quantity: 3, autoReplyAddon: false })
    expect(await isAutoReplyAddonEntitled('b1')).toBe(false)

    subs.sub_unl_1 = makeSub({ status: 'canceled', items: { data } })
    await webhook({ id: 'evt_end', type: 'customer.subscription.deleted', data: { object: subs.sub_unl_1 } })
    expect(await planOf()).toBeNull()
    expect(await isAutoReplyAddonEntitled('b1')).toBe(false)
  })

  it('refuses an unknown second item, and an add-on that is repeated, mispriced, or not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const sync = (...data: object[]) => syncCallPlanSubscription(makeSub({ items: { data } }) as never, { syncedAtMs: Date.now() })
    const priced = (price: object) => makeAddon({ price: { id: ADDON_PRICE_ID, currency: 'usd', unit_amount: 2000, recurring: { interval: 'month' }, ...price } })
    expect(await sync(makeItem(), makeAddon({ price: { id: 'price_other' } }))).toBeNull()
    expect(await sync(makeItem(), makeAddon(), makeAddon({ id: 'si_addon_2' }))).toBeNull()
    expect(await sync(makeItem(), makeAddon({ quantity: 2 }))).toBeNull()
    expect(await sync(makeItem(), priced({ unit_amount: 100 }))).toBeNull()
    expect(await sync(makeItem(), priced({ recurring: { interval: 'year' } }))).toBeNull()
    expect(await sync(makeAddon())).toBeNull()
    testEnv.STRIPE_AUTO_REPLY_ADDON_PRICE_ID = undefined
    expect(await sync(makeItem(), makeAddon())).toBeNull()
    expect(count('agent_call_subscription')).toBe(0)
    expect(await sync(makeItem())).toMatchObject({ autoReplyAddon: false })
  })

  it('ignores events of the retired BYOM subscription', async () => {
    const fetchSpy = stubStripe({ sub_byom: makeSub({ id: 'sub_byom', metadata: { kind: 'byom_subscription', user_id: 'u1', interval: 'month' } }) })
    await webhook({ id: 'evt_b', type: 'customer.subscription.updated', data: { object: { id: 'sub_byom', metadata: { kind: 'byom_subscription' } } } })
    await webhook({ id: 'evt_i', type: 'invoice.paid', data: { object: { id: 'in_b', subscription: 'sub_byom' } } })
    expect(fetchSpy).toHaveLength(0)
    expect(count('agent_call_subscription')).toBe(0)
  })
})

describe('Metering with the call plan (executeMcpTool)', () => {
  const callTool = (brandId = 'b1') => executeMcpTool(mcpActor, 'list_styles', { brandId })
  const settle = (n: number, brandId = 'b1') => vi.waitFor(() => expect(weekCount(brandId)).toBe(n))
  const freeUsed = (userId = 'u1') =>
    (sqlite.prepare(`SELECT coalesce(sum(call_count), 0) AS n FROM agent_call_free_weekly_usage WHERE user_id = ?`).get(userId) as { n: number }).n
  const setFree = (n: number) =>
    sqlite
      .prepare(`INSERT INTO agent_call_free_weekly_usage (user_id, week_start_ms, call_count) VALUES ('u1', ?, ?)`)
      .run(mcpWeekWindow().startMs, n)
  const email = () => {
    const send = vi.fn(async () => ({}))
    testEnv.EMAIL = { send }
    testEnv.EMAIL_FROM = 'hello@glendy.ai'
    return send
  }

  it('spends the free weekly quota while unsubscribed and counts every admitted call', async () => {
    for (let i = 0; i < 3; i++) expect(await callTool()).toMatchObject({ kind: 'result', isError: false })
    expect(freeUsed()).toBe(3)
    expect(usedNow()).toBe(0)
    await settle(3)

    await executeMcpTool(mcpActor, 'list_brands', {})
    await executeMcpTool(mcpActor, 'list_styles', { brandId: 42 })
    await executeMcpTool(mcpActor, 'list_styles', { brandId: 'b2' })
    await new Promise((r) => setTimeout(r, 20))
    expect(freeUsed()).toBe(3)
    expect(weekCount('b2')).toBe(0)
  })

  it('shares one free weekly quota across the actor brands and blocks the call past the limit with weekly_free_limit_reached', async () => {
    sqlite.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b3', 'u1', 'Dana Second')`)
    setFree(FREE_WEEKLY_MCP_LIMIT - 5)
    for (let i = 0; i < 3; i++) expect(await callTool('b1')).toMatchObject({ isError: false })
    for (let i = 0; i < 2; i++) expect(await callTool('b3')).toMatchObject({ isError: false })
    expect(freeUsed()).toBe(FREE_WEEKLY_MCP_LIMIT)
    for (const brandId of ['b1', 'b3']) {
      expect(await callTool(brandId)).toMatchObject({
        kind: 'result',
        isError: true,
        result: {
          ok: false,
          error: 'weekly_free_limit_reached',
          used: FREE_WEEKLY_MCP_LIMIT,
          limit: FREE_WEEKLY_MCP_LIMIT,
          remaining: 0,
          resetsAt: mcpWeekWindow().resetsAt,
          billingUrl: `https://glendy.ai/billing?brand=${brandId}`,
          upgradeUrl: `https://glendy.ai/billing/upgrade?brand=${brandId}`,
          message: expect.stringMatching(/100 \/ 100 free glendy MCP calls this week.*Monday 00:00 UTC.*\/billing\/upgrade\?brand=.*\$20\/mo for 100,000 MCP calls/),
        },
      })
    }
    expect(freeUsed()).toBe(FREE_WEEKLY_MCP_LIMIT)
    await settle(3)
    await settle(2, 'b3')
    // Another user has their own quota.
    expect(await executeMcpTool({ ...mcpActor, userId: 'u2' }, 'list_styles', { brandId: 'b2' })).toMatchObject({ isError: false })
  })

  it('draws a subscribed brand from its plan and never touches the free weekly quota', async () => {
    setFree(FREE_WEEKLY_MCP_LIMIT)
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    for (let i = 0; i < 4; i++) expect(await callTool()).toMatchObject({ kind: 'result', isError: false })
    expect(usedNow()).toBe(4)
    expect(freeUsed()).toBe(FREE_WEEKLY_MCP_LIMIT)
    await settle(4)
  })

  it('admits calls up to exactly quantity x 100k, then blocks with monthly_limit_reached and emails the owner once', async () => {
    const send = email()
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    setUsed(UNIT - 2)

    expect(await admitPlanCall('b1')).toEqual({ kind: 'admitted', used: UNIT - 1, limit: UNIT, periodStartMs: PERIOD_START_MS })
    expect(await callTool()).toMatchObject({ isError: false })
    expect(usedNow()).toBe(UNIT)
    await settle(1)
    expect(send).not.toHaveBeenCalled()
    expect(alertRows()).toEqual([])

    for (let i = 0; i < 3; i++) {
      expect(await callTool()).toMatchObject({
        kind: 'result',
        isError: true,
        result: {
          ok: false,
          error: 'monthly_limit_reached',
          brandId: 'b1',
          used: UNIT,
          limit: UNIT,
          remaining: 0,
          billingUrl: 'https://glendy.ai/billing?brand=b1',
          message: expect.stringMatching(/100,000 \/ 100,000.*Add a unit \(\+\$20\/mo per 100,000 calls\)/),
        },
      })
    }
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(send).toHaveBeenCalledTimes(1)
    expect(alertRows()).toHaveLength(1)
    expect(usedNow()).toBe(UNIT)
    expect(freeUsed()).toBe(0)
    expect(weekCount()).toBe(1)
  })

  it('unblocks the next call at once after an upgrade to 2 units', async () => {
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub() }
    stubStripe(subs)
    await syncCallPlanSubscription(subs.sub_unl_1 as never, { syncedAtMs: Date.now() - 1000 })
    setUsed(UNIT)
    expect(await callTool()).toMatchObject({ isError: true, result: { error: 'monthly_limit_reached' } })

    subs.sub_unl_1 = makeSub({ items: { data: [makeItem({ quantity: 2 })] } })
    await webhook({ id: 'evt_up', type: 'customer.subscription.updated', data: { object: makeSub() } })
    for (let i = 0; i < 3; i++) expect(await callTool()).toMatchObject({ isError: false })
    expect(usedNow()).toBe(UNIT + 3)
    expect(freeUsed()).toBe(0)
    await settle(3)
  })

  it('never admits more than the limit from the plan under concurrent calls', async () => {
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    setUsed(UNIT - 2)
    const results = await Promise.all(Array.from({ length: 8 }, () => admitPlanCall('b1')))
    expect(results.filter((r) => r.kind === 'admitted')).toHaveLength(2)
    expect(results.filter((r) => r.kind === 'at_limit')).toHaveLength(6)
    expect(usedNow()).toBe(UNIT)
  })

  it('starts a fresh counter when a renewal moves the period start', async () => {
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub() }
    await syncCallPlanSubscription(subs.sub_unl_1 as never, { syncedAtMs: Date.now() - 2000 })
    setUsed(UNIT)
    expect((await admitPlanCall('b1')).kind).toBe('at_limit')

    const nextStartS = PERIOD_START_S + 30 * 86_400
    await syncCallPlanSubscription(makeSub({ current_period_start: nextStartS, items: { data: [makeItem({ current_period_end: nextStartS + 30 * 86_400 })] } }) as never, {
      syncedAtMs: Date.now() - 1000,
    })
    expect(await admitPlanCall('b1')).toMatchObject({ kind: 'admitted', used: 1, periodStartMs: nextStartS * 1000 })
    expect(usedNow()).toBe(UNIT) // the old period's row is kept as history
    expect(usedNow('b1', nextStartS * 1000)).toBe(1)
  })

  describe('failed calls', () => {
    const listStyles = MCP_TOOLS.find((t) => t.tool.name === 'list_styles')!.tool
    const failNext = (how: 'error' | 'throw') => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      return how === 'error'
        ? vi.spyOn(listStyles, 'run').mockResolvedValueOnce({ ok: false, error: 'not_found' })
        : vi.spyOn(listStyles, 'run').mockRejectedValueOnce(new Error('D1_ERROR'))
    }
    afterEach(() => vi.restoreAllMocks())

    it.each(['error', 'throw'] as const)('a free call that fails with a tool %s does not count, a successful one does', async (how) => {
      setFree(5)
      failNext(how)
      expect(await callTool()).toMatchObject({ isError: true })
      expect(freeUsed()).toBe(5)
      expect(await callTool()).toMatchObject({ isError: false })
      expect(freeUsed()).toBe(6)
      await settle(1)
    })

    it('a call that fails validation does not count', async () => {
      setFree(5)
      expect(await executeMcpTool(mcpActor, 'list_styles', { brandId: 42 })).toMatchObject({ isError: true, result: { error: 'invalid_input' } })
      expect(freeUsed()).toBe(5)
    })

    it.each(['error', 'throw'] as const)('a plan call that fails with a tool %s does not count, a successful one does', async (how) => {
      insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
      setUsed(10)
      failNext(how)
      expect(await callTool()).toMatchObject({ isError: true })
      expect(usedNow()).toBe(10)
      expect(await callTool()).toMatchObject({ isError: false })
      expect(usedNow()).toBe(11)
      await settle(1)
    })

    it('frees the last free call when it fails, and still refuses a user who is out of calls', async () => {
      setFree(FREE_WEEKLY_MCP_LIMIT - 1)
      failNext('error')
      expect(await callTool()).toMatchObject({ isError: true, result: { error: 'not_found' } })
      expect(freeUsed()).toBe(FREE_WEEKLY_MCP_LIMIT - 1)
      expect(await callTool()).toMatchObject({ isError: false })
      expect(freeUsed()).toBe(FREE_WEEKLY_MCP_LIMIT)
      expect(await callTool()).toMatchObject({ isError: true, result: { error: 'weekly_free_limit_reached' } })
      expect(freeUsed()).toBe(FREE_WEEKLY_MCP_LIMIT)
    })

    it('still refuses a plan at its limit, and a failed call there frees its slot', async () => {
      insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
      setUsed(UNIT - 1)
      failNext('throw')
      expect(await callTool()).toMatchObject({ isError: true, result: { error: 'internal_error' } })
      expect(usedNow()).toBe(UNIT - 1)
      expect(await callTool()).toMatchObject({ isError: false })
      expect(await callTool()).toMatchObject({ isError: true, result: { error: 'monthly_limit_reached' } })
      expect(usedNow()).toBe(UNIT)
    })

    it('holds the slot while a call runs, so concurrent calls cannot go over the limit', async () => {
      setFree(FREE_WEEKLY_MCP_LIMIT - 1)
      let finish!: (v: { ok: false; error: string }) => void
      vi.spyOn(listStyles, 'run').mockReturnValueOnce(new Promise((r) => (finish = r)) as never)
      const inFlight = callTool()
      await vi.waitFor(() => expect(freeUsed()).toBe(FREE_WEEKLY_MCP_LIMIT))
      expect(await callTool()).toMatchObject({ isError: true, result: { error: 'weekly_free_limit_reached' } })
      finish({ ok: false, error: 'not_found' })
      expect(await inFlight).toMatchObject({ isError: true })
      expect(freeUsed()).toBe(FREE_WEEKLY_MCP_LIMIT - 1)
    })
  })

  it('writes nothing for self-hosted builds', async () => {
    testEnv.BILLING_ENABLED = 'false'
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    expect(await callTool()).toMatchObject({ isError: false })
    await new Promise((r) => setTimeout(r, 20))
    expect(
      count('agent_call_weekly_usage') + count('agent_call_period_usage') + count('agent_call_free_weekly_usage') + count('agent_call_limit_alert'),
    ).toBe(0)
  })
})

describe('Plan view at the limit', () => {
  it('reports blocked once the period usage reaches the limit, and not after more units', async () => {
    await syncCallPlanSubscription(makeSub() as never, { syncedAtMs: Date.now() })
    setUsed(UNIT)
    expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({ ok: true, plan: { used: UNIT, limit: UNIT, blocked: true } })
    setUsed(5)
    expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({ ok: true, plan: { blocked: false } })
  })
})

describe('Limit reached alert', () => {
  const email = () => {
    const send = vi.fn(async () => ({}))
    testEnv.EMAIL = { send }
    testEnv.EMAIL_FROM = 'hello@glendy.ai'
    return send
  }
  const input = (limit = UNIT) => ({ brandId: 'b1', periodStartMs: PERIOD_START_MS, limit })

  it('emails the brand owner once per period and limit, and again at a higher limit after an upgrade', async () => {
    const send = email()
    await sendCallLimitAlert(input())
    await sendCallLimitAlert(input())
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'dana@example.com',
        subject: 'Dana Studio reached its monthly MCP call limit',
        text: expect.stringMatching(/add a unit \(\+\$20\/mo per 100,000 calls\).*https:\/\/glendy\.ai\/billing\?brand=b1/),
      }),
    )
    expect(alertRows()).toEqual([{ brand_id: 'b1', period_start_ms: PERIOD_START_MS, limit_calls: UNIT, sent_at: expect.any(Number) }])

    await sendCallLimitAlert(input(2 * UNIT))
    expect(send).toHaveBeenCalledTimes(2)
    expect(alertRows().map((r) => r.limit_calls)).toEqual([UNIT, 2 * UNIT])

    await sendCallLimitAlert({ ...input(), periodStartMs: PERIOD_START_MS + 30 * DAY_MS })
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('is sent only when the brand is blocked, not by the call that reaches the limit, and not repeated by blocked calls', async () => {
    const send = email()
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    setUsed(UNIT - 1)
    expect(await executeMcpTool(mcpActor, 'list_styles', { brandId: 'b1' })).toMatchObject({ isError: false })
    await new Promise((r) => setTimeout(r, 20))
    expect(send).not.toHaveBeenCalled()
    for (let i = 0; i < 3; i++) expect(await executeMcpTool(mcpActor, 'list_styles', { brandId: 'b1' })).toMatchObject({ isError: true })
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(send).toHaveBeenCalledTimes(1)
    expect(alertRows()).toHaveLength(1)
  })

  it('records the claim without sent_at when the send fails, and sends nothing a second time', async () => {
    const send = email()
    send.mockRejectedValueOnce(new Error('mail down'))
    await expect(sendCallLimitAlert(input())).resolves.toBeUndefined()
    await sendCallLimitAlert(input())
    expect(send).toHaveBeenCalledTimes(1)
    expect(alertRows()).toEqual([expect.objectContaining({ limit_calls: UNIT, sent_at: null })])
  })

  it('is a clean no-op without email, and while billing is off', async () => {
    await sendCallLimitAlert(input())
    expect(count('agent_call_limit_alert')).toBe(0)
    const send = email()
    testEnv.BILLING_ENABLED = 'false'
    await sendCallLimitAlert(input())
    expect(send).not.toHaveBeenCalled()
    expect(count('agent_call_limit_alert')).toBe(0)
  })
})

describe('Plan renewed email', () => {
  const RENEWED_S = PERIOD_START_S + 3600
  const renewal = (event: Record<string, unknown> = {}, invoice: Record<string, unknown> = {}) =>
    webhook({ id: 'evt_renewal', type: 'invoice.paid', data: { object: { id: 'in_renewal', created: RENEWED_S, billing_reason: 'subscription_cycle', subscription: 'sub_unl_1', ...invoice } }, ...event })
  const settled = () => new Promise((r) => setTimeout(r, 20))
  let send: ReturnType<typeof vi.fn>
  let subs: Record<string, Record<string, unknown>>

  beforeEach(() => {
    send = vi.fn(async () => ({}))
    testEnv.EMAIL = { send }
    testEnv.EMAIL_FROM = 'hello@glendy.ai'
    insertSub('sub_unl_1', 'active', Date.now())
    subs = { sub_unl_1: makeSub({ items: { data: [makeItem({ quantity: 2 })] } }) }
    stubStripe(subs)
  })

  it('goes to the owner and admins once per period, however often Stripe delivers the paid renewal', async () => {
    sqlite.exec(`
      INSERT INTO user (id, name, email, email_verified) VALUES ('u3', 'Mo', 'mo@example.com', 1);
      INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'u2', 'admin'), ('b1', 'u3', 'member');
    `)
    await Promise.all([renewal(), renewal()])
    await renewal({ id: 'evt_again' })
    await settled()
    expect(send.mock.calls.map(([mail]) => mail.to).sort()).toEqual(['dana@example.com', 'eli@example.com'])
    expect(send.mock.calls[0][0]).toMatchObject({
      subject: 'Dana Studio has its full monthly MCP calls again',
      text: "Dana Studio's plan renewed, so all 200,000 monthly MCP calls are available again. See your usage: https://glendy.ai/billing?brand=b1",
    })

    const next = PERIOD_START_S + 30 * 86_400
    subs.sub_unl_1 = makeSub({ current_period_start: next })
    await renewal({}, { created: next + 3600 })
    await settled()
    expect(send).toHaveBeenCalledTimes(4)
  })

  it.each([
    ['a first payment', {}, { billing_reason: 'subscription_create' }],
    ['a plan change', {}, { billing_reason: 'subscription_update' }],
    ['a failed renewal', { type: 'invoice.payment_failed' }, {}],
    ['the new period alone, before its payment', { type: 'customer.subscription.updated', data: { object: makeSub() } }, {}],
    ['the last period’s renewal, paid late or delivered again', {}, { created: PERIOD_START_S - 1 }],
  ])('is not sent for %s', async (_, event, invoice) => {
    expect((await renewal(event, invoice)).status).toBe(200)
    await settled()
    expect(send).not.toHaveBeenCalled()
  })

  it('waits for the payment that ends a past due renewal', async () => {
    subs.sub_unl_1 = makeSub({ status: 'past_due' })
    await renewal({ type: 'invoice.payment_failed' })
    await renewal()
    await settled()
    expect(send).not.toHaveBeenCalled()
    subs.sub_unl_1 = makeSub()
    await renewal()
    await settled()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('never fails the webhook, and is not sent again after a failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    send.mockRejectedValueOnce(new Error('mail down'))
    expect((await renewal()).status).toBe(200)
    await settled()
    expect((await renewal()).status).toBe(200)
    await settled()
    expect(send).toHaveBeenCalledTimes(1)
  })
})

describe('Billing analytics', () => {
  const CHECKOUT_ID = '3f0c8a52-6a5e-4c0b-9d53-0a4c1d1c7a11'
  const createdS = Math.floor(Date.now() / 1000) - 3600
  type Sent = { distinctId: string; event: string; properties: Record<string, unknown>; timestamp?: Date }

  function capture(captureImmediate: (event: Sent) => Promise<void> = async () => {}) {
    const spy = vi.fn(captureImmediate)
    getServerPostHog.mockReturnValue({ captureImmediate: spy })
    return spy
  }
  const settle = () => new Promise((r) => setTimeout(r, 5))
  const names = (spy: ReturnType<typeof capture>) => spy.mock.calls.map(([e]) => e.event)
  const session = (overrides: Record<string, unknown> = {}) => ({
    id: 'cs_unl_1',
    livemode: false,
    mode: 'subscription',
    subscription: 'sub_unl_1',
    payment_status: 'paid',
    customer_details: { email: 'dana@example.com', name: 'Dana' },
    metadata: { kind: CALL_PLAN_KIND, brand_id: 'b1', user_id: 'u1', checkout_id: CHECKOUT_ID },
    ...overrides,
  })
  const deliver = async (id: string, type: string, object: Record<string, unknown>, previous_attributes?: Record<string, unknown>) => {
    const res = await webhook({ id, type, created: createdS, data: { object, previous_attributes } })
    await settle()
    return res.status
  }
  const plan = (quantity = 1) => ({ brand_id: 'b1', plan: 'agent_call_plan', quantity, list_price_cents: quantity * 2000 })

  it('sends checkout_started once a session opens, with the id its cancel link and metadata carry', async () => {
    const spy = capture()
    const calls = stubStripe({})
    await startCallPlanCheckout(eli, { brandId: 'b1', quantity: 1 })
    await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 3 })
    await settle()
    const body = calls.find((c) => c.url.endsWith('/v1/checkout/sessions'))!.body
    const checkoutId = body.get('metadata[checkout_id]')
    expect(body.get('cancel_url')).toBe(`https://glendy.ai/billing?brand=b1&plan=canceled&checkout=${checkoutId}`)
    expect(spy.mock.calls).toEqual([[{ distinctId: 'u1', event: 'checkout_started', properties: { ...plan(3), checkout_id: checkoutId }, timestamp: undefined }]])
  })

  it('sends nothing when Stripe refuses the session', async () => {
    const spy = capture()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stubStripe({}, { sessionLivemode: true })
    await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })
    await settle()
    expect(spy).not.toHaveBeenCalled()
  })

  it('counts a completed Checkout once across repeated and concurrent deliveries, with no customer details', async () => {
    const spy = capture()
    stubStripe({ sub_unl_1: makeSub({ items: { data: [makeItem({ quantity: 2 })] } }) })
    await Promise.all([deliver('evt_1', 'checkout.session.completed', session()), deliver('evt_1', 'checkout.session.completed', session())])
    await deliver('evt_1', 'checkout.session.completed', session())
    await deliver('evt_2', 'customer.subscription.created', makeSub())
    await deliver('evt_3', 'invoice.paid', { id: 'in_1', subscription: 'sub_unl_1' })
    expect(spy.mock.calls).toEqual([
      [{ distinctId: 'u1', event: 'checkout_completed', properties: { ...plan(2), checkout_id: CHECKOUT_ID, payment_status: 'paid' }, timestamp: new Date(createdS * 1000) }],
    ])
  })

  it('counts a delivery that failed only when its retry succeeds', async () => {
    const spy = capture()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const subs: Record<string, Record<string, unknown>> = {}
    stubStripe(subs)
    expect(await deliver('evt_1', 'checkout.session.completed', session())).toBe(500)
    expect(spy).not.toHaveBeenCalled()
    subs.sub_unl_1 = makeSub()
    expect(await deliver('evt_1', 'checkout.session.completed', session())).toBe(200)
    expect(names(spy)).toEqual(['checkout_completed'])
  })

  it('counts a delayed payment when it succeeds, not when the session completes unpaid', async () => {
    const spy = capture()
    stubStripe({ sub_unl_1: makeSub() })
    await deliver('evt_1', 'checkout.session.completed', session({ payment_status: 'unpaid' }))
    expect(spy).not.toHaveBeenCalled()
    await deliver('evt_2', 'checkout.session.async_payment_succeeded', session())
    expect(names(spy)).toEqual(['checkout_completed'])
  })

  it('counts an abandoned Checkout once: page reloads and the later expiry add nothing', async () => {
    const spy = capture()
    expect(await recordCheckoutCanceled(eli, { brandId: 'b1', checkoutId: CHECKOUT_ID })).toEqual({ ok: false, error: 'not_found' })
    await settle()
    expect(spy).not.toHaveBeenCalled()
    for (let i = 0; i < 2; i++) {
      expect(await recordCheckoutCanceled(dana, { brandId: 'b1', checkoutId: CHECKOUT_ID })).toEqual({ ok: true })
      await settle()
    }
    await deliver('evt_1', 'checkout.session.expired', session({ subscription: null, payment_status: 'unpaid' }))
    expect(spy.mock.calls.map(([e]) => [e.event, e.properties])).toEqual([['checkout_canceled', { brand_id: 'b1', checkout_id: CHECKOUT_ID, reason: 'returned' }]])
  })

  it('counts a Checkout closed without the cancel link when it expires, and ignores other products', async () => {
    const spy = capture()
    await deliver('evt_0', 'checkout.session.expired', session({ metadata: { kind: 'other', brand_id: 'b1', user_id: 'u1' } }))
    // A session opened before this change has no checkout_id.
    const old = session({ subscription: null, metadata: { kind: CALL_PLAN_KIND, brand_id: 'b1', user_id: 'u1' } })
    await deliver('evt_1', 'checkout.session.expired', old)
    await deliver('evt_1', 'checkout.session.expired', old)
    expect(spy.mock.calls.map(([e]) => e.properties)).toEqual([{ brand_id: 'b1', checkout_id: 'cs_unl_1', reason: 'expired' }])
  })

  it.each([
    ['subscription_upgraded', { items: { data: [makeItem({ quantity: 3 })] } }, { items: { data: [makeItem({ quantity: 1 })] } }, { ...plan(3), previous_quantity: 1 }],
    ['subscription_downgraded', { items: { data: [makeItem({ quantity: 1 })] } }, { items: { data: [makeItem({ quantity: 2 })] } }, { ...plan(1), previous_quantity: 2 }],
    ['subscription_cancel_scheduled', { cancel_at: FUTURE_S }, { cancel_at: null }, plan()],
    ['subscription_cancel_scheduled', { cancel_at_period_end: true, cancel_at: FUTURE_S }, { cancel_at_period_end: false, cancel_at: null }, plan()],
    ['subscription_resumed', { cancel_at: null }, { cancel_at: FUTURE_S }, plan()],
  ])('sends %s once, even when the portal return saved the change first', async (name, now, before, properties) => {
    const sub = makeSub(now)
    stubStripe({ sub_unl_1: sub })
    await syncCallPlanSubscription(sub as never, { syncedAtMs: Date.now() })
    const spy = capture()
    await deliver('evt_1', 'customer.subscription.updated', sub, before)
    await deliver('evt_1', 'customer.subscription.updated', sub, before)
    expect(spy.mock.calls.map(([e]) => [e.distinctId, e.event, e.properties])).toEqual([['u1', name, properties]])
    // The same change made again later is a new Stripe event, so it counts again.
    await deliver('evt_2', 'customer.subscription.updated', sub, before)
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('sends nothing for a renewal, whose items change only their period', async () => {
    const spy = capture()
    stubStripe({ sub_unl_1: makeSub() })
    await deliver('evt_1', 'customer.subscription.updated', makeSub(), { items: { data: [makeItem({ current_period_end: PERIOD_START_S })] } })
    expect(spy).not.toHaveBeenCalled()
  })

  it('sends the end of a subscription once, and every failed payment attempt', async () => {
    const spy = capture()
    const ended = makeSub({ status: 'canceled', cancellation_details: { reason: 'payment_failed', comment: 'private words' } })
    stubStripe({ sub_unl_1: ended })
    for (const attempt of [1, 2]) await deliver(`evt_f${attempt}`, 'invoice.payment_failed', { id: 'in_1', attempt_count: attempt, parent: { subscription_details: { subscription: 'sub_unl_1', metadata: { kind: CALL_PLAN_KIND } } } })
    await deliver('evt_d', 'customer.subscription.deleted', ended)
    await deliver('evt_d', 'customer.subscription.deleted', ended)
    expect(spy.mock.calls.map(([e]) => [e.event, e.properties])).toEqual([
      ['subscription_payment_failed', { ...plan(), attempt: 1 }],
      ['subscription_payment_failed', { ...plan(), attempt: 2 }],
      ['subscription_ended', { ...plan(), reason: 'payment_failed' }],
    ])
  })

  it('sends billing_portal_opened with the page it lands on', async () => {
    const spy = capture()
    stubStripe({})
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    await openCallPlanPortal(dana, { brandId: 'b1' })
    await openCallPlanPortal(dana, { brandId: 'b1', flow: 'update' })
    await settle()
    expect(spy.mock.calls.map(([e]) => [e.event, e.properties])).toEqual([
      ['billing_portal_opened', { brand_id: 'b1', flow: 'home' }],
      ['billing_portal_opened', { brand_id: 'b1', flow: 'update' }],
    ])
  })

  it('sends free_weekly_limit_reached once a week however many calls are refused', async () => {
    const spy = capture()
    const now = new Date()
    const { startMs } = mcpWeekWindow(now)
    const spend = (weekStartMs: number) => sqlite.prepare(`INSERT INTO agent_call_free_weekly_usage (user_id, week_start_ms, call_count) VALUES ('u1', ?, ?)`).run(weekStartMs, FREE_WEEKLY_MCP_LIMIT - 1)
    spend(startMs)
    expect((await admitAgentCall(dana, 'b1', now)).ok).toBe(true)
    await settle()
    expect(spy).not.toHaveBeenCalled()
    for (let i = 0; i < 3; i++) expect(await admitAgentCall(dana, 'b1', now)).toMatchObject({ error: 'weekly_free_limit_reached' })
    await settle()
    expect(spy.mock.calls.map(([e]) => [e.distinctId, e.event, e.properties])).toEqual([['u1', 'free_weekly_limit_reached', { brand_id: 'b1', limit: FREE_WEEKLY_MCP_LIMIT }]])
    const nextWeek = new Date(now.getTime() + 7 * DAY_MS)
    spend(mcpWeekWindow(nextWeek).startMs)
    for (let i = 0; i < 2; i++) await admitAgentCall(dana, 'b1', nextWeek)
    await settle()
    expect(spy).toHaveBeenCalledTimes(2)
  })

  describe.each([
    ['is not configured', () => getServerPostHog.mockReturnValue(undefined)],
    ['cannot be created', () => getServerPostHog.mockImplementation(() => { throw new Error('bad host') })],
    ['throws', () => capture(() => { throw new Error('PostHog broke') })],
    ['rejects', () => capture(() => Promise.reject(new Error('PostHog is down')))],
    ['never answers', () => capture(() => new Promise(() => {}))],
    ['has no claim table', () => { capture(); sqlite.exec('DROP TABLE billing_analytics_event') }],
  ])('when PostHog %s', (_, arrange) => {
    it('Checkout, the cancel return, webhooks, the portal and call admission all answer as before', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      arrange()
      const sub = makeSub()
      stubStripe({ sub_unl_1: sub })
      expect((await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })).ok).toBe(true)
      expect(await recordCheckoutCanceled(dana, { brandId: 'b1', checkoutId: CHECKOUT_ID })).toEqual({ ok: true })
      expect(await deliver('evt_1', 'checkout.session.completed', session())).toBe(200)
      expect(subRow()).toMatchObject({ status: 'active', quantity: 1 })
      expect(await deliver('evt_2', 'checkout.session.expired', session())).toBe(200)
      expect(await deliver('evt_3', 'customer.subscription.updated', sub, { cancel_at: FUTURE_S })).toBe(200)
      expect((await openCallPlanPortal(dana, { brandId: 'b1' })).ok).toBe(true)
      expect((await admitAgentCall(dana, 'b1')).ok).toBe(true)
    })
  })

  it('claims nothing in D1 while PostHog is not configured', async () => {
    getServerPostHog.mockReturnValue(undefined)
    await recordCheckoutCanceled(dana, { brandId: 'b1', checkoutId: CHECKOUT_ID })
    await settle()
    expect(count('billing_analytics_event')).toBe(0)
  })
})

describe('free weekly limit email nudge and /billing/upgrade link', () => {
  const freeAlertRows = () =>
    sqlite.prepare(`SELECT user_id, week_start_ms, sent_at FROM agent_call_free_weekly_alert`).all() as {
      user_id: string
      week_start_ms: number
      sent_at: number | null
    }[]

  it('emails the user once per week across brands on first free limit refusal, never blocks on failure, and sends again next week', async () => {
    const send = vi.fn().mockResolvedValue(undefined)
    testEnv.EMAIL = { send }
    testEnv.EMAIL_FROM = 'noreply@glendy.ai'
    sqlite.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b3', 'u1', 'Dana Second')`)
    const now = new Date()
    const { startMs } = mcpWeekWindow(now)
    sqlite.prepare(`INSERT INTO agent_call_free_weekly_usage (user_id, week_start_ms, call_count) VALUES ('u1', ?, ?)`).run(startMs, FREE_WEEKLY_MCP_LIMIT)

    expect(await admitAgentCall(dana, 'b1', now)).toMatchObject({ ok: false, error: 'weekly_free_limit_reached' })
    expect(await admitAgentCall(dana, 'b1', now)).toMatchObject({ ok: false, error: 'weekly_free_limit_reached' })
    expect(await admitAgentCall(dana, 'b3', now)).toMatchObject({ ok: false, error: 'weekly_free_limit_reached' })
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][0]).toMatchObject({
      to: 'dana@example.com',
      subject: 'You just hit your weekly limit on Glendy.',
      text: expect.stringMatching(/100 free glendy MCP calls.*00:00 UTC.*\$20\/mo for 100,000 MCP calls.*https:\/\/glendy\.ai\/billing\/upgrade\?brand=b1/s),
      html: expect.stringContaining('href="https://glendy.ai/billing/upgrade?brand=b1"'),
    })
    expect(freeAlertRows()).toHaveLength(1)
    expect(freeAlertRows()[0].sent_at).not.toBeNull()

    // Next week gets a fresh nudge.
    const nextWeek = new Date(now.getTime() + 7 * DAY_MS)
    const nextStart = mcpWeekWindow(nextWeek).startMs
    sqlite.prepare(`INSERT INTO agent_call_free_weekly_usage (user_id, week_start_ms, call_count) VALUES ('u1', ?, ?)`).run(nextStart, FREE_WEEKLY_MCP_LIMIT)
    expect(await admitAgentCall(dana, 'b1', nextWeek)).toMatchObject({ ok: false, error: 'weekly_free_limit_reached' })
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  })

  it('swallows email send failures without breaking the MCP refusal', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const send = vi.fn().mockRejectedValue(new Error('SMTP down'))
    testEnv.EMAIL = { send }
    testEnv.EMAIL_FROM = 'noreply@glendy.ai'
    const now = new Date()
    sqlite.prepare(`INSERT INTO agent_call_free_weekly_usage (user_id, week_start_ms, call_count) VALUES ('u1', ?, ?)`).run(mcpWeekWindow(now).startMs, FREE_WEEKLY_MCP_LIMIT)

    expect(await admitAgentCall(dana, 'b1', now)).toMatchObject({ ok: false, error: 'weekly_free_limit_reached' })
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(freeAlertRows()).toMatchObject([{ user_id: 'u1', sent_at: null }])
  })

  it('redirects signed-out visitors to /login?next=... and returns 404 when billing is off', async () => {
    verifiedUserFromHeaders.mockResolvedValue(null)
    const res = await handleUpgradeRequest(new Request('https://glendy.ai/billing/upgrade?brand=b1'))
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/login?next=%2Fbilling%2Fupgrade%3Fbrand%3Db1')
    expect(res.headers.get('cache-control')).toBe('no-store')

    const noBrand = await handleUpgradeRequest(new Request('https://glendy.ai/billing/upgrade'))
    expect(noBrand.status).toBe(302)
    expect(noBrand.headers.get('location')).toBe('/login?next=%2Fbilling%2Fupgrade')

    testEnv.BILLING_ENABLED = 'false'
    const off = await handleUpgradeRequest(new Request('https://glendy.ai/billing/upgrade?brand=b1'))
    expect(off.status).toBe(404)
  })

  it('redirects a signed-in brand owner straight to Stripe Checkout and falls back to /billing when needed', async () => {
    stubStripe({})
    verifiedUserFromHeaders.mockResolvedValue({ id: 'u1', email: 'dana@example.com', emailVerified: true })

    // Explicit owned brand -> Stripe Checkout.
    const direct = await handleUpgradeRequest(new Request('https://glendy.ai/billing/upgrade?brand=b1'))
    expect(direct.status).toBe(302)
    expect(direct.headers.get('location')).toBe('https://checkout.stripe.com/c/pay/cs_unl_1')
    expect(direct.headers.get('cache-control')).toBe('no-store')

    // No brand query + single owned brand -> Stripe Checkout.
    const single = await handleUpgradeRequest(new Request('https://glendy.ai/billing/upgrade'))
    expect(single.status).toBe(302)
    expect(single.headers.get('location')).toBe('https://checkout.stripe.com/c/pay/cs_unl_1')

    // Unowned brand -> fallback to /billing without leaking brand existence.
    const unowned = await handleUpgradeRequest(new Request('https://glendy.ai/billing/upgrade?brand=b2'))
    expect(unowned.status).toBe(302)
    expect(unowned.headers.get('location')).toBe('/billing')

    // Already subscribed brand -> fallback to /billing?brand=b1.
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    const subscribed = await handleUpgradeRequest(new Request('https://glendy.ai/billing/upgrade?brand=b1'))
    expect(subscribed.status).toBe(302)
    expect(subscribed.headers.get('location')).toBe('/billing?brand=b1')

    // Multiple brands with no ?brand= param -> fallback to /billing to pick one.
    sqlite.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b3', 'u1', 'Dana Second')`)
    const pick = await resolveUpgradeDestination(dana)
    expect(pick).toEqual({ kind: 'billing_page', reason: 'pick_brand' })

    // Checkout unavailable (missing price ID) -> fallback to /billing?brand=b3.
    testEnv.STRIPE_CALL_PLAN_PRICE_ID = ''
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const unavailable = await handleUpgradeRequest(new Request('https://glendy.ai/billing/upgrade?brand=b3'))
    expect(unavailable.status).toBe(302)
    expect(unavailable.headers.get('location')).toBe('/billing?brand=b3')

    // Zero brands -> fallback to /billing.
    sqlite.exec(`INSERT INTO user (id, name, email) VALUES ('u3', 'NoBrand', 'nobrand@example.com')`)
    expect(await resolveUpgradeDestination({ userId: 'u3' })).toEqual({ kind: 'billing_page', reason: 'no_brand' })
  })
})
