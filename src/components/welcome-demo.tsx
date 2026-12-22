// The welcome story's demos: the app's own picker, draft editor and slide renderer, run on the showcase's real
// posts and carousel (src/server/showcase/), or on the snapshot of them (src/lib/landing-demo.ts), instead of a session. Each is laid out at the width the app uses and scaled to fit its panel.
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { BLOCK_COPY, Cover, day, duration, kindLabel, titleLine } from '#/components/carousel'
import { Conversation } from '#/components/carousel-editor/conversation'
import { LayerFeed, Slots, chipOf } from '#/components/carousel-editor/live-slots'
import { MiniButton, SourceContext, useSize, type EditorSource } from '#/components/carousel-editor/shared'
import { CarouselSlide } from '#/components/carousel-slide'
import { GlendyMark, useReducedMotion } from '#/components/glendy-mark'
import { PhonePreview, PostCard } from '#/components/post-card'
import { Button, Picker } from '#/components/ui'
import { siteConfig } from '#/lib/site'
import { blockReason } from '#/lib/carousel'
import { ASPECT_RATIO } from '#/lib/carousel-doc'
import { DEMO_POSTS, coverSrc, demoPhotoSrc, replayFrames } from '#/lib/landing-demo'
import type { ConvertiblePost } from '#/server/carousel/conversions'
import type { ShowcaseCarousel } from '#/server/showcase/carousel'
import type { ShowcasePost } from '#/server/showcase/posts'

/** Lays `children` out `width` px wide (`narrow` when the room is under `at`) and scales them down to the room there is. */
function Fit({ width, narrow = width, at = 0, children }: { width: number; narrow?: number; at?: number; children: (wide: boolean) => ReactNode }) {
  const [outer, { width: room }] = useSize<HTMLDivElement>()
  const [inner, { height }] = useSize<HTMLDivElement>()
  const wide = room >= at
  const design = wide ? width : narrow
  const scale = room ? Math.min(1, room / design) : 0
  return (
    <div ref={outer} className="w-full" style={{ height: height * scale }}>
      <div ref={inner} className="origin-top-left" style={{ width: design, transform: `scale(${scale})` }}>
        {children(wide)}
      </div>
    </div>
  )
}

/** A post in the picker demo: a showcase video, live or from the snapshot. */
export type PickerPost = ConvertiblePost

// Fewer live videos than fill the grid, and the snapshot's show instead.
const MIN_SHOWCASE = 6

/** The showcase account's videos as the picker lists them, or the snapshot's when there aren't enough. */
export function pickerPosts(showcase: ShowcasePost[]): PickerPost[] {
  if (showcase.length < MIN_SHOWCASE) return DEMO_POSTS
  return showcase.map(({ handle, ...p }) => ({
    ...p,
    accountId: 'showcase',
    accountName: handle,
    mediaType: 'video',
    surface: null,
    permalink: '',
    hasCover: true,
    blocked: blockReason('video', p.durationMs),
    conversionId: null,
  }))
}

export function PickerCover({ post, className }: { post: PickerPost; className: string }) {
  return <Cover post={post} src={coverSrc(post.id)} className={className} />
}

const DEMO_SOURCE: EditorSource = { conversionId: 'demo', videoUrl: null, durationMs: 0, transcript: [], sheets: [] }

/** Whether the element is on screen, so a demo only plays while someone can see it. */
function useOnScreen<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!ref.current) return
    const observer = new IntersectionObserver(([entry]) => setShown(entry.isIntersecting), { threshold: 0.3 })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return [ref, shown] as const
}

/**
 * Step 2: the draft editor writing the carousel, replayed from its saved conversation through the editor's own chat,
 * slots and layer feed. It plays while on screen and starts over at the end; under reduced motion it shows the
 * finished draft.
 */
