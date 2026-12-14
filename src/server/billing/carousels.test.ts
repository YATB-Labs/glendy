import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { carouselLines, linesTotal } from '#/lib/billing'
import { defaultTextLayer } from '#/lib/carousel-doc'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/publish/platforms', () => ({ publishToken: async () => 'token', viewToken: async () => 'token' }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { deleteCarousel, duplicateCarousel, generateCarousel, writeDraft } = await import('#/server/carousel/carousels')
const { convertPost } = await import('#/server/carousel/conversions')
const { applyCheckoutEvent, carouselsLeft, getCarouselBilling, startCarouselPurchase } = await import('./carousels')
const { receiveStripeWebhook } = await import('./webhook-route')

const dana = { userId: 'u1' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const paid = (id: string, quantity: number, user = 'u1') =>
  harness.current.sqlite.exec(`INSERT INTO carousel_purchase (id, user_id, quantity, lines, subtotal_cents, status) VALUES ('${id}', '${user}', ${quantity}, '[]', 0, 'paid')`)

Object.assign(env, {
  BETTER_AUTH_URL: 'https://glendy.test',
  STRIPE_API_ORIGIN: 'https://stripe.test',
  STRIPE_SECRET_KEY: 'sk_test_unit',
  STRIPE_WEBHOOK_SECRET: 'whsec_unit',
  CAROUSEL: { get: async () => ({ terminate: async () => {} }), create: async () => {} },
  CONVERT: { get: async () => ({ status: async () => ({ status: 'running' }) }), create: async () => {} },
  MEDIA: { list: async () => ({ objects: [], truncated: false }), delete: async () => {} },
})

beforeEach(() => {
  Object.assign(env, { BILLING_ENABLED: 'true' })
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('sc1', 'b1', 'a1', 'tiktok', 'active', 'user.info.basic video.list', 'u1', 0);
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, duration_ms, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 48000, 3000),
      ('p2', 'tiktok', 'a1', 'v2', 'https://www.tiktok.com/@dana.cooks/video/v2', 'video', 48000, 2000);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
  `)
})

afterEach(() => vi.unstubAllGlobals())

describe('the price ladder', () => {
  it('splits an order across tiers from the lifetime count', () => {
    expect(carouselLines(0, 15)).toEqual([
      { tier: 0, lo: 1, hi: 10, count: 10, cents: 500 },
      { tier: 1, lo: 11, hi: 15, count: 5, cents: 400 },
    ])
    expect(linesTotal(carouselLines(0, 15))).toBe(7000)
    expect(linesTotal(carouselLines(8, 5))).toBe(2200)
    expect(linesTotal(carouselLines(18, 5))).toBe(1700)
    expect(linesTotal(carouselLines(0, 1))).toBe(500)
    expect(linesTotal(carouselLines(0, 100))).toBe(33000)
    expect(carouselLines(40, 2)).toEqual([{ tier: 2, lo: 41, hi: 42, count: 2, cents: 300 }])
  })
})

describe('charging a new carousel', () => {
  const make = (requestId: string) => generateCarousel(dana, { conversionId: 'vc1', requestId })

  it('refuses a new carousel with none left, and saves nothing', async () => {
    expect(await make(crypto.randomUUID())).toEqual({ ok: false, error: 'no_carousels_left' })
    expect(rows(`SELECT id FROM carousel`)).toEqual([])
    expect(rows(`SELECT carousel_id FROM carousel_charge`)).toEqual([])
  })

  it('takes one per carousel until the balance is gone', async () => {
    paid('pu1', 2)
    expect((await make(crypto.randomUUID())).ok).toBe(true)
    expect(await carouselsLeft(dana)).toBe(1)
    expect((await make(crypto.randomUUID())).ok).toBe(true)
    expect(await make(crypto.randomUUID())).toEqual({ ok: false, error: 'no_carousels_left' })
    expect(rows(`SELECT count(*) AS n FROM carousel`)).toEqual([{ n: 2 }])
  })

  it('charges a retried request once, even after the balance runs out', async () => {
    paid('pu1', 1)
    const id = crypto.randomUUID()
    expect((await make(id)).ok).toBe(true)
    expect((await make(id)).ok).toBe(true)
    expect(rows(`SELECT carousel_id FROM carousel_charge`)).toEqual([{ carousel_id: id }])
  })

  it('retries a failed draft for free', async () => {
    paid('pu1', 1)
    const id = crypto.randomUUID()
    await make(id)
    harness.current.sqlite.exec(`UPDATE carousel SET status = 'failed'`)
    expect((await generateCarousel(dana, { carouselId: id })).ok).toBe(true)
    expect(rows(`SELECT status, attempt FROM carousel`)).toEqual([{ status: 'generating', attempt: 2 }])
    expect(await carouselsLeft(dana)).toBe(0)
  })

  it("doesn't give a carousel back when it's deleted", async () => {
    paid('pu1', 1)
    const id = crypto.randomUUID()
    await make(id)
    await deleteCarousel(dana, { carouselId: id })
    expect(await carouselsLeft(dana)).toBe(0)
    expect(await make(crypto.randomUUID())).toEqual({ ok: false, error: 'no_carousels_left' })
  })

  it("won't make a new carousel under a deleted one's id", async () => {
    paid('pu1', 2)
    const id = crypto.randomUUID()
    await make(id)
    await deleteCarousel(dana, { carouselId: id })
    expect(await make(id)).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT id FROM carousel`)).toEqual([])
    expect(await carouselsLeft(dana)).toBe(1)
  })

  it('charges a duplicate like any new carousel', async () => {
    paid('pu1', 1)
    const id = crypto.randomUUID()
    await make(id)
    await writeDraft(id, 1, { doc: { v: 1, title: 'Hook', aspect: '4:5', slides: [{ id: 'sl_slide0001', layers: [defaultTextLayer({ id: 'ly_text0001', text: 'Hook' })] }] }, model: 'm' })
    expect(await duplicateCarousel(dana, { carouselId: id })).toEqual({ ok: false, error: 'no_carousels_left' })
    paid('pu2', 1)
    expect((await duplicateCarousel(dana, { carouselId: id })).ok).toBe(true)
    expect(await carouselsLeft(dana)).toBe(0)
  })

  it('counts only paid purchases, and only your own', async () => {
    paid('pu1', 3, 'u2')
    harness.current.sqlite.exec(`INSERT INTO carousel_purchase (id, user_id, quantity, lines, subtotal_cents, status) VALUES ('pu2', 'u1', 5, '[]', 0, 'processing')`)
    expect(await make(crypto.randomUUID())).toEqual({ ok: false, error: 'no_carousels_left' })
  })

  it('refuses Convert with none left, leaving no conversion behind', async () => {
    expect(await convertPost(dana, { brandId: 'b1', postId: 'p2' })).toEqual({ ok: false, error: 'no_carousels_left' })
    expect(rows(`SELECT id FROM video_conversion WHERE post_id = 'p2'`)).toEqual([])
    paid('pu1', 1)
    const converted = await convertPost(dana, { brandId: 'b1', postId: 'p2' })
    expect(converted.ok && converted.carouselId).toBeTruthy()
    expect(await carouselsLeft(dana)).toBe(0)
  })

  it('charges nothing with billing off', async () => {
    Object.assign(env, { BILLING_ENABLED: 'false' })
    expect((await make(crypto.randomUUID())).ok).toBe(true)
    expect(rows(`SELECT * FROM carousel_charge`)).toEqual([])
    expect(await carouselsLeft(dana)).toBeNull()
    expect(await getCarouselBilling(dana)).toEqual({ ok: false, error: 'billing_off' })
  })
})

