// Posts billing events to the team's Slack channel SLACK_BILLING_ALERTS_CHANNEL_ID. Strictly fail-open, like analytics.ts:
// every alert is built, claimed and sent in waitUntil and swallows its errors, so it never fails or slows a webhook.
// Sends nothing while billing is off, or while SLACK_BOT_TOKEN or the channel is unset (src/server/slack.ts).
// Ids, numbers and the brand's name only: never an email, card data or a customer's words.
import { env, waitUntil } from 'cloudflare:workers'
import { and, eq, notInArray } from 'drizzle-orm'
import { AUTO_REPLY_ADDON_CENTS, CALL_PLAN_UNIT_CENTS, CALLS_PER_PLAN_UNIT, formatCalls, TERMINAL_STATUSES } from '#/lib/billing'
import { db } from '#/server/db/client'
import { agentCallSubscription, billingAnalyticsEvent, brand } from '#/server/db/schema'
import { postSlackMessage, slackReady } from '#/server/slack'
import { subscriptionChange } from './analytics'
import { billingEnabled } from './flags'
import type { CheckoutSession, StripeInvoice, StripeSubscription, VerifiedStripeEvent } from './stripe'

/** `key` names the fact, not the delivery: an alert is posted at most once per key. */
type Alert = { key: string; title: string; lines: string[] }
type SavedPlan = Pick<typeof agentCallSubscription.$inferSelect, 'brandId' | 'stripeSubscriptionId' | 'quantity' | 'autoReplyAddon'>

const money = (cents: number, currency?: string | null) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: currency ?? 'usd' })
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const planLine = ({ quantity, autoReplyAddon }: Pick<SavedPlan, 'quantity' | 'autoReplyAddon'>) =>
  `Plan: ${formatCalls(quantity)} × ${formatCalls(CALLS_PER_PLAN_UNIT)} calls/mo${autoReplyAddon ? ' + no-watermark auto-replies' : ''} (${money(quantity * CALL_PLAN_UNIT_CENTS + (autoReplyAddon ? AUTO_REPLY_ADDON_CENTS : 0))}/mo before discounts)`
const paidLine = (cents: number, currency: string | null | undefined, discount: number) =>
  `Paid: ${money(cents, currency)}${discount > 0 ? ` (after a ${money(discount, currency)} discount)` : ''}`
const stripeLine = (event: VerifiedStripeEvent, page: 'subscriptions' | 'invoices', id: string) =>
  `Stripe: <https://dashboard.stripe.com/${event.livemode ? '' : 'test/'}${page}/${id}|${id}>`
