// The few Stripe API calls billing makes, over fetch: Stripe's SDK isn't needed for a form-encoded POST and three
// reads. STRIPE_API_ORIGIN points local dev and verify at scripts/fake-stripe.ts.
import { env } from 'cloudflare:workers'

// Optional secrets: a Worker with billing off never reads them (vite.config.ts, scripts/env-drift.ts).
const secrets = env as { STRIPE_SECRET_KEY?: string; STRIPE_WEBHOOK_SECRET?: string }

export class StripeError extends Error {}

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

async function stripe<T>(method: 'GET' | 'POST', path: string, params: Record<string, unknown> = {}, idempotencyKey?: string): Promise<T> {
  const key = secrets.STRIPE_SECRET_KEY
  if (!key) throw new StripeError('STRIPE_SECRET_KEY is not set')
  const body = formEncode(params)
  const url = `${env.STRIPE_API_ORIGIN}${path}${method === 'GET' && body.size ? `?${body}` : ''}`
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
  if (!response.ok || !json) throw new StripeError(`Stripe ${method} ${path} answered ${response.status}: ${json?.error?.message ?? 'no body'}`)
  return json
}

export type StripePrice = { id: string; lookup_key: string | null; unit_amount: number | null; currency: string; tax_behavior: 'exclusive' | 'inclusive' | 'unspecified' | null }
export type CheckoutSession = {
  id: string
  url: string | null
  client_reference_id: string | null
  payment_status: 'paid' | 'unpaid' | 'no_payment_required'
  amount_total: number | null
  total_details: { amount_tax: number } | null
  invoice: string | null
  payment_intent: string | null
}
type Card = { brand: string; last4: string; exp_month: number; exp_year: number }
type PaymentIntent = { payment_method: { card?: Card } | string | null }

export const pricesByLookupKey = (lookupKeys: readonly string[]) =>
  stripe<{ data: StripePrice[] }>('GET', '/v1/prices', { lookup_keys: lookupKeys, active: true, limit: lookupKeys.length }).then((r) => r.data)

export const createCustomer = (userId: string, email: string, name: string) =>
  stripe<{ id: string }>('POST', '/v1/customers', { email, name, metadata: { glendy_user_id: userId } }, `customer-${userId}`)

export const createCheckoutSession = (purchaseId: string, params: Record<string, unknown>) =>
  stripe<CheckoutSession>('POST', '/v1/checkout/sessions', params, `purchase-${purchaseId}`)

export const invoiceUrl = (invoiceId: string) => stripe<{ hosted_invoice_url: string | null }>('GET', `/v1/invoices/${invoiceId}`).then((i) => i.hosted_invoice_url)

/** The card a payment used, or null for another kind of payment method. */
export const paymentCard = (paymentIntentId: string) =>
  stripe<PaymentIntent>('GET', `/v1/payment_intents/${paymentIntentId}`, { expand: ['payment_method'] }).then((pi) =>
    typeof pi.payment_method === 'object' ? (pi.payment_method?.card ?? null) : null,
  )

const SIGNATURE_TOLERANCE_S = 300

/**
 * The event in a webhook body when its Stripe-Signature header is valid: an HMAC-SHA256 of `{t}.{body}` with the
 * endpoint's signing secret, signed within the last five minutes. Null otherwise, and while the secret is unset.
 */
export async function verifiedEvent(raw: string, header: string | null, nowS = Math.floor(Date.now() / 1000)) {
  const secret = secrets.STRIPE_WEBHOOK_SECRET
  if (!secret || !header) return null
  const parts = header.split(',').map((p) => p.split('=') as [string, string])
  const t = Number(parts.find(([k]) => k === 't')?.[1])
  if (!Number.isFinite(t) || Math.abs(nowS - t) > SIGNATURE_TOLERANCE_S) return null
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const signed = new TextEncoder().encode(`${t}.${raw}`)
  for (const [k, v] of parts) {
    if (k !== 'v1' || !/^[0-9a-f]{64}$/.test(v)) continue
    const bytes = new Uint8Array(v.match(/../g)!.map((h) => parseInt(h, 16)))
    if (await crypto.subtle.verify('HMAC', key, bytes, signed)) return JSON.parse(raw) as { id: string; type: string; data: { object: CheckoutSession } }
  }
  return null
}