/** A stand-in for the Stripe API: records each call and answers from `routes`. */
function fakeStripe(routes: Record<string, (body: URLSearchParams) => unknown>) {
  const calls: { method: string; path: string; body: URLSearchParams }[] = []
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    const body = new URLSearchParams(init.method === 'POST' ? String(init.body) : url.search)
    calls.push({ method: init.method ?? 'GET', path: url.pathname, body })
    const route = routes[`${init.method} ${url.pathname}`]
    return route ? Response.json(route(body)) : Response.json({ error: { message: 'no route' } }, { status: 404 })
  })
  return calls
}

const PRICES = [
  { id: 'price_1', lookup_key: 'glendy_carousel_tier_1', unit_amount: 500, currency: 'usd', tax_behavior: 'exclusive' },
  { id: 'price_2', lookup_key: 'glendy_carousel_tier_2', unit_amount: 400, currency: 'usd', tax_behavior: 'exclusive' },
  { id: 'price_3', lookup_key: 'glendy_carousel_tier_3', unit_amount: 300, currency: 'usd', tax_behavior: 'exclusive' },
]

describe('startCarouselPurchase', () => {
  it('prices the order from what was bought before and sends one line per tier to Checkout', async () => {
    paid('pu0', 8)
    const calls = fakeStripe({
      'GET /v1/prices': () => ({ data: PRICES }),
      'POST /v1/customers': () => ({ id: 'cus_1' }),
      'POST /v1/checkout/sessions': () => ({ id: 'cs_1', url: 'https://checkout.test/cs_1' }),
    })
    const result = await startCarouselPurchase(dana, { quantity: 5 })
    if (!result.ok) throw new Error(result.error)
    expect(result.checkoutUrl).toBe('https://checkout.test/cs_1')
    const session = calls.find((c) => c.path === '/v1/checkout/sessions')!.body
    expect(Object.fromEntries(session)).toMatchObject({
      mode: 'payment',
      customer: 'cus_1',
      client_reference_id: result.purchaseId,
      'line_items[0][price]': 'price_1',
      'line_items[0][quantity]': '2',
      'line_items[1][price]': 'price_2',
      'line_items[1][quantity]': '3',
      'automatic_tax[enabled]': 'true',
      'invoice_creation[enabled]': 'true',
      'payment_intent_data[setup_future_usage]': 'off_session',
      success_url: `https://glendy.test/billing?purchase=${result.purchaseId}`,
    })
    expect(rows(`SELECT quantity, subtotal_cents, status, checkout_session_id FROM carousel_purchase WHERE id = '${result.purchaseId}'`)).toEqual([
      { quantity: 5, subtotal_cents: 2200, status: 'open', checkout_session_id: 'cs_1' },
    ])
    expect(rows(`SELECT stripe_customer_id FROM billing_customer`)).toEqual([{ stripe_customer_id: 'cus_1' }])
  })

  it('prices after purchases still clearing, so two orders never both get the first tier', async () => {
    paid('pu0', 8)
    harness.current.sqlite.exec(`INSERT INTO carousel_purchase (id, user_id, quantity, lines, subtotal_cents, status) VALUES ('pu1', 'u1', 2, '[]', 0, 'processing')`)
    fakeStripe({
      'GET /v1/prices': () => ({ data: PRICES }),
      'POST /v1/customers': () => ({ id: 'cus_1' }),
      'POST /v1/checkout/sessions': () => ({ id: 'cs_1', url: 'https://checkout.test/cs_1' }),
    })
    const result = await startCarouselPurchase(dana, { quantity: 5 })
    if (!result.ok) throw new Error(result.error)
    expect(rows(`SELECT subtotal_cents FROM carousel_purchase WHERE id = '${result.purchaseId}'`)).toEqual([{ subtotal_cents: 2000 }])
  })

  it("won't send anyone to pay a tax-inclusive price", async () => {
    const calls = fakeStripe({
      'GET /v1/prices': () => ({ data: [{ ...PRICES[0], tax_behavior: 'inclusive' }, PRICES[1], PRICES[2]] }),
      'POST /v1/customers': () => ({ id: 'cus_1' }),
    })
    expect(await startCarouselPurchase(dana, { quantity: 1 })).toEqual({ ok: false, error: 'checkout_failed' })
    expect(calls.some((c) => c.path === '/v1/checkout/sessions')).toBe(false)
  })

  it("won't send anyone to pay a price that differs from the ladder", async () => {
    const calls = fakeStripe({
      'GET /v1/prices': () => ({ data: [{ ...PRICES[0], unit_amount: 600 }, PRICES[1], PRICES[2]] }),
      'POST /v1/customers': () => ({ id: 'cus_1' }),
    })
    expect(await startCarouselPurchase(dana, { quantity: 1 })).toEqual({ ok: false, error: 'checkout_failed' })
    expect(calls.some((c) => c.path === '/v1/checkout/sessions')).toBe(false)
    expect(rows(`SELECT status FROM carousel_purchase`)).toEqual([{ status: 'expired' }])
  })
})

