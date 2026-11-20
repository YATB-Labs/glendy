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

type Panel = { title: string; body: string; art: ReactNode }

// Full-screen cards that pin while you scroll, each next one sliding up over the last and leaving a sliver of
// the ones under it showing. Pure CSS sticky, so under reduced motion they are plain cards one after another.
function PanelStack({ section, label, panels }: { section: string; label: string; panels: Panel[] }) {
  return (
    <ol>
      {panels.map((panel, i) => (
        <li key={panel.title} style={{ paddingTop: `${1 + i * 0.75}rem` }} className="top-0 flex h-svh flex-col px-4 pb-4 motion-safe:sticky">
          <article className={`mx-auto grid min-h-0 w-full max-w-6xl flex-1 grid-cols-1 grid-rows-[auto_1fr] gap-6 p-6 sm:p-10 lg:grid-cols-2 lg:grid-rows-1 lg:gap-16 lg:p-16 ${CARD}`}>
            <div className="relative isolate self-center">
              <span aria-hidden className="absolute -top-4 -left-1 -z-10 font-display text-[7rem] leading-none font-extrabold text-brand-50 select-none sm:-top-10 sm:text-[11rem]">
                {String(i + 1).padStart(2, '0')}
              </span>
              <p className="text-sm font-semibold text-brand-600">
                {section} · {label} {i + 1} of {panels.length}
              </p>
              <h3 className="mt-3 font-display text-3xl font-extrabold tracking-tight text-balance sm:text-5xl">{panel.title}</h3>
              <p className="mt-4 max-w-md text-lg text-pretty text-zinc-600">{panel.body}</p>
            </div>
            <div className="grid min-h-0 grid-cols-1 place-items-center">{panel.art}</div>
          </article>
        </li>
      ))}
    </ol>
  )
}

function ArtPlaceholder({ children }: { children: string }) {
  return <div className="grid size-full min-h-32 place-items-center rounded-3xl border-2 border-dashed border-zinc-200 text-sm text-zinc-400">{children}</div>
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
              <h1 className="font-display text-[2.6rem] leading-[1.04] font-extrabold tracking-tight text-balance sm:text-6xl lg:text-7xl">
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
            </div>
            <SplitArt />
          </div>
        </section>

        <section id="how" className="scroll-mt-4 border-y border-zinc-100 bg-zinc-50">
          <div className="px-4 pt-20 pb-4 sm:pt-24">
            <SectionHeading title={how.title} intro={how.intro} />
          </div>
          <PanelStack section={how.title} label={how.panelLabel} panels={how.steps.map((step) => ({ ...step, art: <ArtPlaceholder>{how.artPlaceholder}</ArtPlaceholder> }))} />
        </section>

        <section className="bg-brand-50">
          <div className="px-4 pt-20 pb-4 sm:pt-24">
            <SectionHeading title={why.title} intro={why.intro} />
          </div>
          <PanelStack
            section={why.title}
            label={why.panelLabel}
            panels={[
              {
                ...why.wave,
                art: (
                  <div className="w-full max-w-md space-y-4">
                    <SwipeStrip />
                    {stat ? (
                      <p className="text-sm text-zinc-600">
                        <span className="font-display text-3xl font-extrabold text-brand-600">{stat.value}</span> {stat.label}.{' '}
                        <a href={stat.href} className="underline underline-offset-2 hover:text-zinc-900">
                          {stat.source}
                        </a>
                      </p>
                    ) : null}
                  </div>
                ),
              },
              {
                ...why.twoForOne,
                art: (
                  <p aria-hidden className="font-display text-7xl font-extrabold tracking-tight sm:text-9xl">
                    1 <span className="text-zinc-300">→</span> <span className="text-brand-600">2</span>
                  </p>
                ),
              },
              {
                ...why.pockets,
                art: (
                  <div className="w-full max-w-md">
                    <PocketsArt />
                  </div>
                ),
              },
              { ...why.autopilot, art: <AutopilotToggle /> },
            ]}
          />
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
