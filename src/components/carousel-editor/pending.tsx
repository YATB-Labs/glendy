// The editor while the video is prepped and the draft is written, or after either failed (docs/design/carousel-editor.md,
// "States and failures"): Glendy's conversation live in its panel, the prep step while the video gets ready, the slides
// filling in from carousel.progress as each is written and written again, each one it works on ringed with Glendy's
// cursor on it, and the layers of the slide it touched last.
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useNavSlot } from '#/components/app-nav'
import { CarouselFailedCard, ConversionFailedCard, Cover, STEPS, STEP_OF } from '#/components/carousel'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { CARD, buttonClass } from '#/components/ui'
import { isActive, isFinal, type CarouselProgress, type ConversationMessageView, type ConversionError, type ConversionStatus } from '#/lib/carousel'
import { ASPECT_RATIO, type Aspect, type Slide } from '#/lib/carousel-doc'
import { siteConfig } from '#/lib/site'
import type { CarouselView } from '#/server/carousel/carousels'
import type { PostSummary } from '#/server/carousel/conversions'
import { EditorPage, TopBar } from './chrome'
import { Conversation } from './conversation'
import { useSize, useSource } from './shared'

type PendingProps = {
  carousel: CarouselView
  /** The draft's conversation so far, empty before it starts. */
  messages: ConversationMessageView[]
  /** The video's post, whose cover shows while Glendy watches it. */
  post: PostSummary
  /** The video's prep: the first carousel waits here until its video is ready. */
  conversion: { status: ConversionStatus; errorCode: ConversionError | null }
  /** "My video · TikTok · 0:48", in the request. */
  videoLine: string
}

/** What Glendy is doing, in a few words, for the top bar. `prep` is the video's prep step while it gets ready. */
function chipOf(progress: CarouselProgress | null, prep: string | null) {
  if (!progress && prep) return prep
  if (!progress || progress.phase === 'reading') return 'Watching your video'
  if (progress.phase === 'saving') return 'Saving your draft'
  if (!progress.plan) return 'Writing the outline'
  const active = progress.slideStatus.flatMap((s, i) => (isActive(s) ? [i] : []))
  if (active.length > 1) return `Designing ${active.length} slides`
  if (active.length === 0) return 'Designing'
  return `${progress.slideStatus[active[0]] === 'checking' ? 'Checking' : 'Designing'} slide ${active[0] + 1}`
}