/** A brand's name is its owner's text. Unescaped, `<!channel>` would ping the channel, and a line break could fake a line. */
const slackText = (text: string) => text.replace(/\s+/g, ' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

function postAlert(
  brandId: string,
  build: () => Alert | null | Promise<Alert | null>,
  channelKey: 'SLACK_BILLING_ALERTS_CHANNEL_ID' | 'SLACK_ALERTS_CHANNEL_ID' = 'SLACK_BILLING_ALERTS_CHANNEL_ID',
) {
  const send = async () => {
    const channel = env[channelKey]
    if (!billingEnabled() || !slackReady(channel)) return
    const alert = await build()
    if (!alert) return
    // Claimed before the post, so concurrent deliveries cannot both send it. A failed post keeps its claim and is only logged.
    const eventKey = `slack:${alert.key}`
    const claimed = await db.insert(billingAnalyticsEvent).values({ eventKey }).onConflictDoNothing().returning()
    if (claimed.length === 0) return
    const named = await db.select({ name: brand.name }).from(brand).where(eq(brand.id, brandId)).get()
    const text = [`*${alert.title}*`, `Brand: ${named ? slackText(named.name) : '(deleted)'} (${brandId})`, ...alert.lines].join('\n')
    const sent = await postSlackMessage({ channel, text, blocks: [{ type: 'section', text: { type: 'mrkdwn', text } }] })
    if (!sent.ok) console.error('Billing Slack alert not sent', { eventKey, error: sent.error })
  }
  waitUntil(send().catch((error) => console.error('Billing Slack alert failed', { brandId, error: String(error) })))
}

/** Alerts on a verified call plan webhook, once its subscription is saved. */
export const alertStripeEvent = (event: VerifiedStripeEvent, saved: SavedPlan) => postAlert(saved.brandId, () => stripeAlert(event, saved))

function stripeAlert(event: VerifiedStripeEvent, saved: SavedPlan): Alert | null {
  // Checkout and the first invoice both report a new plan, in either order, and share a key. An unpaid Checkout waits for the
  // payment. customer.subscription.created is left out: it comes before the payment and has no amount.
  const newPlan = (paid: string): Alert => ({
    key: `subscribed:${saved.stripeSubscriptionId}`,
    title: ':tada: New subscription',
    lines: [planLine(saved), paid, stripeLine(event, 'subscriptions', saved.stripeSubscriptionId)],
  })
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const session = event.data.object as unknown as CheckoutSession
      if (session.payment_status === 'unpaid') return null
      return newPlan(paidLine(session.amount_total ?? 0, session.currency, session.total_details?.amount_discount ?? 0))
    }
    case 'invoice.paid': {
      const invoice = event.data.object as unknown as StripeInvoice
      const amount = invoice.amount_paid ?? 0
      const paid = paidLine(amount, invoice.currency, (invoice.total_discount_amounts ?? []).reduce((sum, d) => sum + d.amount, 0))
      if (invoice.billing_reason === 'subscription_create') return newPlan(paid)
      const renewal = invoice.billing_reason === 'subscription_cycle'
      // A plan change can settle a $0 invoice, which says nothing. A $0 renewal is a promotion code at work.
      if (amount === 0 && !renewal) return null
      return {
        key: `invoice_paid:${invoice.id}`,
        title: renewal ? ':moneybag: Renewal paid' : ':moneybag: Invoice paid',
        lines: [paid, planLine(saved), stripeLine(event, 'invoices', invoice.id)],
      }
    }
    case 'invoice.payment_failed': {
      const invoice = event.data.object as unknown as StripeInvoice
      const amount = `Amount due: ${money(invoice.amount_due ?? 0, invoice.currency)} (attempt ${invoice.attempt_count ?? 1})`
      if (invoice.billing_reason === 'subscription_create') {
        return {
          key: `first_payment_failed:${saved.stripeSubscriptionId}`,
          title: ':warning: First payment failed',
          lines: [amount, 'The plan has not started. The owner can subscribe again from /billing.', stripeLine(event, 'invoices', invoice.id)],
        }
      }
      const retry = invoice.next_payment_attempt
      return {
        key: `payment_failed:${event.id}`,
        title: ':rotating_light: Payment failed: action needed',
        lines: [
          amount,
          `Next: ${retry ? `Stripe retries on ${isoDay(retry * 1000)}` : 'Stripe gave no retry date'}. Ask the owner to update their card from /billing.`,
          planLine(saved),
          stripeLine(event, 'invoices', invoice.id),
        ],
      }
    }
    case 'customer.subscription.updated': {
      const sub = event.data.object as unknown as StripeSubscription
      const { quantity, previousQuantity, addon, previousStatus, cancellation } = subscriptionChange(event, saved.quantity)
      const changes: { title: string; line: string }[] = []
      // `incomplete` is the first payment settling or lapsing, which the new subscription alert covers.
      if (previousStatus !== sub.status && previousStatus !== 'incomplete') {
        const healthy = sub.status === 'active' || sub.status === 'trialing'
        changes.push({ title: `${healthy ? ':white_check_mark:' : ':warning:'} Subscription is ${sub.status.replace('_', ' ')}`, line: `Status: ${previousStatus} → ${sub.status}` })
      }
      if (previousQuantity !== quantity) {
        const up = quantity > previousQuantity
        changes.push({
          title: up ? ':arrow_up: Subscription upgraded' : ':arrow_down: Subscription downgraded',
          line: `Units: ${formatCalls(previousQuantity)} → ${formatCalls(quantity)}`,
        })
      }
      if (addon) {
        const added = addon === 'added'
        changes.push({ title: `${added ? ':arrow_up:' : ':arrow_down:'} Auto-reply add-on ${addon}`, line: added ? 'Its replies can go out without the watermark' : 'Its replies carry the watermark again' })
      }
      if (cancellation === 'scheduled') {
        changes.push({ title: ':hourglass: Cancellation scheduled', line: sub.cancel_at ? `Ends: ${isoDay(sub.cancel_at * 1000)}` : 'Ends: at the end of the billing period' })
      }
      if (cancellation === 'resumed') changes.push({ title: ':leftwards_arrow_with_hook: Cancellation withdrawn', line: 'The plan renews as usual' })
      if (changes.length === 0) return null
      return {
        key: `updated:${event.id}`,
        title: changes.map((c) => c.title).join(', '),
        lines: [...changes.map((c) => c.line), planLine({ quantity, autoReplyAddon: saved.autoReplyAddon }), stripeLine(event, 'subscriptions', sub.id)],
      }
    }
    case 'customer.subscription.deleted': {
      const sub = event.data.object as unknown as StripeSubscription
      return {
        key: `ended:${sub.id}`,
        title: ':x: Subscription ended',
        lines: [`Reason: ${sub.cancellation_details?.reason ?? 'not given'}`, planLine(saved), stripeLine(event, 'subscriptions', sub.id)],
      }
    }
    default:
      return null
  }
}

