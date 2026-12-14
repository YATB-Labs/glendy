// Billing: prepaid carousels on the lifetime ladder (src/lib/billing.ts), shown as three levels, the buy row, the
// saved card and the receipts. Buying hands off to Stripe Checkout; the page it returns to follows the purchase until
// the webhook credits it. Absent while BILLING_ENABLED is off.
import { createFileRoute, notFound } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { useRefreshWhile } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError, INPUT } from '#/components/ui'
import { CAROUSEL_TIERS, MAX_CAROUSELS_PER_PURCHASE, carouselLines, dollars, lineRange, linesTotal, shortDollars, tierOf, type CarouselLine } from '#/lib/billing'
import { plural } from '#/lib/format'
import type { PurchaseView, SavedCard } from '#/server/billing/carousels'
import { buyCarousels, fetchCarouselBilling, fetchCarouselPurchase } from '#/server/billing/functions'

export const Route = createFileRoute('/_app/billing')({
  head: () => ({ meta: [{ title: 'Billing' }] }),
  // Checkout's success and cancel URLs name the purchase.
  validateSearch: z.object({
    purchase: z.string().optional().catch(undefined),
    canceled: z.string().optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({ id: search.purchase ?? search.canceled }),
  loader: async ({ deps }) => {
    const billing = await fetchCarouselBilling()
    if (!billing.ok) throw notFound()
    const back = deps.id ? await fetchCarouselPurchase({ data: { purchaseId: deps.id } }) : null
    return { billing, back: back?.ok ? back.purchase : null }
  },
  gcTime: 0,
  component: BillingPage,
})

const TIER_NAMES = ['First 10', 'Next 10', '21 and up']
const PRESETS = [1, 5, 10, 20]
const date = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

function BillingPage() {
  const { billing, back } = Route.useLoaderData()
  const search = Route.useSearch()
  const canceled = search.canceled && back && (back.status === 'open' || back.status === 'expired') ? back : null
  const returned = search.purchase && back ? back : null
  // Nothing picked (0) is the page at rest. Back from a canceled Checkout, the same amount is picked again.
  const [qty, setQty] = useState(canceled?.quantity ?? 0)
  // The webhook usually lands within seconds. Past a minute, stop asking and say so.
  const [gaveUp, setGaveUp] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setGaveUp(true), 60_000)
    return () => clearTimeout(timer)
  }, [])
  useRefreshWhile(returned?.status === 'open' && !gaveUp, 1500)

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
      {returned && <Returned purchase={returned} slow={gaveUp} />}
      {canceled && <p className="mt-6 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">No charge. Your {plural(canceled.quantity, 'carousel')} are still picked.</p>}
      <CarouselsCard bought={billing.bought} left={billing.left} qty={qty} setQty={setQty} />
      {billing.card && <CardRow card={billing.card} />}
      <Receipts purchases={billing.purchases} />
    </main>
  )
}

/** Where a purchase stands when its buyer comes back from Checkout. */
function Returned({ purchase, slow }: { purchase: PurchaseView; slow: boolean }) {
  const n = plural(purchase.quantity, 'carousel')
  if (purchase.status === 'paid') {
    return (
      <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-700">
        <GlendyMark size={36} mood="happy" />
        <span className="font-medium">{n} added. Go make something.</span>
      </div>
    )
  }
  if (purchase.status === 'open') {
    return (
      <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
        <GlendyMark size={36} mood="thinking" />
        <span>
          <span className="font-medium text-zinc-900">Adding your {n}</span> · {slow ? 'Paid. This is taking longer than usual: refresh in a minute.' : 'Paid. This takes a few seconds.'}
        </span>
      </div>
    )
  }
  if (purchase.status === 'processing') {
    return <p className="mt-6 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">Your bank is confirming the payment for {n}. They're added as soon as it clears.</p>
  }
  if (purchase.status === 'failed') {
    return <p role="alert" className="mt-6 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">Your bank couldn't finish paying for {n}. Nothing was charged. Pick them again to pay another way.</p>
  }
  return null
}

