// Minimal Stripe API client over fetch. The key's mode (test or live) fixes the livemode every Stripe object must carry;
// a missing or malformed key fails closed before any request.
import { env } from 'cloudflare:workers'

export class StripeError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message)
  }
}

/** The saved card was declined, or there is none (`resource_missing`), such as after a promotion code made Checkout free. */
export const paymentRefused = (error: unknown) =>
  error instanceof StripeError && (error.status === 402 || (error.status === 400 && error.code === 'resource_missing'))

/** Stripe's form encoding of nested params: `{ a: { b: [1] } }` is `a[b][0]=1`. */
export function formEncode(params: Record<string, unknown>) {
  const out = new URLSearchParams()
  const add = (key: string, value: unknown) => {
    if (value === undefined || value === null) return
    if (typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) add(`${key}[${k}]`, v)
      return
    }
    out.append(key, String(value))
  }
  for (const [k, v] of Object.entries(params)) add(k, v)
  return out
}

export type StripeMode = 'test' | 'live'

/** The mode a Stripe secret or restricted key works in; null when missing or malformed. */
export function stripeKeyMode(key: string | undefined): StripeMode | null {
  return (/^(?:sk|rk)_(test|live)_[0-9A-Za-z]+$/.exec(key ?? '')?.[1] as StripeMode | undefined) ?? null
}

/** The livemode every Stripe object must carry, from STRIPE_SECRET_KEY. Throws StripeError on a missing or malformed key. */
export function expectedLivemode(): boolean {
  const mode = stripeKeyMode(env.STRIPE_SECRET_KEY)
  if (!mode) throw new StripeError('STRIPE_SECRET_KEY is missing or not an sk_/rk_ test or live key')
  return mode === 'live'
}

const priceId = (value: string | undefined): string | null => {
  const id = value?.trim()
  return id?.startsWith('price_') ? id : null
}

/** The configured call plan Price ID (optional Worker secret), or null when unset or not `price_…`. */
export const callPlanPriceId = () => priceId(env.STRIPE_CALL_PLAN_PRICE_ID)

export const autoReplyAddonPriceId = () => priceId(env.STRIPE_AUTO_REPLY_ADDON_PRICE_ID)

