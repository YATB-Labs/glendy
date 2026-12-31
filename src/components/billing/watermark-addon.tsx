// The offer to take the watermark off auto replies: a card on /billing, and the same card as a dialog in the rule editor.
import { Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { changeError } from '#/components/billing/change-error'
import { useSubscribe } from '#/components/billing/use-subscribe'
import { useRefreshWhile } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { Button, buttonClass, CARD, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { AUTO_REPLY_ADDON_PRICE, planMonthlyCents } from '#/lib/billing'
import { SIGN_OFF } from '#/lib/replies'
import type { CallPlanView } from '#/server/billing/call-plan'
import { switchAutoReplyAddon } from '#/server/billing/functions'

type Sample = { name: string; text: string }
/** `members` is how many people the monthly plan is or would be for. */
type Props = { brandId: string; plan: CallPlanView | null; members: number; sample: Sample }

const HEADING = 'watermark-addon-heading'

export function WatermarkCard(props: Props) {
  return (
    <section id="auto-replies" aria-labelledby={HEADING} data-testid="auto-replies-card" className={`mt-5 scroll-mt-6 ${CARD}`}>
      <Offer {...props} dialog={false} />
    </section>
  )
}

/** `onClose` runs when they keep the watermark. Once the add-on is on, the owner unmounts it. */
export function WatermarkDialog({ onClose, ...props }: Props & { onClose: () => void }) {
  return (
    <Dialog labelledBy={HEADING} onClose={onClose} bare>
      <Offer {...props} dialog />
    </Dialog>
  )
}

function Offer({ brandId, plan, members, sample, dialog }: Props & { dialog: boolean }) {
  const { t, rich, locale } = useI18n()
  const router = useRouter()
  const switchAddon = useServerFn(switchAutoReplyAddon)
  const checkout = useSubscribe(brandId, dialog)
  const [switching, setSwitching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The dialog sends them to pay in another tab, and picks up here once the plan is on.
  const [away, setAway] = useState(false)
  useRefreshWhile(away && !plan?.entitled, 3000)
  const on = Boolean(plan?.entitled && plan.autoReplyAddon)
  const price = AUTO_REPLY_ADDON_PRICE
  const dollars = (cents: number) => `$${(cents / 100).toLocaleString(locale)}`
  const end = plan?.currentPeriodEnd && new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(plan.currentPeriodEnd)

  async function change(to: boolean) {
    setSwitching(true)
    setError(null)
    const result = await switchAddon({ data: { brandId, on: to } }).catch(() => null)
    if (result?.ok) await router.invalidate()
    else setError(t(changeError(result?.error)))
    setSwitching(false)
  }

  const hint = on
    ? t('billing.repliesCancelHint')
    : !plan
      ? t('billing.repliesNeedsPlan', { price: dollars(planMonthlyCents(members)), total: dollars(planMonthlyCents(members, true)) })
      : !plan.entitled
        ? t(plan.autoReplyAddon ? 'billing.repliesOnHold' : 'billing.repliesPaymentFirst')
        : end && t('billing.repliesRemoveHint', { date: end })

  return (
    <>
      <div className={`relative flex flex-col gap-3 rounded-t-3xl bg-brand-50 p-5 sm:px-6 ${dialog ? '' : 'sm:flex-row'}`}>
        <SampleReply label={t(on ? 'billing.repliesWatermarkOn' : 'billing.repliesNow')} sample={sample} signed />
        <SampleReply label={t(on ? 'billing.repliesWatermarkOff' : 'billing.repliesWithAddon')} sample={sample} />
        {/* On /billing the plan's card holds the page's one mascot. */}
        {dialog && <GlendyMark size={52} mood="happy" className="absolute end-4 -bottom-2.5" />}
      </div>
      <div className="p-5 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <h2 id={HEADING} className="font-display text-xl font-bold tracking-tight">
            {t(on ? 'billing.repliesOnTitle' : 'billing.repliesTitle')}
          </h2>
          <p className="flex-none text-sm text-zinc-600">
            {rich('billing.repliesPrice', { price, big: (words) => <span className="font-display text-2xl font-extrabold text-brand-600">{words}</span> })}
          </p>
        </div>
        <p className="mt-1 text-sm text-zinc-600">
          {on ? (
            <Link to="/replies" className="font-medium text-brand-700 underline-offset-2 hover:underline">
              {t('billing.repliesEachRule')}
            </Link>
          ) : (
            t('billing.repliesUnlimited')
          )}
        </p>
        <div className="mt-4 flex flex-wrap gap-2 empty:hidden">
          {on ? (
            <Button type="button" variant="secondary" className="w-auto!" onClick={() => void change(false)} disabled={switching}>
              {t('billing.repliesCancel')}
            </Button>
          ) : plan?.entitled ? (
            <Button type="button" className="w-auto!" onClick={() => void change(true)} disabled={switching}>
              {t('billing.repliesRemove')}
            </Button>
          ) : !plan ? (
            <Button type="button" className="w-auto!" onClick={() => void checkout.subscribe().then((opened) => setAway(dialog && opened))} disabled={checkout.pending}>
              {t(checkout.pending ? 'billing.cardOpening' : 'billing.repliesGetPlan')}
            </Button>
          ) : (
            dialog && (
              <Link to="/billing" search={{ brand: brandId }} target="_blank" onClick={() => setAway(true)} className={buttonClass()}>
                {t('billing.planUpdatePayment')}
              </Link>
            )
          )}
          {dialog && (
            <Button
              // Focused first, so a second press of the key that opened the dialog doesn't buy. React drops `autoFocus`.
              ref={(button) => void button?.setAttribute('autofocus', '')}
              type="button"
              variant="secondary"
              className="w-auto!"
              onClick={(e) => e.currentTarget.closest('dialog')?.close()}
            >
              {t('billing.repliesKeep')}
            </Button>
          )}
        </div>
        {hint && <p className="mt-3 text-xs text-zinc-500">{hint}</p>}
        <div className="mt-3 empty:hidden">
          <FormError message={error ?? checkout.error} />
        </div>
      </div>
    </>
  )
}

function SampleReply({ label, sample, signed = false }: { label: string; sample: Sample; signed?: boolean }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <p className="text-xs text-zinc-600">{label}</p>
      <div className="flex-1 rounded-2xl bg-white px-3 py-2.5 text-sm">
        <p dir="auto" className="line-clamp-2 wrap-anywhere">
          <bdi className="font-medium">{sample.name}</bdi> {sample.text}
        </p>
        {signed && (
          <p dir="ltr" className="mt-1 w-fit rounded-md bg-brand-100 px-1.5 text-brand-700">
            {SIGN_OFF.trim()}
          </p>
        )}
      </div>
    </div>
  )
}