/** Glendy's pointer and name, its tip at the element's top left, the way a teammate shows in a design tool. */
function Pointer({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return (
    <span className={`absolute -mt-px -ml-px flex items-start gap-0.5 ${className}`} style={style}>
      <svg width="14" height="16" viewBox="0 0 14 16" className="shrink-0">
        <path d="M1 1l11 6.5-5 1.2-2.4 5.3z" strokeWidth="1.4" strokeLinejoin="round" className="fill-brand-600 stroke-white" />
      </svg>
      <span className="mt-2.5 rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-white shadow-soft">{siteConfig.name}</span>
    </span>
  )
}

/** A selection with marching ants and corner handles. */
function Selection({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return (
    <span className={`absolute bg-brand-500/10 ${className}`} style={style}>
      <svg className="absolute inset-0 size-full overflow-visible">
        {/* A white edge under the ants, so the selection shows on a slide of any color. */}
        <rect width="100%" height="100%" fill="none" strokeWidth="3" className="stroke-white/90" />
        <rect width="100%" height="100%" fill="none" strokeWidth="1.5" strokeDasharray="5 3" className="stroke-brand-600 motion-safe:animate-flow" />
      </svg>
      {['-top-[3px] -left-[3px]', '-top-[3px] -right-[3px]', '-bottom-[3px] -left-[3px]', '-right-[3px] -bottom-[3px]'].map((at) => (
        <span key={at} className={`absolute size-1.5 border border-brand-600 bg-white ${at}`} />
      ))}
    </span>
  )
}

// Room the pointer and its name take right of and below their tip, so they stay on the slide.
const POINTER_W = 72
const POINTER_H = 26

/**
 * Glendy at work on a written slide: the selection and pointer move from layer to layer, back to front, the way a
 * designer builds a slide, and start over when the slide is written again. With reduced motion they rest on the top layer.
 */
function LayerCursor({ width, height }: { width: number; height: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [at, setAt] = useState<{ box: CSSProperties; x: number; y: number } | null>(null)
  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    let i = -1
    const hop = () => {
      const layers = ref.current?.parentElement?.querySelectorAll<HTMLElement>('[data-layer-box]') ?? []
      if (layers.length === 0) return
      i = still ? layers.length - 1 : (i + 1) % layers.length
      const { offsetLeft: left, offsetTop: top, offsetWidth: w, offsetHeight: h } = layers[i]
      setAt({
        box: { left, top, width: w, height: h },
        x: Math.max(0, Math.min(left + w, width - POINTER_W)),
        y: Math.max(0, Math.min(top + h, height - POINTER_H)),
      })
    }
    hop()
    if (still) return
    const timer = setInterval(hop, 1100)
    return () => clearInterval(timer)
  }, [width, height])
  const move = 'motion-safe:transition-all motion-safe:duration-500 motion-safe:ease-[cubic-bezier(0.65,0,0.35,1)]'
  return (
    <span ref={ref} aria-hidden className="pointer-events-none absolute inset-0">
      {at && (
        <>
          <Selection className={move} style={at.box} />
          <Pointer className={move} style={{ left: at.x, top: at.y }} />
        </>
      )}
    </span>
  )
}

/** Glendy dragging out the first box of a slide it has not written yet. */
function DragCursor() {
  return (
    <span aria-hidden className="pointer-events-none absolute top-[10%] left-[8%] h-[40%] w-1/2 motion-safe:animate-drag">
      <Selection className="inset-0" />
      <Pointer className="top-full left-full" />
    </span>
  )
}

/** A written slide, drawn by the one renderer, its layers dropping in one after another each time it is rewritten. */
function WrittenSlot({ slide, index, aspect, working }: { slide: Slide; index: number; aspect: Aspect; working: boolean }) {
  const { conversionId } = useSource()
  const [ref, { width }] = useSize<HTMLDivElement>()
  const height = width / ASPECT_RATIO[aspect]
  return (
    <div
      ref={ref}
      aria-label={`Slide ${index + 1}`}
      role="img"
      style={{ aspectRatio: ASPECT_RATIO[aspect] }}
      className="relative overflow-hidden rounded-xl shadow-soft motion-safe:[&_[data-layer-box]]:animate-drop-in [&_[data-layer-box]]:[animation-delay:calc(var(--i)*90ms)]"
    >
      {width > 0 && <CarouselSlide key={slide.id} slide={slide} aspect={aspect} width={width} photoSrc={(id) => photoUrl(conversionId, id)} />}
      {working && width > 0 && <LayerCursor key={`cursor-${slide.id}`} width={width} height={height} />}
    </div>
  )
}

function Slots({ progress }: { progress: CarouselProgress }) {
  const ideas = progress.plan?.slides ?? []
  const count = Math.max(ideas.length, progress.slides.length)
  return (
    <ol className="mx-auto grid max-w-3xl grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-6">
      {Array.from({ length: count }, (_, i) => {
        const slide = progress.slides[i]
        const working = isActive(progress.slideStatus[i])
        return (
          <li key={i} aria-current={working ? 'step' : undefined}>
            <p className={`mb-1.5 text-xs font-semibold tabular-nums ${working ? 'text-brand-700' : 'text-zinc-500'}`}>Slide {i + 1}</p>
            <div className={`rounded-xl ${working ? 'ring-2 ring-brand-500 ring-offset-2' : ''}`}>
              {slide ? (
                <WrittenSlot slide={slide} index={i} aspect={progress.aspect} working={working} />
              ) : (
                <div
                  style={{ aspectRatio: ASPECT_RATIO[progress.aspect] }}
                  className={`relative flex items-end overflow-hidden rounded-xl p-3 text-xs ${working ? 'bg-zinc-100 text-zinc-700' : 'border-2 border-dashed border-zinc-200 text-zinc-500'}`}
                >
                  {working && <DragCursor />}
                  <span className="relative line-clamp-4">{ideas[i]?.idea}</span>
                </div>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** Before the outline: the video's cover, once downloaded, with a scan line passing over it, while Glendy preps and watches it. */
function Reading({ progress, post, prep }: { progress: CarouselProgress | null; post: Pick<PostSummary, 'id' | 'hasCover'>; prep: string | null }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-4 text-center">
      <div className="relative w-56 overflow-hidden rounded-2xl bg-zinc-900 shadow-soft">
        <Cover post={post} className="w-full opacity-90" />
        <span aria-hidden className="absolute inset-x-0 top-0 h-1/5 bg-gradient-to-b from-transparent to-brand-500/50 motion-safe:animate-scan" />
      </div>
      <p className="text-sm text-zinc-600">
        {progress?.facts ? 'Planning the story from what you said.' : !progress && prep ? `${prep}.` : 'Watching your video from start to finish.'}
      </p>
    </div>
  )
}

/** The layers of the slide Glendy wrote or rendered last, by name, back to front as it wrote them. */
function LayerFeed({ progress }: { progress: CarouselProgress | null }) {
  const at = progress?.latest ?? null
  const slide = at === null ? null : progress?.slides[at]
  return (
    <section aria-labelledby="feed-heading">
      <h2 id="feed-heading" className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
        Layers, as {siteConfig.name} adds them
      </h2>
      {slide && at !== null ? (
        <>
          <p className="mt-3 text-sm font-semibold">Slide {at + 1}</p>
          <ol key={slide.id} className="mt-2 space-y-1">
            {slide.layers.map((l, i) => (
              <li key={l.id} style={{ animationDelay: `${i * 90}ms` }} className="rounded-xl bg-zinc-50 px-3 py-2 text-sm motion-safe:animate-drop-in">
                {l.type === 'html' ? (l.role === 'person' ? `${l.name} · a spot for your photo` : l.name) : l.type === 'text' ? `Text · ${l.text}` : 'Shape'}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="mt-3 text-sm text-zinc-600">Each slide's layers show up here as it is designed: backgrounds, headlines and graphics, all drawn in code.</p>
      )}
    </section>
  )
}

export function Pending({ carousel, messages, post, videoLine, conversion }: PendingProps) {
  const videoFailed = conversion.status === 'failed'
  const failed = videoFailed || carousel.status === 'failed'
  const prep = isFinal(conversion.status) ? null : STEPS[STEP_OF[conversion.status]]
  const { navShown } = useNavSlot()
  const { progress } = carousel
  const conversation = <Conversation messages={messages} videoLine={videoLine} working={!failed} slideStatus={progress?.slideStatus} />
  return (
    <EditorPage mood={failed ? 'idle' : 'thinking'} panel={failed ? null : conversation}>
      <TopBar carousel={carousel} title={carousel.title || progress?.plan?.title || (failed ? 'Untitled carousel' : 'Writing your slides…')}>
        {!failed && (
          <>
            <span role="status" className="ml-auto min-w-0 truncate rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700 max-sm:max-w-40">
              {chipOf(progress, prep)}
            </span>
            <button type="button" disabled className={buttonClass('primary', 'sm')}>
              Export
            </button>
          </>
        )}
      </TopBar>
      <div className="flex min-h-0 flex-1">
        <section aria-label="Slides" className="min-w-0 flex-1 overflow-y-auto bg-zinc-50 p-4 sm:p-8">
          {failed ? (
            <div className="flex min-h-full items-center justify-center">
              {videoFailed ? (
                <ConversionFailedCard brandId={carousel.brandId} post={post} errorCode={conversion.errorCode} className="max-w-xl" />
              ) : (
                <CarouselFailedCard carousel={carousel} className="max-w-md" />
              )}
            </div>
          ) : (
            <>
              <div className={`mx-auto mb-6 max-w-3xl p-4 ${CARD} ${navShown ? '' : 'lg:hidden'}`}>{conversation}</div>
              {progress?.plan ? <Slots progress={progress} /> : <Reading progress={progress} post={post} prep={prep} />}
              <p className="mt-8 text-center text-sm text-zinc-500">A few minutes. You can leave this page.</p>
            </>
          )}
        </section>
        {!failed && (
          <aside aria-label="Layers" className="hidden w-[340px] shrink-0 overflow-y-auto border-l border-zinc-100 p-4 lg:block">
            <LayerFeed progress={progress} />
          </aside>
        )}
      </div>
    </EditorPage>
  )
}