describe('Checkout events', () => {
  const open = (id = 'pu1', quantity = 15) =>
    harness.current.sqlite.exec(`
      INSERT OR IGNORE INTO billing_customer (user_id, stripe_customer_id) VALUES ('u1', 'cus_1');
      INSERT INTO carousel_purchase (id, user_id, quantity, lines, subtotal_cents, status, checkout_session_id) VALUES ('${id}', 'u1', ${quantity}, '[]', 7000, 'open', 'cs_${id}');
    `)
  const session = (over: Record<string, unknown> = {}) => ({
    id: 'cs_pu1',
    url: null,
    client_reference_id: 'pu1',
    payment_status: 'paid' as const,
    amount_total: 7595,
    total_details: { amount_tax: 595 },
    invoice: 'in_1',
    payment_intent: 'pi_1',
    ...over,
  })
  const stripeReads = () =>
    fakeStripe({
      'GET /v1/invoices/in_1': () => ({ hosted_invoice_url: 'https://invoice.test/in_1' }),
      'GET /v1/payment_intents/pi_1': () => ({ payment_method: { card: { brand: 'visa', last4: '4242', exp_month: 8, exp_year: 2028 } } }),
    })

  it('credits a paid Checkout once, with its receipt and card, however often it is delivered', async () => {
    open()
    stripeReads()
    await applyCheckoutEvent('checkout.session.completed', session())
    await applyCheckoutEvent('checkout.session.completed', session())
    const billing = await getCarouselBilling(dana)
    if (!billing.ok) throw new Error(billing.error)
    expect(billing).toMatchObject({ bought: 15, left: 15, card: { brand: 'visa', last4: '4242', expMonth: 8, expYear: 2028 } })
    expect(billing.purchases).toMatchObject([{ status: 'paid', totalCents: 7595, taxCents: 595, receiptUrl: 'https://invoice.test/in_1' }])
  })

  it('waits for a bank payment to clear, then credits it, or marks it failed', async () => {
    open('pu1')
    open('pu2', 5)
    stripeReads()
    await applyCheckoutEvent('checkout.session.completed', session({ payment_status: 'unpaid' }))
    expect(await carouselsLeft(dana)).toBe(0)
    await applyCheckoutEvent('checkout.session.async_payment_succeeded', session())
    expect(await carouselsLeft(dana)).toBe(15)
    await applyCheckoutEvent('checkout.session.completed', session({ id: 'cs_pu2', client_reference_id: 'pu2', payment_status: 'unpaid' }))
    await applyCheckoutEvent('checkout.session.async_payment_failed', session({ id: 'cs_pu2', client_reference_id: 'pu2' }))
    expect(rows(`SELECT id, status FROM carousel_purchase ORDER BY id`)).toEqual([
      { id: 'pu1', status: 'paid' },
      { id: 'pu2', status: 'failed' },
    ])
  })

  it('expires an abandoned Checkout without touching a paid one', async () => {
    open('pu1')
    open('pu2', 5)
    stripeReads()
    await applyCheckoutEvent('checkout.session.completed', session())
    await applyCheckoutEvent('checkout.session.expired', session())
    await applyCheckoutEvent('checkout.session.expired', session({ id: 'cs_pu2', client_reference_id: 'pu2' }))
    expect(rows(`SELECT id, status FROM carousel_purchase ORDER BY id`)).toEqual([
      { id: 'pu1', status: 'paid' },
      { id: 'pu2', status: 'expired' },
    ])
  })

  it("ignores a session that names someone else's purchase", async () => {
    open('pu1')
    open('pu2', 5)
    stripeReads()
    await applyCheckoutEvent('checkout.session.completed', session({ client_reference_id: 'pu2' }))
    expect(rows(`SELECT id, status FROM carousel_purchase ORDER BY id`)).toEqual([
      { id: 'pu1', status: 'open' },
      { id: 'pu2', status: 'open' },
    ])
  })

  const sign = async (body: string, secret: string, t = Math.floor(Date.now() / 1000)) => {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)))
    return `t=${t},v1=${[...mac].map((b) => b.toString(16).padStart(2, '0')).join('')}`
  }
  const deliver = (body: string, signature: string) =>
    receiveStripeWebhook(new Request('https://glendy.test/api/webhooks/stripe', { method: 'POST', body, headers: { 'stripe-signature': signature } }))

  it('accepts only deliveries signed with the webhook secret, recently', async () => {
    open()
    stripeReads()
    const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed', data: { object: session() } })
    expect((await deliver(body, await sign(body, 'whsec_wrong'))).status).toBe(400)
    expect((await deliver(body, await sign(body, 'whsec_unit', Math.floor(Date.now() / 1000) - 600))).status).toBe(400)
    expect(await carouselsLeft(dana)).toBe(0)
    expect((await deliver(body, await sign(body, 'whsec_unit'))).status).toBe(200)
    expect(await carouselsLeft(dana)).toBe(15)
  })

  it('answers 500 when Stripe cannot be read, so Stripe delivers again, and the retry finishes the job', async () => {
    open()
    fakeStripe({})
    const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed', data: { object: session() } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await deliver(body, await sign(body, 'whsec_unit'))).status).toBe(500)
    expect(await carouselsLeft(dana)).toBe(15)
    stripeReads()
    expect((await deliver(body, await sign(body, 'whsec_unit'))).status).toBe(200)
    expect(rows(`SELECT receipt_url FROM carousel_purchase`)).toEqual([{ receipt_url: 'https://invoice.test/in_1' }])
  })
})