export async function stripeRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  params: Record<string, unknown> = {},
  idempotencyKey?: string,
): Promise<T> {
  expectedLivemode()
  const key = env.STRIPE_SECRET_KEY
  const body = formEncode(params)
  const url = `https://api.stripe.com${path}${method === 'GET' && body.size ? `?${body}` : ''}`
  const response = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${key}`,
      ...(method === 'POST' && { 'content-type': 'application/x-www-form-urlencoded' }),
      ...(idempotencyKey && { 'idempotency-key': idempotencyKey }),
    },
    body: method === 'POST' ? body : undefined,
  })
  const json = (await response.json().catch(() => null)) as (T & { error?: { message?: string; code?: string } }) | null
  if (!response.ok || !json) throw new StripeError(`Stripe ${method} ${path} answered ${response.status}: ${json?.error?.message ?? 'no body'}`, response.status, json?.error?.code)
  return json
}

export type CheckoutSession = {
  id: string
  url: string | null
  mode?: 'payment' | 'subscription' | 'setup'
  livemode?: boolean
  currency?: string | null
  customer?: string | null
  client_reference_id: string | null
  metadata?: Record<string, string> | null
  payment_status: 'paid' | 'unpaid' | 'no_payment_required'
  invoice: string | null
  subscription?: string | null
  amount_total?: number | null
  total_details?: { amount_discount?: number } | null
}

export type VerifiedStripeEvent = {
  id: string
  type: string
  created?: number
  livemode?: boolean
  data: { object: Record<string, unknown>; previous_attributes?: Record<string, unknown> }
}

export type StripeSubscriptionItem = {
  id?: string
  quantity?: number | null
  current_period_start?: number | null
  current_period_end?: number | null
  price?: {
    id?: string
    currency?: string | null
    unit_amount?: number | null
    recurring?: { interval?: string | null; interval_count?: number | null } | null
  } | null
}

export type StripeSubscription = {
  id: string
  customer: string | { id: string }
  status: string
  livemode?: boolean
  cancel_at_period_end?: boolean
  cancel_at?: number | null
  current_period_start?: number | null
  current_period_end?: number | null
  canceled_at?: number | null
  ended_at?: number | null
  cancellation_details?: { reason?: string | null } | null
  metadata?: Record<string, string> | null
  /** Set while a change is scheduled, such as fewer units from the next period. */
  schedule?: string | { id: string } | null
  items?: { data?: StripeSubscriptionItem[] } | null
}

// Stripe doesn't promise an order for items, so each is found by its price.
const itemOf = (sub: Pick<StripeSubscription, 'items'>, price: string | null) => sub.items?.data?.find((item) => price !== null && item.price?.id === price)
export const callPlanItem = (sub: Pick<StripeSubscription, 'items'>) => itemOf(sub, callPlanPriceId())
export const autoReplyAddonItem = (sub: Pick<StripeSubscription, 'items'>) => itemOf(sub, autoReplyAddonPriceId())

export type StripeInvoice = {
  id: string
  created?: number
  attempt_count?: number
  next_payment_attempt?: number | null
  billing_reason?: string | null
  currency?: string
  amount_paid?: number
  amount_due?: number
  total_discount_amounts?: { amount: number }[] | null
  livemode?: boolean
  subscription?: string | { id: string } | null
  parent?: {
    subscription_details?: {
      subscription?: string | { id: string } | null
      metadata?: Record<string, string> | null
    } | null
  } | null
}

/** No idempotency key: two people of a brand send different emails, which Stripe refuses under one key. A spare customer is harmless. */
export const createCustomer = (brandId: string, email: string, name: string) =>
  stripeRequest<{ id: string }>('POST', '/v1/customers', { email, name, metadata: { glendy_brand_id: brandId } })

export const createCheckoutSession = (idempotencyKey: string, params: Record<string, unknown>) =>
  stripeRequest<CheckoutSession>('POST', '/v1/checkout/sessions', params, idempotencyKey)

export const getSubscription = (subscriptionId: string) =>
  stripeRequest<StripeSubscription>('GET', `/v1/subscriptions/${subscriptionId}`)

export const updateSubscription = (subscriptionId: string, params: Record<string, unknown>) =>
  stripeRequest<StripeSubscription>('POST', `/v1/subscriptions/${subscriptionId}`, params)

export const createBillingPortalSession = (customer: string, returnUrl: string, params: Record<string, unknown> = {}) =>
  stripeRequest<{ url: string }>('POST', '/v1/billing_portal/sessions', { customer, return_url: returnUrl, ...params })

const SIGNATURE_TOLERANCE_S = 300

/**
 * The event in a webhook body when its Stripe-Signature header is valid: an HMAC-SHA256 of `{t}.{body}` with the
 * endpoint's signing secret, signed within the last five minutes. Null otherwise, and while the secret is unset.
 */
export async function verifiedEvent(raw: string, header: string | null, nowS = Math.floor(Date.now() / 1000)): Promise<VerifiedStripeEvent | null> {
  const secret = env.STRIPE_WEBHOOK_SECRET
  if (!secret || !header) return null
  const parts = header.split(',').map((p) => p.split('=') as [string, string])
  const t = Number(parts.find(([k]) => k === 't')?.[1])
  if (!Number.isFinite(t) || Math.abs(nowS - t) > SIGNATURE_TOLERANCE_S) return null
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const signed = new TextEncoder().encode(`${t}.${raw}`)
  for (const [k, v] of parts) {
    if (k !== 'v1' || !/^[0-9a-f]{64}$/.test(v)) continue
    const bytes = new Uint8Array(v.match(/../g)!.map((h) => parseInt(h, 16)))
    if (await crypto.subtle.verify('HMAC', key, bytes, signed)) return JSON.parse(raw) as VerifiedStripeEvent
  }
  return null
}
