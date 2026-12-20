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

const { getBrandCallBalance } = await import('./agent-calls')
const {
  getUnlimitedPlan,
  hasUnlimitedAgentCalls,
  isUnlimitedEntitled,
  openUnlimitedPortal,
  setUnlimitedCancelAtPeriodEnd,
  startUnlimitedCheckout,
  syncUnlimitedSubscription,
  UNLIMITED_KIND,
} = await import('./unlimited')
const { receiveStripeWebhook } = await import('./webhook-route')
const { executeMcpTool } = await import('#/server/mcp/tools')

const dana = { userId: 'u1' }
const eli = { userId: 'u2' }
const mcpActor = { userId: 'u1', via: 'mcp' as const, runId: 'run_1', grantId: 'grant_1' }
const WEBHOOK_SECRET = 'whsec_unlimited_unit_secret'
const DAY_MS = 86_400_000
const FUTURE_S = Math.floor((Date.now() + 20 * DAY_MS) / 1000)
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
    metadata: { kind: UNLIMITED_KIND, brand_id: 'b1', user_id: 'u1' },
    items: { data: [{ current_period_end: FUTURE_S, price: { currency: 'usd', unit_amount: 2000, recurring: { interval: 'month' } } }] },
    ...overrides,
  }
}

/** Answers Stripe's API from `subs` by id; records every request. */
function stubStripe(subs: Record<string, Record<string, unknown>>) {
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
      if (method === 'POST') subs[subId] = { ...subs[subId], cancel_at_period_end: new URLSearchParams(String(init?.body)).get('cancel_at_period_end') === 'true' }
      return json(subs[subId])
    }
    return new Response(JSON.stringify({ error: { message: 'unexpected' } }), { status: 404 })
  })
  return calls
}

const insertSub = (id: string, status: string, periodEndMs: number | null, cancelAtPeriodEnd = false, brandId = 'b1') =>
  sqlite
    .prepare(
      `INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, cancel_at_period_end, current_period_end, stripe_synced_at)
       VALUES (?, ?, 'u1', 'cus_dana', ?, ?, ?, ?)`,
    )
    .run(id, brandId, status, cancelAtPeriodEnd ? 1 : 0, periodEndMs, Date.now())