/** `compact` is the hero's shorter editor, without the layer feed, with glendy perched on top saying what it is doing. */
export function BuildDemo({ label, carousel, compact = false }: { label: string; carousel: ShowcaseCarousel; compact?: boolean }) {
  const frames = useMemo(() => replayFrames(carousel.doc, carousel.messages), [carousel])
  // It starts, and starts over, with the outline's slots laid out and slide 1 being built, not at the request.
  const start = Math.max(0, frames.findIndex((f) => f.progress.building?.some((b) => b.index === 0)))
  const still = useReducedMotion()
  const [at, setAt] = useState(start)
  // Bumped each time it starts over, so the slots draw slide 1 afresh instead of keeping it drawn.
  const [round, setRound] = useState(0)
  const [ref, shown] = useOnScreen<HTMLDivElement>()
  const frame = still ? frames[frames.length - 1] : frames[at]
  useEffect(() => {
    if (still || !shown) return
    const next = setTimeout(() => {
      if (at + 1 < frames.length) return setAt(at + 1)
      setAt(start)
      setRound((r) => r + 1)
    }, frames[at].ms)
    return () => clearTimeout(next)
  }, [at, shown, still, frames, start])
  const videoLine = titleLine({ ...carousel.video, accountName: null, mediaType: 'video', surface: null })
  const chip = frame.done ? 'Draft ready' : chipOf(frame.progress, null)
  return (
    <div ref={ref} role="img" aria-label={label} className="relative w-full">
      {compact && (
        <div aria-hidden className="absolute -top-11 left-5 z-10 flex items-end gap-1">
          <GlendyMark size={64} mood={frame.done ? 'happy' : 'thinking'} />
          <span className="mb-7 rounded-full border-[1.5px] border-brand-500 bg-white px-3 py-1 text-xs font-semibold text-brand-700 shadow-soft">{chip}</span>
        </div>
      )}
      <Fit width={compact ? 720 : 980} narrow={600} at={420}>
        {(roomy) => {
          const wide = roomy && !compact
          return (
            <SourceContext value={DEMO_SOURCE}>
              <div aria-hidden className={`flex overflow-hidden rounded-3xl border border-zinc-200 bg-white text-left shadow-soft ${compact ? 'h-[560px]' : 'h-[780px]'}`}>
                <aside className={`shrink-0 overflow-y-auto border-r border-zinc-100 p-4 ${wide ? 'w-64' : 'w-52'}`}>
                  <Conversation messages={frame.messages} videoLine={videoLine} waiting={frame.done ? undefined : 'Thinking'} />
                </aside>
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex items-center gap-3 border-b border-zinc-100 px-4 py-3">
                    <p className="min-w-0 truncate text-sm font-semibold">{carousel.title}</p>
                    {!compact && <span className="ml-auto shrink-0 rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700">{chip}</span>}
                  </div>
                  <div className="min-h-0 flex-1 overflow-hidden bg-zinc-50 p-5">
                    {frame.progress.plan ? <Slots key={round} progress={frame.progress} photoSrc={demoPhotoSrc} /> : <p className="pt-24 text-center text-sm text-zinc-600">Watching your video and reading your style.</p>}
                  </div>
                </div>
                {wide && (
                  <aside className="w-52 shrink-0 border-l border-zinc-100 p-4">
                    <LayerFeed progress={frame.progress} />
                  </aside>
                )}
              </div>
            </SourceContext>
          )
        }}
      </Fit>
    </div>
  )
}

/** A slide of the demo carousel, drawn at whatever width its box has. */
export function DemoSlide({ doc, index, className = 'rounded-xl shadow-soft ring-1 ring-zinc-900/5' }: { doc: ShowcaseCarousel['doc']; index: number; className?: string }) {
  const [ref, { width }] = useSize<HTMLDivElement>()
  return (
    <div ref={ref} style={{ aspectRatio: ASPECT_RATIO[doc.aspect] }} className={`overflow-hidden ${className}`}>
      {width > 0 && <CarouselSlide slide={doc.slides[index]} aspect={doc.aspect} width={width} photoSrc={demoPhotoSrc} />}
    </div>
  )
}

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
