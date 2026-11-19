import { Link, createFileRoute } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { AutopilotToggle, PocketsArt, SplitArt, SwipeStrip } from '#/components/landing-art'
import { CARD, GlendyLogo, buttonClass } from '#/components/ui'
import { landingCopy as copy, siteConfig } from '#/lib/site'

export const Route = createFileRoute('/')({ component: Landing })

function ArrowRight() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className="size-4 fill-current">
      <path d="M3 10a.75.75 0 0 1 .75-.75h10.64l-3.72-3.72a.75.75 0 1 1 1.06-1.06l5 5a.75.75 0 0 1 0 1.06l-5 5a.75.75 0 1 1-1.06-1.06l3.72-3.72H3.75A.75.75 0 0 1 3 10Z" />
    </svg>
  )
}

function SectionHeading({ title, intro }: { title: string; intro: string }) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <h2 className="font-display text-3xl font-extrabold tracking-tight text-balance sm:text-5xl">{title}</h2>
      <p className="mt-4 text-lg text-pretty text-zinc-600">{intro}</p>
    </div>
  )
}

function Reason({ title, body, className = '', children }: { title: string; body: string; className?: string; children: ReactNode }) {
  return (
    <article className={`flex flex-col gap-6 p-6 sm:p-8 ${CARD} ${className}`}>
      <div>
        <h3 className="font-display text-xl font-extrabold tracking-tight sm:text-2xl">{title}</h3>
        <p className="mt-2 text-pretty text-zinc-600">{body}</p>
      </div>
      {children}
    </article>
  )
}

