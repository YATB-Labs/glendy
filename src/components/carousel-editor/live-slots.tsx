// The draft being built, as the editor shows it while Glendy writes (docs/design/carousel-editor.md, "States and
// failures"): each slide in its slot, drawn layer by layer by Glendy's cursor, and the layers of the slide it is on.
// Drawn from a CarouselProgress alone, so the landing page can play a scripted draft through the same pieces.
import { useEffect, useEffectEvent, useState, type CSSProperties } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { GlendyMark, useReducedMotion } from '#/components/glendy-mark'
import { useI18n } from '#/i18n/react'
import { actorPresentation, type ActorStyle, type LiveActor } from '#/lib/agent-actor'
import { isActive, liveStatus, type CarouselProgress } from '#/lib/carousel'
import { ASPECT_RATIO, type Aspect, type Layer, type Slide } from '#/lib/carousel-doc'
import { DRAG_MS, elapsedLayerCount, MOVE_MS, type Work } from '#/lib/live-work'
import { layerLabel, useSize, useSource } from './shared'

// How often a page drawing Glendy's work live reads it again: often enough for layers that arrive a second apart and
// for Glendy's reply as it writes it.
export const LIVE_MS = 800

/** What Glendy is doing, in a few words, for the top bar. `prep` is the video's prep step while it gets ready. */
export function LiveChip({ progress, prep }: { progress: CarouselProgress | null; prep: string | null }) {
  const { t } = useI18n()
  if (!progress && prep) return prep
  if (!progress?.plan) return t('editorPanels.liveWatching')
  const status = liveStatus(progress)
  const at = status.findIndex(isActive)
  if (at < 0) return t('editorPanels.liveDesigning')
  return t(status[at] === 'checking' ? 'editorPanels.liveCheckingSlide' : 'editorPanels.liveDesigningSlide', { number: at + 1 })
}

/** An agent's pointer and name, its tip at the element's top left, the way a teammate shows in a design tool. The caller positions it. */
export function Pointer({
  named,
  label,
  actorStyle,
  mood,
  className = '',
  style,
}: {
  named: boolean
  label?: string
  actorStyle: ActorStyle
  mood: 'idle' | 'thinking'
  className?: string
  style?: CSSProperties
}) {
  const { t } = useI18n()
  return (
    <span className={`-mt-px -ms-px flex items-start gap-0.5 ${className}`} style={style}>
      <svg width="14" height="16" viewBox="0 0 14 16" className="shrink-0">
        <path d="M1 1l11 6.5-5 1.2-2.4 5.3z" strokeWidth="1.4" strokeLinejoin="round" className={`${actorStyle.fill} stroke-white`} />
      </svg>
      {named && (
        <span className={`mt-2.5 inline-flex items-center gap-1 rounded-full ${actorStyle.bg} px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-white shadow-soft`}>
          {actorStyle.isGlendy && <GlendyMark size={11} mood={mood} className="shrink-0" />}
          <span>
            {actorStyle.id === 'web' ? t('editorPanels.liveYou') : actorStyle.label}
            {label && ` · ${label}`}
          </span>
        </span>
      )}
    </span>
  )
}

/** A selection with marching ants and corner handles. */
export function Selection({ actorStyle, className = '', style }: { actorStyle: ActorStyle; className?: string; style?: CSSProperties }) {
  return (
    <span className={`absolute ${actorStyle.tint} ${className}`} style={style}>
      <svg className="absolute inset-0 size-full overflow-visible">
        {/* A white edge under the ants, so the selection shows on a slide of any color. */}
        <rect width="100%" height="100%" fill="none" strokeWidth="3" className="stroke-white/90" />
        <rect width="100%" height="100%" fill="none" strokeWidth="1.5" strokeDasharray="5 3" className={`${actorStyle.stroke} motion-safe:animate-flow`} />
      </svg>
      {['-top-[3px] -start-[3px]', '-top-[3px] -end-[3px]', '-bottom-[3px] -start-[3px]', '-end-[3px] -bottom-[3px]'].map((at) => (
        <span key={at} className={`absolute size-1.5 border ${actorStyle.border} bg-white ${at}`} />
      ))}
    </span>
  )
}

const NAMED_MIN_WIDTH = 90

