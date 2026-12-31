import { createHmac } from 'node:crypto'
import { env, settled as waited } from '#/server/test-workers-env'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']
vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureServerException: vi.fn() }))

const { CALL_PLAN_KIND, getCallPlan, startCallPlanCheckout } = await import('./call-plan')
const { getSeatPlan, syncDriftedSeats } = await import('./seats')
const { setAutoReplyAddon } = await import('./subscription-changes')
const { receiveStripeWebhook } = await import('./webhook-route')
const { acceptInvite, declineInvite, inviteMembers, listInvites } = await import('#/server/team/invites')
const { removeMember } = await import('#/server/team/members')

const SEAT = 'price_seat'
const ADDON = 'price_addon'
const WEBHOOK_SECRET = 'whsec_seats_unit_secret'
const NOW_S = Math.floor(Date.now() / 1000)
const as = (userId: string) => ({ userId })
const dana = as('dana')

/** Stripe's side: one subscription whose items change when it is told to. */
let stripe: { items: { id: string; price: string; quantity: number }[]; metadata: Record<string, string>; status: string; down: boolean; refuses: { status: number; code: string } | null; requests: string[]; writes: Record<string, string>[]; beforeWrite: () => Promise<unknown> }
const setsSeats = (n: number, extra = {}) => ({ 'items[0][id]': 'si_seat', 'items[0][quantity]': String(n), ...extra })
const CHARGED_NOW = { proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete' }
const seats = () => stripe.items.find((i) => i.price === SEAT)!.quantity
const writes = () => stripe.requests.filter((r) => r.startsWith('POST'))
const subscription = () => ({
  id: 'sub_1',
  customer: 'cus_1',
  livemode: false,
  status: stripe.status,
  current_period_start: NOW_S - 10 * 86_400,
  current_period_end: NOW_S + 20 * 86_400,
  metadata: stripe.metadata,
  items: { data: stripe.items.map(({ id, price, quantity }) => ({ id, quantity, price: { id: price, currency: 'usd', unit_amount: 2000, recurring: { interval: 'month' } } })) },
})

/** Stripe's webhook for the subscription as it is now, and all that follows from it. */
async function webhook(type = 'customer.subscription.updated') {
  const raw = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, type, livemode: false, created: NOW_S, data: { object: subscription() } })
  const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${NOW_S}.${raw}`).digest('hex')
  const response = await receiveStripeWebhook(new Request('https://glendy.test/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': `t=${NOW_S},v1=${v1}` }, body: raw }))
  expect(response.status).toBe(200)
  await waited()
}

async function invite(...people: string[]) {
  await inviteMembers(dana, { brandId: 'b1', emails: people.map((p) => `${p}@x.co`), role: 'member' })
  const invites = await listInvites(dana, { brandId: 'b1' })
  if (!invites.ok) throw new Error(invites.error)
  return people.map((p) => invites.invites.find((i) => i.email === `${p}@x.co`)!.inviteId)
}
const join = async (person: string) => {
  const [inviteId] = await invite(person)
  const joined = await acceptInvite(as(person), { inviteId })
  await waited()
  return joined
}

beforeEach(async () => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  Object.assign(env, {
    BILLING_ENABLED: 'true',
    COMMENT_AUTO_REPLY_ENABLED: 'true',
    BETTER_AUTH_URL: 'https://glendy.test',
    STRIPE_SECRET_KEY: 'sk_test_seats123',
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    STRIPE_CALL_PLAN_PRICE_ID: SEAT,
    STRIPE_AUTO_REPLY_ADDON_PRICE_ID: ADDON,
    EMAIL: { send: async () => ({}) },
    EMAIL_FROM: 'hi@glendy.test',
    AUTH_LIMITER: { limit: async () => ({ success: true }) },
  })
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ${['dana', 'eli', 'mo', 'kim'].map((id) => `('${id}', '${id}', '${id}@x.co', 1)`)};
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'dana', 'Studio');
    INSERT INTO brand_billing_customer (brand_id, stripe_customer_id) VALUES ('b1', 'cus_1');
  `)
  stripe = { items: [{ id: 'si_seat', price: SEAT, quantity: 1 }], metadata: { kind: CALL_PLAN_KIND, brand_id: 'b1', user_id: 'dana', seats: 'members' }, status: 'active', down: false, refuses: null, requests: [], writes: [], beforeWrite: async () => {} }
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const { pathname } = new URL(String(url))
    stripe.requests.push(`${init?.method ?? 'GET'} ${pathname}`)
    if (stripe.down) return Response.json({ error: { message: 'down' } }, { status: 503 })
    if (pathname === '/v1/checkout/sessions') return Response.json({ id: 'cs_1', url: 'https://checkout.stripe.com/c/1', livemode: false })
    if (pathname !== '/v1/subscriptions/sub_1') return Response.json({ error: { message: 'unexpected' } }, { status: 404 })
    if (init?.method === 'POST') {
      await stripe.beforeWrite()
      const body = new URLSearchParams(String(init.body))
      stripe.writes.push(Object.fromEntries(body))
      if (stripe.refuses && body.get('payment_behavior') === 'error_if_incomplete') return Response.json({ error: { message: 'no', code: stripe.refuses.code } }, { status: stripe.refuses.status })
      const [id, price, quantity] = ['id', 'price', 'quantity'].map((key) => body.get(`items[0][${key}]`))
      if (price) stripe.items.push({ id: 'si_addon', price, quantity: Number(quantity) })
      else stripe.items = stripe.items.map((i) => (i.id === id ? { ...i, quantity: Number(quantity) } : i))
    }
    return Response.json(subscription())
  })
  await webhook('customer.subscription.created')
  stripe.requests = []
})
afterEach(() => vi.restoreAllMocks())