function CarouselsCard({ bought, left, qty, setQty }: { bought: number; left: number; qty: number; setQty: (n: number) => void }) {
  const lines = carouselLines(bought, qty)
  const now = tierOf(bought + 1)
  const [open, setOpen] = useState(false)
  const [typing, setTyping] = useState(false)
  return (
    <section aria-labelledby="carousels-heading" className={`mt-6 p-5 sm:p-6 ${CARD}`}>
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <h2 id="carousels-heading" className="text-lg font-semibold">
            Carousels
          </h2>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="text-sm font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
          >
            {open ? 'Hide pricing' : 'See pricing'}
          </button>
        </div>
        <p className="font-display text-4xl font-bold tabular-nums" data-testid="carousels-left">
          {left} <span className="text-base font-semibold text-zinc-600">left</span>
        </p>
      </div>
      {open && (
        <ol className="mt-5 space-y-2">
          {CAROUSEL_TIERS.map((t, i) => (
            <Level key={t.lookupKey} tier={i} bought={bought} adding={lines.find((l) => l.tier === i)?.count ?? 0} now={now} />
          ))}
        </ol>
      )}
      {qty === 0 ? (
        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-zinc-100 pt-4">
          <h3 className="flex-1 text-sm font-semibold">Buy carousels</h3>
          <div className="flex gap-1.5">
            {PRESETS.map((n) => (
              <button key={n} type="button" onClick={() => setQty(n)} className={PILL}>
                +{n}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setTyping(true)
                setQty(1)
              }}
              className={PILL}
            >
              Other
            </button>
          </div>
        </div>
      ) : (
        <BuyRow qty={qty} setQty={setQty} lines={lines} typing={typing} />
      )}
    </section>
  )
}

const PILL =
  'h-9 min-w-11 rounded-full border border-zinc-200 bg-white px-3 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:border-brand-100 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'
const ROUND = 'size-9 rounded-full bg-zinc-100 text-lg text-zinc-800 hover:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:text-zinc-400'

/** One level of the ladder: done, the one you're on, or still ahead, with how many this order adds to it. */
function Level({ tier, bought, adding, now }: { tier: number; bought: number; adding: number; now: number }) {
  const t = CAROUSEL_TIERS[tier]
  // The last level has no end, so its bar is ten wide like the others: it fills once you're ten in.
  const owned = Math.max(0, Math.min(10, bought - t.lo + 1))
  const state = tier < now ? 'done' : tier === now ? 'here' : 'later'
  const status =
    state === 'done'
      ? 'Done · all 10 bought'
      : state === 'later'
        ? `Starts at #${t.lo}`
        : tier === CAROUSEL_TIERS.length - 1
          ? `You're here · ${shortDollars(t.cents)} from now on`
          : bought
            ? `You're here · ${owned} of 10 bought`
            : 'Start here'
  return (
    <li className={`flex items-center gap-3.5 rounded-2xl px-4 py-3 ${state === 'here' ? 'bg-white ring-1 ring-brand-100' : 'bg-zinc-50'}`}>
      <span
        className={`flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${state === 'done' ? 'bg-brand-600 text-white' : state === 'here' ? 'bg-brand-50 text-brand-700' : 'bg-zinc-100 text-zinc-500'}`}
      >
        {tier + 1}
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[15px] font-semibold">{TIER_NAMES[tier]}</span>
          <span className={`font-display text-xl font-bold ${state === 'later' ? 'text-zinc-600' : ''}`}>
            {shortDollars(t.cents)} <span className="font-sans text-xs font-medium text-zinc-600">each</span>
          </span>
        </div>
        <div className="flex h-1.5 overflow-hidden rounded-full bg-zinc-200" aria-hidden="true">
          <span className="bg-brand-700" style={{ width: `${owned * 10}%` }} />
          <span className="bg-brand-500" style={{ width: `${Math.min(adding, 10 - owned) * 10}%` }} />
        </div>
        <p className="text-xs text-zinc-600">
          {status}
          {adding > 0 && ` · this order adds ${adding}`}
        </p>
      </div>
    </li>
  )
}

function BuyRow({ qty, setQty, lines, typing }: { qty: number; setQty: (n: number) => void; lines: CarouselLine[]; typing: boolean }) {
  const buy = useServerFn(buyCarousels)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const total = linesTotal(lines)
  const set = (n: number) => setQty(Math.max(0, Math.min(MAX_CAROUSELS_PER_PURCHASE, n)))
  // What's typed, while it's typed: it may be empty or past the cap for a moment.
  const [draft, setDraft] = useState<string | null>(null)
  function type(value: string) {
    const digits = value.replace(/\D/g, '')
    const n = Number(digits)
    setDraft(n > MAX_CAROUSELS_PER_PURCHASE ? String(MAX_CAROUSELS_PER_PURCHASE) : digits)
    if (digits) set(n)
  }

  async function checkout() {
    setPending(true)
    setError(null)
    const result = await buy({ data: { quantity: qty } }).catch(() => null)
    if (result?.ok) return window.location.assign(result.checkoutUrl)
    setPending(false)
    setError("Checkout didn't open. Try again in a moment.")
  }

  return (
    <div className="mt-5 grid gap-5 border-t border-zinc-100 pt-5 sm:grid-cols-[minmax(0,1fr)_280px]">
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex gap-1.5">
            {PRESETS.map((n) => (
              <button key={n} type="button" aria-pressed={n === qty} onClick={() => set(n)} className={PILL}>
                {n}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-0.5">
            <button type="button" aria-label="One fewer" onClick={() => set(qty - 1)} className={ROUND}>
              −
            </button>
            <div className="mx-1 w-20">
              <input
                aria-label="How many carousels"
                inputMode="numeric"
                autoFocus={typing}
                value={draft ?? String(qty)}
                onChange={(e) => type(e.target.value)}
                onFocus={(e) => e.target.select()}
                onBlur={() => setDraft(null)}
                className={`${INPUT} text-center text-lg font-bold tabular-nums`}
              />
            </div>
            <button type="button" aria-label="One more" onClick={() => set(qty + 1)} disabled={qty >= MAX_CAROUSELS_PER_PURCHASE} className={ROUND}>
              +
            </button>
          </div>
        </div>
      </div>
      <div className="space-y-3">
        <div className="space-y-2 rounded-2xl bg-zinc-50 px-4 py-3.5 text-sm tabular-nums">
          {lines.map((l) => (
            <div key={l.tier} className="flex justify-between gap-2 text-zinc-700">
              <span>
                {lineRange(l)} · {l.count} × {dollars(l.cents)}
              </span>
              <span className="font-mono">{dollars(l.count * l.cents)}</span>
            </div>
          ))}
          <div className="flex items-baseline justify-between border-t-[1.5px] border-dashed border-zinc-300 pt-2 font-semibold">
            <span>Total</span>
            <span>
              <span className="font-mono">{dollars(total)}</span> <span className="text-xs font-normal text-zinc-500">+ tax</span>
            </span>
          </div>
        </div>
        <Button type="button" onClick={checkout} disabled={pending}>
          {pending ? 'Opening checkout…' : `Buy ${qty} · ${shortDollars(total)}`}
        </Button>
        <FormError message={error} />
      </div>
    </div>
  )
}

function CardRow({ card }: { card: SavedCard }) {
  const brand = card.brand === 'amex' ? 'Amex' : card.brand.charAt(0).toUpperCase() + card.brand.slice(1)
  return (
    <section aria-label="Saved card" className="mt-5 flex items-center gap-3 rounded-[20px] border border-zinc-200 px-5 py-4">
      <span className="flex h-7 w-10 items-center justify-center rounded-md bg-zinc-900 text-[10px] font-bold text-white uppercase">{card.brand.slice(0, 4)}</span>
      <div className="text-sm">
        <p className="font-medium">
          {brand} •••• {card.last4}
        </p>
        <p className="text-zinc-500">
          Expires {String(card.expMonth).padStart(2, '0')}/{String(card.expYear).slice(-2)}
        </p>
      </div>
    </section>
  )
}

const RECEIPT_STATUS: Partial<Record<PurchaseView['status'], [string, string]>> = {
  processing: ['Bank confirming', 'bg-amber-50 text-amber-900'],
  failed: ['Failed', 'bg-red-50 text-red-800'],
}

function Receipts({ purchases }: { purchases: PurchaseView[] }) {
  return (
    <section aria-labelledby="receipts-heading" className="mt-8">
      <h2 id="receipts-heading" className="text-base font-semibold">
        Receipts
      </h2>
      {purchases.length === 0 ? (
        <div className="mt-3 flex items-center gap-3.5 rounded-[20px] border-2 border-dashed border-zinc-200 p-4">
          <GlendyMark size={44} />
          <div className="text-sm">
            <p className="font-semibold">No receipts yet</p>
            <p className="text-zinc-600">They land here, ready to download.</p>
          </div>
        </div>
      ) : (
        <ul className="mt-2">
          {purchases.map((p) => {
            const tag = RECEIPT_STATUS[p.status]
            return (
              <li key={p.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-1 border-b border-zinc-100 py-3 text-sm tabular-nums sm:grid-cols-[minmax(0,1fr)_110px_110px_64px]">
                <span className="min-w-0">
                  <span className="flex items-center gap-2 font-medium">
                    {plural(p.quantity, 'carousel')}
                    {tag && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tag[1]}`}>{tag[0]}</span>}
                  </span>
                  <span className="block truncate text-xs text-zinc-500">{p.lines.map((l) => `${lineRange(l)} · ${l.count} × ${dollars(l.cents)}`).join('  ·  ')}</span>
                </span>
                <span className="hidden text-zinc-600 sm:block">{date.format(p.paidAt ?? p.createdAt)}</span>
                <span className="text-right">
                  {dollars(p.totalCents ?? p.subtotalCents)}
                  <span className="block text-xs text-zinc-500">{p.status === 'paid' ? `incl. ${dollars(p.taxCents ?? 0)} tax` : '+ tax'}</span>
                </span>
                {p.receiptUrl ? (
                  <a href={p.receiptUrl} target="_blank" rel="noreferrer" className="text-right font-medium text-brand-700 hover:underline">
                    Receipt
                  </a>
                ) : (
                  <span className="hidden sm:block" />
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
