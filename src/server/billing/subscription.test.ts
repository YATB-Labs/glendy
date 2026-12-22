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

const {
  createByomPortalSession,
  getByomSubscription,
  hasActiveByomSubscription,
  setByomCancelAtPeriodEnd,
  startByomCheckout,
} = await import('./subscription')
const { receiveStripeWebhook } = await import('./webhook-route')
const { walletBalanceMicros } = await import('./wallet')

const dana = { userId: 'u1' }
const WEBHOOK_SECRET = 'whsec_byom_unit_secret'
const FUTURE_PERIOD_END_S = Math.floor(Date.now() / 1000) + 30 * 86_400

function signWebhook(body: string, nowS = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${nowS}.${body}`).digest('hex')
  return `t=${nowS},v1=${v1}`
}

function webhookRequest(event: Record<string, unknown>) {
  const raw = JSON.stringify(event)
  return new Request('https://glendy.ai/api/webhooks/stripe', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': signWebhook(raw) },
    body: raw,
  })
}

function makeSub(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sub_test_1',
    customer: 'cus_test_1',
    status: 'active',
    livemode: false,
    cancel_at_period_end: false,
    metadata: { kind: 'byom_subscription', user_id: 'u1', interval: 'month' },
    // Stripe Basil shape: current_period_end lives on the subscription item rather than root.
    items: {
      data: [
        {
          id: 'si_1',
          current_period_end: FUTURE_PERIOD_END_S,
          price: { currency: 'usd', unit_amount: 1000, recurring: { interval: 'month' } },
        },
      ],
    },
    ...overrides,
  }
}

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  const testEnv = env as unknown as Record<string, unknown>
  testEnv.BILLING_ENABLED = 'true'
  testEnv.AI_WALLET_ENABLED = 'false'
  testEnv.BYOM_ENABLED = 'true'
  testEnv.BETTER_AUTH_URL = 'https://glendy.ai'
  testEnv.STRIPE_SECRET_KEY = 'sk_test_byomunit123'
  testEnv.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('u1', 'Dana', 'dana@example.com', 1),
      ('u2', 'Eli', 'eli@example.com', 1);
  `)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('BYOM test-mode Checkout & guardrails', () => {
  it('fails closed on a malformed key before fetch and refuses events of the other mode', async () => {
    const testEnv = env as unknown as Record<string, unknown>
    testEnv.STRIPE_SECRET_KEY = 'sk_live_not_valid'
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect(await startByomCheckout(dana, { interval: 'month' })).toEqual({ ok: false, error: 'checkout_failed' })
    expect(fetchSpy).not.toHaveBeenCalled()

    const event = (livemode: boolean) =>
      webhookRequest({ id: `evt_${livemode}`, type: 'customer.subscription.created', livemode, data: { object: makeSub({ livemode }) } })
    expect((await receiveStripeWebhook(event(false))).status).toBe(500)
    testEnv.STRIPE_SECRET_KEY = 'sk_test_byomunit123'
    expect((await receiveStripeWebhook(event(true))).status).toBe(400)
    testEnv.STRIPE_SECRET_KEY = 'sk_live_byomunit123'
    expect((await receiveStripeWebhook(event(false))).status).toBe(400)
    expect(await hasActiveByomSubscription('u1')).toBe(false)
  })

  it('encodes $10/month and $100/year inline recurring price_data and blocks duplicate active checkouts', async () => {
    const bodies: URLSearchParams[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/v1/customers')) return Response.json({ id: 'cus_test_1' })
      if (url.endsWith('/v1/checkout/sessions')) {
        bodies.push(new URLSearchParams(String(init?.body ?? '')))
        return Response.json({ id: 'cs_test_sub', livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_test_sub' })
      }
      return Response.json({ error: { message: `unexpected ${url}` } }, { status: 404 })
    })

    const monthly = await startByomCheckout(dana, { interval: 'month' })
    expect(monthly).toEqual({ ok: true, checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_sub' })
    expect(bodies[0].get('mode')).toBe('subscription')
    expect(bodies[0].get('line_items[0][price_data][currency]')).toBe('usd')
    expect(bodies[0].get('line_items[0][price_data][unit_amount]')).toBe('1000')
    expect(bodies[0].get('line_items[0][price_data][recurring][interval]')).toBe('month')
    expect(bodies[0].get('subscription_data[metadata][kind]')).toBe('byom_subscription')
    expect(bodies[0].get('success_url')).toBe('https://glendy.ai/billing?byom=success')
    expect(bodies[0].get('cancel_url')).toBe('https://glendy.ai/billing?byom=canceled')
    expect(bodies[0].get('allow_promotion_codes')).toBe('true')
    expect(bodies[0].get('payment_method_collection')).toBe('if_required')

    const yearly = await startByomCheckout(dana, { interval: 'year' })
    expect(yearly.ok).toBe(true)
    expect(bodies[1].get('line_items[0][price_data][unit_amount]')).toBe('10000')
    expect(bodies[1].get('line_items[0][price_data][recurring][interval]')).toBe('year')

    // Once active via webhook, a second checkout attempt is rejected with zero Stripe calls.
    const activated = await receiveStripeWebhook(
      webhookRequest({
        id: 'evt_sub_active',
        type: 'customer.subscription.created',
        created: 1_700_000_100,
        livemode: false,
        data: { object: makeSub() },
      }),
    )
    expect(activated.status).toBe(200)
    expect(await hasActiveByomSubscription('u1')).toBe(true)

    const countBefore = bodies.length
    expect(await startByomCheckout(dana, { interval: 'year' })).toEqual({ ok: false, error: 'already_subscribed' })
    expect(bodies.length).toBe(countBefore)
  })
})

describe('BYOM webhook lifecycle, out-of-order safety, cancel/resume, and portal', () => {
  it('reconciles Checkout, Basil invoices, cancel/resume, portal, and never touches wallet_ledger', async () => {
    let remoteSub = makeSub()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/v1/subscriptions/sub_test_1')) {
        if (init?.method === 'POST') {
          const params = new URLSearchParams(String(init.body ?? ''))
          remoteSub = { ...remoteSub, cancel_at_period_end: params.get('cancel_at_period_end') === 'true' }
        }
        return Response.json(remoteSub)
      }
      if (url.endsWith('/v1/billing_portal/sessions')) {
        return Response.json({ url: 'https://billing.stripe.com/p/session/test_1' })
      }
      return Response.json({ error: { message: `unexpected ${url}` } }, { status: 404 })
    })

    // 1. checkout.session.completed (subscription mode) reconciles via GET /v1/subscriptions/{id} without crediting wallet_ledger.
    const completed = await receiveStripeWebhook(
      webhookRequest({
        id: 'evt_cs_sub',
        type: 'checkout.session.completed',
        created: 1_700_000_100,
        livemode: false,
        data: {
          object: {
            id: 'cs_test_sub_1',
            mode: 'subscription',
            livemode: false,
            client_reference_id: 'u1',
            metadata: { kind: 'byom_subscription', user_id: 'u1', interval: 'month' },
            subscription: 'sub_test_1',
          },
        },
      }),
    )
    expect(completed.status).toBe(200)
    expect(await hasActiveByomSubscription('u1')).toBe(true)
    expect(await walletBalanceMicros('u1')).toBe(0)

    // 2. Schedule cancel at period end -> remains entitled until period ends; resume restores auto-renew.
    const canceled = await setByomCancelAtPeriodEnd(dana, { cancelAtPeriodEnd: true })
    expect(canceled.ok && canceled.subscription.cancelAtPeriodEnd).toBe(true)
    expect(canceled.ok && canceled.subscription.entitled).toBe(true)
    expect(await hasActiveByomSubscription('u1')).toBe(true)

    const resumed = await setByomCancelAtPeriodEnd(dana, { cancelAtPeriodEnd: false })
    expect(resumed.ok && resumed.subscription.cancelAtPeriodEnd).toBe(false)

    // 3. Billing portal session opens for the saved Stripe customer.
    const portal = await createByomPortalSession(dana)
    expect(portal).toEqual({ ok: true, portalUrl: 'https://billing.stripe.com/p/session/test_1' })

    // 4. Basil invoice.payment_failed -> past_due revokes entitlement immediately; invoice.paid restores it.
    remoteSub = makeSub({ status: 'past_due' })
    const failedInv = await receiveStripeWebhook(
      webhookRequest({
        id: 'evt_inv_fail',
        type: 'invoice.payment_failed',
        created: 1_700_000_200,
        livemode: false,
        data: { object: { id: 'in_1', livemode: false, parent: { subscription_details: { subscription: 'sub_test_1' } } } },
      }),
    )
    expect(failedInv.status).toBe(200)
    expect(await hasActiveByomSubscription('u1')).toBe(false)
    const pastDueView = await getByomSubscription(dana)
    expect(pastDueView.ok && pastDueView.subscription?.status).toBe('past_due')

    remoteSub = makeSub({ status: 'active' })
    const paidInv = await receiveStripeWebhook(
      webhookRequest({
        id: 'evt_inv_paid',
        type: 'invoice.paid',
        created: 1_700_000_300,
        livemode: false,
        data: { object: { id: 'in_2', livemode: false, parent: { subscription_details: { subscription: 'sub_test_1' } } } },
      }),
    )
    expect(paidInv.status).toBe(200)
    expect(await hasActiveByomSubscription('u1')).toBe(true)

    // 5. Subscription deleted -> canceled & terminal; out-of-order stale or resurrecting updates cannot re-enable it.
    const nowS = Math.floor(Date.now() / 1000)
    const delRes = await receiveStripeWebhook(
      webhookRequest({
        id: 'evt_sub_del',
        type: 'customer.subscription.deleted',
        created: nowS + 10,
        livemode: false,
        data: { object: makeSub({ status: 'canceled', ended_at: nowS + 10 }) },
      }),
    )
    expect(delRes.status).toBe(200)
    expect(await hasActiveByomSubscription('u1')).toBe(false)

    // Stale older event (created: nowS - 100) AND newer non-terminal event (created: nowS + 100) cannot resurrect a canceled row.
    await receiveStripeWebhook(
      webhookRequest({
        id: 'evt_stale_create',
        type: 'customer.subscription.created',
        created: nowS - 100,
        livemode: false,
        data: { object: makeSub({ status: 'active' }) },
      }),
    )
    await receiveStripeWebhook(
      webhookRequest({
        id: 'evt_late_active',
        type: 'customer.subscription.updated',
        created: nowS + 100,
        livemode: false,
        data: { object: makeSub({ status: 'active' }) },
      }),
    )
    expect(await hasActiveByomSubscription('u1')).toBe(false)
  })

  it('ignores unrelated non-BYOM subscriptions and respects BILLING_ENABLED=false', async () => {
    await receiveStripeWebhook(
      webhookRequest({
        id: 'evt_other',
        type: 'customer.subscription.created',
        created: 1_700_000_100,
        livemode: false,
        data: { object: makeSub({ id: 'sub_other', metadata: { kind: 'other_product', user_id: 'u1' } }) },
      }),
    )
    expect(await hasActiveByomSubscription('u1')).toBe(false)

    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
    expect(await getByomSubscription(dana)).toEqual({ ok: false, error: 'billing_off' })
    expect(await startByomCheckout(dana, { interval: 'month' })).toEqual({ ok: false, error: 'billing_off' })
    expect(await setByomCancelAtPeriodEnd(dana, { cancelAtPeriodEnd: true })).toEqual({ ok: false, error: 'billing_off' })
    expect(await createByomPortalSession(dana)).toEqual({ ok: false, error: 'billing_off' })
  })
})