type Box = { left: number; top: number; width: number; height: number }
// A draft's layers are html; a text layer's height follows its text, so its box here is a line.
const boxOf = (l: Layer, width: number, height: number): Box => ({ left: l.x * width, top: l.y * height, width: l.w * width, height: l.type === 'text' ? 0 : l.h * width })

/**
 * An agent's selection on `box` with its pointer at the box's bottom right, gliding there in `ms`. With no box, the
 * pointer waits on the slot, its name saying what the agent is doing. `layer` is the layer it is on, for verify.
 */
function Cursor({
  box,
  size,
  doing,
  ms,
  layer,
  actorStyle,
  mood,
}: {
  box: Box | null
  size: { width: number; height: number }
  /** What the pointer says beside the name; also the `data-cursor` verify reads. */
  doing?: 'checking' | 'thinking'
  ms: number
  layer?: number
  actorStyle: ActorStyle
  mood: 'idle' | 'thinking'
}) {
  const { t } = useI18n()
  const glide = 'motion-safe:transition-[left,top,width,height,flex-basis] motion-safe:ease-[cubic-bezier(0.65,0,0.35,1)]'
  const at = box ?? { left: size.width * 0.2, top: size.height * 0.4, width: 0, height: 0 }
  const named = size.width >= NAMED_MIN_WIDTH
  const transitionDuration = `${ms}ms`
  return (
    <span
      aria-hidden
      data-cursor={doing ?? 'drawing'}
      data-cursor-actor={actorStyle.id}
      data-cursor-layer={layer}
      className="pointer-events-none absolute inset-0"
    >
      {box && <Selection actorStyle={actorStyle} className={glide} style={{ ...box, transitionDuration }} />}
      {/* The spacers push the pointer to the box's bottom right and shrink before it leaves the slot, which clips. */}
      <span dir="ltr" className="absolute inset-0 end-1 bottom-1 flex flex-col">
        <span className={glide} style={{ flexBasis: at.top + at.height, transitionDuration }} />
        <span className="flex shrink-0">
          <span className={glide} style={{ flexBasis: at.left + at.width, transitionDuration }} />
          <Pointer named={named} label={doing && t(doing === 'checking' ? 'editorPanels.liveChecking' : 'editorPanels.liveThinking')} actorStyle={actorStyle} mood={mood} className="shrink-0" />
        </span>
      </span>
    </span>
  )
}

function initialLayerCount(preview: boolean, total: number, startedAt?: number): number {
  if (!preview) return total
  return elapsedLayerCount(total, startedAt)
}

/**
 * A slide in its slot, drawn by the one renderer. While Glendy builds it, each layer of `preview` (the slide the model
 * is writing) shows only once Glendy's cursor has dragged its box out, one after another however many arrive at once,
 * over the version it replaces faded underneath (`under`); the cursor then stays on the newest layer, or waits on the
 * slot before the first. Checking a render, the slide is selected whole and scanned once. With reduced motion every
 * layer shows as it arrives, with the cursor on the newest. It fills its container's width. `onDrawn` runs once the
 * cursor has drawn the last layer.
 */