const subRow = (id = 'sub_unl_1') =>
  sqlite.prepare(`SELECT status, cancel_at_period_end, brand_id, stripe_checkout_session_id FROM agent_call_subscription WHERE stripe_subscription_id = ?`).get(id) as
    | { status: string; cancel_at_period_end: number; brand_id: string; stripe_checkout_session_id: string | null }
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
  testEnv.STRIPE_SECRET_KEY = 'sk_test_unlimited_123'
  testEnv.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
  testEnv.SLACK_ALERTS_WEBHOOK_URL = undefined
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1), ('u2', 'Eli', 'eli@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio'), ('b2', 'u2', 'Eli Studio');
  `)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Unlimited entitlement', () => {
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
    expect(isUnlimitedEntitled({ status, currentPeriodEnd: periodEnd === null ? null : new Date(periodEnd) }, now)).toBe(entitled)
    insertSub('sub_x', status, periodEnd, cancel)
    expect(await hasUnlimitedAgentCalls('b1', now)).toBe(entitled)
    expect(await hasUnlimitedAgentCalls('b2', now)).toBe(false)
  })

  it('is off while billing is off or legacy BYOM mode is on', async () => {
    insertSub('sub_x', 'active', Date.now() + DAY_MS)
    testEnv.BILLING_ENABLED = 'false'
    expect(await hasUnlimitedAgentCalls('b1')).toBe(false)
    testEnv.BILLING_ENABLED = 'true'
    testEnv.BYOM_ENABLED = 'true'
    expect(await hasUnlimitedAgentCalls('b1')).toBe(false)
  })
})

describe('Unlimited Checkout, cancel and portal', () => {
  it('opens a $20/month test-mode subscription Checkout tied to the brand, owner only, once per brand', async () => {
    const calls = stubStripe({})
    expect(await startUnlimitedCheckout(eli, { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await startUnlimitedCheckout(dana, { brandId: 'b1' })).toEqual({ ok: true, checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_unl_1' })

    const session = calls.find((c) => c.url.endsWith('/v1/checkout/sessions'))!.body
    expect(session.get('mode')).toBe('subscription')
    expect(session.get('line_items[0][price_data][unit_amount]')).toBe('2000')
    expect(session.get('line_items[0][price_data][currency]')).toBe('usd')
    expect(session.get('line_items[0][price_data][recurring][interval]')).toBe('month')
    expect(session.get('metadata[kind]')).toBe('agent_call_unlimited')
    expect(session.get('metadata[brand_id]')).toBe('b1')
    expect(session.get('subscription_data[metadata][kind]')).toBe('agent_call_unlimited')
    expect(session.get('subscription_data[metadata][brand_id]')).toBe('b1')
    expect(session.get('success_url')).toBe('https://glendy.ai/billing?brand=b1&unlimited=success')

    insertSub('sub_x', 'active', Date.now() + DAY_MS)
    expect(await startUnlimitedCheckout(dana, { brandId: 'b1' })).toEqual({ ok: false, error: 'already_subscribed' })
    sqlite.exec(`UPDATE agent_call_subscription SET status = 'past_due'`)
    expect(await startUnlimitedCheckout(dana, { brandId: 'b1' })).toEqual({ ok: false, error: 'already_subscribed' })
    sqlite.exec(`UPDATE agent_call_subscription SET status = 'canceled'`)
    expect((await startUnlimitedCheckout(dana, { brandId: 'b1' })).ok).toBe(true)
  })

  it('refuses a live key before any request, and is billing_off for self-hosted builds', async () => {
    testEnv.STRIPE_SECRET_KEY = 'sk_live_forbidden'
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect(await startUnlimitedCheckout(dana, { brandId: 'b1' })).toEqual({ ok: false, error: 'checkout_failed' })
    expect(fetchSpy).not.toHaveBeenCalled()
    testEnv.BILLING_ENABLED = 'false'
    expect(await startUnlimitedCheckout(dana, { brandId: 'b1' })).toEqual({ ok: false, error: 'billing_off' })
    expect(await getUnlimitedPlan(dana, { brandId: 'b1' })).toEqual({ ok: false, error: 'billing_off' })
  })

  it('cancels at period end and resumes through Stripe, and opens the portal, for the owner only', async () => {
    const subs = { sub_unl_1: makeSub() }
    const calls = stubStripe(subs)
    await syncUnlimitedSubscription(subs.sub_unl_1 as never, { syncedAtMs: Date.now() - 1000 })

    expect(await setUnlimitedCancelAtPeriodEnd(eli, { brandId: 'b1', cancelAtPeriodEnd: true })).toEqual({ ok: false, error: 'not_found' })
    const canceled = await setUnlimitedCancelAtPeriodEnd(dana, { brandId: 'b1', cancelAtPeriodEnd: true })
    expect(canceled).toMatchObject({ ok: true, plan: { status: 'active', entitled: true, cancelAtPeriodEnd: true } })
    expect(await hasUnlimitedAgentCalls('b1')).toBe(true)
    const resumed = await setUnlimitedCancelAtPeriodEnd(dana, { brandId: 'b1', cancelAtPeriodEnd: false })
    expect(resumed).toMatchObject({ ok: true, plan: { cancelAtPeriodEnd: false } })

    expect(await openUnlimitedPortal(eli, { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await openUnlimitedPortal(dana, { brandId: 'b1' })).toEqual({ ok: true, portalUrl: 'https://billing.stripe.com/p/session/test_1' })
    expect(calls.find((c) => c.url.endsWith('/v1/billing_portal/sessions'))!.body.get('customer')).toBe('cus_dana')
  })
})

describe('Unlimited webhooks', () => {
  it('syncs Checkout completion, renewal, payment failure and deletion from Stripe, idempotently', async () => {
    const subs: Record<string, Record<string, unknown>> = { sub_unl_1: makeSub() }
    stubStripe(subs)
    const completed = {
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_unl_1', mode: 'subscription', subscription: 'sub_unl_1', metadata: { kind: UNLIMITED_KIND, brand_id: 'b1', user_id: 'u1' } } },
    }
    expect((await webhook(completed)).status).toBe(200)
    expect((await webhook(completed)).status).toBe(200)
    expect(count('agent_call_subscription')).toBe(1)
    expect(subRow()).toMatchObject({ status: 'active', brand_id: 'b1', stripe_checkout_session_id: 'cs_unl_1' })
    expect(await getUnlimitedPlan(dana, { brandId: 'b1' })).toMatchObject({ ok: true, plan: { status: 'active', entitled: true } })

    subs.sub_unl_1 = makeSub({ status: 'past_due' })
    await webhook({ id: 'evt_2', type: 'invoice.payment_failed', data: { object: { id: 'in_1', subscription: 'sub_unl_1' } } })
    expect(subRow()?.status).toBe('past_due')
    expect(await hasUnlimitedAgentCalls('b1')).toBe(false)
    expect(await getUnlimitedPlan(dana, { brandId: 'b1' })).toMatchObject({ ok: true, plan: { status: 'past_due', entitled: false } })

    subs.sub_unl_1 = makeSub({ status: 'active' })
    await webhook({ id: 'evt_3', type: 'invoice.paid', data: { object: { id: 'in_2', parent: { subscription_details: { subscription: 'sub_unl_1' } } } } })
    expect(subRow()?.status).toBe('active')

    // A stale event body never matters: every event re-reads Stripe, which says canceled.
    subs.sub_unl_1 = makeSub({ status: 'canceled', ended_at: Math.floor(Date.now() / 1000) })
    await webhook({ id: 'evt_4', type: 'customer.subscription.deleted', data: { object: makeSub({ status: 'canceled' }) } })
    await webhook({ id: 'evt_5', type: 'customer.subscription.updated', data: { object: makeSub({ status: 'active' }) } })
    expect(subRow()?.status).toBe('canceled')
    expect(await getUnlimitedPlan(dana, { brandId: 'b1' })).toEqual({ ok: true, plan: null })
  })

  it('keeps the newer saved state when an older Stripe read lands late', async () => {
    const t = Date.now()
    await syncUnlimitedSubscription(makeSub({ status: 'active', cancel_at_period_end: true }) as never, { syncedAtMs: t })
    await syncUnlimitedSubscription(makeSub({ status: 'active', cancel_at_period_end: false }) as never, { syncedAtMs: t - 5000 })
    expect(subRow()?.cancel_at_period_end).toBe(1)
    await syncUnlimitedSubscription(makeSub({ status: 'canceled' }) as never, { syncedAtMs: t + 1 })
    expect(subRow()?.status).toBe('canceled')
  })

  it('ignores live objects, a wrong price, another brand, and other products', async () => {
    expect(await syncUnlimitedSubscription(makeSub({ livemode: true }) as never, { syncedAtMs: Date.now() })).toBeNull()
    expect(
      await syncUnlimitedSubscription(
        makeSub({ items: { data: [{ price: { currency: 'usd', unit_amount: 100, recurring: { interval: 'month' } } }] } }) as never,
        { syncedAtMs: Date.now() },
      ),
    ).toBeNull()
    expect(await syncUnlimitedSubscription(makeSub({ metadata: { kind: 'byom_subscription', user_id: 'u1' } }) as never, { syncedAtMs: Date.now() })).toBeNull()
    await syncUnlimitedSubscription(makeSub() as never, { syncedAtMs: Date.now() })
    expect(await syncUnlimitedSubscription(makeSub({ metadata: { kind: UNLIMITED_KIND, brand_id: 'b2', user_id: 'u1' } }) as never, { syncedAtMs: Date.now() + 1 })).toBeNull()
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

    // With legacy BYOM on, Unlimited events are ignored and BYOM refuses the Unlimited subscription.
    testEnv.BYOM_ENABLED = 'true'
    const subs = { sub_unl_1: makeSub() }
    stubStripe(subs)
    await webhook({ id: 'evt_u', type: 'customer.subscription.updated', data: { object: makeSub() } })
    expect(count('agent_call_subscription') + count('byom_subscription')).toBe(0)
  })
})

describe('Metering with Unlimited (executeMcpTool)', () => {
  const callTool = () => executeMcpTool(mcpActor, 'list_styles', { brandId: 'b1' })
  const settle = (n: number) => vi.waitFor(() => expect(weekCount()).toBe(n))

  it('admits calls without spending the prepaid balance while entitled, spends it again after, and counts every admitted call', async () => {
    sqlite.exec(`
      INSERT INTO agent_call_balance (brand_id, calls) VALUES ('b1', 0);
      INSERT INTO agent_call_ledger (id, brand_id, kind, calls, idempotency_key) VALUES ('l1', 'b1', 'adjustment', 3, 'adj:l1');
      UPDATE user SET starter_grant_claimed_at = 1 WHERE id = 'u1';
    `)
    expect(await getBrandCallBalance('b1')).toBe(3)

    // Pay-as-you-go: one debit, one weekly count.
    expect((await callTool()).kind === 'result' && (await getBrandCallBalance('b1'))).toBe(2)
    await settle(1)

    // Unlimited: no debits, every call counted.
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS, true)
    for (let i = 0; i < 4; i++) expect(await callTool()).toMatchObject({ kind: 'result', isError: false })
    expect(await getBrandCallBalance('b1')).toBe(2)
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

  it('writes nothing for self-hosted builds', async () => {
    testEnv.BILLING_ENABLED = 'false'
    insertSub('sub_unl_1', 'active', Date.now() + DAY_MS)
    expect(await callTool()).toMatchObject({ isError: false })
    await new Promise((r) => setTimeout(r, 20))
    expect(count('agent_call_weekly_usage') + count('agent_call_ledger') + count('agent_call_weekly_alert')).toBe(0)
  })
})
