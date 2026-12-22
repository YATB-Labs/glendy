import type { ReactNode } from 'react'
import { BuildDemo, FeedPost } from '#/components/landing-demo'
import { DEMO_VIDEO } from '#/lib/landing-demo'
import { founderPhoto, landingCopy } from '#/lib/site'
import type { ShowcaseCarousel } from '#/server/showcase/carousel'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * A muted looping clip that plays on its own, except under reduced motion, where it stays on its poster with controls.
 * Without a `label` it is decorative and hidden from screen readers. `bare` never shows controls, for a clip nobody can reach.
 */
export function LoopVideo({ src, poster, label, bare = false, className = '' }: { src: string; poster: string; label?: string; bare?: boolean; className?: string }) {
  return (
    <video
      ref={(v) => {
        if (!v) return
        v.muted = true
        if (reducedMotion()) v.controls = !bare
        else v.play().catch(() => (v.controls = !bare))
      }}
      src={src}
      poster={poster}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      muted
      loop
      playsInline
      preload="metadata"
      className={className}
    />
  )
}

/** A phone, its screen holding `children`. */
function Phone({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className="relative h-[32.5rem] w-60 shrink-0 rounded-[2.4rem] bg-zinc-950 p-2 shadow-soft ring-1 ring-zinc-800">
      <span aria-hidden className="absolute top-3.5 left-1/2 z-10 h-[1.15rem] w-16 -translate-x-1/2 rounded-full bg-zinc-950" />
      <div className={`relative size-full overflow-hidden rounded-[1.9rem] ${className}`}>{children}</div>
    </div>
  )
}

const RAIL_ICON = 'size-6 fill-none stroke-white stroke-[1.8] [stroke-linecap:round] [stroke-linejoin:round]'

/** The showcase video playing in a phone, the way it shows in a For You feed. */
function VideoPhone({ carousel }: { carousel: ShowcaseCarousel }) {
  return (
    <Phone className="bg-black">
      <LoopVideo {...DEMO_VIDEO} className="size-full object-cover" />
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(180deg,rgb(0_0_0/0.35),transparent_18%,transparent_62%,rgb(0_0_0/0.6))]" />
      <div aria-hidden className="absolute inset-x-0 top-9 flex justify-center gap-3.5 text-xs font-semibold text-white/70">
        <span>Following</span>
        <span className="border-b-2 border-white pb-0.5 text-white">For You</span>
      </div>
      <div aria-hidden className="absolute right-2.5 bottom-24 flex flex-col items-center gap-4">
        <img src={founderPhoto} alt="" className="size-8 rounded-full border-[1.5px] border-white object-cover" />
        <svg viewBox="0 0 24 24" className={RAIL_ICON}><path d="M12 20.5s-7.5-4.6-9.6-9.2C1 8 3 4.5 6.4 4.5c2.1 0 3.6 1.2 4.6 2.8 1-1.6 2.5-2.8 4.6-2.8C19 4.5 21 8 19.6 11.3c-2.1 4.6-7.6 9.2-7.6 9.2z" /></svg>
        <svg viewBox="0 0 24 24" className={RAIL_ICON}><path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z" /></svg>
        <svg viewBox="0 0 24 24" className={RAIL_ICON}><path d="M14 5l7 7-7 7M21 12H9a6 6 0 0 0-6 6" /></svg>
      </div>
      <p aria-hidden className="absolute right-14 bottom-5 left-3 text-xs leading-snug text-white">
        <span className="block font-semibold">@{carousel.video.handle}</span>
        <span className="line-clamp-2">{carousel.title}</span>
      </p>
    </Phone>
  )
}

/** The finished carousel, posted, in a second phone. */
function PostPhone({ carousel }: { carousel: ShowcaseCarousel }) {
  return (
    <Phone className="bg-white">
      <div className="h-9" />
      <p aria-hidden className="flex h-7 items-center justify-between border-b border-zinc-100 px-3 text-sm font-bold">
        <span>‹</span>Posts<span className="w-2" />
      </p>
      <FeedPost carousel={carousel} bare />
    </Phone>
  )
}

function Label({ title, note }: { title: string; note: string }) {
  return (
    <span className="flex flex-col items-center gap-0.5 text-center">
      <span className="text-sm font-semibold text-zinc-900">{title}</span>
      <span className="text-xs text-zinc-500">{note}</span>
    </span>
  )
}

function Arrow() {
  return (
    <svg aria-hidden viewBox="0 0 40 16" className="w-8 shrink-0 rotate-90 fill-none stroke-zinc-400 stroke-[1.6] [stroke-linecap:round] [stroke-linejoin:round] lg:w-10 lg:rotate-0">
      <path d="M2 8h34M30 3l6 5-6 5" />
    </svg>
  )
}

/**
 * The hero picture, all three steps playing at once: the showcase post's video in a phone, glendy building the
 * carousel from it inside its turning blue glow ring (the build demo, looping), and the finished carousel posted in a
 * second phone, to swipe. The phones stay in ink and white so blue stays glendy's. Left to right from 1024px, stacked below.
 */
export function HeroArt({ carousel }: { carousel: ShowcaseCarousel }) {
  const c = landingCopy.heroArt
  return (
    <figure aria-label={c.label} className="mx-auto grid w-full max-w-7xl grid-cols-[minmax(0,1fr)] items-center justify-items-center gap-5 lg:grid-cols-[auto_auto_minmax(0,1fr)_auto_auto] lg:gap-6">
      <div className="flex flex-col items-center gap-3">
        <VideoPhone carousel={carousel} />
        <figcaption>
          <Label title={c.video} note={c.videoNote} />
        </figcaption>
      </div>
      <Arrow />
      <div className="flex w-full max-w-xl flex-col items-center gap-4 pt-12 lg:max-w-none">
        <div className="glow-ring w-full rounded-[1.7rem] p-[3px] motion-safe:animate-ring-spin">
          <BuildDemo label={c.buildDemo} carousel={carousel} compact />
        </div>
        <span className="text-sm font-semibold text-brand-700">{c.build}</span>
      </div>
      <Arrow />
      <div className="flex flex-col items-center gap-3">
        <PostPhone carousel={carousel} />
        <Label title={c.carousel} note={c.carouselNote} />
      </div>
    </figure>
  )
}
