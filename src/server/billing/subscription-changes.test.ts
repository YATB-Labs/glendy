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

const { CALL_PLAN_KIND, isAutoReplyAddonEntitled, syncCallPlanSubscription } = await import('./call-plan')
const { raiseCallPlanUnits, setAutoReplyAddon } = await import('./subscription-changes')

const dana = { userId: 'u1' }
const eli = { userId: 'u2' }
const CALLS = 'price_calls'
const ADDON = 'price_addon'
const END_S = Math.floor(Date.now() / 1000) + 20 * 86_400
const testEnv = env as unknown as Record<string, unknown>

type Item = { id: string; quantity: number; price: object & { id: string } }
const item = (id: string, price: string, quantity = 1): Item => ({ id, quantity, price: { id: price, currency: 'usd', unit_amount: 2000, recurring: { interval: 'month' } } as Item['price'] })

/** Stripe's side of one subscription, with the refusals seen in the sandbox: a second item on a price, and a missing item. */
function fakeStripe({ status = 'active', schedule = null as string | null } = {}) {
  const state = { items: [item('si_calls', CALLS)], status, schedule, declines: null as { code: number; error: object } | null, loseAnswer: false, beforeWrite: (async () => {}) as (sub: object) => Promise<void>, writes: [] as Record<string, string>[] }
  const sub = () => ({
    id: 'sub_1',
    customer: 'cus_1',
    livemode: false,
    status: state.status,
    schedule: state.schedule,
    current_period_start: END_S - 30 * 86_400,
    current_period_end: END_S,
    metadata: { kind: CALL_PLAN_KIND, brand_id: 'b1', user_id: 'u1' },
    items: { data: state.items },
  })
  const answer = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code })
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    if (init?.method !== 'POST') return answer(200, sub())
    const body = Object.fromEntries(new URLSearchParams(String(init.body)))
    state.writes.push(body)
    await state.beforeWrite(sub())
    if (state.declines) return answer(state.declines.code, { error: state.declines.error })
    const { 'items[0][id]': id, 'items[0][price]': price, 'items[0][quantity]': quantity } = body
    if (price && state.items.some((i) => i.price.id === price)) return answer(400, { error: { message: 'already using that Price' } })
    if (id && !state.items.some((i) => i.id === id)) return answer(400, { error: { message: 'No subscription item with this ID' } })
    if (price) state.items = [...state.items, item('si_addon', price)]
    else if (body['items[0][deleted]']) state.items = state.items.filter((i) => i.id !== id)
    else state.items = state.items.map((i) => (i.id === id ? { ...i, quantity: Number(quantity) } : i))
    if (state.loseAnswer) {
      state.loseAnswer = false
      throw new TypeError('fetch failed')
    }
    return answer(200, sub())
  })
  sqlite
    .prepare(
      `INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, current_period_end, current_period_start, stripe_synced_at)
       VALUES ('sub_1', 'b1', 'u1', 'cus_1', ?, ?, 0, 0)`,
    )
    .run(status, END_S * 1000)
  return state
}

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  Object.assign(testEnv, {
    BILLING_ENABLED: 'true',
    COMMENT_AUTO_REPLY_ENABLED: 'true',
    STRIPE_SECRET_KEY: 'sk_test_changes123',
    STRIPE_CALL_PLAN_PRICE_ID: CALLS,
    STRIPE_AUTO_REPLY_ADDON_PRICE_ID: ADDON,
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1), ('u2', 'Eli', 'eli@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio'), ('b2', 'u2', 'Eli Studio');
    INSERT INTO billing_customer (user_id, stripe_customer_id) VALUES ('u1', 'cus_1');
  `)
})
afterEach(() => vi.restoreAllMocks())

it('lets only its person change a plan on a customer from before teams', async () => {
  const stripe = fakeStripe()
  // As the migration leaves a customer that several brands share.
  sqlite.exec(`DELETE FROM brand_billing_customer; INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'u2', 'owner')`)
  const refused = { ok: false, error: 'payer_only' }
  expect(await setAutoReplyAddon(eli, { brandId: 'b1', on: true })).toEqual(refused)
  expect(await raiseCallPlanUnits(eli, { brandId: 'b1', quantity: 2 })).toEqual(refused)
  expect(stripe.writes).toEqual([])
  expect((await raiseCallPlanUnits(dana, { brandId: 'b1', quantity: 2 })).ok).toBe(true)
  sqlite.exec(`INSERT INTO brand_billing_customer (brand_id, stripe_customer_id) VALUES ('b1', 'cus_1')`)
  expect((await setAutoReplyAddon(eli, { brandId: 'b1', on: true })).ok).toBe(true)
})

describe('the auto-reply add-on', () => {
  it('goes on and off the subscription, charged and credited at once, and a repeat changes nothing', async () => {
    const stripe = fakeStripe()
    expect(await setAutoReplyAddon(dana, { brandId: 'b1', on: true })).toMatchObject({ ok: true, plan: { entitled: true, quantity: 1, autoReplyAddon: true } })
    expect(await setAutoReplyAddon(dana, { brandId: 'b1', on: true })).toMatchObject({ ok: true, plan: { autoReplyAddon: true } })
    expect(await isAutoReplyAddonEntitled('b1')).toBe(true)
    expect(await setAutoReplyAddon(dana, { brandId: 'b1', on: false })).toMatchObject({ ok: true, plan: { entitled: true, quantity: 1, autoReplyAddon: false } })
    expect(await setAutoReplyAddon(dana, { brandId: 'b1', on: false })).toMatchObject({ ok: true })
    expect(await isAutoReplyAddonEntitled('b1')).toBe(false)
    const now = { proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete' }
    expect(stripe.writes).toEqual([
      { 'items[0][price]': ADDON, 'items[0][quantity]': '1', ...now },
      { 'items[0][id]': 'si_addon', 'items[0][deleted]': 'true', ...now },
    ])
  })

  it('converges when two tabs add it at once, and when the answer to the change is lost', async () => {
    const stripe = fakeStripe()
    const both = await Promise.all([0, 1].map(() => setAutoReplyAddon(dana, { brandId: 'b1', on: true })))
    expect(both.map((r) => r.ok)).toEqual([true, true])
    expect(stripe.items.map((i) => i.id)).toEqual(['si_calls', 'si_addon'])
    stripe.loseAnswer = true
    expect(await setAutoReplyAddon(dana, { brandId: 'b1', on: false })).toMatchObject({ ok: true, plan: { autoReplyAddon: false } })
    expect(stripe.items.map((i) => i.id)).toEqual(['si_calls'])
  })

  it('is saved over a webhook for an earlier change that reads Stripe just before this one lands', async () => {
    const stripe = fakeStripe()
    await setAutoReplyAddon(dana, { brandId: 'b1', on: true })
    stripe.beforeWrite = async (old) => {
      await new Promise((r) => setTimeout(r, 5))
      await syncCallPlanSubscription(old as never, { syncedAtMs: Date.now() })
      await new Promise((r) => setTimeout(r, 5))
    }
    expect(await setAutoReplyAddon(dana, { brandId: 'b1', on: false })).toMatchObject({ ok: true, plan: { autoReplyAddon: false } })
  })

  it.each([
    ['the card is declined', { code: 402, error: { code: 'card_declined' } }],
    ['there is no card', { code: 400, error: { code: 'resource_missing' } }],
  ])('leaves the plan as it was when %s', async (_, refusal) => {
    const stripe = fakeStripe()
    stripe.declines = refusal
    expect(await setAutoReplyAddon(dana, { brandId: 'b1', on: true })).toEqual({ ok: false, error: 'payment_failed' })
    expect(stripe.writes).toHaveLength(1)
    expect(sqlite.prepare(`SELECT status, auto_reply_addon AS addon FROM agent_call_subscription`).all()).toEqual([{ status: 'active', addon: 0 }])
  })

  it('stays put while Stripe says past due, even before a webhook has', async () => {
    const stripe = fakeStripe()
    await setAutoReplyAddon(dana, { brandId: 'b1', on: true })
    stripe.status = 'past_due'
    expect(await setAutoReplyAddon(dana, { brandId: 'b1', on: false })).toEqual({ ok: false, error: 'plan_required' })
    expect(stripe.writes).toHaveLength(1)
  })

  it('refuses while a change is scheduled, which would drop it at the period end', async () => {
    const stripe = fakeStripe({ schedule: 'sub_sched_1' })
    expect(await setAutoReplyAddon(dana, { brandId: 'b1', on: true })).toEqual({ ok: false, error: 'change_scheduled' })
    expect(stripe.writes).toEqual([])
  })

  it('needs the owner, an active plan, the feature and a Price ID, with no write to Stripe', async () => {
    const add = (actor = dana, brandId = 'b1') => setAutoReplyAddon(actor, { brandId, on: true })
    expect(await add(eli, 'b2')).toEqual({ ok: false, error: 'plan_required' })
    const stripe = fakeStripe({ status: 'past_due' })
    expect(await add()).toEqual({ ok: false, error: 'plan_required' })
    expect(await add(eli)).toEqual({ ok: false, error: 'not_found' })
    testEnv.COMMENT_AUTO_REPLY_ENABLED = 'false'
    expect(await add()).toEqual({ ok: false, error: 'not_found' })
    testEnv.COMMENT_AUTO_REPLY_ENABLED = 'true'
    testEnv.STRIPE_AUTO_REPLY_ADDON_PRICE_ID = undefined
    expect(await add()).toEqual({ ok: false, error: 'addon_unavailable' })
    testEnv.BILLING_ENABLED = 'false'
    expect(await add()).toEqual({ ok: false, error: 'billing_off' })
    expect(stripe.writes).toEqual([])
  })
})

describe('raising the units of a plan with the add-on', () => {
  it('reaches the asked units once, keeps the add-on, and never lowers them', async () => {
    const stripe = fakeStripe()
    await setAutoReplyAddon(dana, { brandId: 'b1', on: true })
    expect(await raiseCallPlanUnits(eli, { brandId: 'b1', quantity: 2 })).toEqual({ ok: false, error: 'not_found' })
    for (const quantity of [2, 2, 1]) expect(await raiseCallPlanUnits(dana, { brandId: 'b1', quantity })).toMatchObject({ ok: true, plan: { quantity: 2, autoReplyAddon: true } })
    expect(stripe.writes).toHaveLength(2)
    await expect(raiseCallPlanUnits(dana, { brandId: 'b1', quantity: 1001 })).rejects.toThrow()
  })
})
