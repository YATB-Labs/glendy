// The landing page's pricing: Free (calls every week, forever) beside Monthly. Copy is `landingCopy.pricing`.
import { Link } from '@tanstack/react-router'
import { GlendyMark } from '#/components/glendy-mark'
import { AGENT_BG } from '#/components/landing-demo'
import { CARD, buttonClass } from '#/components/ui'
import { landingCopy } from '#/lib/site'

const copy = landingCopy.pricing
const agents = landingCopy.hero.headline.agents

/** The agents that make the calls, as a row of overlapping logos. */
function Agents() {
  return (
    <p role="img" aria-label={`${copy.agentsLabel} ${agents.join(', ')}`} className="mt-2 flex -space-x-1.5">
      {agents.map((name) => {
        const id = name.toLowerCase()
        return (
          <span key={id} title={name} className={`grid size-6 place-items-center rounded-full ring-2 ring-white ${AGENT_BG[id] ?? 'bg-zinc-950'}`}>
            <img src={`/agents/${id}.svg`} alt="" className="size-3" />
          </span>
        )
      })}
    </p>
  )
}

export function Pricing() {
  return (
    <section id="pricing" aria-labelledby="pricing-heading" className="scroll-mt-4 px-4 py-16 sm:py-20">
      <h2 id="pricing-heading" className="mx-auto max-w-2xl text-center font-display text-3xl font-extrabold tracking-tight text-balance sm:text-5xl">
        {copy.title}
      </h2>
      <ul className="mx-auto mt-10 grid max-w-4xl gap-5 md:grid-cols-2">
        {copy.tiers.map((tier) => {
          const free = tier.id === 'free'
          return (
            <li key={tier.id} data-tier={tier.id} className={`flex flex-col p-6 sm:p-8 ${CARD} ${free ? 'ring-2 ring-brand-500' : ''}`}>
              <div className="flex h-9 items-center justify-between gap-2">
                <h3 className="font-display text-2xl font-extrabold tracking-tight">{tier.name}</h3>
                {free && <GlendyMark size={36} mood="happy" />}
              </div>
              <p className="mt-3 flex items-baseline gap-2">
                <span className="font-display text-5xl font-extrabold tracking-tight text-brand-600">{tier.price}</span>
                <span className="text-sm font-medium text-zinc-600">{tier.per}</span>
              </p>
              <div className="mt-6 flex flex-1 gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-50">
                  <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-brand-600 stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
                    <path d="m3 8.5 3 3 7-7" />
                  </svg>
                </span>
                <div>
                  <p className="text-base text-zinc-700">
                    <span className="font-bold text-zinc-950">{tier.calls}</span> {tier.callsPer}
                  </p>
                  {tier.note && <p className="text-sm text-zinc-500">{tier.note}</p>}
                  <Agents />
                </div>
              </div>
              <Link to="/signup" className={`mt-8 w-full ${buttonClass(free ? 'primary' : 'secondary')}`}>
                {copy.cta}
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
