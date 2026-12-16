// Billing: prepaid wallet balance, BYOM subscription ($10/mo or $100/yr), Stripe test-mode Checkout, and ledger activity.
// Absent (404) while BILLING_ENABLED is off (self-hosted builds).
import { createFileRoute, notFound, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { useRefreshWhile } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError, INPUT } from '#/components/ui'
import {
  BYOM_INTERVALS,
  BYOM_PRICE_CENTS,
  dollars,
  formatBalance,
  formatLedgerAmount,
  MAX_TOPUP_CENTS,
  MIN_TOPUP_CENTS,
  shortDollars,
  TOPUP_PRESET_CENTS,
  type ByomInterval,
} from '#/lib/billing'
import { fetchWalletBilling, fetchWalletTopup, openByomPortal, subscribeByom, toggleByomCancel, topUpWallet } from '#/server/billing/functions'
import type { ByomSubscriptionView } from '#/server/billing/subscription'
import type { SavedCard, TopupView, WalletLedgerEntryView } from '#/server/billing/wallet'

export const Route = createFileRoute('/_app/billing')({
  head: () => ({ meta: [{ title: 'Billing' }] }),
  validateSearch: z.object({
    topup: z.string().optional().catch(undefined),
    canceled: z.string().optional().catch(undefined),
    byom: z.enum(['success', 'canceled']).optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({ id: search.topup ?? search.canceled }),
  loader: async ({ deps }) => {
    const wallet = await fetchWalletBilling()
    if (!wallet.ok) throw notFound()
    const back = deps.id ? await fetchWalletTopup({ data: { topupId: deps.id } }) : null
    return { wallet, back: back?.ok ? back.topup : null }
  },
  gcTime: 0,
  component: BillingPage,
})

const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const PILL =
  'h-9 min-w-14 rounded-full border border-zinc-200 bg-white px-3.5 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:border-brand-200 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'

function BillingPage() {
  const { wallet, back } = Route.useLoaderData()
  const search = Route.useSearch()
  const canceled = search.canceled && back && (back.status === 'open' || back.status === 'expired') ? back : null
  const returned = search.topup && back ? back : null
  const byomSuccess = search.byom === 'success'
  const byomCanceled = search.byom === 'canceled'
  const [selectedCents, setSelectedCents] = useState<number>(canceled?.amountCents ?? 1000)
  const [gaveUp, setGaveUp] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setGaveUp(true), 60_000)
    return () => clearTimeout(timer)
  }, [])
  useRefreshWhile((returned?.status === 'open' || (byomSuccess && !wallet.byom?.entitled)) && !gaveUp, 1500)

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
      {returned && <Returned topup={returned} slow={gaveUp} />}
      {!returned && byomSuccess && <ByomReturned entitled={Boolean(wallet.byom?.entitled)} slow={gaveUp} />}
      {canceled && (
        <p className="mt-6 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
          No charge. {shortDollars(canceled.amountCents)} is still selected below.
        </p>
      )}
      {byomCanceled && (
        <p className="mt-6 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
          No charge. Choose a BYOM plan below whenever you're ready.
        </p>
      )}
      <WalletCard balanceMicros={wallet.balanceMicros} selectedCents={selectedCents} setSelectedCents={setSelectedCents} />
      <ByomCard subscription={wallet.byom} />
      {wallet.card && <CardRow card={wallet.card} />}
      <ActivityList entries={wallet.entries} pendingTopups={wallet.pendingTopups} />
    </main>
  )
}

function ByomReturned({ entitled, slow }: { entitled: boolean; slow: boolean }) {
  if (entitled) {
    return (
      <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-700">
        <GlendyMark size={36} mood="happy" />
        <span className="font-medium">BYOM is active. Your external agent calls are unlimited.</span>
      </div>
    )
  }
  return (
    <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
      <GlendyMark size={36} mood="thinking" />
      <span>
        <span className="font-medium text-zinc-900">Activating BYOM</span> ·{' '}
        {slow ? 'Paid. This is taking longer than usual — refresh in a minute.' : 'Confirming with Stripe…'}
      </span>
    </div>
  )
}