export function SlideSlot({
  slide,
  under,
  preview,
  work,
  label,
  aspect,
  photoSrc,
  onDrawn,
  actor,
  startedAt,
}: {
  slide: Slide
  under: Slide | null
  preview: boolean
  work: Work
  label: string
  aspect: Aspect
  photoSrc: (photoId: string) => string
  onDrawn?: () => void
  actor?: LiveActor
  startedAt?: number
}) {
  const [ref, { width }] = useSize<HTMLDivElement>()
  const height = width / ASPECT_RATIO[aspect]
  const still = useReducedMotion()
  const actorStyle = actorPresentation(actor)
  const total = slide.layers.length
  // A slide first seen as a preview draws from its elapsed layer (so panning away and back resumes, never restarts).
  const [drawn, setDrawn] = useState(() => ({ id: slide.id, count: initialLayerCount(preview, total, startedAt), dragging: false }))
  if (drawn.id !== slide.id) setDrawn({ id: slide.id, count: initialLayerCount(preview, total, startedAt), dragging: false })
  // Layers that arrive faster than the cursor draws them are still drawn one by one, before any check of the slide.
  const drawing = work !== null && !still && drawn.id === slide.id && drawn.count < total
  const shown = drawing ? drawn.count : total
  const placed = useEffectEvent((count: number) => count === total && onDrawn?.())
  useEffect(() => {
    if (preview && work !== null && total > 0 && drawn.id === slide.id && drawn.count >= total) {
      placed(total)
    }
  }, [preview, work, total, drawn.id, drawn.count, slide.id])
  useEffect(() => {
    if (!drawing) return
    const next = setTimeout(() => {
      if (drawn.dragging) placed(drawn.count + 1)
      setDrawn((d) => (d.dragging ? { ...d, count: d.count + 1, dragging: false } : { ...d, dragging: true }))
    }, drawn.dragging ? DRAG_MS : MOVE_MS)
    return () => clearTimeout(next)
  }, [drawing, drawn])

  const size = { width, height }
  const mood = work === 'check' ? 'idle' : 'thinking'
  let cursor = null
  if (drawing) {
    const box = boxOf(slide.layers[shown], width, height)
    cursor = <Cursor box={drawn.dragging ? box : { ...box, width: 0, height: 0 }} size={size} ms={drawn.dragging ? DRAG_MS : MOVE_MS} layer={shown} actorStyle={actorStyle} mood={mood} />
  } else if (work === 'check') cursor = <Cursor box={{ left: 2, top: 2, width: width - 4, height: height - 4 }} size={size} doing="checking" ms={MOVE_MS} actorStyle={actorStyle} mood={mood} />
  else if (work === 'build')
    cursor = shown ? <Cursor box={boxOf(slide.layers[shown - 1], width, height)} size={size} ms={MOVE_MS} layer={shown - 1} actorStyle={actorStyle} mood={mood} /> : <Cursor box={null} size={size} doing="thinking" ms={MOVE_MS} actorStyle={actorStyle} mood={mood} />
  return (
    <div
      ref={ref}
      aria-label={label}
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
      {work === 'check' && !drawing && <span aria-hidden className={`absolute inset-x-0 top-0 h-1/5 bg-gradient-to-b from-transparent ${actorStyle.scan} motion-safe:animate-inspect`} />}
      {width > 0 && cursor}
    </div>
  )
}

/** `photoSrc` is for a draft with no conversion to read photos from, such as the landing page's demo. */
export function Slots({ progress, photoSrc }: { progress: CarouselProgress; photoSrc?: (photoId: string) => string }) {
  const { t } = useI18n()
  const { conversionId } = useSource()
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
            <p className={`mb-1.5 text-xs font-semibold tabular-nums ${working ? 'text-brand-700' : 'text-zinc-500'}`}>{t('editorPanels.slideNumber', { number: i + 1 })}</p>
            <div className={`rounded-xl ${working ? 'ring-2 ring-brand-500 ring-offset-2' : ''}`}>
              {slide ? (
                <SlideSlot
                  slide={slide}
                  under={preview && written && written.id !== preview.id ? written : null}
                  preview={Boolean(preview)}
                  work={work}
                  label={t('editorPanels.slideNumber', { number: i + 1 })}
                  aspect={progress.aspect}
                  photoSrc={photoSrc ?? ((id) => photoUrl(conversionId, id))}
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

/** The layers of the slide Glendy is writing, as they arrive, or else of the slide it is on, back to front. */
export function LayerFeed({ progress }: { progress: CarouselProgress | null }) {
  const { t } = useI18n()
  const writing = progress?.building?.at(-1)
  const at = writing ? writing.index : progress ? liveStatus(progress).findIndex(isActive) : -1
  const slide = writing ? writing.slide : progress?.slides[at]
  return (
    <section aria-labelledby="feed-heading">
      <h2 id="feed-heading" className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
        {t('editorPanels.liveLayersTitle')}
      </h2>
      {slide ? (
        <>
          <p className="mt-3 text-sm font-semibold">{t('editorPanels.slideNumber', { number: at + 1 })}</p>
          <ol key={slide.id} className="mt-2 space-y-1">
            {slide.layers.map((l) => (
              <li key={l.id} className="rounded-xl bg-zinc-50 px-3 py-2 text-sm motion-safe:animate-drop-in">
                {layerLabel(t, l)}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="mt-3 text-sm text-zinc-600">{t('editorPanels.liveLayersEmpty')}</p>
      )}
    </section>
  )
}
