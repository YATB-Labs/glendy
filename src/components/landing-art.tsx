import type { CSSProperties } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { landingCopy } from '#/lib/site'

const SLIDE = 'aspect-[4/5] rounded-2xl border border-zinc-100 bg-white p-3 shadow-soft'

function Lines({ widths }: { widths: string[] }) {
  return (
    <div className="space-y-1.5">
      {widths.map((w, i) => (
        <div key={i} className={`h-1.5 rounded-full bg-zinc-200 ${w}`} />
      ))}
    </div>
  )
}

function VideoCard() {
  return (
    <div className="relative aspect-[9/16] w-[7.25rem] overflow-hidden rounded-[1.6rem] lg:w-48 bg-linear-to-b from-zinc-700 to-zinc-950 shadow-soft ring-4 ring-white sm:w-40 sm:rounded-[2rem]">
      <div className="absolute inset-0 bg-radial-[at_30%_25%] from-brand-500/70 to-transparent to-70%" />
      <div className="absolute inset-0 grid place-items-center">
        <span className="grid size-11 place-items-center rounded-full bg-white/90 sm:size-14">
          <svg viewBox="0 0 24 24" className="ml-0.5 size-5 fill-zinc-900 sm:size-6">
            <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.6-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
          </svg>
        </span>
      </div>
      <div className="absolute right-2 bottom-12 space-y-2 sm:bottom-16">
        {[0, 1, 2].map((i) => (
          <span key={i} className="block size-4 rounded-full bg-white/75 sm:size-5" />
        ))}
      </div>
      <div className="absolute inset-x-3 bottom-4 space-y-1.5 sm:bottom-5">
        <div className="h-1.5 w-3/4 rounded-full bg-white/80" />
        <div className="h-1.5 w-1/2 rounded-full bg-white/50" />
        <div className="mt-3 h-1 rounded-full bg-white/25">
          <div className="h-full w-2/5 rounded-full bg-brand-500" />
        </div>
      </div>
    </div>
  )
}

function CarouselStack() {
  const deal = (ms: number): CSSProperties => ({ animationDelay: `${ms}ms` })
  return (
    <div className="w-[8.25rem] sm:w-44 lg:w-52">
      <div className="relative">
        <div style={deal(450)} className={`${SLIDE} absolute inset-0 translate-x-5 rotate-[9deg] motion-safe:animate-deal`} />
        <div style={deal(300)} className={`${SLIDE} absolute inset-0 translate-x-2.5 rotate-[4deg] motion-safe:animate-deal`} />
        <div style={deal(150)} className={`${SLIDE} relative flex flex-col motion-safe:animate-deal`}>
          <div className="flex items-center justify-between">
            <span className="h-1.5 w-7 rounded-full bg-brand-500" />
            <span className="rounded-full bg-zinc-900 px-1.5 text-[0.55rem] leading-4 font-semibold text-white">1/5</span>
          </div>
          <p className="mt-2 font-display text-[0.8rem] leading-tight font-extrabold text-zinc-900 sm:text-base">
            {landingCopy.split.slideTitle}
          </p>
          <div className="mt-auto">
            <Lines widths={['w-full', 'w-4/5']} />
            <div className="mt-2 h-6 rounded-lg bg-brand-100 sm:h-9" />
          </div>
        </div>
      </div>
      <div className="mt-3 flex justify-center gap-1">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className={`size-1.5 rounded-full ${i === 0 ? 'bg-brand-500' : 'bg-zinc-300'}`} />
        ))}
      </div>
    </div>
  )
}

function Chip({ children }: { children: string }) {
  return <span className="rounded-full bg-white px-2.5 py-1 text-center text-[0.7rem] leading-tight font-medium text-zinc-700 shadow-soft sm:text-xs">{children}</span>
}

