import { expect, it } from 'vitest'
import { planSeats, seatUpdate, stripeAccess, type Row } from './backfill-seats'

const members = (...people: [string, string, number][]) => JSON.stringify(people.map(([userId, role, joinedAt]) => ({ userId, role, joinedAt })))
const row = (over: Partial<Row> = {}): Row => ({ stripe_subscription_id: 'sub_1', brand_id: 'b1', status: 'active', quantity: 1, billed_per_member: 0, members: members(['u2', 'member', 2], ['u1', 'owner', 1]), own_customer: 1, ...over })
const sub = (over: object = {}) => ({
  id: 'sub_1',
  status: 'active',
  metadata: { kind: 'agent_call_plan', brand_id: 'b1' },
  items: { data: [{ id: 'si_addon', quantity: 1, price: { id: 'price_addon' } }, { id: 'si_seats', quantity: 1, price: { id: 'price_seat' } }] },
  ...over,
})

it('plans a seat for each member in the order they joined, and leaves out plans that are billed per member', () => {
  const plan = planSeats([row(), row({ stripe_subscription_id: 'sub_2', quantity: 3, billed_per_member: undefined }), row({ stripe_subscription_id: 'sub_3', billed_per_member: 1 })])
  expect(plan.map((p) => [p.subscriptionId, p.quantity, p.seats, p.monthlyCents, p.members.map((m) => m.userId)])).toEqual([
    ['sub_1', 1, 2, 2000, ['u1', 'u2']],
    ['sub_2', 3, 2, -2000, ['u1', 'u2']],
  ])
})

it('changes only the plan’s own item, without proration, and nothing on a second run', () => {
  const [change] = planSeats([row()])
  expect(seatUpdate(sub(), change, 'price_seat')).toEqual({ 'items[0][id]': 'si_seats', 'items[0][quantity]': '2', 'metadata[seats]': 'members', proration_behavior: 'none' })
  const done = sub({ metadata: { kind: 'agent_call_plan', brand_id: 'b1', seats: 'members' }, items: { data: [{ id: 'si_seats', quantity: 2, price: { id: 'price_seat' } }] } })
  expect(seatUpdate(done, change, 'price_seat')).toBeNull()
})

it.each([
  ['another brand’s', { metadata: { kind: 'agent_call_plan', brand_id: 'b2' } }],
  ['ended', { status: 'canceled' }],
  ['set to change', { schedule: 'sub_sched_1' }],
  ['on another price', { items: { data: [{ id: 'si_x', quantity: 1, price: { id: 'price_x' } }] } }],
])('refuses a subscription that is %s in Stripe', (_, over) => {
  expect(() => seatUpdate(sub(over), planSeats([row()])[0], 'price_seat')).toThrow()
})

it('takes a live key only with --live', () => {
  const env = (key?: string) => ({ STRIPE_SECRET_KEY: key, STRIPE_CALL_PLAN_PRICE_ID: 'price_seat' })
  expect(stripeAccess(env('sk_test_1'), false)).toEqual({ key: 'sk_test_1', priceId: 'price_seat' })
  expect(stripeAccess(env('sk_live_1'), true).key).toBe('sk_live_1')
  for (const [key, live] of [['sk_live_1', false], ['rk_live_1', false], ['sk_test_1', true], ['pk_test_1', false], [undefined, false]] as const) expect(() => stripeAccess(env(key), live)).toThrow()
})
