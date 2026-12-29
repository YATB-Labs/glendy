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

const { sendCallLimitAlert, sendFreeWeeklyLimitAlert } = await import('./call-plan')
const { receiveStripeWebhook } = await import('./webhook-route')

const TOKEN = 'xoxb-billing-secret-token'
const CHANNEL = 'C0000000001'
const WEEKLY_CHANNEL = 'C0000000002'
const WEBHOOK_SECRET = 'whsec_slack_alerts_unit_secret'
const PRICE_ID = 'price_test_call_plan'
const METADATA = { kind: 'agent_call_plan', brand_id: 'b1', user_id: 'u1' }
const seconds = (iso: string) => Date.parse(iso) / 1000
const CREATED = seconds('2027-01-05T12:00:00Z')
const PERIOD_START = seconds('2027-01-01T00:00:00Z')
const PERIOD_END = seconds('2027-02-01T00:00:00Z')
const testEnv = env as unknown as Record<string, unknown>

const addonItem = { id: 'si_2', quantity: 1, current_period_end: PERIOD_END, price: { id: 'price_test_addon', currency: 'usd', unit_amount: 2000, recurring: { interval: 'month' } } }
const withAddon = (quantity: number) => ({ data: [addonItem, ...items(quantity).data] })
const items = (quantity: number) => ({
  data: [{ id: 'si_1', quantity, current_period_end: PERIOD_END, price: { id: PRICE_ID, currency: 'usd', unit_amount: 2000, recurring: { interval: 'month' } } }],
})
const makeSub = (overrides: Record<string, unknown> = {}) => ({
  id: 'sub_1',
  customer: 'cus_dana',
  status: 'active',
  livemode: false,
  cancel_at_period_end: false,
  cancel_at: null,
  current_period_start: PERIOD_START,
  metadata: METADATA,
  items: items(2),
  ...overrides,
})
const makeSession = (overrides: Record<string, unknown> = {}) => ({
  id: 'cs_1',
  livemode: false,
  mode: 'subscription',
  subscription: 'sub_1',
  payment_status: 'paid',
  currency: 'usd',
  amount_total: 4000,
  total_details: { amount_discount: 0 },
  customer_details: { email: 'dana@example.com', name: 'Dana Private' },
  metadata: { ...METADATA, checkout_id: '3f0c8a52-6a5e-4c0b-9d53-0a4c1d1c7a11' },
  ...overrides,
})
const makeInvoice = (overrides: Record<string, unknown> = {}) => ({
  id: 'in_1',
  livemode: false,
  billing_reason: 'subscription_cycle',
  currency: 'usd',
  amount_paid: 4000,
  amount_due: 4000,
  attempt_count: 1,
  customer_email: 'dana@example.com',
  hosted_invoice_url: 'https://invoice.stripe.com/i/private',
  parent: { subscription_details: { subscription: 'sub_1', metadata: METADATA } },
  ...overrides,
})

/** Answers Stripe's subscription read with `sub`, and stands in for Slack's chat.postMessage. */
function stubFetch(sub: Record<string, unknown> = makeSub(), answerSlack: (init?: RequestInit) => Promise<Response> = async () => Response.json({ ok: true })) {
  const posts: { channel: string; text: string }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input) === 'https://api.stripe.com/v1/subscriptions/sub_1') return Response.json(sub)
    expect(String(input)).toBe('https://slack.com/api/chat.postMessage')
    const { channel, text, blocks } = JSON.parse(String(init?.body))
    expect(blocks).toEqual([{ type: 'section', text: { type: 'mrkdwn', text } }])
    posts.push({ channel, text })
    return answerSlack(init)
  })
  return posts
}