function Landing() {
  const { hero, how, why, proof, final } = copy
  const stat = copy.carouselStat
  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <header className="relative z-10 mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4">
        <GlendyLogo />
        <nav className="flex items-center gap-2 text-sm sm:gap-4">
          <Link to="/login" className="px-2 py-3 font-medium text-zinc-700 hover:text-zinc-900">
            Log in
          </Link>
          <Link to="/signup" className={buttonClass('primary', 'sm')}>
            Sign up
          </Link>
        </nav>
      </header>

      <main className="flex-1">
        <section className="relative isolate">
          <div aria-hidden className="absolute inset-x-0 -top-16 -z-10 h-[44rem] bg-radial-[at_75%_10%] from-brand-100 to-transparent to-65%" />
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 pt-6 pb-20 sm:gap-14 sm:pt-16 lg:grid-cols-[1.15fr_1fr] lg:gap-8 lg:pt-20 lg:pb-28">
            <div className="text-center lg:text-left">
              <p className="inline-flex rounded-full bg-white/80 px-3 py-1 text-xs font-medium sm:text-sm text-brand-700 ring-1 ring-brand-100">{hero.eyebrow}</p>
              <h1 className="mt-4 font-display sm:mt-5 text-[2.6rem] leading-[1.04] font-extrabold tracking-tight text-balance sm:text-6xl lg:text-7xl">
                <span className="text-brand-600">{hero.headline.lead}</span>
                {hero.headline.middle}
                <span className="underline decoration-brand-500 decoration-wavy decoration-[0.07em] underline-offset-[0.2em] [text-decoration-skip-ink:none]">
                  {hero.headline.punch}
                </span>
              </h1>
              <p className="mx-auto mt-5 max-w-xl text-pretty text-zinc-600 sm:mt-6 sm:text-xl lg:mx-0">{hero.subhead}</p>
              <div className="mt-7 flex flex-col gap-3 sm:mt-8 sm:flex-row sm:justify-center lg:justify-start">
                <Link to="/signup" className={`w-full sm:w-auto ${buttonClass('primary')}`}>
                  {hero.cta}
                  <ArrowRight />
                </Link>
                <a href="#how" className={`max-sm:hidden ${buttonClass('secondary')}`}>
                  {hero.secondary}
                </a>
              </div>
              <p className="mt-3 text-sm text-zinc-500 sm:mt-4">{hero.note}</p>
            </div>
            <SplitArt />
          </div>
        </section>

        <section id="how" className="scroll-mt-4 border-y border-zinc-100 bg-zinc-50">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:py-24">
            <SectionHeading title={how.title} intro={how.intro} />
            <ol className="mt-12 grid gap-4 md:grid-cols-3">
              {how.steps.map((step, i) => (
                <li key={step.title} className={`p-6 sm:p-8 ${CARD}`}>
                  <span aria-hidden className="grid size-12 place-items-center rounded-full bg-brand-50 font-display text-xl font-extrabold text-brand-600">
                    {i + 1}
                  </span>
                  <h3 className="mt-5 text-lg font-semibold">{step.title}</h3>
                  <p className="mt-2 text-pretty text-zinc-600">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-20 sm:py-24">
          <SectionHeading title={why.title} intro={why.intro} />
          <div className="mt-12 grid grid-cols-1 gap-4 md:grid-cols-2">
            <Reason {...why.pockets} className="md:row-span-2">
              <div className="mt-auto">
                <PocketsArt />
              </div>
            </Reason>
            <Reason {...why.wave}>
              <SwipeStrip />
              {stat ? (
                <p className="text-sm text-zinc-600">
                  <span className="font-display text-3xl font-extrabold text-brand-600">{stat.value}</span> {stat.label}.{' '}
                  <a href={stat.href} className="underline underline-offset-2 hover:text-zinc-900">
                    {stat.source}
                  </a>
                </p>
              ) : null}
            </Reason>
            <Reason {...why.twoForOne}>
              <p aria-hidden className="font-display text-5xl font-extrabold tracking-tight">
                1 <span className="text-zinc-300">→</span> <span className="text-brand-600">2</span>
              </p>
            </Reason>
            <Reason {...why.autopilot} className="md:col-span-2 md:flex-row md:items-center md:justify-between">
              <AutopilotToggle />
            </Reason>
          </div>
        </section>

        <section className="border-y border-zinc-100 bg-zinc-50">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:py-24">
            <h2 className="text-center font-display text-3xl font-extrabold tracking-tight sm:text-5xl">{proof.title}</h2>
            <p className="mt-4 text-center text-sm text-zinc-500">{proof.placeholderNote}</p>
            <ul className="mt-10 grid gap-4 md:grid-cols-3">
              {proof.quotes.map((q, i) => (
                <li key={i} className="rounded-3xl border-2 border-dashed border-zinc-200 bg-white p-6">
                  <span className="rounded-full bg-zinc-900 px-2.5 py-1 text-xs font-semibold text-white">Placeholder</span>
                  <blockquote className="mt-5 text-pretty text-zinc-500">“{q.quote}”</blockquote>
                  <div className="mt-6 flex items-center gap-3">
                    <span aria-hidden className="size-10 rounded-full bg-zinc-100" />
                    <div className="text-sm">
                      <p className="font-medium text-zinc-700">{q.who}</p>
                      <p className="text-zinc-500">{q.handle}</p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="px-4 py-20 sm:py-24">
          <div className="relative isolate mx-auto max-w-5xl overflow-hidden rounded-[2.5rem] bg-brand-600 px-6 py-14 text-center text-white sm:px-12 sm:py-20">
            <div aria-hidden className="absolute -top-24 -right-24 -z-10 size-72 rounded-full bg-white/10" />
            <div aria-hidden className="absolute -bottom-28 -left-20 -z-10 size-64 rounded-full bg-white/5" />
            <span className="mx-auto grid size-28 place-items-center rounded-full bg-white">
              <GlendyMark size={84} mood="happy" />
            </span>
            <h2 className="mx-auto mt-8 max-w-2xl font-display text-4xl font-extrabold tracking-tight text-balance sm:text-5xl">{final.title}</h2>
            <p className="mt-4 text-lg text-white/85">{final.body}</p>
            <Link to="/signup" className={`mt-8 w-full sm:w-auto ${buttonClass('inverse')}`}>
              {final.cta}
              <ArrowRight />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-200">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-zinc-500">
          <span>
            © {new Date().getFullYear()} {siteConfig.name}
          </span>
          <nav className="flex gap-4">
            <Link to="/privacy" className="hover:text-zinc-900">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-zinc-900">
              Terms
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  )
}
