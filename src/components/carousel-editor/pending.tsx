// The editor while the video is prepped and the draft is written, or after either failed (docs/design/carousel-editor.md,
// "States and failures"): Glendy's conversation live in its panel, the prep step while the video gets ready, the slides
// built in front of the creator from carousel.progress, each layer drawn by Glendy's cursor as the model writes it,
// and the layers of the slide Glendy is on.
import { useRouter } from '@tanstack/react-router'
import { useEffect, useState, type CSSProperties } from 'react'
import { useNavSlot } from '#/components/app-nav'
import { CarouselFailedCard, ConversionFailedCard, Cover, STEPS, STEP_OF } from '#/components/carousel'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { useReducedMotion } from '#/components/glendy-mark'
import { CARD, buttonClass } from '#/components/ui'
import { isActive, isFinal, liveStatus, type CarouselProgress, type ConversationMessageView, type ConversionError, type ConversionStatus } from '#/lib/carousel'
import { ASPECT_RATIO, clamp, type Aspect, type Layer, type Slide } from '#/lib/carousel-doc'
import { siteConfig } from '#/lib/site'
import type { CarouselView } from '#/server/carousel/carousels'
import type { PostSummary } from '#/server/carousel/conversions'
import { fetchDraftLive } from '#/server/carousel/functions'
import { EditorPage, TopBar } from './chrome'
import { Conversation } from './conversation'
import { layerLabel, useSize, useSource } from './shared'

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
  if (!progress?.plan) return 'Watching your video'
  const status = liveStatus(progress)
  const at = status.findIndex(isActive)
  if (at < 0) return 'Designing'
  return `${status[at] === 'checking' ? 'Checking' : 'Designing'} slide ${at + 1}`
}

// Often enough for layers that arrive a second apart and for Glendy's reply as it writes it.
const LIVE_MS = 800

type Live = { progress: CarouselProgress | null; messages: ConversationMessageView[]; conversion: PendingProps['conversion'] }

/**
 * The draft's progress, its conversation with Glendy's live reply, and the video's prep, read together every LIVE_MS
 * while the draft waits or is written; the page reloads once the video's prep ends or the draft is done or failed. An
 * unchanged read keeps the state it had, so the slides render only when something changed.
 */
