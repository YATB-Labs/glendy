// Moves each live plan sold per 100,000 calls to one paid seat per member: Stripe's quantity becomes the member count, and
// its metadata `seats: 'members'` lets the app keep it there (src/server/billing/seats.ts). Nothing is prorated: the next
// renewal bills the new quantity. Without --apply it only reads D1 and prints the plan.
//   npm run billing:backfill-seats -- --local|--remote                    # dry run
//   npm run billing:backfill-seats -- --local|--remote --apply [--live]   # needs STRIPE_SECRET_KEY and STRIPE_CALL_PLAN_PRICE_ID
// It writes nothing to D1, which follows from Stripe's webhook. It is safe to repeat.
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { LIVE_STATUSES, SEAT_PRICE_CENTS } from '../src/lib/billing.ts'
import { remoteD1Config } from './deploy-config.ts'

/** A row of `QUERY`. `billed_per_member` is missing on a database without migration 0114, where every plan still waits. */
export type Row = { stripe_subscription_id: string; brand_id: string; status: string; quantity: number; billed_per_member?: number; members: string; own_customer: number }
type Member = { userId: string; role: string; joinedAt: number }
export type SeatChange = { subscriptionId: string; brandId: string; status: string; quantity: number; seats: number; monthlyCents: number; members: Member[]; ownCustomer: boolean }

const QUERY = `SELECT s.*, (SELECT json_group_array(json_object('userId', m.user_id, 'role', m.role, 'joinedAt', m.created_at)) FROM brand_member m WHERE m.brand_id = s.brand_id) AS members, EXISTS (SELECT 1 FROM brand_billing_customer c WHERE c.brand_id = s.brand_id AND c.stripe_customer_id = s.stripe_customer_id) AS own_customer FROM agent_call_subscription s WHERE s.status IN (${LIVE_STATUSES.map((status) => `'${status}'`).join(', ')}) ORDER BY s.created_at`

/** The plans to move, each with its members in the order they joined. */
export const planSeats = (rows: Row[]): SeatChange[] =>
  rows
    .filter((row) => !row.billed_per_member)
    .map((row) => {
      const members = (JSON.parse(row.members) as Member[]).sort((a, b) => a.joinedAt - b.joinedAt)
      return {
        subscriptionId: row.stripe_subscription_id,
        brandId: row.brand_id,
        status: row.status,
        quantity: row.quantity,
        seats: members.length,
        monthlyCents: (members.length - row.quantity) * SEAT_PRICE_CENTS,
        members,
        ownCustomer: Boolean(row.own_customer),
      }
    })

type Subscription = { id: string; status: string; metadata?: Record<string, string>; schedule?: string | null; items: { data: { id: string; quantity?: number; price: { id: string } }[] } }

/** What to send Stripe for one plan, or null when it is done. Only the plan's own item changes, so the auto-reply add-on stays. */
export function seatUpdate(sub: Subscription, change: SeatChange, priceId: string): Record<string, string> | null {
  if (sub.metadata?.kind !== 'agent_call_plan' || sub.metadata.brand_id !== change.brandId) throw new Error('Stripe says it belongs to something else')
  if (!(LIVE_STATUSES as readonly string[]).includes(sub.status)) throw new Error(`Stripe says it is ${sub.status}`)
  if (sub.schedule) throw new Error('it has a scheduled change, which would undo this. Release the schedule in Stripe first')
  if (!change.seats) throw new Error('its brand has no members')
  const item = sub.items.data.find((one) => one.price.id === priceId)
  if (!item) throw new Error('it has no item on STRIPE_CALL_PLAN_PRICE_ID')
  if (item.quantity === change.seats && sub.metadata.seats === 'members') return null
  return { 'items[0][id]': item.id, 'items[0][quantity]': String(change.seats), 'metadata[seats]': 'members', proration_behavior: 'none' }
}

const signed = (n: number, unit = '') => `${n < 0 ? '-' : '+'}${unit}${Math.abs(n)}`
const dollars = (cents: number) => signed(cents / 100, '$')

const describe = (change: SeatChange) =>
  [
    `${change.subscriptionId}  brand ${change.brandId}  ${change.status}`,
    `  quantity ${change.quantity} -> ${change.seats} (${signed(change.seats - change.quantity)}), ${dollars(change.monthlyCents)}/mo before discounts`,
    ...(change.ownCustomer ? [] : ['  WARNING: on one person\'s own Stripe customer. Each invite will add to their card, so ask them first.']),
    ...change.members.map((m) => `  seat: ${m.userId}  ${m.role}  joined ${new Date(m.joinedAt).toISOString().slice(0, 10)}`),
  ].join('\n')

function readRows(target: string[]): Row[] {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', ...target, '--json', '--command', QUERY], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  return (JSON.parse(out) as { results: Row[] }[])[0].results
}

async function stripe(key: string, id: string, params?: Record<string, string>): Promise<Subscription> {
  const response = await fetch(`https://api.stripe.com/v1/subscriptions/${id}`, {
    method: params ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${key}` },
    body: params && new URLSearchParams(params),
  })
  const body = (await response.json()) as Subscription & { error?: { message?: string } }
  if (!response.ok) throw new Error(`Stripe answered ${response.status}: ${body.error?.message ?? 'no message'}`)
  return body
}

/** The key and price to write with. A live key needs --live, so that a test run can't charge anyone by accident. */
export function stripeAccess(env: Record<string, string | undefined>, live: boolean) {
  const { STRIPE_SECRET_KEY: key, STRIPE_CALL_PLAN_PRICE_ID: priceId } = env
  const mode = /^(?:sk|rk)_(test|live)_/.exec(key ?? '')?.[1]
  if (!key || !mode || !priceId) throw new Error('Set STRIPE_SECRET_KEY and STRIPE_CALL_PLAN_PRICE_ID to apply')
  if ((mode === 'live') !== live) throw new Error(live ? '--live needs a live Stripe key' : 'This is a live Stripe key. Add --live to change real subscriptions.')
  return { key, priceId }
}

async function main() {
  const { values } = parseArgs({
    options: { local: { type: 'boolean' }, remote: { type: 'boolean' }, 'persist-to': { type: 'string' }, apply: { type: 'boolean' }, live: { type: 'boolean' } },
  })
  if (Boolean(values.local) === Boolean(values.remote)) throw new Error('Pass --local or --remote')
  const access = values.apply ? stripeAccess(process.env, Boolean(values.live)) : null

  const remote = values.remote ? remoteD1Config() : null
  let rows: Row[]
  try {
    rows = readRows(remote?.args ?? ['--local', ...(values['persist-to'] ? ['--persist-to', values['persist-to']] : [])])
  } finally {
    if (remote) rmSync(remote.dir, { recursive: true, force: true })
  }

  // The old code can't save the metadata, so a plan moved before the deploy would stop following its members.
  if (access && rows.some((row) => row.billed_per_member === undefined)) throw new Error('This database has no migration 0114. Deploy first, then --apply.')
  const changes = planSeats(rows)

  for (const change of changes) {
    console.log(describe(change))
    if (!access) continue
    try {
      const update = seatUpdate(await stripe(access.key, change.subscriptionId), change, access.priceId)
      if (update) await stripe(access.key, change.subscriptionId, update)
      console.log(update ? '  changed' : '  already done')
    } catch (error) {
      process.exitCode = 1
      console.log(`  FAILED: ${(error as Error).message}`)
    }
  }
  const total = changes.reduce((sum, change) => sum + change.monthlyCents, 0)
  console.log(`${changes.length} subscriptions, ${dollars(total)}/mo in total${access ? '' : '. Dry run: Stripe was not called.'}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
