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
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('not used')) }))
vi.mock('#/server/carousel/browser', () => ({ screenshotPages: async () => [] }))

const { creditBrandAgentCalls, getBrandCallBalance } = await import('./agent-calls')
const {
  admitPlanCall,
  CALL_PLAN_KIND,
  getCallPlan,
  isCallPlanEntitled,
  openCallPlanPortal,
  sendCallLimitAlert,
  setCallPlanCancelAtPeriodEnd,
  setCallPlanQuantity,
  startCallPlanCheckout,
  syncCallPlanSubscription,
} = await import('./call-plan')
const { receiveStripeWebhook } = await import('./webhook-route')
const { executeMcpTool } = await import('#/server/mcp/tools')

const dana = { userId: 'u1' }
const eli = { userId: 'u2' }
const mcpActor = { userId: 'u1', via: 'mcp' as const, runId: 'run_1', grantId: 'grant_1' }
const WEBHOOK_SECRET = 'whsec_call_plan_unit_secret'
const DAY_MS = 86_400_000
const FUTURE_S = Math.floor((Date.now() + 20 * DAY_MS) / 1000)
const PERIOD_START_S = Math.floor((Date.now() - 10 * DAY_MS) / 1000)
const PERIOD_START_MS = PERIOD_START_S * 1000
const UNIT = 1_000_000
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
  return { id: 'si_1', quantity: 1, current_period_end: FUTURE_S, price: { currency: 'usd', unit_amount: 2000, recurring: { interval: 'month' } }, ...overrides }
}