function useDraftLive({ carousel, messages, conversion }: Pick<PendingProps, 'carousel' | 'messages' | 'conversion'>) {
  const router = useRouter()
  const [live, setLive] = useState<(Live & { key: string }) | null>(null)
  // A reload's data is newer than the last read, as after Try again on a failed video.
  const [loaded, setLoaded] = useState(conversion)
  if (loaded !== conversion) {
    setLoaded(conversion)
    setLive(null)
  }
  const prepping = !isFinal(conversion.status)
  useEffect(() => {
    if (carousel.status !== 'generating') return
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const read = async () => {
      const result = await fetchDraftLive({ data: { conversionId: carousel.conversionId, carouselId: carousel.id } }).catch(() => null)
      if (stopped) return
      if (result?.ok) {
        const next = { progress: result.carousel.progress, messages: result.messages, conversion: result.conversion }
        const key = JSON.stringify(next)
        setLive((now) => (now?.key === key ? now : { ...next, key }))
        if (result.carousel.status !== 'generating' || (prepping && isFinal(result.conversion.status))) return void router.invalidate()
      }
      timer = setTimeout(() => void read(), LIVE_MS)
    }
    timer = setTimeout(() => void read(), LIVE_MS)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [carousel.id, carousel.conversionId, carousel.status, prepping, router])
  return live ?? { progress: carousel.progress, messages, conversion }
}

/** Glendy's pointer and name, its tip at the element's top left, the way a teammate shows in a design tool. */
function Pointer({ label, className = '', style }: { label?: string; className?: string; style?: CSSProperties }) {
  return (
    <span className={`absolute -mt-px -ml-px flex items-start gap-0.5 ${className}`} style={style}>
      <svg width="14" height="16" viewBox="0 0 14 16" className="shrink-0">
        <path d="M1 1l11 6.5-5 1.2-2.4 5.3z" strokeWidth="1.4" strokeLinejoin="round" className="fill-brand-600 stroke-white" />
      </svg>
      <span className="mt-2.5 rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-white shadow-soft">
        {siteConfig.name}
        {label && ` · ${label}`}
      </span>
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
// Each layer Glendy draws: the cursor moves to the layer's top left, then drags its box out, then the layer shows.
const MOVE_MS = 160
const DRAG_MS = 240

type Box = { left: number; top: number; width: number; height: number }
// A draft's layers are html; a text layer's height follows its text, so its box here is a line.
const boxOf = (l: Layer, width: number, height: number): Box => ({ left: l.x * width, top: l.y * height, width: l.w * width, height: l.type === 'text' ? 0 : l.h * width })

/**
 * Glendy's selection on `box` with its pointer at the box's bottom right, gliding there in `ms`. With no box, the
 * pointer waits on the slot, its name saying what Glendy is doing. `layer` is the layer it is on, for verify.
 */
function Cursor({ box, size, label, ms, layer }: { box: Box | null; size: { width: number; height: number }; label?: string; ms: number; layer?: number }) {
  const glide = 'motion-safe:transition-[left,top,width,height] motion-safe:ease-[cubic-bezier(0.65,0,0.35,1)]'
  const at = box ?? { left: size.width * 0.2, top: size.height * 0.4, width: 0, height: 0 }
  const tip = { left: clamp(at.left + at.width, 0, size.width - POINTER_W), top: clamp(at.top + at.height, 0, size.height - POINTER_H) }
  return (
    <span aria-hidden data-cursor={label ?? 'drawing'} data-cursor-layer={layer} className="pointer-events-none absolute inset-0">
      {box && <Selection className={glide} style={{ ...box, transitionDuration: `${ms}ms` }} />}
      <Pointer label={label} className={glide} style={{ ...tip, transitionDuration: `${ms}ms` }} />
    </span>
  )
}

/** What Glendy does on a slide: builds it, checks a render of it, or nothing. */
type Work = 'build' | 'check' | null

/**
 * A slide in its slot, drawn by the one renderer. While Glendy builds it, each layer of `preview` (the slide the model
 * is writing) shows only once Glendy's cursor has dragged its box out, one after another however many arrive at once,
 * over the version it replaces faded underneath (`under`); the cursor then stays on the newest layer, or waits on the
 * slot before the first. Checking a render, the slide is selected whole and scanned once. With reduced motion every
 * layer shows as it arrives, with the cursor on the newest.
 */
function SlideSlot({ slide, under, preview, work, index, aspect }: { slide: Slide; under: Slide | null; preview: boolean; work: Work; index: number; aspect: Aspect }) {
  const { conversionId } = useSource()
  const [ref, { width }] = useSize<HTMLDivElement>()
  const height = width / ASPECT_RATIO[aspect]
  const still = useReducedMotion()
  const total = slide.layers.length
  // A slide first seen as a preview is drawn from its first layer; one first seen saved shows whole.
  const [drawn, setDrawn] = useState({ id: slide.id, count: preview ? 0 : total, dragging: false })
  if (drawn.id !== slide.id) setDrawn({ id: slide.id, count: preview ? 0 : total, dragging: false })
  const drawing = work === 'build' && !still && drawn.id === slide.id && drawn.count < total
  const shown = drawing ? drawn.count : total
  useEffect(() => {
    if (!drawing) return
    const next = setTimeout(() => setDrawn((d) => (d.dragging ? { ...d, count: d.count + 1, dragging: false } : { ...d, dragging: true })), drawn.dragging ? DRAG_MS : MOVE_MS)
    return () => clearTimeout(next)
  }, [drawing, drawn])

  const photoSrc = (id: string) => photoUrl(conversionId, id)
  const size = { width, height }
  let cursor = null
  if (work === 'check') cursor = <Cursor box={{ left: 2, top: 2, width: width - 4, height: height - 4 }} size={size} label="checking" ms={MOVE_MS} />
  else if (work === 'build' && drawing) {
    const box = boxOf(slide.layers[shown], width, height)
    cursor = <Cursor box={drawn.dragging ? box : { ...box, width: 0, height: 0 }} size={size} ms={drawn.dragging ? DRAG_MS : MOVE_MS} layer={shown} />
  } else if (work === 'build')
    cursor = shown ? <Cursor box={boxOf(slide.layers[shown - 1], width, height)} size={size} ms={MOVE_MS} layer={shown - 1} /> : <Cursor box={null} size={size} label="thinking" ms={MOVE_MS} />
  return (
    <div
      ref={ref}
      aria-label={`Slide ${index + 1}`}
      role="img"
      style={{ aspectRatio: ASPECT_RATIO[aspect] }}
      className="relative overflow-hidden rounded-xl shadow-soft motion-safe:[&_[data-layer-box]]:animate-drop-in"
    >
      {width > 0 && (
        <CarouselSlide
          key={slide.id}
          slide={shown === total ? slide : { ...slide, layers: slide.layers.slice(0, shown) }}
          aspect={aspect}
          width={width}
          photoSrc={photoSrc}
          under={
            under && (
              <div data-old-version className="absolute inset-0 opacity-30">
                <CarouselSlide slide={under} aspect={aspect} width={width} photoSrc={photoSrc} />
              </div>
            )
          }
        />
      )}
      {work === 'check' && <span aria-hidden className="absolute inset-x-0 top-0 h-1/5 bg-gradient-to-b from-transparent to-brand-500/40 motion-safe:animate-inspect" />}
      {width > 0 && cursor}
    </div>
  )
}

function Slots({ progress }: { progress: CarouselProgress }) {
  const ideas = progress.plan?.slides ?? []
  const building = progress.building ?? []
  const status = liveStatus(progress)
  const count = Math.max(ideas.length, progress.slides.length, status.length)
  return (
    <ol className="mx-auto grid max-w-3xl grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-6">
      {Array.from({ length: count }, (_, i) => {
        const preview = building.filter((b) => b.index === i).at(-1)?.slide
        const written = progress.slides[i]
        const slide = preview ?? written
        const working = isActive(status[i])
        const work: Work = working ? (status[i] === 'checking' ? 'check' : 'build') : null
        return (
          <li key={i} aria-current={working ? 'step' : undefined}>
            <p className={`mb-1.5 text-xs font-semibold tabular-nums ${working ? 'text-brand-700' : 'text-zinc-500'}`}>Slide {i + 1}</p>
            <div className={`rounded-xl ${working ? 'ring-2 ring-brand-500 ring-offset-2' : ''}`}>
              {slide ? (
                <SlideSlot
                  slide={slide}
                  under={preview && written && written.id !== preview.id ? written : null}
                  preview={Boolean(preview)}
                  work={work}
                  index={i}
                  aspect={progress.aspect}
                />
              ) : (
                <div
                  style={{ aspectRatio: ASPECT_RATIO[progress.aspect] }}
                  className="relative flex items-end overflow-hidden rounded-xl border-2 border-dashed border-zinc-200 p-3 text-xs text-zinc-500"
                >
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
        {progress ? 'Planning the story from what you said.' : prep ? `${prep}.` : 'Watching your video from start to finish.'}
      </p>
    </div>
  )
}

/** The layers of the slide Glendy is writing, as they arrive, or else of the slide it is on, back to front. */
function LayerFeed({ progress }: { progress: CarouselProgress | null }) {
  const writing = progress?.building?.at(-1)
  const at = writing ? writing.index : progress ? liveStatus(progress).findIndex(isActive) : -1
  const slide = writing ? writing.slide : progress?.slides[at]
  return (
    <section aria-labelledby="feed-heading">
      <h2 id="feed-heading" className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
        Layers, as {siteConfig.name} adds them
      </h2>
      {slide ? (
        <>
          <p className="mt-3 text-sm font-semibold">Slide {at + 1}</p>
          <ol key={slide.id} className="mt-2 space-y-1">
            {slide.layers.map((l) => (
              <li key={l.id} className="rounded-xl bg-zinc-50 px-3 py-2 text-sm motion-safe:animate-drop-in">
                {layerLabel(l)}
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

export function Pending({ carousel, messages, post, videoLine, conversion: loaded }: PendingProps) {
  const live = useDraftLive({ carousel, messages, conversion: loaded })
  const { progress, conversion } = live
  const videoFailed = conversion.status === 'failed'
  const failed = videoFailed || carousel.status === 'failed'
  const prep = isFinal(conversion.status) ? null : STEPS[STEP_OF[conversion.status]]
  const { navShown } = useNavSlot()
  const waiting = live.messages.length > 1 ? 'Thinking' : 'Watching your video and reading your style'
  const conversation = <Conversation messages={live.messages} videoLine={videoLine} waiting={waiting} />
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
              <div className={`mx-auto mb-6 max-h-80 max-w-3xl overflow-y-auto p-4 ${CARD} ${navShown ? '' : 'lg:hidden'}`}>{conversation}</div>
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
