import { Link, createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { GlendyMark, useReducedMotion } from '#/components/glendy-mark'
import { Founder } from '#/components/founder'
import { Need } from '#/components/landing-need'
import { AgentLogos, Pricing } from '#/components/landing-pricing'
import { AGENT_BG, AgentBoard, BoardDemo, BuildDemo, ConnectDemo, PickDemo, RepliesDemo, ShareDemo, StyleDemo, StylesDemo, UploadsDemo } from '#/components/landing-demo'
import { SiteFooter } from '#/components/site-footer'
import { CARD, GlendyLogo, buttonClass } from '#/components/ui'
import { LOCALES } from '#/i18n/config'
import { useI18n } from '#/i18n/react'
import { slideFontLinks } from '#/lib/fonts'
import { DEMO_SHOWCASE } from '#/lib/landing-demo'
import { YATB_TAKES } from '#/lib/landing-yatb'
import { FAQ, homeJsonLd } from '#/lib/seo'
import { getAppNav } from '#/server/replies/functions'
import { getShowcase } from '#/server/showcase/functions'
import { founder, founderPhoto, heroAgents, siteConfig } from '#/lib/site'

// The demos draw slides, so the page links the fonts slides use.
export const Route = createFileRoute('/')({
  // The founder section shows the showcase’s real covers.
  loader: async () => {
    const [showcase, nav] = await Promise.all([getShowcase().catch(() => null), getAppNav().catch(() => null)])
    return { autoReplies: nav?.autoReplies ?? false, showcase: showcase?.posts ?? [], carousel: showcase?.carousel ?? DEMO_SHOWCASE }
  },
  head: ({ match: { context: { i18n } } }) => {
    const title = i18n.t('landing.pageTitle')
    return {
      meta: [{ title }, { property: 'og:title', content: title }, { name: 'twitter:title', content: title }, { 'script:ld+json': homeJsonLd(i18n) }],
      links: [{ rel: 'canonical', href: `${siteConfig.url}/` }, ...slideFontLinks],
    }
  },
  component: Landing,
})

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
function Steps({ panels }: { panels: Panel[] }) {
  return (
    <ol className="mx-auto max-w-7xl space-y-16 px-4 pt-12 pb-20 sm:space-y-24 sm:pb-28">
      {panels.map((panel, i) => (
        <li key={panel.title} className={`grid items-center gap-8 lg:gap-14 ${i % 2 ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]'}`}>
          <div className={i % 2 ? 'lg:order-last' : ''}>
            <h3 className="font-display text-3xl font-extrabold tracking-tight text-balance sm:text-5xl">{panel.title}</h3>
            <p className="mt-4 max-w-md text-lg text-pretty text-zinc-600">{panel.body}</p>
          </div>
          <div className={`grid min-h-[28rem] grid-cols-1 place-items-center overflow-hidden p-6 sm:min-h-[36rem] sm:p-10 ${CARD}`}>{panel.art}</div>
        </li>
      ))}
    </ol>
  )
}

/** A feature: its picture on a soft panel, then its name and what it does. */
function Feature({ title, body, art }: { title: string; body: string; art: ReactNode }) {
  return (
    <li className={`flex flex-col p-4 ${CARD}`}>
      <div className="grid h-80 place-items-center overflow-hidden rounded-[1.25rem] bg-zinc-50 px-6">{art}</div>
      <div className="px-2 pt-5 pb-2">
        <h3 className="font-display text-2xl font-extrabold tracking-tight text-balance">{title}</h3>
        <p className="mt-2 text-pretty text-zinc-600">{body}</p>
      </div>
    </li>
  )
}

// The "how it works" steps and their demos, in order.
const STEPS = [
  { title: 'landing.how1ConnectTitle', body: 'landing.how1ConnectBody', demo: 'landing.how1Demo' },
  { title: 'landing.how2Title', body: 'landing.how2Body', demo: 'landing.how2Demo' },
  { title: 'landing.how3Title', body: 'landing.how3Body', demo: 'landing.how3Demo' },
  { title: 'landing.how4Title', body: 'landing.how4Body', demo: 'landing.how4Demo' },
  { title: 'landing.how5Title', body: 'landing.how5Body', demo: 'landing.how5Demo' },
] as const

function Landing() {
  const { t } = useI18n()
  const { autoReplies, showcase, carousel } = Route.useLoaderData()
  const cover = (id: string) => `/api/showcase/${id}/cover`
  const covers = showcase.filter((p) => p.id !== carousel.postId).slice(0, 2).map((p) => cover(p.id))
  const [connect, pick, style, build, share] = STEPS.map((s) => ({ title: t(s.title), body: t(s.body), demo: t(s.demo) }))
  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <header className="border-b border-zinc-100">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-10 px-4">
          <GlendyLogo />
          <nav aria-label={t('landing.navSections')} className="flex gap-7 text-sm text-zinc-600 max-sm:hidden">
            <a href="#how" className="hover:text-zinc-900">
              {t('landing.howTitle')}
            </a>
            <a href="#pricing" className="hover:text-zinc-900">
              {t('landing.navPricing')}
            </a>
            <a href="#faq" className="hover:text-zinc-900">
              {t('landing.navFaq')}
            </a>
            <a href="#founder" className="hover:text-zinc-900">
              {t('landing.navFounder')}
            </a>
          </nav>
          <nav aria-label={t('landing.navAccount')} className="ms-auto flex items-center gap-2 text-sm sm:gap-4">
            <Link to="/login" className="font-medium text-zinc-600 hover:text-zinc-900">
              {t('landing.ctaLogin')}
            </Link>
            <Link to="/signup" className={buttonClass('primary', 'sm')}>
              {t('landing.ctaSignup')}
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        <section className="px-4 pt-12 pb-16 sm:pt-20 sm:pb-24">
          <div className="mx-auto max-w-3xl text-center">
            <AgentHeadline />
            <SubscriptionPair />
            <div className="mt-8 flex flex-col items-center justify-center gap-5 sm:flex-row sm:gap-7">
              <Link to="/signup" className={`${buttonClass('primary')} max-sm:w-full`}>
                {t('landing.ctaStart')}
              </Link>
              <a href="#how" className="font-medium text-zinc-900 hover:text-brand-700">
                {t('landing.heroSecondary')} <span aria-hidden className="inline-block rtl:-scale-x-100">→</span>
              </a>
            </div>
            <p className="mx-auto mt-8 flex max-w-md items-center justify-center gap-2.5 text-sm text-balance text-zinc-600">
              <img src={founderPhoto} alt="" width={28} height={28} className="size-7 shrink-0 rounded-full object-cover" />
              <HeroProof />
            </p>
          </div>
          <div className="mx-auto mt-14 max-w-[88rem] sm:mt-16">
            <AgentBoard label={t('landing.heroBoard')} takes={YATB_TAKES} />
          </div>
        </section>

        <Need />

        <section id="how" className="scroll-mt-4 border-y border-zinc-100 bg-zinc-50">
          <div className="px-4 pt-20 pb-4 sm:pt-24">
            <SectionHeading title={t('landing.howTitle')} />
          </div>
          <Steps panels={[
              { ...connect, art: <ConnectDemo label={connect.demo} endpoint={`${siteConfig.url}/api/mcp`} /> },
              { ...pick, art: <PickDemo label={pick.demo} /> },
              { ...style, art: <StyleDemo label={style.demo} /> },
              { ...build, art: <BuildDemo label={build.demo} /> },
              { ...share, art: <ShareDemo label={share.demo} /> },
            ]} />
        </section>

        <section aria-labelledby="features-heading" className="px-4 pt-20 pb-4 sm:pt-28">
          <div className="mx-auto max-w-2xl text-center">
            <h2 id="features-heading" className="font-display text-3xl font-extrabold tracking-tight text-balance sm:text-5xl">
              {t('landing.featuresTitle')}
            </h2>
          </div>
          <ul className="mx-auto mt-12 grid max-w-6xl gap-5 md:grid-cols-3">
            <Feature title={t('landing.featureBoardTitle')} body={t('landing.featureBoardBody')} art={<BoardDemo />} />
            <Feature title={t('landing.featureSavedStylesTitle')} body={t('landing.featureStylesBody')} art={<StylesDemo />} />
            <Feature title={t('landing.featureUploadsTitle')} body={t('landing.featureUploadsBody')} art={<UploadsDemo />} />
          </ul>
          <div className="mx-auto mt-5 grid max-w-6xl items-center gap-8 rounded-[2rem] border-2 border-dashed border-zinc-200 p-6 sm:p-10 md:grid-cols-2 md:px-16">
            <div>
              <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">{t('landing.repliesBadge')}</span>
              <h3 className="mt-4 font-display text-2xl font-extrabold tracking-tight text-balance sm:text-4xl">{t('landing.repliesTitle')}</h3>
              <p className="mt-3 max-w-sm text-pretty text-zinc-600">{t('landing.repliesBody')}</p>
            </div>
            <RepliesDemo />
          </div>
        </section>

        <Pricing autoReplies={autoReplies} />

        <section aria-labelledby="build-it-heading" className="px-4 pb-16 sm:pb-20">
          <div className="relative isolate mx-auto grid max-w-6xl items-center gap-8 overflow-hidden rounded-[2.75rem] bg-brand-600 px-6 py-10 text-white sm:px-14 sm:py-14 lg:grid-cols-2 lg:gap-14">
            <div aria-hidden className="absolute -top-24 -end-20 -z-10 size-64 rounded-full bg-white/10" />
            <h2 id="build-it-heading" className="font-display text-4xl font-extrabold tracking-tight text-balance sm:text-5xl">
              {t('landing.buildItTitle')}
            </h2>
            <div>
              <p className="text-xl font-semibold text-pretty">{t('landing.buildItAnswer')}</p>
              <p className="mt-4 text-pretty text-white/85">{t('landing.buildItBody')}</p>
              <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-4">
                <a href={siteConfig.repo} className={buttonClass('inverse')}>
                  <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-current">
                    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
                  </svg>
                  {t('landing.buildItStar')}
                </a>
                <Link to="/signup" className="group inline-flex items-center gap-1.5 text-sm font-medium text-white hover:text-brand-100">
                  {t('landing.buildItHosted')}
                  <span aria-hidden className="motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:motion-safe:group-hover:-translate-x-0.5">→</span>
                </Link>
                {siteConfig.openMetricsSince && (
                  <Link to="/open" className="text-sm font-medium text-white hover:text-brand-100">
                    {t('openMetrics.seeLink')}
                  </Link>
                )}
              </div>
            </div>
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-heading" className="scroll-mt-4 px-4 pb-16 sm:pb-20">
          <div className="mx-auto max-w-3xl">
            <h2 id="faq-heading" className="text-center font-display text-4xl font-extrabold tracking-tight sm:text-5xl">
              {t('landing.faqTitle')}
            </h2>
            <div className="mt-10 divide-y divide-zinc-200 border-y border-zinc-200">
              {FAQ.map(([q, a]) => (
                <details key={q} className="group py-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-display text-lg font-bold text-zinc-950 [&::-webkit-details-marker]:hidden">
                    {t(q)}
                    <span aria-hidden className="text-zinc-400 transition-transform group-open:rotate-45 motion-reduce:transition-none">
                      +
                    </span>
                  </summary>
                  <p className="mt-3 text-pretty text-zinc-700">{t(a)}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <Founder covers={covers} />

        <section className="px-4 py-20 sm:py-24">
          <div className="relative isolate mx-auto max-w-5xl overflow-hidden rounded-[2.5rem] bg-brand-600 px-6 py-14 text-center text-white sm:px-12 sm:py-20">
            <div aria-hidden className="absolute -top-24 -end-24 -z-10 size-72 rounded-full bg-white/10" />
            <div aria-hidden className="absolute -bottom-28 -start-20 -z-10 size-64 rounded-full bg-white/5" />
            <span className="mx-auto grid size-28 place-items-center rounded-full bg-white">
              <GlendyMark size={84} mood="happy" />
            </span>
            <h2 className="mx-auto mt-8 max-w-2xl font-display text-4xl font-extrabold tracking-tight text-balance sm:text-5xl">{t('landing.finalTitle')}</h2>
            <Link to="/signup" className={`mt-8 ${buttonClass('inverse')}`}>
              {t('landing.ctaStart')}
            </Link>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}

function SubscriptionPair() {
  const { t } = useI18n()
  return (
    <div className="mx-auto mt-9 flex max-w-2xl items-stretch justify-center gap-3 max-sm:flex-col sm:gap-4">
      <div className={`flex flex-1 flex-col items-center gap-3 px-5 py-5 ${CARD}`}>
        <AgentLogos large />
        <div>
          <p className="font-display text-lg font-extrabold tracking-tight">{t('landing.heroSubscription')}</p>
          <p className="text-sm text-zinc-600">{t('landing.heroSubscriptionHint')}</p>
        </div>
      </div>
      <span aria-hidden className="self-center font-display text-3xl font-extrabold text-zinc-400">+</span>
      <div className={`flex flex-1 flex-col items-center gap-3 px-5 py-5 ring-2 ring-brand-500 ${CARD}`}>
        <GlendyMark size={36} mood="happy" />
        <div>
          <p className="font-display text-lg font-extrabold tracking-tight">{siteConfig.name}</p>
          <p className="text-sm text-zinc-600">{t('landing.heroPluginHint')}</p>
        </div>
      </div>
    </div>
  )
}

/** The proof line, with the founder's rounded follower counts written as the page's language writes them. */
function HeroProof() {
  const { t, locale } = useI18n()
  const compact = new Intl.NumberFormat(locale, { notation: 'compact' })
  const { tiktok, instagram, youtube } = founder.counts
  return t('landing.heroProof', { tiktok: compact.format(tiktok.followers), instagram: compact.format(instagram.followers), youtube: compact.format(youtube.followers) })
}

/** "Make beautiful carousels with [agent]": the agent's logo and name cycle in a pill of its brand color. Holds on the first under reduced motion. */
function AgentHeadline() {
  const { t, rich, lang } = useI18n()
  const agents = heroAgents
  const reduced = useReducedMotion()
  const [at, setAt] = useState(0)
  useEffect(() => {
    if (reduced) return
    const id = setInterval(() => setAt((i) => (i + 1) % agents.length), 2400)
    return () => clearInterval(id)
  }, [reduced, agents.length])
  // The slot takes the shown name's width, so the words around it close up; again when a font or breakpoint resizes the name.
  const names = useRef<(HTMLSpanElement | null)[]>([])
  const [width, setWidth] = useState<number>()
  useEffect(() => {
    const name = names.current[at]
    if (!name) return
    const observer = new ResizeObserver(() => setWidth(Math.ceil(name.getBoundingClientRect().width)))
    observer.observe(name)
    return () => observer.disconnect()
  }, [at])

  return (
    <h1 className="text-[2.5rem] leading-[calc(var(--leading-tight)*0.88)] font-semibold tracking-[calc(var(--tracking-tight)*1.4)] text-balance text-zinc-950 sm:text-6xl">
      <span className="sr-only">{t('landing.heroHeadlineLabel')}</span>
      <span aria-hidden>
        {rich('landing.heroHeadline', {
          // The agent's line stands apart from sm up, so the line above never reflows as the name changes.
          br: <br className="max-sm:hidden" />,
          // Every name sits in one grid cell; before it is measured the slot has the widest one's width.
          // The slot grows toward the line's end; a name keeps its logo on the left. w-max: Safari would shrink a name to a narrower slot, by its logo's width.
          // On a phone the slot's width decides where the line breaks, so it changes at once: eased, a long name would run off the screen until it wraps.
          agent: (
            <span dir={LOCALES[lang].dir} className="inline-grid grid-cols-[100%] sm:motion-safe:transition-[width] sm:motion-safe:duration-500" style={{ width }}>
              {agents.map((name, i) => {
                const id = name.toLowerCase()
                return (
                  <span
                    key={name}
                    dir="ltr"
                    ref={(el) => {
                      names.current[i] = el
                    }}
                    data-agent={id}
                    data-shown={i === at || undefined}
                    className={`inline-flex w-max items-center gap-[0.14em] justify-self-start rounded-[0.32em] py-[0.02em] pe-[0.22em] ps-[0.14em] whitespace-nowrap text-white transition duration-500 [grid-area:1/1] ${AGENT_BG[id] ?? 'bg-zinc-950'} ${i === at ? '' : 'translate-y-[0.3em] opacity-0 max-sm:transition-none'}`}
                  >
                    <img src={`/agents/${id}.svg`} alt="" className="size-[0.72em] shrink-0" />
                    {name}
                  </span>
                )
              })}
            </span>
          ),
        })}
      </span>
    </h1>
  )
}
