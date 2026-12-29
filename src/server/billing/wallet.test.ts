import { createHmac } from 'node:crypto'
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
const captureServerException = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureServerException }))

const { getWallet, startTopup, TOPUP_KIND } = await import('./wallet')
const { receiveStripeWebhook } = await import('./webhook-route')

const dana = { userId: 'u1' }
const testEnv = env as unknown as Record<string, unknown>
const SECRET = 'whsec_wallet_unit_secret'

function webhook(type: string, session: Record<string, unknown> = {}) {
  const t = Math.floor(Date.now() / 1000)
  const object = { id: 'cs_1', mode: 'payment', currency: 'usd', payment_status: 'paid', amount_total: 500, metadata: { kind: TOPUP_KIND }, ...session }
  const raw = JSON.stringify({ id: 'evt_1', type, livemode: false, data: { object } })
  const v1 = createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex')
  return receiveStripeWebhook(new Request('https://glendy.test/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${v1}` }, body: raw }))
}

const wallet = async (topupId?: string) => {
  const result = await getWallet(dana, { brandId: 'b1', topupId })
  if (!result.ok) throw new Error(result.error)
  return result.wallet
}

let stripeCalls: { url: string; body: URLSearchParams }[]

beforeEach(() => {
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');`)
  Object.assign(testEnv, { BILLING_ENABLED: 'true', BETTER_AUTH_URL: 'https://glendy.test', STRIPE_SECRET_KEY: 'sk_test_unit', STRIPE_WEBHOOK_SECRET: SECRET })
  stripeCalls = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    stripeCalls.push({ url: String(input), body: new URLSearchParams(String(init?.body ?? '')) })
    return Response.json(String(input).endsWith('/customers') ? { id: 'cus_1' } : { id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1', livemode: false })
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  captureServerException.mockReset()
})

describe('top-ups', () => {
  it.each([499, 0, -500, 500.5])('refuses %s cents before Stripe is asked', async (amountCents) => {
    await expect(startTopup(dana, { brandId: 'b1', amountCents })).rejects.toThrow()
    expect(stripeCalls).toEqual([])
  })

  it('opens a one-time Checkout for the amount and credits nothing until Stripe says it is paid', async () => {
    expect(await startTopup(dana, { brandId: 'b1', amountCents: 500 })).toEqual({ ok: true, topupId: 'cs_1', checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_1' })
    const { body } = stripeCalls.at(-1)!
    expect(Object.fromEntries(body)).toMatchObject({
      mode: 'payment',
      'line_items[0][price_data][unit_amount]': '500',
      'line_items[0][price_data][currency]': 'usd',
      success_url: 'https://glendy.test/billing?brand=b1&topup={CHECKOUT_SESSION_ID}',
    })
    expect(await wallet('cs_1')).toEqual({ balanceMicros: 0, activity: [], topupStatus: 'open' })
  })

  it('credits a paid Checkout once, however often Stripe sends it', async () => {
    await startTopup(dana, { brandId: 'b1', amountCents: 500 })
    for (const type of ['checkout.session.completed', 'checkout.session.completed', 'checkout.session.async_payment_succeeded']) expect((await webhook(type)).status).toBe(200)
    const after = await wallet('cs_1')
    expect(after).toMatchObject({ balanceMicros: 5_000_000, topupStatus: 'paid' })
    expect(after.activity).toEqual([{ id: 'cs_1', kind: 'topup', amountMicros: 5_000_000, createdAt: expect.any(Date) }])
  })

  it('waits for a bank payment, then credits it', async () => {
    await startTopup(dana, { brandId: 'b1', amountCents: 500 })
    await webhook('checkout.session.completed', { payment_status: 'unpaid' })
    expect(await wallet('cs_1')).toMatchObject({ balanceMicros: 0, topupStatus: 'processing' })
    await webhook('checkout.session.async_payment_succeeded')
    expect(await wallet('cs_1')).toMatchObject({ balanceMicros: 5_000_000, topupStatus: 'paid' })
  })

  it.each([
    ['checkout.session.async_payment_failed', 'failed'],
    ['checkout.session.expired', 'expired'],
  ])('credits nothing on %s, and a late one never undoes a payment', async (type, status) => {
    await startTopup(dana, { brandId: 'b1', amountCents: 500 })
    await webhook(type, { payment_status: 'unpaid' })
    expect(await wallet('cs_1')).toMatchObject({ balanceMicros: 0, topupStatus: status })
    await webhook('checkout.session.completed')
    await webhook(type, { payment_status: 'unpaid' })
    expect(await wallet('cs_1')).toMatchObject({ balanceMicros: 5_000_000, topupStatus: 'paid' })
  })

  it.each([{ amount_total: 50_000 }, { currency: 'jpy' }, { mode: 'subscription' }])('credits nothing when the session does not match: %o', async (wrong) => {
    await startTopup(dana, { brandId: 'b1', amountCents: 500 })
    expect((await webhook('checkout.session.completed', wrong)).status).toBe(500)
    expect((await wallet()).balanceMicros).toBe(0)
  })

  it('reports a paid session it does not know, and credits nobody', async () => {
    expect((await webhook('checkout.session.completed', { id: 'cs_other' })).status).toBe(200)
    expect(captureServerException).toHaveBeenCalledOnce()
    expect((await wallet()).balanceMicros).toBe(0)
  })

  it('is one wallet for the whole team, which only owners and admins see and fill', async () => {
    harness.current.sqlite.exec(`INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'u2', 'member')`)
    await startTopup(dana, { brandId: 'b1', amountCents: 500 })
    await webhook('checkout.session.completed')
    const eve = { userId: 'u2' }
    expect(await getWallet(eve, { brandId: 'b1' })).toEqual({ ok: false, error: 'forbidden' })
    expect(await startTopup(eve, { brandId: 'b1', amountCents: 500 })).toEqual({ ok: false, error: 'forbidden' })
    harness.current.sqlite.exec(`UPDATE brand_member SET role = 'admin' WHERE user_id = 'u2' AND brand_id = 'b1'`)
    expect(await getWallet(eve, { brandId: 'b1' })).toMatchObject({ wallet: { balanceMicros: 5_000_000 } })
    expect(await getWallet(eve, { brandId: 'b2' })).toMatchObject({ wallet: { balanceMicros: 0 } })
  })

  it('does not show another brand’s top-up', async () => {
    await startTopup(dana, { brandId: 'b1', amountCents: 500 })
    expect(await getWallet({ userId: 'u2' }, { brandId: 'b2', topupId: 'cs_1' })).toMatchObject({ wallet: { topupStatus: null } })
  })
})

describe('the ledger', () => {
  const insert = (type: string, amount: number) =>
    harness.current.sqlite.exec(`INSERT INTO wallet_ledger (reference_id, entry_type, user_id, amount_micros, created_at) VALUES ('r1', '${type}', 'u1', ${amount}, 1)`)

  it('is append-only', () => {
    insert('topup', 5)
    expect(() => harness.current.sqlite.exec('UPDATE wallet_ledger SET amount_micros = 9')).toThrow('wallet_ledger_immutable')
    expect(() => harness.current.sqlite.exec('DELETE FROM wallet_ledger')).toThrow('wallet_ledger_immutable')
  })

  it('gives a row from the version before teams its user’s first brand', () => {
    insert('topup', 5)
    expect(harness.current.sqlite.prepare('SELECT brand_id FROM wallet_ledger').get()).toEqual({ brand_id: 'b1' })
    expect(() => harness.current.sqlite.exec(`UPDATE wallet_ledger SET brand_id = 'b2'`)).toThrow('wallet_ledger_immutable')
  })

  it.each([5, -5])('takes a settlement of %i', (amount) => {
    expect(() => insert('image_settle', amount)).not.toThrow()
  })

  it.each([
    ['topup', -5],
    ['topup', 0],
    ['image_hold', 5],
    ['image_settle', 0],
  ])('refuses %s of %i', (type, amount) => {
    expect(() => insert(type, amount)).toThrow('wallet_ledger_sign')
  })
})

it('does not exist while billing is off', async () => {
  testEnv.BILLING_ENABLED = 'false'
  expect(await getWallet(dana, { brandId: 'b1' })).toEqual({ ok: false, error: 'billing_off' })
  expect(await startTopup(dana, { brandId: 'b1', amountCents: 500 })).toEqual({ ok: false, error: 'billing_off' })
})
