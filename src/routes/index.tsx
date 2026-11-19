import { Link, createFileRoute } from '@tanstack/react-router'
import { useState, type KeyboardEvent } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, GlendyLogo, buttonClass } from '#/components/ui'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/')({ component: Landing })

const { landing } = siteConfig
type ExampleId = (typeof landing.splitter.examples)[number]['id']

function Landing() {
  const [exampleIndex, setExampleIndex] = useState(0)
  const [slideIndex, setSlideIndex] = useState(0)

  const example = landing.splitter.examples[exampleIndex]
  const slides = example.slides
  const activeSlide = slides[slideIndex] ?? slides[0]

  function selectExample(index: number) {
    setExampleIndex(index)
    setSlideIndex(0)
  }

  function stepSlide(delta: number) {
    setSlideIndex((current) => (current + delta + slides.length) % slides.length)
  }

  function onDeckKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      stepSlide(1)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      stepSlide(-1)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip bg-white text-zinc-900">
      {/* Sticky pill navigation */}
      <div className="sticky top-0 z-30 px-3 pt-3 sm:px-6">
        <header className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between rounded-full border border-zinc-200/80 bg-white/85 px-4 shadow-xs backdrop-blur-md sm:px-5">
          <GlendyLogo />
          <nav aria-label="Primary" className="flex items-center gap-1 sm:gap-2">
            <a
              href="#how-it-works"
              className="hidden rounded-full px-3.5 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 md:inline-flex"
            >
              {landing.nav.howItWorks}
            </a>
            <a
              href="#why-it-works"
              className="hidden rounded-full px-3.5 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 md:inline-flex"
            >
              {landing.nav.whyCarousels}
            </a>
            <Link
              to="/login"
              className="inline-flex h-11 items-center rounded-full px-3.5 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-900 sm:h-9"
            >
              {landing.nav.login}
            </Link>
            <Link to="/signup" className={buttonClass('primary', 'sm')}>
              {landing.nav.signup}
            </Link>
          </nav>
        </header>
      </div>

      <main className="flex-1">
        {/* 1. HERO */}
        <section className="relative mx-auto max-w-6xl px-4 pt-10 pb-10 sm:px-6 sm:pt-16 sm:pb-14">
          {/* Soft ambient Cornflower aura */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-2 left-1/2 -z-10 h-72 w-[38rem] -translate-x-1/2 rounded-full bg-brand-100/55 blur-3xl"
          />

          <div className="mx-auto max-w-3xl text-center">
            <div className="mb-4 flex justify-center">
              <GlendyMark size={64} mood="idle" animated={false} className="-rotate-6" />
            </div>
            <div className="inline-flex items-center gap-2 rounded-full border border-brand-100 bg-brand-50 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-brand-700 sm:text-sm">
              <span aria-hidden="true" className="size-2 rounded-full bg-brand-600 motion-safe:animate-pulse" />
              {landing.hero.eyebrow}
            </div>

            <h1 className="mt-5 font-display text-[2.35rem] leading-[1.06] font-extrabold tracking-[-0.035em] text-balance text-zinc-950 sm:text-6xl lg:text-[4.25rem]">
              {landing.hero.headlineLead}{' '}
              <span className="relative inline-block whitespace-normal sm:whitespace-nowrap">
                <span className="relative z-10 text-brand-700">{landing.hero.headlineHighlight}</span>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 320 18"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute -bottom-1 left-0 h-3 w-full text-brand-500/45 sm:h-4"
                >
                  <path
                    d="M4 13C78 4 214 3 316 12"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="9"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
              .
            </h1>

            <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-pretty text-zinc-600 sm:text-xl">
              {landing.hero.subhead}
            </p>

            <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <Link to="/signup" className={buttonClass('primary', 'lg')}>
                {landing.hero.primaryCta}
                <span aria-hidden="true">→</span>
              </Link>
              <a href="#the-split" className={buttonClass('secondary', 'lg')}>
                {landing.hero.secondaryCta}
              </a>
            </div>

            <p className="mt-4 text-xs font-medium text-zinc-500 sm:text-sm">{landing.hero.trustNote}</p>
          </div>
        </section>

        {/* 2. INTERACTIVE 1 VIDEO -> VIDEO + CAROUSEL STAGE */}
        <section id="the-split" aria-labelledby="split-heading" className="scroll-mt-20 px-3 pb-20 sm:px-6 sm:pb-28">
          <div className="mx-auto max-w-6xl rounded-[2rem] border border-zinc-200/90 bg-zinc-50/90 p-4 shadow-soft sm:p-8 lg:p-10">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
              <div className="max-w-xl">
                <p className="text-xs font-semibold tracking-wider text-brand-700 uppercase">
                  {landing.splitter.eyebrow}
                </p>
                <h2
                  id="split-heading"
                  className="mt-1.5 font-display text-2xl font-bold tracking-tight text-balance text-zinc-950 sm:text-3xl"
                >
                  {landing.splitter.title}
                </h2>
                <p className="mt-2 text-sm text-pretty text-zinc-600 sm:text-base">{landing.splitter.subtitle}</p>
              </div>

              {/* Creator niche switcher */}
              <div
                role="group"
                aria-label="Sample creator video niche"
                className="inline-flex max-w-full flex-wrap gap-1 rounded-full border border-zinc-200 bg-white p-1.5 self-start"
              >
                {landing.splitter.examples.map((item, idx) => {
                  const selected = idx === exampleIndex
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => selectExample(idx)}
                      className={`min-h-10 rounded-full px-3.5 text-xs font-semibold transition sm:px-4 sm:text-sm ${
                        selected
                          ? 'bg-zinc-900 text-white shadow-xs'
                          : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                      }`}
                    >
                      {item.tab}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Split Stage: Source Video (Left) -> glendy Bridge (Center) -> Video + Interactive Carousel (Right) */}
            <div className="mt-7 grid grid-cols-1 items-center gap-6 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.25fr)] lg:gap-5">
              {/* LEFT: The 1 video you already filmed */}
              <div className={`min-w-0 ${CARD} p-4 sm:p-5`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-800">
                    <span aria-hidden="true" className="size-2 rounded-full bg-zinc-900" />
                    {landing.splitter.sourceBadge}
                  </span>
                  <span className="text-xs font-medium text-zinc-500">
                    {example.platform} · {example.duration}
                  </span>
                </div>

                {/* Vertical video phone mockup */}
                <div className="mt-4 overflow-hidden rounded-2xl bg-zinc-950 p-4 text-white">
                  <div className="flex items-center justify-between gap-2 text-xs text-zinc-300">
                    <span className="truncate font-semibold text-white">{example.handle}</span>
                    <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-medium">
                      Original video
                    </span>
                  </div>

                  {/* Bespoke vector scene per creator niche */}
                  <div className="relative mt-3 flex aspect-[16/11] w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-zinc-900">
                    <ExampleArtwork id={example.id} />
                    <div className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full bg-zinc-950/85 px-2.5 py-1 text-[11px] font-medium text-brand-100 backdrop-blur-xs">
                      <PlayIcon />
                      <span>Speaking on camera</span>
                    </div>
                  </div>

                  <p className="mt-3 text-sm font-semibold leading-snug text-white">{example.videoTitle}</p>
                  <p className="mt-2 rounded-xl bg-white/8 px-3 py-2 text-xs leading-relaxed text-zinc-300 italic">
                    {example.spokenQuote}
                  </p>

                  {/* Audio waveform strip */}
                  <div aria-hidden="true" className="mt-3 flex items-center gap-1">
                    {[35, 70, 50, 95, 60, 80, 40, 90, 65, 45, 85, 55, 75, 40, 60, 30].map((height, idx) => (
                      <span
                        key={idx}
                        style={{ height: `${Math.round(height * 0.2)}px` }}
                        className="flex-1 rounded-full bg-brand-500/80"
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* CENTER: glendy animated connector */}
              <div className="flex min-w-0 flex-col items-center justify-center py-1 text-center lg:px-2">
                <div className="hidden h-10 w-px bg-brand-500/35 lg:block" aria-hidden="true" />
                <div className="group relative flex flex-col items-center rounded-3xl border border-brand-100 bg-white px-5 py-4 shadow-soft">
                  <span className="absolute -top-2.5 rounded-full bg-brand-600 px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-white uppercase">
                    1 → 2
                  </span>
                  <GlendyMark
                    size={60}
                    mood={slideIndex > 0 ? 'happy' : 'idle'}
                    alt={`${siteConfig.name} turning one video into two posts`}
                  />
                  <p className="mt-1.5 text-xs font-bold text-zinc-900">{landing.splitter.bridgeLabel}</p>
                  <p className="mt-0.5 max-w-[9.5rem] text-[11px] leading-tight text-zinc-500">
                    {landing.splitter.bridgeHint}
                  </p>
                </div>
                <div className="mt-2 flex items-center gap-1 text-xs font-semibold text-brand-700 lg:mt-3">
                  <span aria-hidden="true" className="lg:hidden">
                    ↓ Splits into both ↓
                  </span>
                  <span aria-hidden="true" className="hidden lg:inline">
                    → Two posts out →
                  </span>
                </div>
              </div>

              {/* RIGHT: Output #1 (Original Video) + Output #2 (Interactive 5-slide Carousel) */}
              <div className="min-w-0 space-y-3.5">
                {/* Output #1 compact card: Video stays live */}
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200/90 bg-white px-4 py-3 shadow-2xs">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white">
                      <PlayIcon />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-zinc-900">{landing.splitter.outputVideoBadge}</p>
                      <p className="truncate text-xs text-zinc-500">
                        {example.videoTitle} · reaches video watchers
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                    Live
                  </span>
                </div>

                {/* Output #2 hero card: Interactive Swipeable Carousel */}
                <div
                  tabIndex={0}
                  onKeyDown={onDeckKeyDown}
                  aria-label={`Generated ${example.carouselFormat} preview, ${slides.length} slides. Use Left and Right arrow keys or the buttons to flip slides.`}
                  className={`${CARD} border-brand-100 p-4 ring-2 ring-brand-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 sm:p-5`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
                      <LayersIcon />
                      {landing.splitter.outputCarouselBadge}
                    </span>
                    <span className="text-xs font-semibold text-zinc-500">
                      {example.carouselFormat} · {slideIndex + 1}/{slides.length}
                    </span>
                  </div>

                  {/* Active slide card with physical stacked deck backing */}
                  <div className="relative mt-3.5 pr-1.5 pb-1.5 sm:pr-2.5 sm:pb-2">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-3 top-2.5 bottom-0 rounded-2xl border border-brand-100 bg-brand-50/60"
                    />
                    <div className="relative overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xs">
                      <div className="bg-brand-50/75 px-4 py-3 sm:px-5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-semibold text-zinc-900">{example.handle}</span>
                          <span className="shrink-0 rounded-full bg-white px-2.5 py-0.5 font-medium text-brand-700 shadow-2xs">
                            Frame @ {activeSlide.stamp}
                          </span>
                        </div>
                      </div>

                      <div className="flex min-h-[13.5rem] flex-col justify-between bg-white p-4 sm:min-h-[14rem] sm:p-6">
                        <div>
                          <span className="inline-block rounded-full bg-zinc-900 px-3 py-1 text-[11px] font-bold tracking-wide text-white uppercase">
                            {activeSlide.tag}
                          </span>
                          <h3 className="mt-3 font-display text-lg leading-snug font-bold tracking-tight text-zinc-950 sm:text-2xl">
                            {activeSlide.headline}
                          </h3>
                          <p className="mt-2 text-sm leading-relaxed text-zinc-600">{activeSlide.body}</p>
                        </div>

                        <div className="mt-5 flex items-center justify-between border-t border-zinc-100 pt-3 text-xs text-zinc-500">
                          <span className="font-medium text-zinc-700">
                            {slideIndex < slides.length - 1 ? 'Swipe for next point →' : 'Saved for later ✓'}
                          </span>
                          <div className="flex items-center gap-2.5 text-zinc-400" aria-hidden="true">
                            <BookmarkIcon />
                            <ShareIcon />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Tactile carousel controls */}
                  <div className="mt-4 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => stepSlide(-1)}
                      aria-label="Previous slide"
                      className={buttonClass('secondary', 'sm')}
                    >
                      ← Prev
                    </button>

                    <div className="flex items-center gap-0.5 sm:gap-1.5" role="group" aria-label="Choose slide">
                      {slides.map((slide, idx) => {
                        const active = idx === slideIndex
                        return (
                          <button
                            key={slide.tag}
                            type="button"
                            aria-label={`Slide ${idx + 1}: ${slide.tag}`}
                            aria-current={active ? 'true' : undefined}
                            onClick={() => setSlideIndex(idx)}
                            className="group flex size-6 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-8"
                          >
                            <span
                              className={`block h-2 rounded-full motion-safe:transition-all sm:h-2.5 ${
                                active ? 'w-5 bg-brand-600 sm:w-6' : 'w-2 bg-zinc-300 group-hover:bg-zinc-400 sm:w-2.5'
                              }`}
                            />
                          </button>
                        )
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => stepSlide(1)}
                      aria-label="Next slide"
                      className={buttonClass('primary', 'sm')}
                    >
                      Next →
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. HOW IT WORKS (3 STEPS) */}
        <section
          id="how-it-works"
          aria-labelledby="how-heading"
          className="scroll-mt-20 mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24"
        >
          <div className="max-w-2xl">
            <p className="text-xs font-semibold tracking-wider text-brand-700 uppercase">
              {landing.howItWorks.eyebrow}
            </p>
            <h2
              id="how-heading"
              className="mt-2 font-display text-3xl font-bold tracking-tight text-balance text-zinc-950 sm:text-4xl"
            >
              {landing.howItWorks.title}
            </h2>
            <p className="mt-3 text-base text-pretty text-zinc-600 sm:text-lg">{landing.howItWorks.subtitle}</p>
          </div>

          <ol className="mt-10 grid gap-6 md:grid-cols-3">
            {landing.howItWorks.steps.map((step, idx) => (
              <li key={step.number} className={`${CARD} flex flex-col justify-between p-6 sm:p-7`}>
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex size-10 items-center justify-center rounded-2xl bg-brand-50 font-display text-sm font-extrabold text-brand-700">
                      {step.number}
                    </span>
                    <span className="text-xs font-medium text-zinc-400">Step {idx + 1} of 3</span>
                  </div>
                  <h3 className="mt-5 font-display text-xl font-bold tracking-tight text-zinc-950">{step.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-zinc-600">{step.body}</p>
                </div>

                {/* Miniature step visual */}
                <div className="mt-6 rounded-2xl border border-zinc-100 bg-zinc-50 p-4">
                  <StepMiniature stepIndex={idx} />
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* 4. WHY IT WORKS — ASYMMETRIC BENTO GRID */}
        <section
          id="why-it-works"
          aria-labelledby="why-heading"
          className="scroll-mt-20 border-y border-zinc-200/80 bg-zinc-50/70 py-16 sm:py-24"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold tracking-wider text-brand-700 uppercase">
                {landing.whyItWorks.eyebrow}
              </p>
              <h2
                id="why-heading"
                className="mt-2 font-display text-3xl font-bold tracking-tight text-balance text-zinc-950 sm:text-4xl"
              >
                {landing.whyItWorks.title}
              </h2>
              <p className="mt-3 text-base text-pretty text-zinc-600 sm:text-lg">{landing.whyItWorks.subtitle}</p>
            </div>

            <div className="mt-10 grid gap-6 lg:grid-cols-12">
              {/* Bento 1: The Carousel Wave (7 cols) */}
              <article className={`${CARD} p-6 sm:p-8 lg:col-span-7`}>
                <span className="inline-block rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
                  {landing.whyItWorks.wave.badge}
                </span>
                <h3 className="mt-4 font-display text-2xl font-bold tracking-tight text-balance text-zinc-950">
                  {landing.whyItWorks.wave.title}
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-zinc-600 sm:text-base">
                  {landing.whyItWorks.wave.body}
                </p>

                {/* Qualitative engagement signal diagram */}
                <div className="mt-6 space-y-3 rounded-2xl border border-zinc-100 bg-zinc-50 p-4 sm:p-5">
                  <div>
                    <div className="flex items-center justify-between text-xs font-medium text-zinc-600">
                      <span>{landing.whyItWorks.wave.videoLabel}</span>
                      <span>{landing.whyItWorks.wave.videoNote}</span>
                    </div>
                    <div className="mt-2 h-3 w-2/5 rounded-full bg-zinc-300" aria-hidden="true" />
                  </div>
                  <div className="pt-1">
                    <div className="flex items-center justify-between text-xs font-semibold text-brand-700">
                      <span>{landing.whyItWorks.wave.carouselLabel}</span>
                      <span>{landing.whyItWorks.wave.carouselNote}</span>
                    </div>
                    <div className="mt-2 flex gap-1.5" aria-hidden="true">
                      <span className="h-3 flex-1 rounded-full bg-brand-600" />
                      <span className="h-3 flex-1 rounded-full bg-brand-600" />
                      <span className="h-3 flex-1 rounded-full bg-brand-500" />
                      <span className="h-3 flex-1 rounded-full bg-brand-500" />
                      <span className="h-3 flex-1 rounded-full bg-brand-500" />
                    </div>
                  </div>
                </div>
              </article>

              {/* Bento 2: 2-for-1 Math (5 cols) */}
              <article className={`${CARD} flex flex-col justify-between p-6 sm:p-8 lg:col-span-5`}>
                <div>
                  <span className="inline-block rounded-full bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-800">
                    {landing.whyItWorks.twoForOne.badge}
                  </span>
                  <h3 className="mt-4 font-display text-2xl font-bold tracking-tight text-balance text-zinc-950">
                    {landing.whyItWorks.twoForOne.title}
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-zinc-600 sm:text-base">
                    {landing.whyItWorks.twoForOne.body}
                  </p>
                </div>

                {/* Tactile 1 = 2 equation */}
                <div
                  aria-label="1 filming session equals 1 video plus 1 carousel"
                  className="mt-6 flex items-center justify-between gap-2 rounded-2xl bg-brand-50 p-4 text-center"
                >
                  <div className="flex-1 rounded-xl bg-white px-2.5 py-3 shadow-2xs">
                    <p className="font-display text-xl font-extrabold text-zinc-950">1×</p>
                    <p className="text-[11px] font-medium text-zinc-500">Filming take</p>
                  </div>
                  <span aria-hidden="true" className="font-display text-lg font-bold text-brand-700">
                    =
                  </span>
                  <div className="flex-1 rounded-xl bg-white px-2.5 py-3 shadow-2xs">
                    <p className="font-display text-xl font-extrabold text-zinc-950">Video</p>
                    <p className="text-[11px] font-medium text-zinc-500">Post #1</p>
                  </div>
                  <span aria-hidden="true" className="font-display text-lg font-bold text-brand-700">
                    +
                  </span>
                  <div className="flex-1 rounded-xl bg-brand-600 px-2.5 py-3 text-white shadow-xs">
                    <p className="font-display text-xl font-extrabold">Slides</p>
                    <p className="text-[11px] font-medium text-brand-100">Post #2</p>
                  </div>
                </div>
              </article>

              {/* Bento 3: Different Audience Pockets (7 cols) */}
              <article className={`${CARD} p-6 sm:p-8 lg:col-span-7`}>
                <span className="inline-block rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
                  {landing.whyItWorks.pockets.badge}
                </span>
                <h3 className="mt-4 font-display text-2xl font-bold tracking-tight text-balance text-zinc-950">
                  {landing.whyItWorks.pockets.title}
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-zinc-600 sm:text-base">
                  {landing.whyItWorks.pockets.body}
                </p>

                {/* Two Audience Pockets visual map */}
                <div className="mt-6 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex size-7 items-center justify-center rounded-full bg-zinc-900 text-white">
                        <PlayIcon />
                      </span>
                      <p className="text-sm font-bold text-zinc-900">{landing.whyItWorks.pockets.leftPocketTitle}</p>
                    </div>
                    <p className="mt-1.5 text-xs text-zinc-600">{landing.whyItWorks.pockets.leftPocketSub}</p>
                    <div aria-hidden="true" className="mt-3 flex flex-wrap gap-1.5">
                      {['For You binge', 'Audio on', 'Couch scroll'].map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-zinc-600 ring-1 ring-zinc-200"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-brand-100 bg-brand-50/70 p-4">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex size-7 items-center justify-center rounded-full bg-brand-600 text-white">
                        <LayersIcon />
                      </span>
                      <p className="text-sm font-bold text-zinc-950">{landing.whyItWorks.pockets.rightPocketTitle}</p>
                    </div>
                    <p className="mt-1.5 text-xs text-zinc-700">{landing.whyItWorks.pockets.rightPocketSub}</p>
                    <div aria-hidden="true" className="mt-3 flex flex-wrap gap-1.5">
                      {['Muted train ride', 'Step-by-step savers', 'Slide sharers'].map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-brand-700 ring-1 ring-brand-100"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </article>

              {/* Bento 4: Full Automation (5 cols) */}
              <article className={`${CARD} flex flex-col justify-between p-6 sm:p-8 lg:col-span-5`}>
                <div>
                  <span className="inline-block rounded-full bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-800">
                    {landing.whyItWorks.automated.badge}
                  </span>
                  <h3 className="mt-4 font-display text-2xl font-bold tracking-tight text-balance text-zinc-950">
                    {landing.whyItWorks.automated.title}
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-zinc-600 sm:text-base">
                    {landing.whyItWorks.automated.body}
                  </p>
                </div>

                <div className="mt-6 space-y-2">
                  <ul className="space-y-1.5 text-xs text-zinc-400">
                    {landing.whyItWorks.automated.manualTasks.map((task) => (
                      <li
                        key={task}
                        className="flex items-center gap-2 rounded-full bg-zinc-50 px-3.5 py-2 line-through decoration-zinc-400"
                      >
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-zinc-300" />
                        {task}
                      </li>
                    ))}
                  </ul>
                  <div className="flex items-center gap-2.5 rounded-full bg-brand-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs">
                    <span aria-hidden="true">✓</span>
                    {landing.whyItWorks.automated.donePill}
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* 5. SOCIAL PROOF PLACEHOLDERS (CLEARLY MARKED) */}
        <section aria-labelledby="proof-heading" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-xl">
              <span className="inline-flex items-center gap-2 rounded-full border border-dashed border-amber-400 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900">
                {landing.socialProof.badge}
              </span>
              <h2
                id="proof-heading"
                className="mt-3 font-display text-2xl font-bold tracking-tight text-zinc-950 sm:text-3xl"
              >
                {landing.socialProof.title}
              </h2>
            </div>
            <p className="max-w-md text-xs leading-relaxed text-zinc-500 sm:text-right sm:text-sm">
              {landing.socialProof.subtitle}
            </p>
          </div>

          <div className="mt-8 grid gap-5 md:grid-cols-3">
            {landing.socialProof.items.map((item) => (
              <figure
                key={item.id}
                className="flex flex-col justify-between rounded-3xl border-2 border-dashed border-zinc-200 bg-zinc-50/60 p-6"
              >
                <div>
                  <span className="inline-block rounded-full bg-zinc-200/80 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-700 uppercase">
                    {item.placeholderTag}
                  </span>
                  <blockquote className="mt-4 text-sm leading-relaxed text-zinc-600 italic">{item.quote}</blockquote>
                </div>
                <figcaption className="mt-6 flex items-center gap-3 border-t border-dashed border-zinc-200 pt-4">
                  <span
                    aria-hidden="true"
                    className="flex size-9 shrink-0 items-center justify-center rounded-full border border-dashed border-zinc-300 bg-white text-xs font-bold text-zinc-400"
                  >
                    @
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-zinc-800">{item.handle}</p>
                    <p className="text-xs leading-snug text-zinc-500">{item.niche}</p>
                  </div>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        {/* 6. FINAL CTA */}
        <section aria-labelledby="final-cta-heading" className="px-3 pb-16 sm:px-6 sm:pb-24">
          <div className="relative mx-auto max-w-5xl overflow-hidden rounded-[2rem] bg-zinc-950 px-6 py-12 text-center text-white shadow-soft sm:px-12 sm:py-16">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 left-1/2 h-64 w-[32rem] -translate-x-1/2 rounded-full bg-brand-500/25 blur-3xl"
            />
            <div className="relative mx-auto max-w-2xl">
              <GlendyMark size={76} mood="happy" animated={false} className="mx-auto" />
              <p className="mt-4 text-xs font-semibold tracking-wider text-brand-100 uppercase">
                {landing.finalCta.eyebrow}
              </p>
              <h2
                id="final-cta-heading"
                className="mt-2 font-display text-3xl font-extrabold tracking-tight text-balance text-white sm:text-5xl"
              >
                {landing.finalCta.title}
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-pretty text-zinc-300 sm:text-lg">
                {landing.finalCta.subtitle}
              </p>

              <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
                <Link to="/signup" className={buttonClass('inverse', 'lg')}>
                  {landing.finalCta.primaryCta}
                  <span aria-hidden="true">→</span>
                </Link>
                <Link
                  to="/login"
                  className="inline-flex h-12 items-center justify-center rounded-full border border-white/20 px-6 text-base font-medium text-white transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                >
                  {landing.finalCta.secondaryCta}
                </Link>
              </div>

              <p className="mt-5 text-xs text-zinc-400">{landing.finalCta.reassurance}</p>
            </div>
          </div>
        </section>
      </main>

      {/* Footer — preserves Privacy, Terms, and auth links for creators & app reviewers */}
      <footer className="border-t border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-zinc-500 sm:px-6">
          <div className="flex items-center gap-4">
            <GlendyLogo />
            <span>
              © {new Date().getFullYear()} {siteConfig.name}
            </span>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-5">
            <Link to="/privacy" className="hover:text-zinc-900">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-zinc-900">
              Terms
            </Link>
            <Link to="/login" className="hover:text-zinc-900">
              {landing.nav.login}
            </Link>
            <Link to="/signup" className="font-medium text-brand-600 hover:text-brand-700">
              {landing.nav.signup}
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  )
}

function StepMiniature({ stepIndex }: { stepIndex: number }) {
  if (stepIndex === 0) {
    return (
      <div className="space-y-2 text-xs">
        <div className="flex items-center justify-between rounded-full bg-white px-3 py-2 shadow-2xs ring-1 ring-zinc-200/80">
          <span className="font-semibold text-zinc-900">TikTok · @maya.makes</span>
          <span className="font-semibold text-emerald-700">✓ Connected</span>
        </div>
        <div className="flex items-center justify-between rounded-full bg-white px-3 py-2 shadow-2xs ring-1 ring-zinc-200/80">
          <span className="font-semibold text-zinc-900">Instagram · @maya.makes</span>
          <span className="font-semibold text-emerald-700">✓ Synced</span>
        </div>
      </div>
    )
  }

  if (stepIndex === 1) {
    return (
      <div className="flex items-center gap-3">
        <GlendyMark size={40} mood="thinking" animated={false} />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-brand-700">
            <span>Matching spoken lines to frames</span>
            <span>5 slides</span>
          </div>
          <div className="grid grid-cols-5 gap-1" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((n) => (
              <span
                key={n}
                className={`h-6 rounded-md ${n < 4 ? 'bg-brand-500/85' : 'bg-brand-100'}`}
              />
            ))}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex -space-x-2" aria-hidden="true">
        {['01', '02', '03', '04'].map((label) => (
          <span
            key={label}
            className="inline-flex size-8 items-center justify-center rounded-lg border border-brand-100 bg-white font-display text-[11px] font-bold text-brand-700 shadow-2xs"
          >
            {label}
          </span>
        ))}
      </div>
      <span className="rounded-full bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">
        Ready to publish
      </span>
    </div>
  )
}

function ExampleArtwork({ id }: { id: ExampleId }) {
  if (id === 'studio') {
    return (
      <svg aria-hidden="true" viewBox="0 0 240 165" className="size-full">
        <circle cx="185" cy="42" r="46" className="fill-brand-500/25" />
        <rect x="28" y="112" width="184" height="10" rx="5" className="fill-zinc-700" />
        <rect x="54" y="54" width="64" height="44" rx="8" className="fill-brand-500/35 stroke-brand-500" strokeWidth="2" />
        <circle cx="148" cy="66" r="16" className="fill-brand-500" />
        <path d="M124 112c2-16 14-25 24-25s22 9 24 25" className="fill-brand-100" />
        <line x1="186" y1="26" x2="168" y2="44" className="stroke-brand-100" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="196" y1="44" x2="176" y2="52" className="stroke-brand-100" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    )
  }

  if (id === 'recipe') {
    return (
      <svg aria-hidden="true" viewBox="0 0 240 165" className="size-full">
        <circle cx="120" cy="84" r="52" className="fill-zinc-800 stroke-zinc-600" strokeWidth="4" />
        <line x1="168" y1="112" x2="214" y2="136" className="stroke-zinc-600" strokeWidth="8" strokeLinecap="round" />
        <circle cx="104" cy="78" r="18" className="fill-white" />
        <circle cx="104" cy="78" r="8" className="fill-brand-500" />
        <circle cx="138" cy="92" r="17" className="fill-white" />
        <circle cx="138" cy="92" r="7.5" className="fill-brand-500" />
      </svg>
    )
  }

  return (
    <svg aria-hidden="true" viewBox="0 0 240 165" className="size-full">
      <rect x="38" y="28" width="164" height="108" rx="12" className="fill-zinc-800 stroke-zinc-700" strokeWidth="2" />
      <circle cx="52" cy="40" r="3" className="fill-zinc-500" />
      <circle cx="62" cy="40" r="3" className="fill-zinc-500" />
      <rect x="54" y="56" width="76" height="10" rx="5" className="fill-brand-500" />
      <rect x="54" y="74" width="124" height="8" rx="4" className="fill-zinc-600" />
      <rect x="54" y="90" width="102" height="8" rx="4" className="fill-zinc-600" />
      <path d="M148 116l14-18 14 10 14-22" fill="none" className="stroke-brand-100" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

function PlayIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 fill-current">
      <path d="M5 3.5v9l7-4.5z" />
    </svg>
  )
}

function LayersIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 fill-none stroke-current" strokeWidth="1.6">
      <rect x="3" y="4" width="8" height="9" rx="1.8" />
      <path d="M6 2.5h6A1.5 1.5 0 0 1 13.5 4v7.5" strokeLinecap="round" />
    </svg>
  )
}

function BookmarkIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 fill-none stroke-current" strokeWidth="1.5">
      <path d="M4 2.75h8v10.5L8 10.5l-4 2.75z" strokeLinejoin="round" />
    </svg>
  )
}

function ShareIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 fill-none stroke-current" strokeWidth="1.5">
      <path d="M13.5 2.5 7 9m6.5-6.5-4 11-2.5-4.5-4.5-2.5z" strokeLinejoin="round" />
    </svg>
  )
}