/** An abandoned Checkout, at most once per brand and UTC day, and only while the brand has no plan: others bought in a later one. */
export function alertCheckoutExpired(event: VerifiedStripeEvent, brandId: string) {
  postAlert(brandId, async () => {
    const session = event.data.object as unknown as CheckoutSession
    const live = await db
      .select({ id: agentCallSubscription.stripeSubscriptionId })
      .from(agentCallSubscription)
      .where(and(eq(agentCallSubscription.brandId, brandId), notInArray(agentCallSubscription.status, [...TERMINAL_STATUSES])))
      .get()
    if (live) return null
    return {
      key: `checkout_expired:${brandId}:${isoDay(event.created ? event.created * 1000 : Date.now())}`,
      title: ':shopping_trolley: Checkout abandoned',
      lines: [...(session.amount_total ? [`Amount: ${money(session.amount_total, session.currency)}`] : []), 'The Checkout expired without a payment, and the brand has no plan'],
    }
  })
}

/** A brand's calls are refused at its plan's limit: once per period and limit, like the email to its owner. */
export function alertCallLimit({ brandId, periodStartMs, limit }: { brandId: string; periodStartMs: number; limit: number }) {
  postAlert(brandId, () => ({
    key: `call_limit:${brandId}:${periodStartMs}:${limit}`,
    title: ':no_entry: Monthly call limit reached',
    lines: [`Limit: ${formatCalls(limit)} calls`, `Billing period started: ${isoDay(periodStartMs)}`, 'MCP calls are refused until the owner adds a unit or the plan renews'],
  }))
}

/** A user hit the free weekly MCP limit and the upgrade nudge workflow triggered: once per user and UTC week, to #glendy-alerts. */
export function alertFreeWeeklyLimit({ userId, brandId, weekStartMs, limit, resetsAt }: { userId: string; brandId: string; weekStartMs: number; limit: number; resetsAt: string }) {
  postAlert(
    brandId,
    () => ({
      key: `free_weekly_limit:${userId}:${weekStartMs}`,
      title: ':wave: Free weekly MCP limit reached',
      lines: [
        `User: ${userId}`,
        `Limit: ${formatCalls(limit)} free calls/week`,
        `Week started: ${isoDay(weekStartMs)} (resets ${isoDay(Date.parse(resetsAt))})`,
        'Upgrade nudge workflow triggered (MCP refusal + weekly email)',
      ],
    }),
    'SLACK_ALERTS_CHANNEL_ID',
  )
}