it('pays for one more person when an invite is accepted, and one fewer when they are removed or leave', async () => {
  expect(await join('eli')).toMatchObject({ ok: true })
  expect(seats()).toBe(2)
  expect(stripe.writes).toEqual([setsSeats(2, CHARGED_NOW)])
  expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({ plan: { seats: 2, billedPerMember: true }, members: 2 })
  await join('mo')
  expect(seats()).toBe(3)

  await removeMember(dana, { brandId: 'b1', userId: 'eli' })
  await waited()
  expect(seats()).toBe(2)
  // Stripe's default: the unused days are credit on the next bill.
  expect(stripe.writes.at(-1)).toEqual(setsSeats(2))
  await removeMember(as('mo'), { brandId: 'b1', userId: 'mo' })
  await waited()
  expect(seats()).toBe(1)
})

it.each([
  ['a declined card', { status: 402, code: 'card_declined' }],
  ['no card', { status: 400, code: 'resource_missing' }],
])('puts the seat on the next bill with %s, and does not try the card again', async (_, refuses) => {
  stripe.refuses = refuses
  expect(await join('eli')).toMatchObject({ ok: true })
  expect(stripe.writes).toEqual([setsSeats(2, CHARGED_NOW), setsSeats(2)])
  await syncDriftedSeats()
  expect(stripe.writes).toHaveLength(2)
  expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({ plan: { seats: 2, entitled: true } })
})

it('charges nothing now while the plan is past due', async () => {
  stripe.status = 'past_due'
  await webhook()
  await join('eli')
  expect(stripe.writes).toEqual([setsSeats(2)])
})

it('leaves Stripe alone for the plan of a deleted brand', async () => {
  sqlite.exec("DELETE FROM brand WHERE id = 'b1'")
  await syncDriftedSeats()
  expect(stripe.requests).toEqual([])
})

it('leaves Stripe alone for an invite that waits or is declined', async () => {
  const [, second] = await invite('eli', 'mo')
  await declineInvite(as('mo'), { inviteId: second })
  await waited()
  expect(stripe.requests).toEqual([])
})