function Returned({ topup, slow }: { topup: TopupView; slow: boolean }) {
  const label = shortDollars(topup.amountCents)
  if (topup.status === 'paid') {
    return (
      <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-700">
        <GlendyMark size={36} mood="happy" />
        <span className="font-medium">{label} added to your wallet.</span>
      </div>
    )
  }
  if (topup.status === 'open') {
    return (
      <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
        <GlendyMark size={36} mood="thinking" />
        <span>
          <span className="font-medium text-zinc-900">Adding {label}</span> ·{' '}
          {slow ? 'Paid. This is taking longer than usual — refresh in a minute.' : 'Confirming with Stripe…'}
        </span>
      </div>
    )
  }
  if (topup.status === 'processing') {
    return (
      <p className="mt-6 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
        Your bank is confirming {label}. It lands in your wallet as soon as it clears.
      </p>
    )
  }
  if (topup.status === 'failed') {
    return (
      <p role="alert" className="mt-6 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
        Your bank couldn't finish paying {label}. Nothing was charged.
      </p>
    )
  }
  return null
}

function WalletCard({
  balanceMicros,
  selectedCents,
  setSelectedCents,
}: {
  balanceMicros: number
  selectedCents: number
  setSelectedCents: (cents: number) => void
}) {
  const startTopup = useServerFn(topUpWallet)
  const [customOpen, setCustomOpen] = useState(false)
  const [customDraft, setCustomDraft] = useState(String(Math.round(selectedCents / 100)))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function pickPreset(cents: number) {
    setCustomOpen(false)
    setSelectedCents(cents)
    setCustomDraft(String(cents / 100))
    setError(null)
  }

  function onCustomChange(raw: string) {
    const digits = raw.replace(/\D/g, '')
    setCustomDraft(digits)
    const wholeDollars = Number(digits)
    if (Number.isFinite(wholeDollars) && wholeDollars > 0) {
      const clampedCents = Math.min(MAX_TOPUP_CENTS, Math.max(MIN_TOPUP_CENTS, wholeDollars * 100))
      setSelectedCents(clampedCents)
    }
    setError(null)
  }

  async function checkout() {
    const amountCents = customOpen ? Number(customDraft) * 100 : selectedCents
    if (!Number.isInteger(amountCents) || amountCents < MIN_TOPUP_CENTS || amountCents > MAX_TOPUP_CENTS) {
      setError(`Choose a whole-dollar amount between ${shortDollars(MIN_TOPUP_CENTS)} and ${shortDollars(MAX_TOPUP_CENTS)}.`)
      return
    }
    setPending(true)
    setError(null)
    const result = await startTopup({ data: { amountCents } }).catch(() => null)
    if (result?.ok) return window.location.assign(result.checkoutUrl)
    setPending(false)
    setError("Checkout didn't open. Try again in a moment.")
  }

  const displayCents = customOpen ? (Number(customDraft) || 0) * 100 : selectedCents

  return (
    <section aria-labelledby="wallet-heading" className={`mt-6 p-5 sm:p-6 ${CARD}`}>
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <h2 id="wallet-heading" className="text-lg font-semibold">
            Wallet
          </h2>
          <p className="text-sm text-zinc-500">Pay as you go for hosted AI calls</p>
        </div>
        <p className="font-display text-4xl font-bold tabular-nums" data-testid="wallet-balance">
          {formatBalance(balanceMicros)}
        </p>
      </div>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        <div className="flex flex-wrap items-center gap-2">
          {TOPUP_PRESET_CENTS.map((cents) => (
            <button
              key={cents}
              type="button"
              aria-pressed={!customOpen && selectedCents === cents}
              onClick={() => pickPreset(cents)}
              className={PILL}
            >
              {shortDollars(cents)}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={customOpen}
            onClick={() => {
              setCustomOpen(true)
              setCustomDraft(String(Math.round(selectedCents / 100)))
            }}
            className={PILL}
          >
            Custom
          </button>
        </div>

        {customOpen && (
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-zinc-500">$</span>
            <div className="w-32">
              <input
                aria-label="Custom dollar amount"
                inputMode="numeric"
                value={customDraft}
                onChange={(e) => onCustomChange(e.target.value)}
                placeholder="10"
                className={`${INPUT} font-semibold tabular-nums`}
              />
            </div>
            <span className="text-xs text-zinc-500">
              {shortDollars(MIN_TOPUP_CENTS)}–{shortDollars(MAX_TOPUP_CENTS)}
            </span>
          </div>
        )}

        <div className="flex flex-col gap-2 sm:max-w-xs">
          <Button type="button" onClick={checkout} disabled={pending || displayCents < MIN_TOPUP_CENTS || displayCents > MAX_TOPUP_CENTS}>
            {pending ? 'Opening checkout…' : `Add ${shortDollars(Math.max(0, displayCents))}`}
          </Button>
          <FormError message={error} />
        </div>
      </div>
    </section>
  )
}

function ByomCard({ subscription }: { subscription: ByomSubscriptionView | null }) {
  const router = useRouter()
  const startCheckout = useServerFn(subscribeByom)
  const updateCancel = useServerFn(toggleByomCancel)
  const startPortal = useServerFn(openByomPortal)
  const [interval, setInterval] = useState<ByomInterval>('month')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const priceLabel = (iv: ByomInterval) => `${shortDollars(BYOM_PRICE_CENTS[iv])}/${iv === 'month' ? 'month' : 'year'}`

  async function subscribe() {
    setPending(true)
    setError(null)
    const result = await startCheckout({ data: { interval } }).catch(() => null)
    if (result?.ok) return window.location.assign(result.checkoutUrl)
    setPending(false)
    setError(result && !result.ok && result.error === 'already_subscribed' ? 'You already have a BYOM plan.' : "Checkout didn't open. Try again in a moment.")
  }

  async function onToggleCancel(cancelAtPeriodEnd: boolean) {
    setPending(true)
    setError(null)
    const result = await updateCancel({ data: { cancelAtPeriodEnd } }).catch(() => null)
    setPending(false)
    if (result?.ok) return router.invalidate()
    setError("Couldn't update your plan right now. Try again in a moment.")
  }

  async function onPortal() {
    setPending(true)
    setError(null)
    const result = await startPortal().catch(() => null)
    if (result?.ok) return window.location.assign(result.portalUrl)
    setPending(false)
    setError("Billing portal didn't open. Try again in a moment.")
  }

  return (
    <section aria-labelledby="byom-heading" data-testid="byom-card" className={`mt-5 p-5 sm:p-6 ${CARD}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="byom-heading" className="text-lg font-semibold">
            Bring your own model
          </h2>
          <p className="text-sm text-zinc-500">Unlimited external agent calls with your own agent</p>
        </div>
        {subscription?.entitled && (
          <span
            data-testid="byom-status-pill"
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              subscription.cancelAtPeriodEnd ? 'bg-amber-50 text-amber-900' : 'bg-brand-50 text-brand-700'
            }`}
          >
            {subscription.cancelAtPeriodEnd ? 'Canceling' : 'Active'}
          </span>
        )}
        {subscription && !subscription.entitled && (
          <span data-testid="byom-status-pill" className="rounded-full bg-red-50 px-3 py-1 text-xs font-medium text-red-800">
            Payment needed
          </span>
        )}
      </div>

      {subscription?.entitled ? (
        <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
          <p className="text-sm text-zinc-700">
            <span className="font-semibold text-zinc-900">{priceLabel(subscription.interval)}</span>
            {subscription.currentPeriodEnd && (
              <>
                {' · '}
                {subscription.cancelAtPeriodEnd ? 'Ends ' : 'Renews '}
                {dateFmt.format(subscription.currentPeriodEnd)}
              </>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            {subscription.cancelAtPeriodEnd ? (
              <Button type="button" size="sm" className="w-auto!" onClick={() => onToggleCancel(false)} disabled={pending}>
                {pending ? 'Updating…' : 'Keep plan'}
              </Button>
            ) : (
              <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => onToggleCancel(true)} disabled={pending}>
                {pending ? 'Updating…' : 'Cancel plan'}
              </Button>
            )}
            <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={onPortal} disabled={pending}>
              Manage billing
            </Button>
          </div>
          <FormError message={error} />
        </div>
      ) : subscription ? (
        <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
          <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
            Your last BYOM payment failed, so unlimited external agent calls are paused. Update your payment method to restore access.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="button" onClick={onPortal} disabled={pending}>
              {pending ? 'Opening portal…' : 'Update payment'}
            </Button>
          </div>
          <FormError message={error} />
        </div>
      ) : (
        <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
          <div className="flex flex-wrap items-center gap-2">
            {BYOM_INTERVALS.map((iv) => (
              <button
                key={iv}
                type="button"
                aria-pressed={interval === iv}
                onClick={() => {
                  setInterval(iv)
                  setError(null)
                }}
                className={PILL}
              >
                {priceLabel(iv)}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:max-w-xs">
            <Button type="button" onClick={subscribe} disabled={pending}>
              {pending ? 'Opening checkout…' : `Subscribe · ${priceLabel(interval)}`}
            </Button>
            <FormError message={error} />
          </div>
        </div>
      )}
    </section>
  )
}

function CardRow({ card }: { card: SavedCard }) {
  const brand = card.brand === 'amex' ? 'Amex' : card.brand.charAt(0).toUpperCase() + card.brand.slice(1)
  return (
    <section aria-label="Saved card" className="mt-5 flex items-center gap-3 rounded-[20px] border border-zinc-200 px-5 py-4">
      <span className="flex h-7 w-10 items-center justify-center rounded-md bg-zinc-900 text-[10px] font-bold text-white uppercase">
        {card.brand.slice(0, 4)}
      </span>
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

const AI_OPERATION_LABELS: Record<string, string> = {
  draft_turn: 'Carousel draft',
  ask_turn: 'Editor chat',
  take_plan: 'Slide plan',
  take_write: 'Slide rewrite',
  take_check: 'Slide review',
  remove_captions: 'Remove captions',
  caption_draft: 'Post caption',
}

function entryLabel(entry: WalletLedgerEntryView): { title: string; detail: string | null } {
  switch (entry.entryType) {
    case 'topup':
      return { title: 'Wallet top-up', detail: null }
    case 'free_grant':
      return { title: 'Welcome credit', detail: 'One-time free credit' }
    case 'ai_charge': {
      const meta = entry.metadata as {
        model?: string
        operation?: string
        inputTokens?: number
        outputTokens?: number
        cacheReadTokens?: number
        cacheWriteTokens?: number
        units?: { images?: number }
      }
      const totalIn = (meta.inputTokens ?? 0) + (meta.cacheReadTokens ?? 0) + (meta.cacheWriteTokens ?? 0)
      const usageText = meta.units?.images
        ? `${meta.units.images} ${meta.units.images === 1 ? 'image' : 'images'}`
        : totalIn > 0 || (meta.outputTokens ?? 0) > 0
          ? `${totalIn.toLocaleString()} in · ${(meta.outputTokens ?? 0).toLocaleString()} out`
          : null
      return {
        title: (meta.operation && AI_OPERATION_LABELS[meta.operation]) || (meta.operation ? `AI · ${meta.operation}` : 'AI usage'),
        detail: [meta.model, usageText].filter(Boolean).join(' · ') || null,
      }
    }
    case 'adjustment': {
      const meta = entry.metadata as { note?: string }
      return { title: 'Adjustment', detail: meta.note ?? null }
    }
  }
}

function ActivityList({ entries, pendingTopups }: { entries: WalletLedgerEntryView[]; pendingTopups: TopupView[] }) {
  const empty = entries.length === 0 && pendingTopups.length === 0
  return (
    <section aria-labelledby="activity-heading" className="mt-8">
      <h2 id="activity-heading" className="text-base font-semibold">
        Activity
      </h2>
      {empty ? (
        <div className="mt-3 flex items-center gap-3.5 rounded-[20px] border-2 border-dashed border-zinc-200 p-4">
          <GlendyMark size={44} />
          <div className="text-sm">
            <p className="font-semibold">No wallet activity yet</p>
            <p className="text-zinc-600">Top-ups and AI usage appear here.</p>
          </div>
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-zinc-100">
          {pendingTopups.map((t) => (
            <li key={`pending-${t.id}`} className="flex items-center gap-4 py-3 text-sm tabular-nums">
              <div className="min-w-0 flex-1">
                <span className="flex items-center gap-2 font-medium">
                  Wallet top-up
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${t.status === 'failed' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}
                  >
                    {t.status === 'failed' ? 'Failed' : 'Bank confirming'}
                  </span>
                </span>
              </div>
              <span className="hidden text-zinc-500 sm:block">{dateFmt.format(t.createdAt)}</span>
              <span className="font-mono text-zinc-600">{dollars(t.amountCents)}</span>
            </li>
          ))}
          {entries.map((entry) => {
            const { title, detail } = entryLabel(entry)
            const credit = entry.amountMicros > 0
            return (
              <li key={entry.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-3 text-sm tabular-nums sm:grid-cols-[minmax(0,1fr)_110px_100px_64px]">
                <div className="min-w-0">
                  <p className="truncate font-medium text-zinc-900">{title}</p>
                  {detail && <p className="truncate text-xs text-zinc-500">{detail}</p>}
                </div>
                <span className="hidden text-zinc-500 sm:block">{dateFmt.format(entry.createdAt)}</span>
                <span className={`text-right font-mono font-medium ${credit ? 'text-emerald-700' : 'text-zinc-900'}`}>
                  {formatLedgerAmount(entry.amountMicros)}
                </span>
                {entry.receiptUrl ? (
                  <a href={entry.receiptUrl} target="_blank" rel="noreferrer" className="text-right font-medium text-brand-700 hover:underline">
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
