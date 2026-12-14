// A stand-in for the Stripe API calls billing makes (src/server/billing/stripe.ts) and for hosted Checkout, for local
// development and verify:billing. Its Checkout page has Pay, Pay by bank and Cancel. Pay signs a
// checkout.session.completed webhook to the app a moment after it redirects back, so the page shows the purchase
// being added first. Pay by bank completes unpaid, and the bank's answer comes from POST /__fake/bank/{session id}
// with `ok` or `fail`. Tax is a flat 8.5%. Point STRIPE_API_ORIGIN in .dev.vars at it. Usage: npm run fake:stripe
import { createHmac } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'

export const FAKE_STRIPE_PORT = Number(process.env.FAKE_PORT_BASE ?? 3100) + 5
const origin = `http://localhost:${FAKE_STRIPE_PORT}`
const SECRET = process.env.STRIPE_WEBHOOK_SECRET ?? 'whsec_fake'
const WEBHOOK_DELAY_MS = Number(process.env.FAKE_STRIPE_WEBHOOK_DELAY_MS ?? 1500)

const PRICES = [
  { id: 'price_fake_tier_1', lookup_key: 'glendy_carousel_tier_1', unit_amount: 500, currency: 'usd', tax_behavior: 'exclusive' },
  { id: 'price_fake_tier_2', lookup_key: 'glendy_carousel_tier_2', unit_amount: 400, currency: 'usd', tax_behavior: 'exclusive' },
  { id: 'price_fake_tier_3', lookup_key: 'glendy_carousel_tier_3', unit_amount: 300, currency: 'usd', tax_behavior: 'exclusive' },
]

type Session = {
  id: string
  client_reference_id: string
  success_url: string
  cancel_url: string
  lines: { price: string; quantity: number }[]
  subtotal: number
}

