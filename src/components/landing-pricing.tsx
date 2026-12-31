// The landing page's pricing: Free (calls every week, forever) beside Monthly. Its numbers are `pricingTiers`.
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { AGENT_BG } from '#/components/landing-demo'
import { CARD, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { AUTO_REPLY_ADDON_PRICE } from '#/lib/billing'
import { heroAgents, pricingTiers } from '#/lib/site'

const WORDS = {
  free: { name: 'landing.pricingFreeName', per: 'landing.pricingFreePer', replies: 'landing.pricingFreeReplies' },
  monthly: { name: 'landing.pricingMonthlyName', per: 'landing.pricingSeatPer', replies: 'landing.pricingMonthlyReplies' },
} as const

/** The agents that make the calls, as a row of circles that overlap up to, but not over, each logo. */
export function AgentLogos({ large = false }: { large?: boolean }) {
  const agents = large ? heroAgents.slice(0, 5) : heroAgents
  const { t } = useI18n()
  return (
    <p role="img" aria-label={t('landing.pricingAgents', { agents: agents.join(', ') })} className={large ? 'flex -space-x-1.5' : 'mt-2 flex -space-x-1'}>
      {agents.map((name) => {
        const id = name.toLowerCase()
        return (
          <span key={id} title={name} className={`grid ${large ? 'size-9' : 'size-6'} place-items-center rounded-full ring-2 ring-white ${AGENT_BG[id] ?? 'bg-zinc-950'}`}>
            <img src={`/agents/${id}.svg`} alt="" className="size-1/2" />
          </span>
        )
      })}
    </p>
  )
}

function Included({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-50">
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-brand-600 stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
          <path d="m3 8.5 3 3 7-7" />
        </svg>
      </span>
      <div>{children}</div>
    </div>
  )
}

export function Pricing({ autoReplies }: { autoReplies: boolean }) {
  const { t, rich, locale } = useI18n()
  const strong = (words: ReactNode) => <span className="font-bold text-zinc-950">{words}</span>
  return (
    <section id="pricing" aria-labelledby="pricing-heading" className="scroll-mt-4 px-4 py-16 sm:py-20">
      <h2 id="pricing-heading" className="mx-auto max-w-2xl text-center font-display text-3xl font-extrabold tracking-tight text-balance sm:text-5xl">
        {t('landing.pricingTitle')}
      </h2>
      <p className="mx-auto mt-4 max-w-xl text-center text-lg text-pretty text-zinc-600">{t('landing.pricingSubscription')}</p>
      <ul className="mx-auto mt-10 grid max-w-4xl gap-5 md:grid-cols-2">
        {pricingTiers.map((tier) => {
          const free = tier.id === 'free'
          const words = WORDS[tier.id]
          return (
            <li key={tier.id} data-tier={tier.id} className={`flex flex-col p-6 sm:p-8 ${CARD} ${free ? 'ring-2 ring-brand-500' : ''}`}>
              <div className="flex h-9 items-center justify-between gap-2">
                <h3 className="font-display text-2xl font-extrabold tracking-tight">{t(words.name)}</h3>
                {free && <GlendyMark size={36} mood="happy" />}
              </div>
              <p className="mt-3 flex items-baseline gap-2">
                <span className="font-display text-5xl font-extrabold tracking-tight text-brand-600">{tier.price ?? t('landing.pricingFreePrice')}</span>
                <span className="text-sm font-medium text-zinc-600">{t(words.per)}</span>
              </p>
              <div className="mt-6 flex-1 space-y-4">
                <Included>
                  <p className="text-base text-zinc-700">
                    {tier.calls === null ? (
                      rich('landing.pricingUnlimitedCalls', { strong })
                    ) : (
                      <>
                        {strong(new Intl.NumberFormat(locale).format(tier.calls))} {t('landing.pricingFreeCalls')}
                      </>
                    )}
                  </p>
                  <AgentLogos />
                </Included>
                {autoReplies && (
                  <Included>
                    <p className="text-base text-zinc-700">{t(words.replies, { price: AUTO_REPLY_ADDON_PRICE })}</p>
                  </Included>
                )}
              </div>
              <Link to="/signup" className={`mt-8 w-full ${buttonClass(free ? 'primary' : 'secondary')}`}>
                {t('landing.ctaStart')}
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
