import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { formatBalance, formatLedgerAmount } from '#/lib/billing'
import { applyMigrations, migratedDb, migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))
vi.mock('#/server/carousel/processor', () => ({
  processorFetch: () => Promise.reject(new Error('not used')),
}))

const {
  creditWallet,
  debitWallet,
  ensureWelcomeCredit,
  getWalletOverview,
  getWalletTopup,
  hasWalletFunds,
  startWalletTopup,
  walletBalanceForNav,
  walletBalanceMicros,
} = await import('./wallet')
const { receiveStripeWebhook } = await import('./webhook-route')
const { createScratchCarousel, deleteCarousel, generateCarousel } = await import('#/server/carousel/carousels')
const { finishOnboarding } = await import('#/server/profile')

const dana = { userId: 'u1' }
const WEBHOOK_SECRET = 'whsec_test_unit_secret'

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
  testEnv.AI_WALLET_ENABLED = 'true'
  testEnv.BYOM_ENABLED = 'false'
  testEnv.BETTER_AUTH_URL = 'https://glendy.ai'
  testEnv.STRIPE_SECRET_KEY = 'sk_test_unit123'
  testEnv.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
  testEnv.MEDIA = { list: async () => ({ objects: [], truncated: false }), delete: async () => undefined }
  testEnv.CAROUSEL = { get: async () => { throw new Error('missing') }, create: async () => ({ id: 'wf-1' }) }
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio');
    INSERT INTO post (id, platform, platform_post_id, permalink, media_type, duration_ms)
      VALUES ('p1', 'tiktok', 'tt1', 'https://tiktok.com/1', 'video', 15000);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status)
      VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
  `)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('currency formatting', () => {
  it('formats microdollar balances and signed sub-cent ledger deltas cleanly', () => {
    expect(formatBalance(0)).toBe('$0.00')
    expect(formatBalance(1_000_000)).toBe('$1.00')
    expect(formatBalance(1_009_999)).toBe('$1.00')
    expect(formatBalance(-30_000)).toBe('-$0.03')
    expect(formatLedgerAmount(10_000_000)).toBe('+$10.00')
    expect(formatLedgerAmount(-4_200)).toBe('-$0.0042')
    expect(formatLedgerAmount(-150_000)).toBe('-$0.15')
  })
})

describe('wallet ledger invariants', () => {
  it('enforces append-only immutability and entry sign constraints via SQLite triggers', async () => {
    await creditWallet({
      userId: 'u1',
      entryType: 'free_grant',
      amountMicros: 1_000_000,
      idempotencyKey: 'free_grant:welcome:u1',
      metadata: { kind: 'free_grant', reason: 'welcome' },
    })

    // Duplicate idempotency key is a no-op.
    const dup = await creditWallet({
      userId: 'u1',
      entryType: 'free_grant',
      amountMicros: 1_000_000,
      idempotencyKey: 'free_grant:welcome:u1',
    })
    expect(dup).toEqual({ ok: true, applied: false, balanceMicros: 1_000_000 })

    // UPDATE and DELETE are blocked by triggers.
    expect(() => sqlite.exec(`UPDATE wallet_ledger SET amount_micros = 999 WHERE user_id = 'u1'`)).toThrow(/wallet_ledger_immutable/)
    expect(() => sqlite.exec(`DELETE FROM wallet_ledger WHERE user_id = 'u1'`)).toThrow(/wallet_ledger_immutable/)

    // Sign enforcement: negative free_grant, positive ai_charge, and zero amount all abort.
    expect(() =>
      sqlite.exec(`INSERT INTO wallet_ledger (id, user_id, entry_type, amount_micros, idempotency_key) VALUES ('bad1', 'u1', 'free_grant', -100, 'bad1')`),
    ).toThrow(/wallet_amount_sign/)
    expect(() =>
      sqlite.exec(`INSERT INTO wallet_ledger (id, user_id, entry_type, amount_micros, idempotency_key) VALUES ('bad2', 'u1', 'ai_charge', 100, 'bad2')`),
    ).toThrow(/wallet_amount_sign/)
    expect(() =>
      sqlite.exec(`INSERT INTO wallet_ledger (id, user_id, entry_type, amount_micros, idempotency_key) VALUES ('bad3', 'u1', 'adjustment', 0, 'bad3')`),
    ).toThrow(/CHECK/)
  })

  it('never cascades ledger rows when a carousel is deleted', async () => {
    await creditWallet({ userId: 'u1', entryType: 'topup', amountMicros: 5_000_000, idempotencyKey: 'topup:seed' })
    const created = await createScratchCarousel(dana, { title: 'Temp' })
    if (!created.ok) throw new Error('scratch failed')

    const debited = await debitWallet({
      userId: 'u1',
      entryType: 'ai_charge',
      amountMicros: 125_000,
      idempotencyKey: `ai:${created.carousel.id}:turn1`,
      carouselId: created.carousel.id,
      metadata: {
        kind: 'ai_charge',
        model: 'claude-haiku-5-5',
        operation: 'draft_turn',
        inputTokens: 1000,
        outputTokens: 500,
        apiCostMicros: 104_167,
        marginBps: 2000,
        chargedMicros: 125_000,
      },
    })
    expect(debited).toEqual({ ok: true, applied: true, balanceMicros: 4_875_000 })

    // Deleting the carousel leaves the ledger entry and balance intact.
    await deleteCarousel(dana, { carouselId: created.carousel.id })
    expect(await walletBalanceMicros('u1')).toBe(4_875_000)
    const count = sqlite.prepare(`SELECT count(*) AS n FROM wallet_ledger WHERE carousel_id = ?`).get(created.carousel.id) as { n: number }
    expect(count.n).toBe(1)
  })

  it('preserves historical 0057 rows and drops legacy per-carousel triggers during migration 0059', () => {
    const { db, pending } = migratedDb({ before: '0059' })
    db.exec(`
      INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1);
      INSERT INTO carousel_purchase (id, user_id, quantity, lines, subtotal_cents, status)
        VALUES ('cp1', 'u1', 5, '[]', 2500, 'paid');
      INSERT INTO carousel_charge (carousel_id, user_id) VALUES ('c1', 'u1');
    `)
    applyMigrations(db, pending)
    expect((db.prepare(`SELECT count(*) AS n FROM carousel_purchase`).get() as { n: number }).n).toBe(1)
    expect((db.prepare(`SELECT count(*) AS n FROM carousel_charge`).get() as { n: number }).n).toBe(1)
  })
})

describe('Stripe test-mode top-ups & webhooks', () => {
  it('fails closed on a malformed key before fetch and refuses events of the other mode', async () => {
    const testEnv = env as unknown as Record<string, unknown>
    testEnv.STRIPE_SECRET_KEY = 'sk_live_danger_do_not_use'
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect(await startWalletTopup(dana, { amountCents: 1000 })).toEqual({ ok: false, error: 'checkout_failed' })
    expect(fetchSpy).not.toHaveBeenCalled()

    const event = (livemode: boolean) =>
      webhookRequest({
        id: `evt_${livemode}`,
        type: 'checkout.session.completed',
        livemode,
        data: { object: { id: 'cs_x', client_reference_id: 'top1', payment_status: 'paid', livemode } },
      })
    expect((await receiveStripeWebhook(event(false))).status).toBe(500)
    testEnv.STRIPE_SECRET_KEY = 'sk_test_unit123'
    expect((await receiveStripeWebhook(event(true))).status).toBe(400)
    testEnv.STRIPE_SECRET_KEY = 'sk_live_unit123'
    expect((await receiveStripeWebhook(event(false))).status).toBe(400)
  })

  it('starts a test Checkout session, credits wallet once on redelivered webhooks, and enriches receipt & card', async () => {
    let invoiceFailsOnce = true
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/v1/customers')) return Response.json({ id: 'cus_test_1' })
      if (url.endsWith('/v1/checkout/sessions')) {
        return Response.json({ id: 'cs_test_1', livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_test_1' })
      }
      if (url.endsWith('/v1/invoices/in_test_1')) {
        if (invoiceFailsOnce) {
          invoiceFailsOnce = false
          return Response.json({ error: { message: 'temporary' } }, { status: 503 })
        }
        return Response.json({ hosted_invoice_url: 'https://invoice.stripe.com/i/test_1' })
      }
      if (url.includes('/v1/payment_intents/pi_test_1')) {
        return Response.json({ payment_method: { card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 } } })
      }
      return Response.json({ error: { message: `unexpected ${url}` } }, { status: 404 })
    })

    const started = await startWalletTopup(dana, { amountCents: 1000 })
    if (!started.ok) throw new Error('topup start failed')
    expect(started.checkoutUrl).toContain('checkout.stripe.com')

    const event = {
      id: 'evt_test_1',
      type: 'checkout.session.completed',
      livemode: false,
      data: {
        object: {
          id: 'cs_test_1',
          mode: 'payment',
          livemode: false,
          currency: 'usd',
          client_reference_id: started.topupId,
          metadata: { kind: 'wallet_topup', topup_id: started.topupId },
          payment_status: 'paid',
          amount_subtotal: 1000,
          amount_total: 1000,
          total_details: { amount_tax: 0 },
          invoice: 'in_test_1',
          payment_intent: 'pi_test_1',
        },
      },
    }

    // First delivery credits the ledger atomically, then returns 500 on transient invoice fetch error.
    const first = await receiveStripeWebhook(webhookRequest(event))
    expect(first.status).toBe(500)
    expect(await walletBalanceMicros('u1')).toBe(10_000_000)

    // Retry succeeds, fetches receipt & card, and does NOT double-credit the ledger.
    const second = await receiveStripeWebhook(webhookRequest({ ...event, id: 'evt_test_2' }))
    expect(second.status).toBe(200)
    expect(await walletBalanceMicros('u1')).toBe(10_000_000)

    const overview = await getWalletOverview(dana)
    if (!overview.ok) throw new Error('overview failed')
    // $10.00 top-up + one-time $1.00 hosted welcome credit = $11.00.
    expect(overview.balanceMicros).toBe(11_000_000)
    expect(overview.card).toEqual({ brand: 'visa', last4: '4242', expMonth: 12, expYear: 2030 })
    expect(overview.entries).toHaveLength(2)
    const topupEntry = overview.entries.find((e) => e.entryType === 'topup')
    const grantEntry = overview.entries.find((e) => e.entryType === 'free_grant')
    expect(topupEntry?.receiptUrl).toBe('https://invoice.stripe.com/i/test_1')
    expect(grantEntry?.amountMicros).toBe(1_000_000)
  })

  it('credits a 100%-off top-up once, with a $0 receipt and no payment or card', async () => {
    let checkout = new URLSearchParams()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/v1/customers')) return Response.json({ id: 'cus_test_1' })
      if (url.endsWith('/v1/checkout/sessions')) {
        checkout = new URLSearchParams(String(init?.body))
        return Response.json({ id: 'cs_free', livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_free' })
      }
      if (url.endsWith('/v1/invoices/in_free')) return Response.json({ hosted_invoice_url: 'https://invoice.stripe.com/i/free' })
      return Response.json({ error: { message: `unexpected ${url}` } }, { status: 404 })
    })
    const started = await startWalletTopup(dana, { amountCents: 1000 })
    if (!started.ok) throw new Error('topup start failed')
    expect(checkout.get('allow_promotion_codes')).toBe('true')

    const object = {
      id: 'cs_free',
      mode: 'payment',
      livemode: false,
      currency: 'usd',
      client_reference_id: started.topupId,
      metadata: { kind: 'wallet_topup', topup_id: started.topupId },
      payment_status: 'paid',
      amount_subtotal: 1000,
      amount_total: 0,
      total_details: { amount_tax: 0 },
      invoice: 'in_free',
      payment_intent: null,
    }
    for (const id of ['evt_free_1', 'evt_free_2']) {
      expect((await receiveStripeWebhook(webhookRequest({ id, type: 'checkout.session.completed', livemode: false, data: { object } }))).status).toBe(200)
    }
    expect(await walletBalanceMicros('u1')).toBe(10_000_000)
    expect(await getWalletTopup(dana, { topupId: started.topupId })).toMatchObject({ ok: true, topup: { status: 'paid', totalCents: 0, receiptUrl: 'https://invoice.stripe.com/i/free' } })
  })

  it('grants the one-time $1.00 hosted welcome credit exactly once across concurrent access, onboarding, spending, and carousel deletes', async () => {
    sqlite.exec(`INSERT INTO profile (user_id, display_name, use_case) VALUES ('u1', 'Dana', 'creator')`)
    const [nav, funds, overview, direct, onboarding] = await Promise.all([
      walletBalanceForNav(dana),
      hasWalletFunds(dana),
      getWalletOverview(dana),
      ensureWelcomeCredit(dana.userId),
      finishOnboarding(dana),
    ])
    expect(nav).toBe(1_000_000)
    expect(funds).toBe(true)
    expect(overview.ok && overview.balanceMicros).toBe(1_000_000)
    expect(typeof direct.granted).toBe('boolean')
    expect(onboarding.ok).toBe(true)

    // Exactly one free_grant row exists.
    const grantCount = () =>
      (sqlite.prepare(`SELECT count(*) AS n FROM wallet_ledger WHERE user_id = 'u1' AND entry_type = 'free_grant'`).get() as { n: number }).n
    expect(grantCount()).toBe(1)

    // Spending the entire $1.00 credit and deleting a carousel never re-grants the welcome credit.
    const created = await createScratchCarousel(dana, { title: 'Spent Deck' })
    if (!created.ok) throw new Error('scratch failed')
    await debitWallet({
      userId: 'u1',
      entryType: 'ai_charge',
      amountMicros: 1_000_000,
      idempotencyKey: 'ai:spent-welcome',
      carouselId: created.carousel.id,
    })
    await deleteCarousel(dana, { carouselId: created.carousel.id })

    expect(await walletBalanceForNav(dana)).toBe(0)
    expect(await hasWalletFunds(dana)).toBe(false)
    expect(await ensureWelcomeCredit('u1')).toEqual({ granted: false })
    expect(grantCount()).toBe(1)

    // Self-hosted (BILLING_ENABLED=false) never inserts a welcome credit.
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
    sqlite.exec(`INSERT INTO user (id, name, email, email_verified) VALUES ('u2', 'Self', 'self@example.com', 1)`)
    expect(await walletBalanceForNav({ userId: 'u2' })).toBeNull()
    expect(await ensureWelcomeCredit('u2')).toEqual({ granted: false })
    await finishOnboarding({ userId: 'u2' })
    const u2Rows = sqlite.prepare(`SELECT count(*) AS n FROM wallet_ledger WHERE user_id = 'u2'`).get() as { n: number }
    expect(u2Rows.n).toBe(0)
  })

  it('gates AI generation once hosted funds hit $0 and bypasses completely when billing is off', async () => {
    // New hosted user starts with the one-time $1.00 welcome credit, so debit it to $0 to test the empty-wallet gate.
    expect(await hasWalletFunds(dana)).toBe(true)
    await debitWallet({ userId: 'u1', entryType: 'ai_charge', amountMicros: 1_000_000, idempotencyKey: 'ai:drain-welcome' })
    expect(await hasWalletFunds(dana)).toBe(false)

    // $0 balance -> scratch carousel works (no AI), AI generateCarousel returns insufficient_funds.
    const scratch = await createScratchCarousel(dana, { title: 'Free Board' })
    expect(scratch.ok).toBe(true)
    const blocked = await generateCarousel(dana, { conversionId: 'vc1' })
    expect(blocked).toEqual({ ok: false, error: 'insufficient_funds' })

    // Credit wallet -> AI generateCarousel succeeds.
    await creditWallet({ userId: 'u1', entryType: 'topup', amountMicros: 5_000_000, idempotencyKey: 'topup:t1' })
    const allowed = await generateCarousel(dana, { conversionId: 'vc1' })
    expect(allowed.ok).toBe(true)

    // Self-hosted (BILLING_ENABLED=false): billing off, nav badge null, webhook 404, always has funds.
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
    expect(await walletBalanceForNav(dana)).toBeNull()
    expect(await getWalletOverview(dana)).toEqual({ ok: false, error: 'billing_off' })
    expect(await hasWalletFunds({ userId: 'nobody' })).toBe(true)
    const whOff = await receiveStripeWebhook(webhookRequest({ id: 'evt_off', type: 'checkout.session.completed', data: { object: {} } }))
    expect(whOff.status).toBe(404)
  })
})