/** Stripe's nested form fields, `line_items[0][price]`, read back into line items. */
function lineItems(form: URLSearchParams) {
  const lines: { price: string; quantity: number }[] = []
  for (const [key, value] of form) {
    const m = key.match(/^line_items\[(\d+)\]\[(price|quantity)\]$/)
    if (!m) continue
    const line = (lines[Number(m[1])] ??= { price: '', quantity: 0 })
    if (m[2] === 'price') line.price = value
    else line.quantity = Number(value)
  }
  return lines
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`
const tax = (cents: number) => Math.round(cents * 0.085)

export function startFakeStripe(port = FAKE_STRIPE_PORT): Promise<Server> {
  const sessions = new Map<string, Session>()
  const idempotent = new Map<string, unknown>()
  let customers = 0

  const sessionObject = (s: Session, paymentStatus: 'paid' | 'unpaid') => ({
    id: s.id,
    object: 'checkout.session',
    url: `${origin}/pay/${s.id}`,
    client_reference_id: s.client_reference_id,
    payment_status: paymentStatus,
    amount_total: s.subtotal + tax(s.subtotal),
    total_details: { amount_tax: tax(s.subtotal) },
    invoice: paymentStatus === 'paid' ? `in_${s.id}` : null,
    payment_intent: `pi_${s.id}`,
  })

  async function webhook(s: Session, type: string, paymentStatus: 'paid' | 'unpaid') {
    const body = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, object: 'event', type, data: { object: sessionObject(s, paymentStatus) } })
    const t = Math.floor(Date.now() / 1000)
    const v1 = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex')
    const response = await fetch(`${new URL(s.success_url).origin}/api/webhooks/stripe`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` } })
    console.log(`fake Stripe: ${type} for ${s.client_reference_id} → ${response.status}`)
  }
  const later = (run: () => Promise<void>) => setTimeout(() => void run().catch((e: unknown) => console.error('fake Stripe webhook failed', e)), WEBHOOK_DELAY_MS)

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', origin)
    const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    const redirect = (to: string) => res.writeHead(303, { location: to }).end()
    void (async () => {
      const form = new URLSearchParams(req.method === 'POST' ? await text(req) : url.search)
      const key = req.headers['idempotency-key']
      if (typeof key === 'string' && idempotent.has(key)) return json(200, idempotent.get(key))
      const remember = (body: unknown) => {
        if (typeof key === 'string') idempotent.set(key, body)
        return json(200, body)
      }

      if (url.pathname.startsWith('/v1/') && !req.headers.authorization?.startsWith('Bearer sk_')) return json(401, { error: { message: 'No API key' } })
      if (req.method === 'GET' && url.pathname === '/v1/prices') {
        const wanted = [...form].filter(([k]) => k.startsWith('lookup_keys')).map(([, v]) => v)
        return json(200, { object: 'list', data: PRICES.filter((p) => wanted.includes(p.lookup_key)) })
      }
      if (req.method === 'POST' && url.pathname === '/v1/customers') return remember({ id: `cus_fake_${++customers}`, email: form.get('email') })
      if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
        const lines = lineItems(form)
        const subtotal = lines.reduce((sum, l) => sum + l.quantity * (PRICES.find((p) => p.id === l.price)?.unit_amount ?? 0), 0)
        const s: Session = { id: `cs_fake_${sessions.size + 1}`, client_reference_id: form.get('client_reference_id') ?? '', success_url: form.get('success_url') ?? '', cancel_url: form.get('cancel_url') ?? '', lines, subtotal }
        sessions.set(s.id, s)
        return remember(sessionObject(s, 'unpaid'))
      }
      const invoice = url.pathname.match(/^\/v1\/invoices\/(in_[\w]+)$/)
      if (req.method === 'GET' && invoice) return json(200, { id: invoice[1], hosted_invoice_url: `${origin}/invoice/${invoice[1]}` })
      if (req.method === 'GET' && /^\/v1\/payment_intents\/pi_\w+$/.test(url.pathname)) {
        return json(200, { payment_method: { id: 'pm_fake', card: { brand: 'visa', last4: '4242', exp_month: 8, exp_year: 2028 } } })
      }

      const pay = url.pathname.match(/^\/pay\/(cs_fake_\d+)(?:\/(card|bank|cancel))?$/)
      const s = pay && sessions.get(pay[1])
      if (pay && s && req.method === 'GET' && !pay[2]) {
        const rows = s.lines.map((l) => `<tr><td>${l.quantity} × ${money(PRICES.find((p) => p.id === l.price)?.unit_amount ?? 0)}</td></tr>`).join('')
        const button = (path: string, label: string) => `<form method="post" action="/pay/${s.id}/${path}"><button>${label}</button></form>`
        return res
          .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          .end(
            `<!doctype html><title>Fake Checkout</title><body style="font:16px system-ui;max-width:420px;margin:60px auto"><h1>Fake Checkout</h1><table>${rows}</table><p>Subtotal ${money(s.subtotal)} · Tax ${money(tax(s.subtotal))} · <b>Total ${money(s.subtotal + tax(s.subtotal))}</b></p>${button('card', 'Pay')}${button('bank', 'Pay by bank')}${button('cancel', 'Cancel')}</body>`,
          )
      }
      if (pay && s && req.method === 'POST' && pay[2] === 'card') {
        later(() => webhook(s, 'checkout.session.completed', 'paid'))
        return redirect(s.success_url)
      }
      if (pay && s && req.method === 'POST' && pay[2] === 'bank') {
        await webhook(s, 'checkout.session.completed', 'unpaid')
        return redirect(s.success_url)
      }
      if (pay && s && req.method === 'POST' && pay[2] === 'cancel') return redirect(s.cancel_url)
      const bank = url.pathname.match(/^\/__fake\/bank\/(cs_fake_\d+)$/)
      const banked = bank && sessions.get(bank[1])
      if (req.method === 'POST' && banked) {
        const ok = form.get('result') !== 'fail'
        await webhook(banked, ok ? 'checkout.session.async_payment_succeeded' : 'checkout.session.async_payment_failed', ok ? 'paid' : 'unpaid')
        return json(200, { ok })
      }
      if (req.method === 'GET' && url.pathname === '/__fake/sessions') return json(200, [...sessions.values()])
      if (url.pathname.startsWith('/invoice/')) return res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Fake receipt</h1>')
      json(404, { error: { message: `No fake route for ${req.method} ${url.pathname}` } })
    })().catch((error: unknown) => res.writeHead(500).end(String(error)))
  })
  return new Promise((resolve) => server.listen(port, () => resolve(server)))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startFakeStripe()
  console.log(`Fake Stripe on ${origin}`)
}
