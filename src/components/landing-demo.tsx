// The landing page's live demos: the app's own picker, draft editor and slide renderer, run on the showcase's real
// posts and carousel (src/server/showcase/), or on made-up ones (src/lib/landing-demo.ts), instead of a session. Each is laid out at the width the app uses and scaled to fit its panel.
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
import { DEMO_POSTS, replayFrames } from '#/lib/landing-demo'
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

type DemoPost = (typeof DEMO_POSTS)[number]
/** A post in the picker demo: a real showcase video, or a made-up one with the cover it draws. */
export type PickerPost = ConvertiblePost & { look?: DemoPost['look'] }

const STAND = { left: 'left-[8%]', center: 'left-1/2 -translate-x-1/2', right: 'right-[8%]' }

/** A made-up video cover: a gradient, the creator as a soft silhouette, and the video's words over it. */
function DemoCover({ post, className }: { post: PickerPost & { look: DemoPost['look'] }; className: string }) {
  return (
    <div className={`@container relative aspect-[9/16] shrink-0 overflow-hidden bg-linear-to-br ${post.look.gradient} ${className}`}>
      <span aria-hidden className={`absolute bottom-0 flex w-[58%] flex-col items-center ${STAND[post.look.at]}`}>
        <span className="aspect-square w-[46%] rounded-full bg-white/50" />
        <span className="-mt-[4%] aspect-[5/3] w-full rounded-t-full bg-white/40" />
      </span>
      <span className="absolute inset-x-[8%] top-[24%] text-center text-[13cqw] leading-tight font-extrabold text-white [text-shadow:0_1px_6px_rgb(0_0_0/0.35)]">
        {post.look.words}
      </span>
    </div>
  )
}

/** Scrolls the page to the panel after the one `event` happened in, in a stack of full-height panels. */
function toNextPanel(event: MouseEvent, smooth: boolean) {
  const panel = event.currentTarget.closest('li')
  const list = panel?.parentElement
  if (!panel || !list) return
  const index = [...list.children].indexOf(panel)
  window.scrollTo({ top: list.getBoundingClientRect().top + window.scrollY + (index + 1) * panel.offsetHeight, behavior: smooth ? 'smooth' : 'auto' })
}

// Fewer real videos than fill the grid, and the made-up ones show instead.
const MIN_SHOWCASE = 6

/** The showcase account's videos as the picker lists them, or the made-up ones when there aren't enough. */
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
  return post.look ? <DemoCover post={{ ...post, look: post.look }} className={className} /> : <Cover post={post} src={`/api/showcase/${post.id}/cover`} className={className} />
}

/**
 * Step 1: the video picker, with posts to pick from, the phone preview, a style, and Convert. The posts are the
 * showcase account's latest videos (src/server/showcase/posts.ts), or made-up ones without enough of them.
 */