const settle = () => new Promise((r) => setTimeout(r, 5))
async function deliver(id: string, type: string, object: Record<string, unknown>, extra: { previous_attributes?: Record<string, unknown>; created?: number; livemode?: boolean } = {}) {
  const { previous_attributes, created = CREATED, livemode = false } = extra
  const raw = JSON.stringify({ id, type, livemode, created, data: { object, previous_attributes } })
  const t = Math.floor(Date.now() / 1000)
  const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex')
  const response = await receiveStripeWebhook(
    new Request('https://glendy.example.com/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${v1}` }, body: raw }),
  )
  await settle()
  return response.status
}
const count = (table: string) => (sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
const savedSub = () => sqlite.prepare(`SELECT status, quantity FROM agent_call_subscription WHERE stripe_subscription_id = 'sub_1'`).get()

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  Object.assign(testEnv, {
    BILLING_ENABLED: 'true',
    BETTER_AUTH_URL: 'https://glendy.example.com',
    STRIPE_SECRET_KEY: 'sk_test_slackalerts123',
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    STRIPE_CALL_PLAN_PRICE_ID: PRICE_ID,
    STRIPE_AUTO_REPLY_ADDON_PRICE_ID: 'price_test_addon',
    SLACK_BOT_TOKEN: TOKEN,
    SLACK_ALERTS_CHANNEL_ID: WEEKLY_CHANNEL,
    SLACK_BILLING_ALERTS_CHANNEL_ID: CHANNEL,
    SLACK_API_BASE_URL: '',
    EMAIL: undefined,
    EMAIL_FROM: undefined,
  })
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio');
  `)
})

afterEach(() => {
  vi.restoreAllMocks()
})

const PLAN = 'Plan: 2 × 100,000 calls/mo ($40.00/mo before discounts)'
const SUB_LINK = 'Stripe: <https://dashboard.stripe.com/test/subscriptions/sub_1|sub_1>'
const INVOICE_LINK = 'Stripe: <https://dashboard.stripe.com/test/invoices/in_1|in_1>'
type Case = {
  name: string
  type: string
  object: Record<string, unknown>
  previous?: Record<string, unknown>
  sub?: Record<string, unknown>
  lines: string[]
}

const CASES: Case[] = [
  {
    name: 'a completed Checkout',
    type: 'checkout.session.completed',
    object: makeSession(),
    lines: ['*:tada: New subscription*', 'Brand: Dana Studio (b1)', PLAN, 'Paid: $40.00', SUB_LINK],
  },
  {
    name: 'a completed Checkout with a promotion code',
    type: 'checkout.session.completed',
    object: makeSession({ payment_status: 'no_payment_required', amount_total: 0, total_details: { amount_discount: 4000 } }),
    lines: ['*:tada: New subscription*', 'Brand: Dana Studio (b1)', PLAN, 'Paid: $0.00 (after a $40.00 discount)', SUB_LINK],
  },
  {
    name: 'a delayed payment that succeeds',
    type: 'checkout.session.async_payment_succeeded',
    object: makeSession(),
    lines: ['*:tada: New subscription*', 'Brand: Dana Studio (b1)', PLAN, 'Paid: $40.00', SUB_LINK],
  },
  {
    name: 'a first invoice',
    type: 'invoice.paid',
    object: makeInvoice({ billing_reason: 'subscription_create', amount_paid: 3000, total_discount_amounts: [{ amount: 600 }, { amount: 400 }] }),
    lines: ['*:tada: New subscription*', 'Brand: Dana Studio (b1)', PLAN, 'Paid: $30.00 (after a $10.00 discount)', SUB_LINK],
  },
  {
    name: 'an expired Checkout',
    type: 'checkout.session.expired',
    object: makeSession({ subscription: null, payment_status: 'unpaid' }),
    lines: ['*:shopping_trolley: Checkout abandoned*', 'Brand: Dana Studio (b1)', 'Amount: $40.00', 'The Checkout expired without a payment, and the brand has no plan'],
  },
  {
    name: 'an upgrade',
    type: 'customer.subscription.updated',
    object: makeSub({ items: items(3) }),
    previous: { items: items(1) },
    lines: ['*:arrow_up: Subscription upgraded*', 'Brand: Dana Studio (b1)', 'Units: 1 → 3', 'Plan: 3 × 100,000 calls/mo ($60.00/mo before discounts)', SUB_LINK],
  },
  {
    name: 'a downgrade',
    type: 'customer.subscription.updated',
    object: makeSub(),
    previous: { items: items(5) },
    lines: ['*:arrow_down: Subscription downgraded*', 'Brand: Dana Studio (b1)', 'Units: 5 → 2', PLAN, SUB_LINK],
  },
  {
    name: 'a cancellation in the portal, which sets cancel_at',
    type: 'customer.subscription.updated',
    object: makeSub({ cancel_at: PERIOD_END }),
    previous: { cancel_at: null },
    lines: ['*:hourglass: Cancellation scheduled*', 'Brand: Dana Studio (b1)', 'Ends: 2027-02-01', PLAN, SUB_LINK],
  },
  {
    name: 'a cancellation at period end without a date',
    type: 'customer.subscription.updated',
    object: makeSub({ cancel_at_period_end: true }),
    previous: { cancel_at_period_end: false },
    lines: ['*:hourglass: Cancellation scheduled*', 'Brand: Dana Studio (b1)', 'Ends: at the end of the billing period', PLAN, SUB_LINK],
  },
  {
    name: 'a withdrawn cancellation',
    type: 'customer.subscription.updated',
    object: makeSub(),
    previous: { cancel_at: PERIOD_END },
    lines: ['*:leftwards_arrow_with_hook: Cancellation withdrawn*', 'Brand: Dana Studio (b1)', 'The plan renews as usual', PLAN, SUB_LINK],
  },
  ...(
    [
      ['active', 'past_due', ':warning:'],
      ['past_due', 'unpaid', ':warning:'],
      ['active', 'paused', ':warning:'],
      ['past_due', 'active', ':white_check_mark:'],
    ] as const
  ).map(([from, to, icon]) => ({
    name: `a status change from ${from} to ${to}`,
    type: 'customer.subscription.updated',
    object: makeSub({ status: to }),
    previous: { status: from },
    lines: [`*${icon} Subscription is ${to.replace('_', ' ')}*`, 'Brand: Dana Studio (b1)', `Status: ${from} → ${to}`, PLAN, SUB_LINK],
  })),
  {
    name: 'the auto-reply add-on added',
    type: 'customer.subscription.updated',
    object: makeSub({ items: withAddon(2) }),
    sub: makeSub({ items: withAddon(2) }),
    previous: { items: items(2) },
    lines: ['*:arrow_up: Auto-reply add-on added*', 'Brand: Dana Studio (b1)', 'Its replies can go out without the watermark', 'Plan: 2 × 100,000 calls/mo + no-watermark auto-replies ($60.00/mo before discounts)', SUB_LINK],
  },
  {
    name: 'the auto-reply add-on removed',
    type: 'customer.subscription.updated',
    object: makeSub(),
    previous: { items: withAddon(2) },
    lines: ['*:arrow_down: Auto-reply add-on removed*', 'Brand: Dana Studio (b1)', 'Its replies carry the watermark again', PLAN, SUB_LINK],
  },
  {
    name: 'several changes in one event, as one message',
    type: 'customer.subscription.updated',
    object: makeSub({ status: 'past_due' }),
    previous: { status: 'active', items: items(1) },
    lines: ['*:warning: Subscription is past due, :arrow_up: Subscription upgraded*', 'Brand: Dana Studio (b1)', 'Status: active → past_due', 'Units: 1 → 2', PLAN, SUB_LINK],
  },
  {
    name: 'an ended subscription',
    type: 'customer.subscription.deleted',
    object: makeSub({ status: 'canceled', cancellation_details: { reason: 'cancellation_requested', comment: 'private words' } }),
    lines: ['*:x: Subscription ended*', 'Brand: Dana Studio (b1)', 'Reason: cancellation_requested', PLAN, SUB_LINK],
  },
  {
    name: 'a paid renewal',
    type: 'invoice.paid',
    object: makeInvoice(),
    lines: ['*:moneybag: Renewal paid*', 'Brand: Dana Studio (b1)', 'Paid: $40.00', PLAN, INVOICE_LINK],
  },
  {
    name: 'a renewal that a promotion code makes free',
    type: 'invoice.paid',
    object: makeInvoice({ amount_paid: 0, total_discount_amounts: [{ amount: 4000 }] }),
    lines: ['*:moneybag: Renewal paid*', 'Brand: Dana Studio (b1)', 'Paid: $0.00 (after a $40.00 discount)', PLAN, INVOICE_LINK],
  },
  {
    name: 'a paid proration',
    type: 'invoice.paid',
    object: makeInvoice({ billing_reason: 'subscription_update', amount_paid: 1234 }),
    lines: ['*:moneybag: Invoice paid*', 'Brand: Dana Studio (b1)', 'Paid: $12.34', PLAN, INVOICE_LINK],
  },
  {
    name: 'a failed payment that Stripe retries',
    type: 'invoice.payment_failed',
    object: makeInvoice({ amount_paid: 0, attempt_count: 2, next_payment_attempt: seconds('2027-01-08T09:00:00Z') }),
    lines: [
      '*:rotating_light: Payment failed: action needed*',
      'Brand: Dana Studio (b1)',
      'Amount due: $40.00 (attempt 2)',
      'Next: Stripe retries on 2027-01-08. Ask the owner to update their card from /billing.',
      PLAN,
      INVOICE_LINK,
    ],
  },
  {
    name: 'a failed payment without a retry date',
    type: 'invoice.payment_failed',
    object: makeInvoice({ amount_paid: 0, attempt_count: 4, next_payment_attempt: null }),
    lines: [
      '*:rotating_light: Payment failed: action needed*',
      'Brand: Dana Studio (b1)',
      'Amount due: $40.00 (attempt 4)',
      'Next: Stripe gave no retry date. Ask the owner to update their card from /billing.',
      PLAN,
      INVOICE_LINK,
    ],
  },
]

describe('Billing alerts from Stripe webhooks', () => {
  it('posts a failed first payment once per subscription, as a plan that never started', async () => {
    const posts = stubFetch(makeSub({ status: 'incomplete' }))
    for (const attempt of [1, 2]) await deliver(`evt_${attempt}`, 'invoice.payment_failed', makeInvoice({ billing_reason: 'subscription_create', attempt_count: attempt }))
    expect(posts.map((p) => p.text.split('\n'))).toEqual([
      ['*:warning: First payment failed*', 'Brand: Dana Studio (b1)', 'Amount due: $40.00 (attempt 1)', 'The plan has not started. The owner can subscribe again from /billing.', INVOICE_LINK],
    ])
  })

  it.each(CASES)('posts $name once to the billing channel, however often Stripe delivers it', async ({ type, object, previous, sub, lines }) => {
    const posts = stubFetch(sub)
    const send = () => deliver('evt_1', type, object, { previous_attributes: previous })
    expect(await Promise.all([send(), send()])).toEqual([200, 200])
    expect(await send()).toBe(200)
    expect(posts).toEqual([{ channel: CHANNEL, text: lines.join('\n') }])
    // Run with PRINT_SLACK=1 to read the messages.
    if (process.env.PRINT_SLACK) process.stdout.write(`${posts[0].text}\n\n`)
  })

  it('posts one new subscription alert for the Checkout, the subscription and the first invoice, in any order', async () => {
    const events: [string, string, Record<string, unknown>][] = [
      ['evt_a', 'customer.subscription.created', makeSub()],
      ['evt_b', 'invoice.paid', makeInvoice({ billing_reason: 'subscription_create' })],
      ['evt_c', 'checkout.session.completed', makeSession()],
    ]
    const posts = stubFetch()
    for (const event of events) await deliver(...event)
    expect(posts).toHaveLength(1)
    sqlite.exec('DELETE FROM billing_analytics_event')
    for (const event of [...events].reverse()) await deliver(...event)
    expect(posts).toHaveLength(2)
    expect(posts[1]).toEqual(posts[0])
  })

  it('posts each payment attempt and each later change, which are new Stripe events', async () => {
    const posts = stubFetch()
    for (const attempt of [1, 2]) await deliver(`evt_f${attempt}`, 'invoice.payment_failed', makeInvoice({ attempt_count: attempt }))
    for (const id of ['evt_u1', 'evt_u2']) await deliver(id, 'customer.subscription.updated', makeSub(), { previous_attributes: { items: items(1) } })
    expect(posts).toHaveLength(4)
  })

  it('posts an event whose first delivery failed once its retry succeeds', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Stripe is down'))
    expect(await deliver('evt_1', 'checkout.session.completed', makeSession())).toBe(500)
    failing.mockRestore()
    const posts = stubFetch()
    expect(await deliver('evt_1', 'checkout.session.completed', makeSession())).toBe(200)
    expect(posts).toHaveLength(1)
  })

  it.each<[string, string, Record<string, unknown>, Record<string, unknown>?]>([
    ['a created subscription, which its payment reports', 'customer.subscription.created', makeSub()],
    ['a Checkout still waiting for its payment', 'checkout.session.completed', makeSession({ payment_status: 'unpaid' })],
    ['a renewal that changes only the period', 'customer.subscription.updated', makeSub(), { items: items(2), current_period_start: 1 }],
    ['the first payment settling', 'customer.subscription.updated', makeSub(), { status: 'incomplete' }],
    ['a $0 invoice for a plan change', 'invoice.paid', makeInvoice({ billing_reason: 'subscription_update', amount_paid: 0 })],
    ['another product', 'checkout.session.completed', makeSession({ metadata: { kind: 'other' } })],
  ])('stays quiet for %s', async (_name, type, object, previous) => {
    const posts = stubFetch()
    expect(await deliver('evt_1', type, object, { previous_attributes: previous })).toBe(200)
    expect(posts).toEqual([])
  })

  it('posts abandoned Checkouts once per brand and day, and never while the brand has a plan', async () => {
    const expired = (id: string, created = CREATED) => deliver(id, 'checkout.session.expired', makeSession({ id: `cs_${id}`, subscription: null }), { created })
    const posts = stubFetch()
    await expired('evt_1')
    await expired('evt_2')
    expect(posts).toHaveLength(1)
    await expired('evt_3', CREATED + 86_400)
    expect(posts).toHaveLength(2)
    await deliver('evt_4', 'checkout.session.completed', makeSession())
    await expired('evt_5', CREATED + 2 * 86_400)
    expect(posts.map((p) => p.text.split('\n')[0])).toEqual([...Array(2).fill('*:shopping_trolley: Checkout abandoned*'), '*:tada: New subscription*'])
  })

  it('links live events to the live dashboard', async () => {
    testEnv.STRIPE_SECRET_KEY = 'sk_live_slackalerts123'
    const posts = stubFetch(makeSub({ livemode: true }))
    await deliver('evt_1', 'invoice.paid', makeInvoice({ livemode: true }), { livemode: true })
    expect(posts[0].text).toContain('<https://dashboard.stripe.com/invoices/in_1|in_1>')
  })

  it("cannot be made to ping the channel or fake a line by a brand's name", async () => {
    sqlite.prepare(`UPDATE brand SET name = ? WHERE id = 'b1'`).run('<!channel> A&B\nPaid: $9')
    const posts = stubFetch()
    await deliver('evt_1', 'invoice.paid', makeInvoice())
    expect(posts[0].text.split('\n')[1]).toBe('Brand: &lt;!channel&gt; A&amp;B Paid: $9 (b1)')
  })
})

describe('Monthly call limit alert', () => {
  const input = { brandId: 'b1', periodStartMs: PERIOD_START * 1000, limit: 200_000 }

  it('posts once per period and limit to the billing channel, with or without an email binding', async () => {
    const posts = stubFetch()
    for (let i = 0; i < 3; i++) await sendCallLimitAlert(input)
    await settle()
    expect(posts).toEqual([
      {
        channel: CHANNEL,
        text: [
          '*:no_entry: Monthly call limit reached*',
          'Brand: Dana Studio (b1)',
          'Limit: 200,000 calls',
          'Billing period started: 2027-01-01',
          'MCP calls are refused until the owner adds a unit or the plan renews',
        ].join('\n'),
      },
    ])
    if (process.env.PRINT_SLACK) process.stdout.write(`${posts[0].text}\n\n`)
    await sendCallLimitAlert({ ...input, limit: 300_000 })
    await settle()
    expect(posts).toHaveLength(2)
  })

  it('leaves the email to the owner in place, also when Slack is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const send = vi.fn(async () => ({}))
    Object.assign(testEnv, { EMAIL: { send }, EMAIL_FROM: 'hello@example.com' })
    stubFetch(undefined, () => Promise.reject(new Error('Slack is down')))
    await sendCallLimitAlert(input)
    await sendCallLimitAlert(input)
    expect(send).toHaveBeenCalledTimes(1)
  })
})

describe('Free weekly limit alert', () => {
  const weekStartMs = Date.parse('2026-12-28T00:00:00.000Z')
  const resetsAt = '2027-01-04T00:00:00.000Z'
  const input = { userId: 'u1', brandId: 'b1', weekStartMs, limit: 100, resetsAt }

  it('posts once per user and UTC week to SLACK_ALERTS_CHANNEL_ID (glendy-alerts), even without an email binding', async () => {
    const posts = stubFetch()
    for (let i = 0; i < 3; i++) await sendFreeWeeklyLimitAlert(input)
    await settle()
    expect(posts).toEqual([
      {
        channel: WEEKLY_CHANNEL,
        text: [
          '*:wave: Free weekly MCP limit reached*',
          'Brand: Dana Studio (b1)',
          'User: u1',
          'Limit: 100 free calls/week',
          'Week started: 2026-12-28 (resets 2027-01-04)',
          'Upgrade nudge workflow triggered (MCP refusal + weekly email)',
        ].join('\n'),
      },
    ])
    if (process.env.PRINT_SLACK) process.stdout.write(`${posts[0].text}\n\n`)
    // Next UTC week posts again.
    await sendFreeWeeklyLimitAlert({
      ...input,
      weekStartMs: Date.parse('2027-01-04T00:00:00.000Z'),
      resetsAt: '2027-01-11T00:00:00.000Z',
    })
    await settle()
    expect(posts).toHaveLength(2)
  })

  it('leaves the nudge email in place when Slack is down, and posts nothing when SLACK_ALERTS_CHANNEL_ID or billing is off', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const send = vi.fn(async () => ({}))
    Object.assign(testEnv, { EMAIL: { send }, EMAIL_FROM: 'hello@example.com' })
    stubFetch(undefined, () => Promise.reject(new Error('Slack is down')))
    await sendFreeWeeklyLimitAlert(input)
    await sendFreeWeeklyLimitAlert(input)
    expect(send).toHaveBeenCalledTimes(1)

    // Unset alerts channel -> no Slack post, no claim.
    testEnv.SLACK_ALERTS_CHANNEL_ID = undefined
    const posts = stubFetch()
    await sendFreeWeeklyLimitAlert({ ...input, userId: 'u2' })
    await settle()
    expect(posts).toEqual([])
  })
})

describe('Fail-open', () => {
  it.each<[string, Record<string, unknown>]>([
    ['the bot token is unset', { SLACK_BOT_TOKEN: undefined }],
    ['the billing channel is unset', { SLACK_BILLING_ALERTS_CHANNEL_ID: undefined }],
    ['the billing channel is blank', { SLACK_BILLING_ALERTS_CHANNEL_ID: ' ' }],
  ])('saves the plan, posts nothing and claims nothing when %s', async (_name, vars) => {
    Object.assign(testEnv, vars)
    const posts = stubFetch()
    expect(await deliver('evt_1', 'checkout.session.completed', makeSession())).toBe(200)
    await sendCallLimitAlert({ brandId: 'b1', periodStartMs: 1, limit: 1 })
    await settle()
    expect(savedSub()).toEqual({ status: 'active', quantity: 2 })
    expect(posts).toEqual([])
    expect(count('billing_analytics_event')).toBe(0)
  })

  it('posts nothing for self-hosted builds, where billing is off', async () => {
    testEnv.BILLING_ENABLED = 'false'
    const posts = stubFetch()
    expect(await deliver('evt_1', 'checkout.session.completed', makeSession())).toBe(404)
    await sendCallLimitAlert({ brandId: 'b1', periodStartMs: 1, limit: 1 })
    await settle()
    expect(posts).toEqual([])
    expect(count('billing_analytics_event')).toBe(0)
  })

  it.each<[string, () => Promise<Response>]>([
    ['refuses the message', async () => Response.json({ ok: false, error: 'not_in_channel' })],
    ['answers 500', async () => new Response(null, { status: 500 })],
    ['cannot be reached', () => Promise.reject(new TypeError('network down'))],
    ['never answers', () => new Promise(() => {})],
  ])('answers Stripe 200 and saves the plan when Slack %s, without a second post on redelivery', async (_name, answer) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const posts = stubFetch(makeSub(), answer)
    for (let i = 0; i < 2; i++) expect(await deliver('evt_1', 'checkout.session.completed', makeSession())).toBe(200)
    expect(savedSub()).toEqual({ status: 'active', quantity: 2 })
    expect(posts).toHaveLength(1)
    expect(JSON.stringify(errors.mock.calls)).not.toContain(TOKEN)
  })

  it('answers Stripe 200 and saves the plan when the claim table is missing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    sqlite.exec('DROP TABLE billing_analytics_event')
    const posts = stubFetch()
    expect(await deliver('evt_1', 'checkout.session.completed', makeSession())).toBe(200)
    expect(savedSub()).toEqual({ status: 'active', quantity: 2 })
    expect(posts).toEqual([])
  })
})