/** The hero picture: one video goes past the mascot and comes out as the video plus a carousel. */
export function SplitArt() {
  const c = landingCopy.split
  return (
    <div role="img" aria-label={c.label} className="relative mx-auto w-full max-w-lg select-none lg:max-w-none">
      <div className="flex items-start justify-center gap-1.5 sm:gap-4">
        <div className="flex flex-col items-center gap-4">
          <VideoCard />
          <Chip>{c.video}</Chip>
        </div>
        <div className="flex flex-col items-center gap-1 pt-16 sm:pt-24 lg:pt-32">
          <GlendyMark size={52} mood="thinking" className="sm:size-16 lg:size-20" />
          <svg viewBox="0 0 64 24" className="w-11 text-brand-500 sm:w-14" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12h48" strokeDasharray="2 6" className="motion-safe:animate-flow" />
            <path d="M48 5l9 7-9 7" />
          </svg>
        </div>
        <div className="flex flex-col items-center gap-4 pt-6 sm:pt-10 lg:pt-14">
          <CarouselStack />
          <Chip>{c.carousel}</Chip>
        </div>
      </div>
    </div>
  )
}

// Sunflower-spaced dots inside a circle, so each crowd looks like a crowd without random numbers.
function crowd(cx: number, cy: number, r: number, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const d = r * Math.sqrt((i + 0.5) / count)
    const a = i * 2.39996
    return [cx + d * Math.cos(a), cy + d * Math.sin(a)] as const
  })
}
const WATCHERS = { cx: 112, cy: 92, r: 80 }
const SWIPERS = { cx: 208, cy: 92, r: 80 }
const inside = ([x, y]: readonly [number, number], c: typeof WATCHERS) => Math.hypot(x - c.cx, y - c.cy) < c.r - 6
const watcherDots = crowd(WATCHERS.cx, WATCHERS.cy, WATCHERS.r - 12, 46).filter((p) => !inside(p, SWIPERS))
const swiperDots = crowd(SWIPERS.cx, SWIPERS.cy, SWIPERS.r - 12, 46).filter((p) => !inside(p, WATCHERS))

/** Two crowds that barely overlap: who sees the video and who sees the carousel. */
export function PocketsArt() {
  const c = landingCopy.why.pockets
  return (
    <svg viewBox="0 0 320 200" aria-hidden className="w-full">
      <circle {...WATCHERS} className="fill-brand-50 stroke-brand-500" strokeWidth={2} />
      <circle {...SWIPERS} className="fill-zinc-900/[0.03] stroke-zinc-900" strokeWidth={2} strokeDasharray="5 5" />
      {watcherDots.map(([x, y], i) => (
        <circle key={`w${i}`} cx={x} cy={y} r={3.2} className="fill-brand-500" />
      ))}
      {swiperDots.map(([x, y], i) => (
        <rect key={`s${i}`} x={x - 3} y={y - 3.6} width={6} height={7.2} rx={1.6} className="fill-zinc-900" />
      ))}
      <text x={WATCHERS.cx - 18} y={194} textAnchor="middle" className="fill-brand-700 text-[13px] font-semibold">
        {c.watchers}
      </text>
      <text x={SWIPERS.cx + 18} y={194} textAnchor="middle" className="fill-zinc-900 text-[13px] font-semibold">
        {c.swipers}
      </text>
    </svg>
  )
}

/** A row of slides running off the edge, as if mid-swipe. */
export function SwipeStrip() {
  return (
    <div aria-hidden className="flex gap-2 overflow-hidden mask-r-from-55%">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className={`w-20 shrink-0 ${SLIDE} p-2.5`}>
          <span className={`block h-1.5 w-6 rounded-full ${i === 0 ? 'bg-brand-500' : 'bg-zinc-300'}`} />
          <div className="mt-3">
            <Lines widths={['w-full', 'w-2/3']} />
          </div>
        </div>
      ))}
    </div>
  )
}

/** A switch that's already on: the carousel happens without the creator doing anything. */
export function AutopilotToggle() {
  return (
    <span aria-hidden className="inline-flex items-center gap-3 rounded-full border border-zinc-100 bg-white py-2 pr-5 pl-2 shadow-soft">
      <span className="flex h-7 w-12 items-center justify-end rounded-full bg-brand-600 p-1">
        <span className="size-5 rounded-full bg-white shadow-sm" />
      </span>
      <span className="text-sm font-semibold whitespace-nowrap text-zinc-800">{landingCopy.why.autopilot.toggle}</span>
    </span>
  )
}
