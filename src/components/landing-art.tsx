import { GlendyMark } from '#/components/glendy-mark'
import { FeedPost } from '#/components/landing-demo'
import { landingCopy } from '#/lib/site'
import type { ShowcaseCarousel } from '#/server/showcase/carousel'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** A muted looping clip that plays on its own, except under reduced motion, where it stays on its poster with controls. */
/** Without a `label` it is decorative and hidden from screen readers. */
export function LoopVideo({ src, poster, label, className = '' }: { src: string; poster: string; label?: string; className?: string }) {
  return (
    <video
      ref={(v) => {
        if (!v) return
        v.muted = true
        if (reducedMotion()) v.controls = true
        else v.play().catch(() => (v.controls = true))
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

function VideoCard() {
  return (
    <div className="relative aspect-[9/16] w-[7.25rem] overflow-hidden rounded-[1.6rem] bg-zinc-900 shadow-soft ring-4 ring-white sm:w-40 sm:rounded-[2rem] lg:w-48">
      <LoopVideo src="/landing/agents-video.mp4" poster="/landing/agents-video-poster.jpg" className="size-full object-cover" />
    </div>
  )
}

function Chip({ children }: { children: string }) {
  return <span className="rounded-full bg-white px-2.5 py-1 text-center text-[0.7rem] leading-tight font-medium text-zinc-700 shadow-soft sm:text-xs">{children}</span>
}

/** The hero picture: a real video goes past the mascot and comes out as the video plus the carousel glendy made from it, to swipe. */
export function SplitArt({ carousel }: { carousel: ShowcaseCarousel }) {
  const c = landingCopy.split
  return (
    <figure aria-label={c.label} className="relative mx-auto w-full max-w-lg lg:max-w-none">
      <div className="flex items-center justify-center gap-1.5 sm:gap-4">
        <div className="flex flex-col items-center gap-4">
          <VideoCard />
          <Chip>{c.video}</Chip>
        </div>
        <div aria-hidden className="flex flex-col items-center gap-1 pb-8">
          <GlendyMark size={52} mood="thinking" className="sm:size-16 lg:size-20" />
          <svg viewBox="0 0 64 24" className="w-11 text-brand-500 sm:w-14" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12h48" strokeDasharray="2 6" className="motion-safe:animate-flow" />
            <path d="M48 5l9 7-9 7" />
          </svg>
        </div>
        <div className="flex flex-col items-center gap-4">
          <FeedPost carousel={carousel} />
          <Chip>{c.carousel}</Chip>
        </div>
      </div>
    </figure>
  )
}