it('lets someone join and leave while Stripe is down, and the cron brings the seats in line', async () => {
  stripe.down = true
  expect(await join('eli')).toMatchObject({ ok: true })
  await join('mo')
  expect(await removeMember(dana, { brandId: 'b1', userId: 'mo' })).toMatchObject({ ok: true })
  await waited()
  await syncDriftedSeats()
  expect(seats()).toBe(1)
  stripe.down = false
  await syncDriftedSeats()
  expect(seats()).toBe(2)
  stripe.requests = []
  await syncDriftedSeats()
  expect(stripe.requests).toEqual([])
})

it('ends at the member count when people join at the same time', async () => {
  const invites = await invite('eli', 'mo', 'kim')
  // Each write waits, so that the others read the quantity before it lands.
  stripe.beforeWrite = () => new Promise((r) => setTimeout(r, 5))
  await Promise.all(['eli', 'mo', 'kim'].map((person, i) => acceptInvite(as(person), { inviteId: invites[i] })))
  await waited()
  expect(seats()).toBe(4)
  expect(await getCallPlan(dana, { brandId: 'b1' })).toMatchObject({ plan: { seats: 4 }, members: 4 })
})

it('counts someone who joins between the read and the write', async () => {
  const [eli, mo] = await invite('eli', 'mo')
  stripe.beforeWrite = async () => {
    stripe.beforeWrite = async () => {}
    sqlite.exec(`INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'kim', 'member')`)
  }
  await acceptInvite(as('eli'), { inviteId: eli })
  await waited()
  expect(seats()).toBe(3)
  await acceptInvite(as('mo'), { inviteId: mo })
  await waited()
  expect(seats()).toBe(4)
})

it('puts a quantity changed in the portal back, and the webhook for that ends it', async () => {
  await join('eli')
  stripe.requests = []
  stripe.items[0].quantity = 5
  await webhook()
  expect(seats()).toBe(2)
  await webhook()
  await webhook()
  expect(writes()).toHaveLength(1)
})

it('counts who joined while Checkout was open', async () => {
  sqlite.exec(`DELETE FROM agent_call_subscription; INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'eli', 'member')`)
  expect(await startCallPlanCheckout(dana, { brandId: 'b1' })).toMatchObject({ ok: true })
  await webhook('customer.subscription.created')
  expect(seats()).toBe(2)
})

it('keeps the auto-reply add-on as it is', async () => {
  expect(await setAutoReplyAddon(dana, { brandId: 'b1', on: true })).toMatchObject({ ok: true })
  await join('eli')
  expect(stripe.items).toEqual([{ id: 'si_seat', price: SEAT, quantity: 2 }, { id: 'si_addon', price: ADDON, quantity: 1 }])
  expect(await getSeatPlan(dana, { brandId: 'b1' })).toEqual({ members: 2, monthlyCents: 6000, joinCents: 1333, renewsAt: new Date((NOW_S + 20 * 86_400) * 1000) })
})

it('never changes what a plan sold per 100,000 calls costs, until the backfill marks it in Stripe', async () => {
  delete stripe.metadata.seats
  await webhook()
  await join('eli')
  await syncDriftedSeats()
  expect(writes()).toEqual([])
  expect(await getSeatPlan(dana, { brandId: 'b1' })).toBeNull()
  stripe.metadata.seats = 'members'
  await webhook()
  expect(seats()).toBe(2)
})

it('calls Stripe for no brand without a live plan, and never with billing off', async () => {
  stripe.status = 'canceled'
  await webhook('customer.subscription.deleted')
  stripe.requests = []
  await join('eli')
  expect(stripe.requests).toEqual([])

  stripe.status = 'active'
  await webhook()
  stripe.requests = []
  env.BILLING_ENABLED = 'false'
  await join('mo')
  await syncDriftedSeats()
  expect(stripe.requests).toEqual([])
})

it('tells only who manages billing what the seats cost', async () => {
  await join('eli')
  expect(await getSeatPlan(dana, { brandId: 'b1' })).toMatchObject({ members: 2, monthlyCents: 4000 })
  expect(await getSeatPlan(as('eli'), { brandId: 'b1' })).toBeNull()
})
