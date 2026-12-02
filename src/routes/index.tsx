import { Link, createFileRoute } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { SplitArt } from '#/components/landing-art'
import { Founder } from '#/components/founder'
import { BuildDemo, PickerDemo, SwipeDemo } from '#/components/landing-demo'
import { CARD, GlendyLogo, buttonClass } from '#/components/ui'
import { slideFontLinks } from '#/lib/fonts'
import { DEMO_SHOWCASE } from '#/lib/landing-demo'
import { getShowcase } from '#/server/showcase/functions'
import { landingCopy as copy, siteConfig } from '#/lib/site'

// The demos draw slides, so the page links the fonts slides use.
export const Route = createFileRoute('/')({
  // The demos show the showcase's real videos and carousel; without them, made-up ones.
  loader: async () => {
    const showcase = await getShowcase().catch(() => null)
    return { showcase: showcase?.posts ?? [], carousel: showcase?.carousel ?? DEMO_SHOWCASE }
  },
  head: () => ({ links: slideFontLinks }),
  component: Landing,
})

function ArrowRight() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className="size-4 fill-current">
      <path d="M3 10a.75.75 0 0 1 .75-.75h10.64l-3.72-3.72a.75.75 0 1 1 1.06-1.06l5 5a.75.75 0 0 1 0 1.06l-5 5a.75.75 0 1 1-1.06-1.06l3.72-3.72H3.75A.75.75 0 0 1 3 10Z" />
    </svg>
  )
}

function SectionHeading({ title }: { title: string }) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <h2 className="font-display text-3xl font-extrabold tracking-tight text-balance sm:text-5xl">{title}</h2>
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
          <article className={`mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 grid-rows-[auto_1fr] gap-6 p-6 sm:p-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:grid-rows-1 lg:gap-10 lg:p-12 ${CARD}`}>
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

function Landing() {
  const { hero, how, buildIt, final } = copy
  const { showcase, carousel } = Route.useLoaderData()
  const cover = (id: string) => `/api/showcase/${id}/cover`
  const covers = showcase.filter((p) => p.id !== carousel.postId).slice(0, 2).map((p) => cover(p.id))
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
            <SplitArt carousel={carousel} />
          </div>
        </section>

        <section id="how" className="scroll-mt-4 border-y border-zinc-100 bg-zinc-50">
          <div className="px-4 pt-20 pb-4 sm:pt-24">
            <SectionHeading title={how.title} />
          </div>
          <PanelStack section={how.title} label={how.panelLabel} panels={[
              { ...how.steps[0], art: <PickerDemo label={how.steps[0].demo} showcase={showcase} carousel={carousel} /> },
              { ...how.steps[1], art: <BuildDemo label={how.steps[1].demo} carousel={carousel} /> },
              { ...how.steps[2], art: <SwipeDemo label={how.steps[2].demo} carousel={carousel} /> },
            ]} />
        </section>

        <section aria-labelledby="build-it-heading" className="px-4 py-16 sm:py-20">
          <div className="relative isolate mx-auto grid max-w-6xl items-center gap-8 overflow-hidden rounded-[2.75rem] bg-brand-600 px-6 py-10 text-white sm:px-14 sm:py-14 lg:grid-cols-2 lg:gap-14">
            <div aria-hidden className="absolute -top-24 -right-20 -z-10 size-64 rounded-full bg-white/10" />
            <div>
              <h2 id="build-it-heading" className="font-display text-4xl font-extrabold tracking-tight text-balance sm:text-5xl">
                {buildIt.title}
              </h2>
            </div>
            <div className="space-y-4">
              <p className="text-xl font-semibold text-pretty">{buildIt.answer}</p>
              <p className="text-pretty text-white/85">{buildIt.detail}</p>
            </div>
          </div>
        </section>

        <Founder covers={covers} />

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