/** Answers Stripe's API from `subs` by id; records every request. `declineUpdates` answers subscription updates with a 402. */
function stubStripe(subs: Record<string, Record<string, unknown>>, { declineUpdates = false } = {}) {
  const calls: { method: string; url: string; body: URLSearchParams }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    calls.push({ method, url, body: new URLSearchParams(String(init?.body ?? '')) })
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
    if (url.endsWith('/v1/customers')) return json({ id: 'cus_dana' })
    if (url.endsWith('/v1/checkout/sessions')) return json({ id: 'cs_unl_1', url: 'https://checkout.stripe.com/c/pay/cs_unl_1', livemode: false })
    if (url.endsWith('/v1/billing_portal/sessions')) return json({ url: 'https://billing.stripe.com/p/session/test_1' })
    const subId = url.match(/\/v1\/subscriptions\/([^/?]+)/)?.[1]
    if (subId && subs[subId]) {
      if (method === 'POST') {
        if (declineUpdates) return new Response(JSON.stringify({ error: { message: 'Your card was declined.' } }), { status: 402 })
        const body = new URLSearchParams(String(init?.body))
        const quantity = body.get('items[0][quantity]')
        const items = subs[subId].items as { data: Record<string, unknown>[] }
        subs[subId] = {
          ...subs[subId],
          cancel_at_period_end: body.get('cancel_at_period_end') === 'true',
          ...(quantity && { items: { data: [{ ...items.data[0], quantity: Number(quantity) }] } }),
        }
      }
      return json(subs[subId])
    }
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
  testEnv.AI_WALLET_ENABLED = 'false'
  testEnv.BYOM_ENABLED = 'false'
  testEnv.GLENDY_AGENT_ENABLED = 'false'
  testEnv.BETTER_AUTH_URL = 'https://glendy.ai'
  testEnv.STRIPE_SECRET_KEY = 'sk_test_call_plan_123'
  testEnv.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
  testEnv.SLACK_BOT_TOKEN = undefined
  testEnv.EMAIL = undefined
  testEnv.EMAIL_FROM = undefined
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1), ('u2', 'Eli', 'eli@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio'), ('b2', 'u2', 'Eli Studio');
    UPDATE user SET starter_grant_claimed_at = 1;
  `)
})

afterEach(() => {
  vi.restoreAllMocks()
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

  it('is off while billing is off or legacy BYOM mode is on', async () => {
    insertSub('sub_x', 'active', Date.now() + DAY_MS)
    testEnv.BILLING_ENABLED = 'false'
    expect((await admitPlanCall('b1')).kind).toBe('none')
    testEnv.BILLING_ENABLED = 'true'
    testEnv.BYOM_ENABLED = 'true'
    expect((await admitPlanCall('b1')).kind).toBe('none')
    expect(count('agent_call_period_usage')).toBe(0)
  })

  it('leaves a subscription without a synced period start to the prepaid balance', async () => {
    insertSub('sub_x', 'active', Date.now() + DAY_MS)
    sqlite.exec(`UPDATE agent_call_subscription SET current_period_start = NULL`)
    expect((await admitPlanCall('b1')).kind).toBe('none')
  })
})

describe('Call plan Checkout, cancel and portal', () => {
  it('opens a $20/unit/month test-mode subscription Checkout for N units tied to the brand, owner only, once per brand', async () => {
    const calls = stubStripe({})
    expect(await startCallPlanCheckout(eli, { brandId: 'b1', quantity: 1 })).toEqual({ ok: false, error: 'not_found' })
    expect(await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 3 })).toEqual({ ok: true, checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_unl_1' })

    const session = calls.find((c) => c.url.endsWith('/v1/checkout/sessions'))!.body
    expect(session.get('mode')).toBe('subscription')
    expect(session.get('line_items[0][quantity]')).toBe('3')
    expect(session.get('line_items[0][price_data][unit_amount]')).toBe('2000')
    expect(session.get('line_items[0][price_data][currency]')).toBe('usd')
    expect(session.get('line_items[0][price_data][recurring][interval]')).toBe('month')
    expect(session.get('line_items[0][price_data][product_data][name]')).toBe('glendy MCP calls · 1M per month (Dana Studio)')
    expect(session.get('metadata[kind]')).toBe('agent_call_plan')
    expect(session.get('metadata[brand_id]')).toBe('b1')
    expect(session.get('subscription_data[metadata][kind]')).toBe('agent_call_plan')
    expect(session.get('subscription_data[metadata][brand_id]')).toBe('b1')
    expect(session.get('success_url')).toBe('https://glendy.ai/billing?brand=b1&plan=success')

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

  it('accepts a large quantity: there is no product cap', async () => {
    const calls = stubStripe({})
    expect((await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 250 })).ok).toBe(true)
    expect(calls.find((c) => c.url.endsWith('/v1/checkout/sessions'))!.body.get('line_items[0][quantity]')).toBe('250')
  })

  it('refuses a live key before any request, and is billing_off for self-hosted builds', async () => {
    testEnv.STRIPE_SECRET_KEY = 'sk_live_forbidden'
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect(await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })).toEqual({ ok: false, error: 'checkout_failed' })
    expect(fetchSpy).not.toHaveBeenCalled()
    testEnv.BILLING_ENABLED = 'false'
    expect(await startCallPlanCheckout(dana, { brandId: 'b1', quantity: 1 })).toEqual({ ok: false, error: 'billing_off' })
    expect(await getCallPlan(dana, { brandId: 'b1' })).toEqual({ ok: false, error: 'billing_off' })
    expect(await setCallPlanQuantity(dana, { brandId: 'b1', quantity: 2 })).toEqual({ ok: false, error: 'billing_off' })
  })

  it('cancels at period end and resumes through Stripe, and opens the portal, for the owner only', async () => {
    const subs = { sub_unl_1: makeSub() }
    const calls = stubStripe(subs)
    await syncCallPlanSubscription(subs.sub_unl_1 as never, { syncedAtMs: Date.now() - 1000 })

    expect(await setCallPlanCancelAtPeriodEnd(eli, { brandId: 'b1', cancelAtPeriodEnd: true })).toEqual({ ok: false, error: 'not_found' })
    const canceled = await setCallPlanCancelAtPeriodEnd(dana, { brandId: 'b1', cancelAtPeriodEnd: true })
    expect(canceled).toMatchObject({ ok: true, plan: { status: 'active', entitled: true, cancelAtPeriodEnd: true } })
    expect((await admitPlanCall('b1')).kind).toBe('admitted')
    const resumed = await setCallPlanCancelAtPeriodEnd(dana, { brandId: 'b1', cancelAtPeriodEnd: false })
    expect(resumed).toMatchObject({ ok: true, plan: { cancelAtPeriodEnd: false } })

    expect(await openCallPlanPortal(eli, { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await openCallPlanPortal(dana, { brandId: 'b1' })).toEqual({ ok: true, portalUrl: 'https://billing.stripe.com/p/session/test_1' })
    expect(calls.find((c) => c.url.endsWith('/v1/billing_portal/sessions'))!.body.get('customer')).toBe('cus_dana')
  })
})

describe('Call plan webhooks and sync', () => {
  it('syncs Checkout completion, renewal, payment failure and deletion from Stripe, idempotently', async () => {
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub({ items: { data: [makeItem({ quantity: 2 })] } }) }
    stubStripe(subs)
    const completed = {
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_unl_1', mode: 'subscription', subscription: 'sub_unl_1', metadata: { kind: CALL_PLAN_KIND, brand_id: 'b1', user_id: 'u1' } } },
    }
    expect((await webhook(completed)).status).toBe(200)
    expect((await webhook(completed)).status).toBe(200)
    expect(count('agent_call_subscription')).toBe(1)
    expect(subRow()).toMatchObject({ status: 'active', brand_id: 'b1', stripe_checkout_session_id: 'cs_unl_1', quantity: 2, current_period_start: PERIOD_START_MS })
    expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({
      ok: true,
      plan: { status: 'active', entitled: true, quantity: 2, limit: 2 * UNIT, used: 0, atLimit: false, prepaidCalls: 0, blocked: false, minQuantity: 1 },
    })

    subs.sub_unl_1 = makeSub({ status: 'past_due' })
    await webhook({ id: 'evt_2', type: 'invoice.payment_failed', data: { object: { id: 'in_1', subscription: 'sub_unl_1' } } })
    expect(subRow()?.status).toBe('past_due')
    expect((await admitPlanCall('b1')).kind).toBe('none')
    expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({ ok: true, plan: { status: 'past_due', entitled: false } })

    subs.sub_unl_1 = makeSub({ status: 'active' })
    await webhook({ id: 'evt_3', type: 'invoice.paid', data: { object: { id: 'in_2', parent: { subscription_details: { subscription: 'sub_unl_1' } } } } })
    expect(subRow()?.status).toBe('active')

    // A stale event body never matters: every event re-reads Stripe, which says canceled.
    subs.sub_unl_1 = makeSub({ status: 'canceled', ended_at: Math.floor(Date.now() / 1000) })
    await webhook({ id: 'evt_4', type: 'customer.subscription.deleted', data: { object: makeSub({ status: 'canceled' }) } })
    await webhook({ id: 'evt_5', type: 'customer.subscription.updated', data: { object: makeSub({ status: 'active' }) } })
    expect(subRow()?.status).toBe('canceled')
    expect(await getCallPlan(dana, { brandId: 'b1' })).toEqual({ ok: true, plan: null })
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
    expect(await sync({ items: { data: [makeItem({ price: { currency: 'usd', unit_amount: 100, recurring: { interval: 'month' } } })] } })).toBeNull()
    for (const quantity of [0, -1, 1.5, null, undefined, 1_000_001]) expect(await sync({ items: { data: [makeItem({ quantity })] } })).toBeNull()
    expect(await sync({ metadata: { kind: 'byom_subscription', user_id: 'u1' } })).toBeNull()
    expect(count('agent_call_subscription')).toBe(0)
    await sync({})
    expect(await sync({ metadata: { kind: CALL_PLAN_KIND, brand_id: 'b2', user_id: 'u1' } }, Date.now() + 1)).toBeNull()
    expect(subRow()?.brand_id).toBe('b1')
  })

  it('leaves BYOM and call pack events to their own handlers', async () => {
    const fetchSpy = stubStripe({ sub_byom: makeSub({ id: 'sub_byom', metadata: { kind: 'byom_subscription', user_id: 'u1', interval: 'month' } }) })
    // A BYOM subscription event while BYOM is off: not ours, so no Stripe read and no rows.
    await webhook({ id: 'evt_b', type: 'customer.subscription.updated', data: { object: { id: 'sub_byom', metadata: { kind: 'byom_subscription' } } } })
    await webhook({ id: 'evt_i', type: 'invoice.paid', data: { object: { id: 'in_b', subscription: 'sub_byom' } } })
    expect(fetchSpy).toHaveLength(0)
    expect(count('agent_call_subscription') + count('byom_subscription')).toBe(0)

    // An agent call pack purchase still credits through its own handler.
    sqlite.exec(`INSERT INTO agent_call_purchase (id, brand_id, user_id, amount_cents, calls, status) VALUES ('p1', 'b1', 'u1', 500, 5000, 'open')`)
    await webhook({
      id: 'evt_p',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_p1',
          mode: 'payment',
          payment_status: 'paid',
          currency: 'usd',
          amount_subtotal: 500,
          amount_total: 500,
          client_reference_id: 'p1',
          metadata: { kind: 'agent_call_purchase', purchase_id: 'p1', brand_id: 'b1' },
          total_details: { amount_tax: 0 },
          invoice: null,
          payment_intent: null,
        },
      },
    })
    expect(await getBrandCallBalance('b1')).toBe(5000)
    expect(count('agent_call_subscription')).toBe(0)

    // With legacy BYOM on, call plan events are ignored and BYOM refuses the call plan subscription.
    testEnv.BYOM_ENABLED = 'true'
    const subs = { sub_unl_1: makeSub() }
    stubStripe(subs)
    await webhook({ id: 'evt_u', type: 'customer.subscription.updated', data: { object: makeSub() } })
    expect(count('agent_call_subscription') + count('byom_subscription')).toBe(0)
  })
})

describe('Metering with the call plan (executeMcpTool)', () => {
  const callTool = () => executeMcpTool(mcpActor, 'list_styles', { brandId: 'b1' })
  const settle = (n: number) => vi.waitFor(() => expect(weekCount()).toBe(n))

  it('counts calls against the plan without spending the prepaid balance while entitled, spends it again after, and counts every admitted call', async () => {
    sqlite.exec(`
      INSERT INTO agent_call_balance (brand_id, calls) VALUES ('b1', 0);
      INSERT INTO agent_call_ledger (id, brand_id, kind, calls, idempotency_key) VALUES ('l1', 'b1', 'adjustment', 3, 'adj:l1');
      UPDATE user SET starter_grant_claimed_at = 1 WHERE id = 'u1';
    `)
    expect(await getBrandCallBalance('b1')).toBe(3)

    // Pay-as-you-go: one debit, one weekly count.
    expect((await callTool()).kind === 'result' && (await getBrandCallBalance('b1'))).toBe(2)
    await settle(1)

    // Subscribed: no debits, every call counted against the period.
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS, true)
    for (let i = 0; i < 4; i++) expect(await callTool()).toMatchObject({ kind: 'result', isError: false })
    expect(await getBrandCallBalance('b1')).toBe(2)
    expect(usedNow()).toBe(4)
    await settle(5)

    // Plan ends: the saved balance is spent again, then out_of_calls, which is not counted.
    sqlite.exec(`UPDATE agent_call_subscription SET status = 'canceled'`)
    await callTool()
    await callTool()
    expect(await getBrandCallBalance('b1')).toBe(0)
    await settle(7)
    expect(await callTool()).toMatchObject({ isError: true, result: { error: 'out_of_calls' } })
    await new Promise((r) => setTimeout(r, 20))
    expect(weekCount()).toBe(7)

    // Brand-less discovery, invalid input, and another user's brand are not counted.
    await executeMcpTool(mcpActor, 'list_brands', {})
    await executeMcpTool(mcpActor, 'list_styles', { brandId: 42 })
    await executeMcpTool(mcpActor, 'list_styles', { brandId: 'b2' })
    await new Promise((r) => setTimeout(r, 20))
    expect(weekCount('b1')).toBe(7)
    expect(weekCount('b2')).toBe(0)
  })

  const credit = (calls: number, key: string) => creditBrandAgentCalls({ brandId: 'b1', kind: 'purchase', calls, idempotencyKey: key })
  const email = () => {
    const send = vi.fn(async () => ({}))
    testEnv.EMAIL = { send }
    testEnv.EMAIL_FROM = 'hello@glendy.ai'
    return send
  }

  it('admits calls up to exactly quantity x 1M from the plan, then spills into prepaid calls, then blocks with monthly_limit_reached', async () => {
    const send = email()
    await credit(2, 'p1')
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    setUsed(UNIT - 2)

    expect(await admitPlanCall('b1')).toEqual({ kind: 'admitted', used: UNIT - 1, limit: UNIT, periodStartMs: PERIOD_START_MS })
    // The call that reaches the limit is still the plan's: no debit, no email.
    expect(await callTool()).toMatchObject({ isError: false })
    expect([usedNow(), await getBrandCallBalance('b1')]).toEqual([UNIT, 2])

    // Spillover: the plan stays at its limit, the prepaid balance pays, nobody is emailed.
    expect(await callTool()).toMatchObject({ isError: false })
    expect(await callTool()).toMatchObject({ isError: false })
    expect([usedNow(), await getBrandCallBalance('b1')]).toEqual([UNIT, 0])
    await settle(3)
    expect(send).not.toHaveBeenCalled()
    expect(alertRows()).toEqual([])

    // Both spent: blocked, and the owner hears about it once.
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
          message: expect.stringMatching(/1,000,000 \/ 1,000,000.*no pay-as-you-go calls left.*\+\$20\/mo per 1M calls.*pay-as-you-go pack \(from \$5\)/),
        },
      })
    }
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(send).toHaveBeenCalledTimes(1)
    expect(alertRows()).toHaveLength(1)
    expect(usedNow()).toBe(UNIT)
    expect(await getBrandCallBalance('b1')).toBe(0)
    expect(weekCount()).toBe(3)

    // Buying a pack unblocks at once, and the calls it admits come out of the pack.
    await credit(5000, 'pack')
    expect(await callTool()).toMatchObject({ isError: false })
    expect([usedNow(), await getBrandCallBalance('b1')]).toEqual([UNIT, 4999])
    await settle(4)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('draws from the expanded plan first after an upgrade, and leaves the prepaid balance untouched', async () => {
    await credit(40, 'p1')
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub() }
    stubStripe(subs)
    await syncCallPlanSubscription(subs.sub_unl_1 as never, { syncedAtMs: Date.now() - 1000 })
    setUsed(UNIT)
    expect(await callTool()).toMatchObject({ isError: false })
    expect(await getBrandCallBalance('b1')).toBe(39)

    expect(await setCallPlanQuantity(dana, { brandId: 'b1', quantity: 2 })).toMatchObject({ ok: true, plan: { limit: 2 * UNIT, atLimit: false, prepaidCalls: 39 } })
    for (let i = 0; i < 3; i++) expect(await callTool()).toMatchObject({ isError: false })
    expect(usedNow()).toBe(UNIT + 3)
    expect(await getBrandCallBalance('b1')).toBe(39)
    await settle(4)
  })

  it('spends a prepaid balance exactly once per call under concurrency, never below zero', async () => {
    const send = email()
    await credit(2, 'p1')
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    setUsed(UNIT)
    const results = await Promise.all(Array.from({ length: 8 }, callTool))
    expect(results.filter((r) => r.kind === 'result' && !r.isError)).toHaveLength(2)
    expect(results.filter((r) => r.kind === 'result' && r.result.error === 'monthly_limit_reached')).toHaveLength(6)
    expect(await getBrandCallBalance('b1')).toBe(0)
    expect((sqlite.prepare(`SELECT coalesce(sum(calls), 0) AS n FROM agent_call_ledger WHERE brand_id = 'b1'`).get() as { n: number }).n).toBe(0)
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    await settle(2)
  })

  it('never admits more than the limit from the plan under concurrent calls', async () => {
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    setUsed(UNIT - 2)
    const results = await Promise.all(Array.from({ length: 8 }, () => admitPlanCall('b1')))
    expect(results.filter((r) => r.kind === 'admitted')).toHaveLength(2)
    expect(results.filter((r) => r.kind === 'blocked')).toHaveLength(6)
    expect(usedNow()).toBe(UNIT)
  })

  it('starts a fresh counter when a renewal moves the period start', async () => {
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub() }
    await syncCallPlanSubscription(subs.sub_unl_1 as never, { syncedAtMs: Date.now() - 2000 })
    setUsed(UNIT)
    expect((await admitPlanCall('b1')).kind).toBe('blocked')

    const nextStartS = PERIOD_START_S + 30 * 86_400
    await syncCallPlanSubscription(makeSub({ current_period_start: nextStartS, items: { data: [makeItem({ current_period_end: nextStartS + 30 * 86_400 })] } }) as never, {
      syncedAtMs: Date.now() - 1000,
    })
    expect(await admitPlanCall('b1')).toMatchObject({ kind: 'admitted', used: 1, periodStartMs: nextStartS * 1000 })
    expect(usedNow()).toBe(UNIT) // the old period's row is kept as history
    expect(usedNow('b1', nextStartS * 1000)).toBe(1)
  })

  it('writes nothing for self-hosted builds', async () => {
    testEnv.BILLING_ENABLED = 'false'
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    expect(await callTool()).toMatchObject({ isError: false })
    await new Promise((r) => setTimeout(r, 20))
    expect(count('agent_call_weekly_usage') + count('agent_call_period_usage') + count('agent_call_ledger') + count('agent_call_limit_alert')).toBe(0)
  })
})

describe('Changing the quantity', () => {
  const seedPlan = async (quantity = 1) => {
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub({ items: { data: [makeItem({ quantity })] } }) }
    const calls = stubStripe(subs)
    await syncCallPlanSubscription(subs.sub_unl_1 as never, { syncedAtMs: Date.now() - 1000 })
    return { subs, calls }
  }
  const updates = (calls: { method: string; url: string; body: URLSearchParams }[]) => calls.filter((c) => c.method === 'POST' && c.url.includes('/v1/subscriptions/'))

  it('charges the prorated difference up front on an increase, syncs it, and unblocks the next MCP call at once', async () => {
    const { calls } = await seedPlan(1)
    setUsed(UNIT)
    expect(await executeMcpTool(mcpActor, 'list_styles', { brandId: 'b1' })).toMatchObject({ isError: true, result: { error: 'monthly_limit_reached' } })

    const changed = await setCallPlanQuantity(dana, { brandId: 'b1', quantity: 2 })
    expect(changed).toMatchObject({ ok: true, plan: { quantity: 2, limit: 2 * UNIT, used: UNIT, blocked: false } })
    const [update] = updates(calls)
    expect(update.url).toContain('/v1/subscriptions/sub_unl_1')
    expect(update.body.get('items[0][id]')).toBe('si_1')
    expect(update.body.get('items[0][quantity]')).toBe('2')
    expect(update.body.get('proration_behavior')).toBe('always_invoice')
    expect(update.body.get('payment_behavior')).toBe('error_if_incomplete')
    expect(subRow()?.quantity).toBe(2)
    expect(await executeMcpTool(mcpActor, 'list_styles', { brandId: 'b1' })).toMatchObject({ isError: false })
    expect(usedNow()).toBe(UNIT + 1)
  })

  it('keeps the old quantity and limit when the card is declined', async () => {
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub() }
    stubStripe(subs, { declineUpdates: true })
    await syncCallPlanSubscription(subs.sub_unl_1 as never, { syncedAtMs: Date.now() - 1000 })
    setUsed(UNIT)
    expect(await setCallPlanQuantity(dana, { brandId: 'b1', quantity: 2 })).toEqual({ ok: false, error: 'payment_failed' })
    expect(subRow()?.quantity).toBe(1)
    expect((await admitPlanCall('b1')).kind).toBe('blocked')
  })

  it('refuses a decrease below what this period already used, and allows one that covers it with prorations', async () => {
    const { calls } = await seedPlan(3)
    setUsed(1_500_000)
    expect(await setCallPlanQuantity(dana, { brandId: 'b1', quantity: 1 })).toEqual({ ok: false, error: 'below_usage', minQuantity: 2 })
    expect(updates(calls)).toHaveLength(0)

    const lowered = await setCallPlanQuantity(dana, { brandId: 'b1', quantity: 2 })
    expect(lowered).toMatchObject({ ok: true, plan: { quantity: 2, limit: 2 * UNIT, used: 1_500_000, blocked: false, minQuantity: 2 } })
    const [update] = updates(calls)
    expect(update.body.get('items[0][quantity]')).toBe('2')
    expect(update.body.get('proration_behavior')).toBe('create_prorations')
    expect(update.body.has('payment_behavior')).toBe(false)
  })

  it('is a no-op for the same quantity, and refuses bad quantities, other users, and plans that are not active', async () => {
    const { calls } = await seedPlan(2)
    expect(await setCallPlanQuantity(dana, { brandId: 'b1', quantity: 2 })).toMatchObject({ ok: true, plan: { quantity: 2 } })
    expect(updates(calls)).toHaveLength(0)
    expect(await setCallPlanQuantity(eli, { brandId: 'b1', quantity: 3 })).toEqual({ ok: false, error: 'not_found' })
    for (const quantity of [0, 1.5, 1_000_001]) await expect(setCallPlanQuantity(dana, { brandId: 'b1', quantity })).rejects.toThrow()
    sqlite.exec(`UPDATE agent_call_subscription SET status = 'past_due'`)
    expect(await setCallPlanQuantity(dana, { brandId: 'b1', quantity: 3 })).toEqual({ ok: false, error: 'not_found' })
    expect(updates(calls)).toHaveLength(0)
  })
})

describe('Plan view at the limit', () => {
  it('reports atLimit, the prepaid balance, and blocked only when both are spent', async () => {
    await syncCallPlanSubscription(makeSub() as never, { syncedAtMs: Date.now() })
    setUsed(UNIT)
    expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({ ok: true, plan: { atLimit: true, prepaidCalls: 0, blocked: true } })
    await creditBrandAgentCalls({ brandId: 'b1', kind: 'purchase', calls: 5000, idempotencyKey: 'pack' })
    expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({ ok: true, plan: { atLimit: true, prepaidCalls: 5000, blocked: false } })
    setUsed(5)
    expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({ ok: true, plan: { atLimit: false, prepaidCalls: 5000, blocked: false } })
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
        text: expect.stringMatching(/no pay-as-you-go calls left.*\+\$20\/mo per 1M calls.*from \$5.*https:\/\/glendy\.ai\/billing\?brand=b1/),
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
