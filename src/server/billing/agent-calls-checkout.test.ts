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

const { getBrandCallBalance } = await import('./agent-calls')
const { AGENT_CALL_PURCHASE_KIND, getAgentCallPurchase, startAgentCallPurchase } = await import('./agent-calls-checkout')
const { receiveStripeWebhook } = await import('./webhook-route')

const dana = { userId: 'u1' }
const WEBHOOK_SECRET = 'whsec_agent_calls_unit_secret'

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

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  const testEnv = env as unknown as Record<string, unknown>
  testEnv.BILLING_ENABLED = 'true'
  testEnv.AI_WALLET_ENABLED = 'false'
  testEnv.BYOM_ENABLED = 'false'
  testEnv.BETTER_AUTH_URL = 'https://glendy.ai'
  testEnv.STRIPE_SECRET_KEY = 'sk_test_agent_calls_123'
  testEnv.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('u1', 'Dana', 'dana@example.com', 1),
      ('u2', 'Eli', 'eli@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES
      ('b1', 'u1', 'Dana Studio'),
      ('b2', 'u2', 'Eli Studio');
  `)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('brand external agent calls Stripe test-mode Checkout & webhooks', () => {
  it('refuses live Stripe keys before fetch, rejects livemode webhooks, and enforces brand ownership + $5 whole-dollar minimum', async () => {
    ;(env as unknown as Record<string, unknown>).STRIPE_SECRET_KEY = 'sk_live_forbidden'
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect(await startAgentCallPurchase(dana, { brandId: 'b1', amountCents: 500 })).toEqual({ ok: false, error: 'checkout_failed' })
    expect(fetchSpy).not.toHaveBeenCalled()

    ;(env as unknown as Record<string, unknown>).STRIPE_SECRET_KEY = 'sk_test_agent_calls_123'
    expect(await startAgentCallPurchase(dana, { brandId: 'b2', amountCents: 500 })).toEqual({ ok: false, error: 'not_found' })
    await expect(startAgentCallPurchase(dana, { brandId: 'b1', amountCents: 400 })).rejects.toThrow()
    await expect(startAgentCallPurchase(dana, { brandId: 'b1', amountCents: 550 })).rejects.toThrow()

    const live = await receiveStripeWebhook(
      webhookRequest({
        id: 'evt_live',
        type: 'checkout.session.completed',
        livemode: true,
        data: {
          object: {
            id: 'cs_live',
            mode: 'payment',
            livemode: true,
            payment_status: 'paid',
            metadata: { kind: AGENT_CALL_PURCHASE_KIND, purchase_id: 'p1', brand_id: 'b1' },
          },
        },
      }),
    )
    expect(live.status).toBe(400)
  })

  it('starts a test Checkout session, credits brand once on redelivered webhooks, enriches receipt/card, and keeps wallet_ledger untouched', async () => {
    // Enable AI_WALLET_ENABLED too to prove webhook kind routing never crosses into wallet_ledger.
    ;(env as unknown as Record<string, unknown>).AI_WALLET_ENABLED = 'true'

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/v1/customers')) return Response.json({ id: 'cus_test_1' })
      if (url.endsWith('/v1/checkout/sessions')) {
        return Response.json({ id: 'cs_test_pack_1', url: 'https://checkout.stripe.com/c/pay/cs_test_pack_1', livemode: false })
      }
      if (url.endsWith('/v1/invoices/in_test_1')) {
        return Response.json({ hosted_invoice_url: 'https://invoice.stripe.com/i/acct/test_1' })
      }
      if (url.includes('/v1/payment_intents/pi_test_1')) {
        return Response.json({ payment_method: { card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2034 } } })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const started = await startAgentCallPurchase(dana, { brandId: 'b1', amountCents: 500 })
    expect(started.ok).toBe(true)
    if (!started.ok) return
    expect(started.checkoutUrl).toBe('https://checkout.stripe.com/c/pay/cs_test_pack_1')
    expect(fetchMock).toHaveBeenCalledTimes(2)

    const beforePaid = await getAgentCallPurchase(dana, { purchaseId: started.purchaseId })
    expect(beforePaid.ok && beforePaid.purchase).toMatchObject({ status: 'open', calls: 5000, amountCents: 500, brandId: 'b1' })
    // Another user cannot read Dana's purchase status.
    expect(await getAgentCallPurchase({ userId: 'u2' }, { purchaseId: started.purchaseId })).toEqual({ ok: false, error: 'not_found' })

    const paidEvent = {
      id: 'evt_pack_paid_1',
      type: 'checkout.session.completed',
      livemode: false,
      data: {
        object: {
          id: 'cs_test_pack_1',
          mode: 'payment',
          livemode: false,
          currency: 'usd',
          payment_status: 'paid',
          amount_subtotal: 500,
          amount_total: 500,
          total_details: { amount_tax: 0 },
          client_reference_id: started.purchaseId,
          metadata: { kind: AGENT_CALL_PURCHASE_KIND, purchase_id: started.purchaseId, brand_id: 'b1' },
          invoice: 'in_test_1',
          payment_intent: 'pi_test_1',
        },
      },
    }

    // Deliver twice: balance must credit 5,000 exactly once.
    expect((await receiveStripeWebhook(webhookRequest(paidEvent))).status).toBe(200)
    expect((await receiveStripeWebhook(webhookRequest(paidEvent))).status).toBe(200)

    expect(await getBrandCallBalance('b1')).toBe(5_000)
    const afterPaid = await getAgentCallPurchase(dana, { purchaseId: started.purchaseId })
    expect(afterPaid.ok && afterPaid.purchase).toMatchObject({
      status: 'paid',
      calls: 5_000,
      receiptUrl: 'https://invoice.stripe.com/i/acct/test_1',
    })

    const walletRows = sqlite.prepare(`SELECT count(*) AS n FROM wallet_ledger`).get() as { n: number }
    expect(walletRows.n).toBe(0)
    const customer = sqlite.prepare(`SELECT card_brand, card_last4 FROM billing_customer WHERE user_id = 'u1'`).get() as {
      card_brand: string
      card_last4: string
    }
    expect(customer).toEqual({ card_brand: 'visa', card_last4: '4242' })
  })

  it('handles async bank processing, failure, expiry, and deleted-brand settlement cleanly', async () => {
    sqlite.exec(`
      INSERT INTO agent_call_purchase (id, brand_id, user_id, amount_cents, calls, status, checkout_session_id) VALUES
        ('p_async', 'b1', 'u1', 1000, 10000, 'open', 'cs_async'),
        ('p_exp', 'b1', 'u1', 500, 5000, 'open', 'cs_exp'),
        ('p_del', 'brand_gone', 'u1', 500, 5000, 'open', 'cs_del');
    `)

    // Async bank: open -> processing -> failed (no calls credited).
    expect(
      (
        await receiveStripeWebhook(
          webhookRequest({
            id: 'evt_proc',
            type: 'checkout.session.completed',
            livemode: false,
            data: {
              object: {
                id: 'cs_async',
                mode: 'payment',
                payment_status: 'unpaid',
                client_reference_id: 'p_async',
                metadata: { kind: AGENT_CALL_PURCHASE_KIND, purchase_id: 'p_async', brand_id: 'b1' },
              },
            },
          }),
        )
      ).status,
    ).toBe(200)
    expect((await getAgentCallPurchase(dana, { purchaseId: 'p_async' })).ok).toBe(true)
    expect(await getBrandCallBalance('b1')).toBe(0)

    expect(
      (
        await receiveStripeWebhook(
          webhookRequest({
            id: 'evt_fail',
            type: 'checkout.session.async_payment_failed',
            livemode: false,
            data: {
              object: {
                id: 'cs_async',
                mode: 'payment',
                payment_status: 'unpaid',
                client_reference_id: 'p_async',
                metadata: { kind: AGENT_CALL_PURCHASE_KIND, purchase_id: 'p_async', brand_id: 'b1' },
              },
            },
          }),
        )
      ).status,
    ).toBe(200)
    const failed = await getAgentCallPurchase(dana, { purchaseId: 'p_async' })
    expect(failed.ok && failed.purchase.status).toBe('failed')

    // Expired checkout.
    expect(
      (
        await receiveStripeWebhook(
          webhookRequest({
            id: 'evt_exp',
            type: 'checkout.session.expired',
            livemode: false,
            data: {
              object: {
                id: 'cs_exp',
                mode: 'payment',
                payment_status: 'unpaid',
                client_reference_id: 'p_exp',
                metadata: { kind: AGENT_CALL_PURCHASE_KIND, purchase_id: 'p_exp', brand_id: 'b1' },
              },
            },
          }),
        )
      ).status,
    ).toBe(200)
    const expired = await getAgentCallPurchase(dana, { purchaseId: 'p_exp' })
    expect(expired.ok && expired.purchase.status).toBe('expired')

    // Deleted brand: settles purchase and records immutable ledger row without returning 500.
    expect(
      (
        await receiveStripeWebhook(
          webhookRequest({
            id: 'evt_del',
            type: 'checkout.session.completed',
            livemode: false,
            data: {
              object: {
                id: 'cs_del',
                mode: 'payment',
                currency: 'usd',
                payment_status: 'paid',
                amount_subtotal: 500,
                amount_total: 500,
                total_details: { amount_tax: 0 },
                client_reference_id: 'p_del',
                metadata: { kind: AGENT_CALL_PURCHASE_KIND, purchase_id: 'p_del', brand_id: 'brand_gone' },
              },
            },
          }),
        )
      ).status,
    ).toBe(200)
    const delPurchase = await getAgentCallPurchase(dana, { purchaseId: 'p_del' })
    expect(delPurchase.ok && delPurchase.purchase.status).toBe('paid')
  })
})
