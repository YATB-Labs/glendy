// Minimal Stripe API client over fetch (test mode only). Refuses live keys before making any request.
import { env } from 'cloudflare:workers'

export class StripeError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}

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

export function isTestStripeKey(key: string | undefined): boolean {
  return Boolean(key && /^(sk|rk)_test_/.test(key))
}

export async function stripeRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  params: Record<string, unknown> = {},
  idempotencyKey?: string,
): Promise<T> {
  const key = env.STRIPE_SECRET_KEY
  if (!key) throw new StripeError('STRIPE_SECRET_KEY is not set')
  if (!isTestStripeKey(key)) throw new StripeError('Stripe test mode key required (sk_test_ or rk_test_); live keys are refused')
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
  const json = (await response.json().catch(() => null)) as (T & { error?: { message?: string } }) | null
  if (!response.ok || !json) throw new StripeError(`Stripe ${method} ${path} answered ${response.status}: ${json?.error?.message ?? 'no body'}`, response.status)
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
  amount_subtotal?: number | null
  amount_total: number | null
  total_details: { amount_tax: number } | null
  invoice: string | null
  payment_intent: string | null
  subscription?: string | null
}

export type VerifiedStripeEvent = {
  id: string
  type: string
  created?: number
  livemode?: boolean
  data: { object: Record<string, unknown> }
}

export type StripeSubscriptionItem = {
  id?: string
  quantity?: number | null
  current_period_start?: number | null
  current_period_end?: number | null
  price?: {
    currency?: string | null
    unit_amount?: number | null
    recurring?: { interval?: string | null } | null
  } | null
}

export type StripeSubscription = {
  id: string
  customer: string | { id: string }
  status: string
  livemode?: boolean
  cancel_at_period_end?: boolean
  current_period_start?: number | null
  current_period_end?: number | null
  canceled_at?: number | null
  ended_at?: number | null
  metadata?: Record<string, string> | null
  items?: { data?: StripeSubscriptionItem[] } | null
}

export type StripeInvoice = {
  id?: string
  livemode?: boolean
  subscription?: string | { id: string } | null
  parent?: {
    subscription_details?: {
      subscription?: string | { id: string } | null
      metadata?: Record<string, string> | null
    } | null
  } | null
}

type Card = { brand: string; last4: string; exp_month: number; exp_year: number }
type PaymentIntent = { payment_method: { card?: Card } | string | null }

export const createCustomer = (userId: string, email: string, name: string) =>
  stripeRequest<{ id: string }>('POST', '/v1/customers', { email, name, metadata: { glendy_user_id: userId } }, `customer-${userId}`)

export const createCheckoutSession = (idempotencyKey: string, params: Record<string, unknown>) =>
  stripeRequest<CheckoutSession>('POST', '/v1/checkout/sessions', params, idempotencyKey)

export const getSubscription = (subscriptionId: string) =>
  stripeRequest<StripeSubscription>('GET', `/v1/subscriptions/${subscriptionId}`)

export const updateSubscription = (subscriptionId: string, params: Record<string, unknown>) =>
  stripeRequest<StripeSubscription>('POST', `/v1/subscriptions/${subscriptionId}`, params)

export const createBillingPortalSession = (customer: string, returnUrl: string) =>
  stripeRequest<{ url: string }>('POST', '/v1/billing_portal/sessions', { customer, return_url: returnUrl })

export const invoiceUrl = (invoiceId: string) =>
  stripeRequest<{ hosted_invoice_url: string | null }>('GET', `/v1/invoices/${invoiceId}`).then((i) => i.hosted_invoice_url)

/** The card a payment used, or null for another kind of payment method. */
export const paymentCard = (paymentIntentId: string) =>
  stripeRequest<PaymentIntent>('GET', `/v1/payment_intents/${paymentIntentId}`, { expand: ['payment_method'] }).then((pi) =>
    typeof pi.payment_method === 'object' ? (pi.payment_method?.card ?? null) : null,
  )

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
