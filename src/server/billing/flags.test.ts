import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))

const { agentCallsEnabled, billingEnabled, byomEnabled, glendyAgentEnabled, hostedAiEnabled } = await import('./flags')
const { getByomSubscription, hasActiveByomSubscription, startByomCheckout } = await import('./subscription')
const { receiveStripeWebhook } = await import('./webhook-route')
const { consumeMcpCall, getMcpUsage } = await import('#/server/mcp/quota')

const WEBHOOK_SECRET = 'whsec_flags_unit_secret'

function signedWebhook(event: Record<string, unknown>) {
  const raw = JSON.stringify(event)
  const t = Math.floor(Date.now() / 1000)
  const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex')
  return new Request('https://glendy.ai/api/webhooks/stripe', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` },
    body: raw,
  })
}

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  const testEnv = env as unknown as Record<string, unknown>
  testEnv.BILLING_ENABLED = 'false'
  testEnv.BYOM_ENABLED = 'false'
  testEnv.GLENDY_AGENT_ENABLED = 'false'
  testEnv.STRIPE_SECRET_KEY = 'sk_test_flags123'
  testEnv.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
  testEnv.BETTER_AUTH_URL = 'https://glendy.ai'
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio');
  `)
})

describe('billing feature flags', () => {
  it('disables all billing modes when BILLING_ENABLED is false even if BYOM_ENABLED is true', async () => {
    const testEnv = env as unknown as Record<string, unknown>
    testEnv.BILLING_ENABLED = 'false'
    testEnv.BYOM_ENABLED = 'true'

    expect(billingEnabled()).toBe(false)
    expect(byomEnabled()).toBe(false)
    expect(agentCallsEnabled()).toBe(false)

    expect(await hasActiveByomSubscription('u1')).toBe(false)
    expect(await getMcpUsage({ userId: 'u1' })).toBeNull()

    const webhook = await receiveStripeWebhook(
      signedWebhook({ id: 'evt_off', type: 'checkout.session.completed', livemode: false, data: { object: { id: 'cs_1', mode: 'payment' } } }),
    )
    expect(webhook.status).toBe(404)
  })

  it('keeps BYOM dormant when BYOM_ENABLED is off, and ignores a wallet top-up event', async () => {
    const testEnv = env as unknown as Record<string, unknown>
    testEnv.BILLING_ENABLED = 'true'
    testEnv.BYOM_ENABLED = 'false'

    expect(billingEnabled()).toBe(true)
    expect(byomEnabled()).toBe(false)
    expect(agentCallsEnabled()).toBe(true)

    // BYOM subscription and weekly quota are bypassed and write zero rows.
    expect(await hasActiveByomSubscription('u1')).toBe(false)
    expect(await getByomSubscription({ userId: 'u1' })).toEqual({ ok: false, error: 'billing_off' })
    expect(await startByomCheckout({ userId: 'u1' }, { interval: 'month' })).toEqual({ ok: false, error: 'billing_off' })
    expect(await getMcpUsage({ userId: 'u1' })).toBeNull()
    expect(await consumeMcpCall({ userId: 'u1' })).toEqual({ ok: true, used: null, limit: null })

    // Stripe webhooks for BYOM and the removed wallet return 200 without mutating D1.
    sqlite.exec(`INSERT INTO wallet_topup (id, user_id, amount_micros, status, checkout_session_id) VALUES ('tp1', 'u1', 10000000, 'open', 'cs_legacy_1')`)
    const walletHook = await receiveStripeWebhook(
      signedWebhook({
        id: 'evt_wallet_ignored',
        type: 'checkout.session.completed',
        livemode: false,
        data: {
          object: {
            id: 'cs_legacy_1',
            mode: 'payment',
            payment_status: 'paid',
            currency: 'usd',
            amount_subtotal: 1000,
            amount_total: 1000,
            client_reference_id: 'tp1',
            metadata: { kind: 'wallet_topup', topup_id: 'tp1' },
          },
        },
      }),
    )
    expect(walletHook.status).toBe(200)

    const byomHook = await receiveStripeWebhook(
      signedWebhook({
        id: 'evt_byom_ignored',
        type: 'customer.subscription.created',
        livemode: false,
        data: {
          object: {
            id: 'sub_legacy_1',
            customer: 'cus_1',
            status: 'active',
            livemode: false,
            metadata: { kind: 'byom_subscription', user_id: 'u1', interval: 'month' },
          },
        },
      }),
    )
    expect(byomHook.status).toBe(200)

    const ledgerCount = sqlite.prepare(`SELECT count(*) AS n FROM wallet_ledger`).get() as { n: number }
    const subCount = sqlite.prepare(`SELECT count(*) AS n FROM byom_subscription`).get() as { n: number }
    const quotaCount = sqlite.prepare(`SELECT count(*) AS n FROM mcp_weekly_usage`).get() as { n: number }
    expect(ledgerCount.n).toBe(0)
    expect(sqlite.prepare(`SELECT status FROM wallet_topup`).get()).toEqual({ status: 'open' })
    expect(subCount.n).toBe(0)
    expect(quotaCount.n).toBe(0)
  })

  it('allows hosted AI only with GLENDY_AGENT_ENABLED true and billing off', () => {
    const testEnv = env as unknown as Record<string, unknown>
    for (const [billing, agent, hosted] of [
      ['true', 'false', false],
      ['true', 'true', false],
      ['false', 'false', false],
      ['false', 'true', true],
    ] as const) {
      testEnv.BILLING_ENABLED = billing
      testEnv.GLENDY_AGENT_ENABLED = agent
      expect(glendyAgentEnabled()).toBe(agent === 'true')
      expect(hostedAiEnabled(), `billing=${billing} agent=${agent}`).toBe(hosted)
    }
  })
})
