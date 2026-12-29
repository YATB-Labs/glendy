import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, Field, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { MICROS_PER_CENT, MIN_TOPUP_CENTS, type TopupStatus } from '#/lib/billing'
import { IMAGE_MODEL_NAME } from '#/lib/image-models'
import { topUpWallet } from '#/server/billing/functions'
import type { WalletActivity, WalletView } from '#/server/billing/wallet'

const MIN_DOLLARS = MIN_TOPUP_CENTS / 100
const IMAGE_STATUS = { generating: 'billing.walletGenerating', failed: 'billing.walletRefunded', ready: null } as const

/** Dollars, to the last microdollar, since one image costs cents. The mark (U+200E) keeps the $ of Arabic's "US$" after the US. */
const usd = (locale: string, micros: number, options: Intl.NumberFormatOptions = {}) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6, ...options }).format(micros / 1_000_000).replace('US$', 'US$\u200e')

/** The team's prepaid money, which pays for generated images. Adding some goes to Stripe Checkout. */
export function WalletCard({ brandId, wallet }: { brandId: string; wallet: WalletView }) {
  const { t, locale } = useI18n()
  const startCheckout = useServerFn(topUpWallet)
  const [amount, setAmount] = useState(String(MIN_DOLLARS))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Leaves the page on success, so `pending` stays on until the browser navigates.
  async function topUp(event: FormEvent) {
    event.preventDefault()
    const amountCents = Math.round(Number(amount) * 100)
    if (!(amountCents >= MIN_TOPUP_CENTS)) return setError(t('billing.walletMinimum', { amount: usd(locale, MIN_TOPUP_CENTS * MICROS_PER_CENT) }))
    setPending(true)
    setError(null)
    const result = await startCheckout({ data: { brandId, amountCents } }).catch(() => null)
    if (result?.ok) return window.location.assign(result.checkoutUrl)
    setPending(false)
    setError(t('billing.cardCheckoutFailed'))
  }

  return (
    <section aria-labelledby="wallet-heading" data-testid="wallet-card" className={`mt-5 p-5 sm:p-6 ${CARD}`}>
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="wallet-heading" className="text-lg font-semibold">
          {t('billing.walletTitle')}
        </h2>
        <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-700">{t('billing.walletOptional')}</span>
      </div>
      <p className="mt-2 text-sm text-zinc-700">{t('billing.walletUse')}</p>
      <p className="mt-1 text-sm text-zinc-500">{t('billing.walletNotNeeded')}</p>
      <p data-testid="wallet-balance" className="mt-4 text-4xl font-semibold tracking-tight text-zinc-900 tabular-nums">
        {/* Whole cents, rounded down, so it never shows money that isn't there. */}
        <bdi>{usd(locale, Math.floor(wallet.balanceMicros / MICROS_PER_CENT) * MICROS_PER_CENT)}</bdi>
      </p>

      <form noValidate onSubmit={(event) => void topUp(event)} className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-40">
            <Field label={t('billing.walletAmount')} type="number" min={MIN_DOLLARS} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </div>
          <Button type="submit" className="w-auto!" disabled={pending}>
            {pending ? t('billing.cardOpening') : t('billing.walletAdd')}
          </Button>
        </div>
        <FormError message={error} />
      </form>

      {wallet.activity.length > 0 && (
        <div className="mt-5 border-t border-zinc-100 pt-5">
          <h3 className="text-sm font-medium text-zinc-900">{t('billing.walletActivity')}</h3>
          <ul data-testid="wallet-activity" className="mt-2 divide-y divide-zinc-100">
            {wallet.activity.map((entry) => (
              <ActivityRow key={entry.id} entry={entry} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function ActivityRow({ entry }: { entry: WalletActivity }) {
  const { t, locale } = useI18n()
  const status = entry.kind === 'image' ? IMAGE_STATUS[entry.status] : null
  return (
    <li className="flex items-center gap-3 py-2.5 text-sm">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-zinc-900">{entry.kind === 'topup' ? t('billing.walletTopup') : <bdi>{IMAGE_MODEL_NAME[entry.model]}</bdi>}</span>
        <span className="block text-xs text-zinc-500">{new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(entry.createdAt)}</span>
      </span>
      {status && <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-700">{t(status)}</span>}
      <span className={`tabular-nums ${entry.kind === 'topup' ? 'text-brand-700' : 'text-zinc-900'}`}>
        <bdi>{usd(locale, entry.amountMicros, { signDisplay: 'exceptZero' })}</bdi>
      </span>
    </li>
  )
}

/** The answer to a return from Stripe Checkout. */
export function TopupReturned({ status, slow }: { status: TopupStatus; slow: boolean }) {
  const { t } = useI18n()
  if (status === 'open') {
    return (
      <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
        <GlendyMark size={36} mood="thinking" />
        <span>
          <span className="font-medium text-zinc-900">{t('billing.walletAdding')}</span> · {t(slow ? 'billing.returnedSlow' : 'billing.returnedConfirming')}
        </span>
      </div>
    )
  }
  if (status === 'paid') return <p role="status" className="mt-6 rounded-2xl bg-brand-50 px-4 py-3 text-sm font-medium text-brand-700">{t('billing.walletAdded')}</p>
  return <p role="status" className="mt-6 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">{t(status === 'processing' ? 'billing.walletProcessing' : 'billing.walletFailed')}</p>
}
