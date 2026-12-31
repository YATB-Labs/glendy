import { GlendyMark } from '#/components/glendy-mark'
import { useI18n } from '#/i18n/react'
import { SEAT_PRICE, SEAT_PRICE_CENTS } from '#/lib/billing'
import type { SeatPlan } from '#/server/billing/seats'

// The form takes 20 addresses. More rows than this and the total is off the screen.
const NAMES = 5
const ROW = 'flex justify-between gap-4 text-sm font-medium'

/** The team's bill beside the invite form: what it is now, and what it becomes if everyone in `emails` accepts. */
export function Bill({ plan, emails }: { plan: SeatPlan; emails: string[] }) {
  const { t, rich, locale } = useI18n()
  const dollars = (cents: number) => `$${(cents / 100).toLocaleString(locale, { minimumFractionDigits: cents % 100 ? 2 : 0 })}`
  const seats = plan.members * SEAT_PRICE_CENTS
  const addon = plan.monthlyCents - seats
  const total = plan.monthlyCents + emails.length * SEAT_PRICE_CENTS
  const more = emails.length - NAMES
  const price = dollars(plan.joinCents)
  const date = plan.renewsAt && new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(plan.renewsAt)

  return (
    <section data-testid="invite-bill" aria-labelledby="invite-bill-heading" className="-mx-6 flex min-w-0 flex-col justify-center bg-brand-50 px-7 pt-14 pb-7 sm:row-span-2 sm:mx-0 sm:-my-8 sm:-me-8">
      <div className="relative">
        <GlendyMark size={52} mood="happy" className="absolute end-10 -top-10" />
        <div className="relative space-y-3.5 rounded-t-3xl bg-white px-5 pt-5 pb-4">
          <h3 id="invite-bill-heading" className="font-display text-lg font-bold">{t('team.bill')}</h3>
          <p className={ROW}>
            <span>{t('team.billNow', { count: plan.members })}</span>
            <span className="tabular-nums">{dollars(seats)}</span>
          </p>
          {addon > 0 && (
            <p className={ROW}>
              <span>{t('team.billAddon')}</span>
              <span className="tabular-nums">{dollars(addon)}</span>
            </p>
          )}
          <div className="-mx-1.5 space-y-2.5 rounded-2xl border-[1.5px] border-dashed border-brand-500 p-3.5">
            <p className="text-xs font-semibold text-brand-700">{t('team.billIfAccepted')}</p>
            <ul className="space-y-2.5">
              {(emails.length ? emails.slice(0, NAMES) : [null]).map((email) => (
                <li key={email} className={ROW}>
                  <span className="min-w-0 truncate">{email ? <bdi>{email.split('@')[0]}</bdi> : t('team.billEach')}</span>
                  <span dir="ltr" className="tabular-nums">{`+${SEAT_PRICE}`}</span>
                </li>
              ))}
              {more > 0 && (
                <li className={ROW}>
                  <span>{t('team.billMore', { count: more })}</span>
                  <span dir="ltr" className="tabular-nums">{`+${dollars(more * SEAT_PRICE_CENTS)}`}</span>
                </li>
              )}
            </ul>
          </div>
          <p aria-live="polite" className="flex items-baseline justify-between gap-4 border-t border-zinc-200 pt-3.5 text-sm font-semibold">
            <span>{emails.length ? t('team.billIfJoined', { count: emails.length }) : t('team.billTotal')}</span>
            <span data-testid="invite-bill-total" className="whitespace-nowrap text-zinc-600">
              {rich('team.billPerMonth', { amount: dollars(total), big: (words) => <span className="font-display text-3xl font-extrabold tracking-tight text-brand-600 tabular-nums">{words}</span> })}
            </span>
          </p>
        </div>
        {/* The torn edge of a receipt. */}
        <svg aria-hidden viewBox="0 0 240 10" preserveAspectRatio="none" className="block h-2.5 w-full fill-white">
          <path d={`M0 0h240${'a10 9 0 0 1-20 0'.repeat(12)}z`} />
        </svg>
      </div>
      <p className="mt-3 px-1 text-xs/5 text-zinc-600">{date ? t('team.billCharge', { price, date }) : t('team.billChargeEnding', { price })}</p>
    </section>
  )
}
