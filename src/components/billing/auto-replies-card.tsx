import { Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { changeError } from '#/components/billing/change-error'
import { Button, CARD, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { AUTO_REPLY_ADDON_PRICE } from '#/lib/billing'
import type { CallPlanView } from '#/server/billing/call-plan'
import { switchAutoReplyAddon } from '#/server/billing/functions'

export function AutoRepliesCard({ brandId, plan }: { brandId: string; plan: CallPlanView | null }) {
  const { t, rich, locale } = useI18n()
  const router = useRouter()
  const switchAddon = useServerFn(switchAutoReplyAddon)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const price = AUTO_REPLY_ADDON_PRICE
  const addon = plan?.autoReplyAddon ?? false
  const end = plan?.currentPeriodEnd && new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(plan.currentPeriodEnd)

  async function change(on: boolean) {
    setPending(true)
    setError(null)
    const result = await switchAddon({ data: { brandId, on } }).catch(() => null)
    if (result?.ok) await router.invalidate()
    else setError(t(changeError(result?.error)))
    setPending(false)
  }

  return (
    <section id="auto-replies" aria-labelledby="auto-replies-heading" data-testid="auto-replies-card" className={`mt-5 scroll-mt-6 p-5 sm:p-6 ${CARD}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="auto-replies-heading" className="text-lg font-semibold">
          {t('billing.repliesTitle')}
        </h2>
        <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">{t('billing.repliesUnlimited')}</span>
      </div>
      <p data-testid="auto-replies-state" className="mt-1 text-sm text-zinc-600">
        {addon && plan?.entitled
          ? rich('billing.repliesUnsigned', {
              price,
              link: (words) => (
                <Link to="/replies" className="font-medium text-brand-700 underline-offset-2 hover:underline">
                  {words}
                </Link>
              ),
            })
          : t('billing.repliesSigned')}
      </p>

      <div className="mt-4 space-y-2 border-t border-zinc-100 pt-4">
        {!plan?.entitled ? (
          <p className="text-sm text-zinc-600">{t(addon ? 'billing.repliesOnHold' : 'billing.repliesNeedsPlan', { price })}</p>
        ) : addon ? (
          <>
            <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => void change(false)} disabled={pending}>
              {t('billing.repliesCancel')}
            </Button>
            <p className="text-xs text-zinc-500">{t('billing.repliesCancelHint')}</p>
          </>
        ) : (
          <>
            <Button type="button" size="sm" className="w-auto!" onClick={() => void change(true)} disabled={pending}>
              {t('billing.repliesRemove', { price })}
            </Button>
            {end && <p className="text-xs text-zinc-500">{t('billing.repliesRemoveHint', { date: end })}</p>}
          </>
        )}
        <FormError message={error} />
      </div>
    </section>
  )
}