export function PickerDemo({ label, showcase, carousel }: { label: string; showcase: ShowcasePost[]; carousel: ShowcaseCarousel }) {
  const posts = pickerPosts(showcase)
  // It starts on the video the carousel below was made from, when that one is listed.
  const [picked, setPicked] = useState((posts.find((p) => p.id === carousel.postId) ?? posts.find((p) => !p.blocked) ?? posts[0]).id)
  const styles = [{ value: 'style', label: carousel.styleTitle ?? 'Your style', detail: 'One of your Carousel Styles' }]
  const [style, setStyle] = useState(styles[0].value)
  const still = useReducedMotion()
  const post = posts.find((p) => p.id === picked) ?? posts[0]
  const meta = [kindLabel(post), post.postedAt && day.format(post.postedAt), duration(post.durationMs)].filter(Boolean).join(' · ')
  return (
    <section aria-label={label} className="w-full">
      <Fit width={820} narrow={560} at={420}>
        {(wide) => (
          <div className="grid grid-cols-[minmax(0,1fr)_13rem] gap-6 rounded-3xl border border-zinc-200 bg-white p-5 text-left shadow-soft">
            <ul className={`grid gap-x-3 gap-y-4 ${wide ? 'grid-cols-4' : 'grid-cols-3'}`}>
              {posts.slice(0, wide ? 8 : 6).map((p) => (
                <li key={p.id}>
                  <PostCard post={p} selected={p.id === picked} onSelect={() => setPicked(p.id)} cover={(c) => <PickerCover post={p} className={c} />} />
                </li>
              ))}
            </ul>
            <div className="space-y-3">
              <PhonePreview post={post} meta={meta} className="max-w-[11rem]" cover={(c) => <PickerCover post={post} className={c} />} />
              <Picker label="Style" value={style} options={styles} onChange={setStyle} />
              {post.blocked && <p className="text-sm text-zinc-600">{BLOCK_COPY[post.blocked]}</p>}
              <Button type="button" disabled={post.blocked !== null} onClick={(e) => toNextPanel(e, !still)}>
                Convert to carousel
              </Button>
            </div>
          </div>
        )}
      </Fit>
    </section>
  )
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
                    {frame.progress.plan ? <Slots key={round} progress={frame.progress} /> : <p className="pt-24 text-center text-sm text-zinc-600">Watching your video and reading your style.</p>}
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
function DemoSlide({ doc, index, className = 'rounded-xl shadow-soft ring-1 ring-zinc-900/5' }: { doc: ShowcaseCarousel['doc']; index: number; className?: string }) {
  const [ref, { width }] = useSize<HTMLDivElement>()
  return (
    <div ref={ref} style={{ aspectRatio: ASPECT_RATIO[doc.aspect] }} className={`overflow-hidden ${className}`}>
      {width > 0 && <CarouselSlide slide={doc.slides[index]} aspect={doc.aspect} width={width} photoSrc={() => ''} />}
    </div>
  )
}

function Chevron({ flip }: { flip?: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={`size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${flip ? 'rotate-180' : ''}`}>
      <path d="m6 3 5 5-5 5" />
    </svg>
  )
}

/** A row of snapping slides that swipes, scrolls and arrow-keys natively, with the slide in view and a way to go to one. */
function useTrack(count: number) {
  const track = useRef<HTMLDivElement>(null)
  const still = useReducedMotion()
  const [index, setIndex] = useState(0)
  const slideAt = (i: number) => track.current?.children[i] as HTMLElement | undefined
  function go(to: number) {
    const el = track.current
    const target = slideAt(Math.max(0, Math.min(count - 1, to)))
    if (el && target) el.scrollTo({ left: target.offsetLeft - el.offsetLeft, behavior: still ? 'auto' : 'smooth' })
  }
  function onScroll() {
    const el = track.current
    const first = slideAt(0)
    const second = slideAt(1)
    if (el && first && second) setIndex(Math.round(el.scrollLeft / (second.offsetLeft - first.offsetLeft)))
  }
  return { track, index, go, onScroll }
}

const ICON = 'size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]'
const HEART = 'M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 4.5 6.7 4.5c2.1 0 3.6 1.1 4.3 2.4C11.7 5.6 13.2 4.5 15.3 4.5c3.7 0 5.8 3.8 4.3 7.2C19.5 16.4 12 21 12 21z'
const ARROW = 'absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-zinc-900 shadow-soft transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-brand-500 max-sm:hidden'

/**
 * The hero's second post: the showcase carousel as a post in a feed, to swipe, scroll or arrow through, with a counter,
 * dots, and a like that a double-tap on a slide also gives.
 */
/** `bare` drops the card around it, for a post shown inside a phone. */
export function FeedPost({ carousel, bare = false }: { carousel: ShowcaseCarousel; bare?: boolean }) {
  const { doc, video } = carousel
  const count = doc.slides.length
  const { track, index, go, onScroll } = useTrack(count)
  const [liked, setLiked] = useState(false)
  // Bumped on each double-tap, so the heart's pop plays again.
  const [pops, setPops] = useState(0)
  return (
    <article className={`overflow-hidden bg-white text-left ${bare ? 'w-full' : 'w-72 rounded-3xl shadow-soft ring-1 ring-zinc-900/5 lg:w-60 xl:w-64'}`}>
      <header className="flex items-center gap-2 px-2.5 py-2 sm:px-3 sm:py-2.5">
        {video.hasCover ? (
          <img src={`/api/showcase/${carousel.postId}/cover`} alt="" className="size-7 shrink-0 rounded-full object-cover object-top ring-2 ring-brand-500 ring-offset-2 sm:size-8" />
        ) : (
          <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-100 text-xs font-bold text-brand-700 sm:size-8">
            {video.handle.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="min-w-0 leading-tight">
          <p className="truncate text-xs font-semibold text-zinc-900 sm:text-sm">{video.handle}</p>
          <p className="truncate text-[11px] text-zinc-500 sm:text-xs">Carousel made with {siteConfig.name}</p>
        </div>
      </header>
      <div className="relative">
        <div
          ref={track}
          onScroll={onScroll}
          onDoubleClick={() => {
            setLiked(true)
            setPops((n) => n + 1)
          }}
          tabIndex={0}
          aria-label={`${carousel.title}, a carousel of ${count} slides`}
          className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500"
        >
          {doc.slides.map((s, i) => (
            <div key={s.id} role="img" aria-label={`Slide ${i + 1} of ${count}`} className="w-full shrink-0 snap-start select-none">
              <DemoSlide doc={doc} index={i} className="" />
            </div>
          ))}
        </div>
        <span aria-hidden className="absolute top-2 right-2 rounded-full bg-zinc-900/70 px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">
          {index + 1}/{count}
        </span>
        {index > 0 && (
          <button type="button" aria-label="Previous slide" onClick={() => go(index - 1)} className={`${ARROW} left-2`}>
            <Chevron flip />
          </button>
        )}
        {index < count - 1 && (
          <button type="button" aria-label="Next slide" onClick={() => go(index + 1)} className={`${ARROW} right-2`}>
            <Chevron />
          </button>
        )}
        {pops > 0 && (
          <svg key={pops} aria-hidden viewBox="0 0 24 24" onAnimationEnd={() => setPops(0)} className="pointer-events-none absolute inset-0 m-auto size-16 fill-brand-500 stroke-white stroke-1 opacity-0 drop-shadow-lg motion-safe:animate-heart-pop">
            <path d={HEART} />
          </svg>
        )}
      </div>
      <div className="flex items-center px-0.5 text-zinc-900">
        <button
          type="button"
          aria-label="Like"
          aria-pressed={liked}
          onClick={() => setLiked(!liked)}
          className="grid size-11 place-items-center rounded-full transition-colors hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:text-brand-600"
        >
          <svg aria-hidden viewBox="0 0 24 24" className={`${ICON} ${liked ? 'fill-current' : ''}`}>
            <path d={HEART} />
          </svg>
        </button>
        <svg aria-hidden viewBox="0 0 24 24" className={`${ICON} mx-1.5 max-sm:hidden`}>
          <path d="M20 11.5a8 8 0 0 1-11.6 7.1L4 20l1.4-4.2A8 8 0 1 1 20 11.5z" />
        </svg>
        <svg aria-hidden viewBox="0 0 24 24" className={`${ICON} mx-1.5 max-sm:hidden`}>
          <path d="M21 3L10 14M21 3l-7 18-4-7-7-4z" />
        </svg>
        <div aria-hidden className="flex flex-1 justify-center gap-1">
          {doc.slides.map((s, i) => (
            <span key={s.id} className={`h-1.5 rounded-full transition-all ${i === index ? 'w-3.5 bg-brand-500' : 'w-1.5 bg-zinc-300'}`} />
          ))}
        </div>
        <svg aria-hidden viewBox="0 0 24 24" className={`${ICON} mr-3 ml-1.5`}>
          <path d="M6 3h12v18l-6-4.5L6 21z" />
        </svg>
      </div>
      <div className="px-3 pb-3">
        <p className="line-clamp-2 text-[11px] leading-snug text-zinc-700 sm:text-sm">
          <span className="font-semibold text-zinc-900">{video.handle}</span> {carousel.title}
        </p>
      </div>
    </article>
  )
}

/** Step 3: the finished carousel, to swipe or scroll through, with arrows and a dot per slide. */
export function SwipeDemo({ label, carousel }: { label: string; carousel: ShowcaseCarousel }) {
  const { doc } = carousel
  const count = doc.slides.length
  const { track, index, go, onScroll } = useTrack(count)
  return (
    <section aria-label={label} className="w-full max-w-md">
      <div
        ref={track}
        onScroll={onScroll}
        tabIndex={0}
        className="flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain rounded-xl p-1 mask-r-from-85% [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-brand-500"
      >
        {doc.slides.map((s, i) => (
          <div key={s.id} role="img" aria-label={`Slide ${i + 1} of ${count}`} className="w-[78%] shrink-0 snap-start">
            <DemoSlide doc={doc} index={i} />
          </div>
        ))}
      </div>
      <div className="mt-4 flex items-center justify-center gap-3">
        <MiniButton label="Previous slide" onClick={() => go(index - 1)} disabled={index === 0}>
          <Chevron flip />
        </MiniButton>
        <div className="flex gap-1.5">
          {doc.slides.map((s, i) => (
            <span key={s.id} className={`size-1.5 rounded-full transition-colors ${i === index ? 'bg-brand-500' : 'bg-zinc-300'}`} />
          ))}
        </div>
        <MiniButton label="Next slide" onClick={() => go(index + 1)} disabled={index === count - 1}>
          <Chevron />
        </MiniButton>
      </div>
    </section>
  )
}
