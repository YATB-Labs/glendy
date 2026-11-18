// Pick a frame (docs/design/carousel-editor.md, "Pick a frame: the timeline"): the source video as one track with
// what was said, where every slide's photo was cut, and a handle for the current slide. Moving it only previews;
// Use this moment cuts the frame on the server and saves it as the slide's photo.
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { duration } from '#/components/carousel'
import { coverBox } from '#/components/carousel-slide'
import { CARD, buttonClass } from '#/components/ui'
import type { CarouselDoc, Crop, Slide } from '#/lib/carousel-doc'
import { clamp, segmentAt, useSize, useSource } from './shared'

/** Longer videos show a window of this much around the handle, so each line is wide enough to read. */
const WINDOW_MS = 30_000

/** The source video paused at a moment, covering the slide the way its photo would. */
export function PreviewVideo({ src, timeMs, crop, width, height }: { src: string; timeMs: number; crop: Crop; width: number; height: number }) {
  const video = useRef<HTMLVideoElement>(null)
  const [aspect, setAspect] = useState<number | null>(null)
  useEffect(() => {
    const v = video.current
    if (!v) return
    const seek = () => (v.currentTime = timeMs / 1000)
    if (v.readyState >= 1) seek()
    else v.addEventListener('loadedmetadata', seek, { once: true })
  }, [timeMs])
  const box = aspect ? coverBox(crop, aspect, width, height) : null
  return (
    <video
      ref={video}
      src={src}
      muted
      playsInline
      preload="auto"
      aria-hidden
      data-preview
      onLoadedMetadata={(e) => setAspect(e.currentTarget.videoWidth / e.currentTarget.videoHeight)}
      className="absolute max-w-none"
      style={box ? { width: box.w, height: box.h, left: box.left, top: box.top } : { visibility: 'hidden' }}
    />
  )
}

type PreviewBarProps = { ms: number; saving: boolean; onCancel: () => void; onSave: () => void; oneLine?: boolean }

export function PreviewBar({ ms, saving, onCancel, onSave, oneLine }: PreviewBarProps) {
  return (
    <div role="status" className={`flex items-center justify-end gap-2 text-sm whitespace-nowrap ${oneLine ? '' : 'flex-wrap'}`}>
      <span className="mr-auto text-zinc-700">
        Previewing <span className="font-semibold tabular-nums">{duration(ms)}</span>
      </span>
      <button type="button" onClick={onCancel} disabled={saving} className={buttonClass('secondary', 'sm')}>
        Cancel
      </button>
      <button type="button" onClick={onSave} disabled={saving} className={buttonClass('primary', 'sm')}>
        {saving ? 'Saving the frame…' : 'Use this moment'}
      </button>
    </div>
  )
}

/** Storyboard cells behind the track, one per second of the window, each tile covering its cell. */
function Filmstrip({ from, to, width }: { from: number; to: number; width: number }) {
  const { conversionId, sheets } = useSource()
  const first = sheets[0]
  if (!first || width === 0) return null
  const interval = first.intervalMs
  const span = to - from
  const cells: { ms: number; sheet: (typeof sheets)[number]; i: number }[] = []
  for (let ms = Math.floor(from / interval) * interval; ms < to; ms += interval) {
    const sheet = sheets.find((s) => ms >= s.startMs && ms < s.startMs + s.frameCount * s.intervalMs)
    if (sheet) cells.push({ ms, sheet, i: Math.round((ms - sheet.startMs) / sheet.intervalMs) })
  }
  const cellW = (interval / span) * width
  const cellH = 56
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden rounded-2xl opacity-60">
      {cells.map(({ ms, sheet, i }) => {
        const scale = Math.max(cellW / sheet.tileWidth, cellH / sheet.tileHeight)
        const tw = sheet.tileWidth * scale
        const th = sheet.tileHeight * scale
        const col = i % sheet.columns
        const row = Math.floor(i / sheet.columns)
        return (
          <span
            key={ms}
            className="absolute inset-y-0"
            style={{
              left: ((ms - from) / span) * width,
              width: cellW,
              backgroundImage: `url(/api/conversions/${conversionId}/storyboards/${sheet.sheet})`,
              backgroundSize: `${sheet.columns * tw}px ${sheet.rows * th}px`,
              backgroundPosition: `${-col * tw + (cellW - tw) / 2}px ${-row * th + (cellH - th) / 2}px`,
            }}
          />
        )
      })}
    </div>
  )
}

type TimelineProps = {
  doc: CarouselDoc
  slide: Slide
  previewMs: number | null
  saving: boolean
  onPreview: (ms: number) => void
  onCancel: () => void
  onSave: () => void
  onPick: (id: string) => void
}

export function FrameTimeline({ doc, slide, previewMs, saving, onPreview, onCancel, onSave, onPick }: TimelineProps) {
  const { durationMs, transcript } = useSource()
  const [track, { width }] = useSize<HTMLDivElement>()
  const [dragging, setDragging] = useState(false)
  const timeMs = previewMs ?? slide.photo.timeMs ?? 0
  const windowed = durationMs > WINDOW_MS
  const around = (ms: number) => (windowed ? clamp(ms - WINDOW_MS / 2, 0, durationMs - WINDOW_MS) : 0)
  const [from, setFrom] = useState(() => around(timeMs))
  const to = windowed ? from + WINDOW_MS : durationMs
  // The window follows the handle when the handle moves, but holds still under a drag so the track doesn't slide
  // under the pointer, and stays where the creator scrolled it otherwise.
  const [followed, setFollowed] = useState(timeMs)
  if (timeMs !== followed) {
    setFollowed(timeMs)
    if (!dragging && (timeMs < from || timeMs > to)) setFrom(around(timeMs))
  }
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scroller.current
    if (!el || !windowed) return
    // Native and non-passive, so the wheel scrolls the timeline instead of panning the canvas behind it.
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      if (!delta) return
      e.preventDefault()
      e.stopPropagation()
      setFrom((f) => clamp(f + (delta * WINDOW_MS) / el.clientWidth, 0, durationMs - WINDOW_MS))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [windowed, durationMs])
  const [scrubbing, setScrubbing] = useState(false)
  const overviewAt = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setFrom(around(clamp((e.clientX - r.left) / r.width) * durationMs))
  }
  const step = (ms: number) => onPreview(Math.round(clamp(timeMs + ms, 0, durationMs - 1)))
  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect()
    return Math.min(durationMs - 1, Math.round((from + clamp((clientX - r.left) / r.width) * (to - from)) / 100) * 100)
  }
  const pct = (ms: number) => `${((ms - from) / (to - from)) * 100}%`
  const inside = (ms: number) => ms >= from && ms <= to
  const index = doc.slides.indexOf(slide)
  const said = segmentAt(transcript, timeMs)
  return (
    <section aria-labelledby="frame-heading" className={`w-full max-w-2xl p-4 ${CARD}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="frame-heading" className="text-sm font-semibold">
          Frame for slide {index + 1} <span className="font-normal text-zinc-500 tabular-nums">· {duration(timeMs)}</span>
        </h2>
        <div className="flex gap-1">
          <button type="button" onClick={() => step(-1000)} className={buttonClass('secondary', 'sm')} aria-label="One second earlier">
            −1s
          </button>
          <button type="button" onClick={() => step(1000)} className={buttonClass('secondary', 'sm')} aria-label="One second later">
            +1s
          </button>
        </div>
      </div>
      <div ref={scroller}>
      {windowed && (
        <div
          role="presentation"
          className="relative mt-3 h-2 cursor-grab touch-none rounded-full bg-zinc-100 active:cursor-grabbing"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            setScrubbing(true)
            overviewAt(e)
          }}
          onPointerMove={(e) => scrubbing && overviewAt(e)}
          onPointerUp={() => setScrubbing(false)}
          onPointerCancel={() => setScrubbing(false)}
        >
          <span aria-hidden className="absolute inset-y-0 rounded-full bg-brand-100 ring-1 ring-brand-500/40" style={{ left: `${(from / durationMs) * 100}%`, width: `${(WINDOW_MS / durationMs) * 100}%` }} />
          {doc.slides.map((s) =>
            s.photo.timeMs === null ? null : (
              <span key={s.id} aria-hidden className={`absolute top-0 size-2 -translate-x-1/2 rounded-full ${s.id === slide.id ? 'bg-brand-600' : 'bg-zinc-400'}`} style={{ left: `${(s.photo.timeMs / durationMs) * 100}%` }} />
            ),
          )}
        </div>
      )}
      <div
        ref={track}
        className="relative mt-3 h-14 cursor-pointer touch-none rounded-2xl bg-zinc-100 select-none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragging(true)
          onPreview(at(e.clientX))
        }}
        onPointerMove={(e) => dragging && onPreview(at(e.clientX))}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
      >
        <Filmstrip from={from} to={to} width={width} />
        {transcript
          .filter((s) => s.endMs > from && s.startMs < to)
          .map((s) => (
            <span
              key={s.startMs}
              aria-hidden
              className={`absolute inset-y-2 overflow-hidden rounded-xl px-2 py-1 text-[11px] leading-tight ${said === s ? 'bg-brand-100/90 text-brand-700' : 'bg-white/85 text-zinc-600'}`}
              style={{ left: `calc(${pct(Math.max(from, s.startMs))} + 2px)`, width: `calc(${pct(from + Math.min(to, s.endMs) - Math.max(from, s.startMs))} - 4px)` }}
            >
              <span className="line-clamp-2">{s.text}</span>
            </span>
          ))}
        {doc.slides.map((s, i) =>
          s.id === slide.id || s.photo.timeMs === null || !inside(s.photo.timeMs) ? null : (
            <button
              key={s.id}
              type="button"
              aria-label={`Slide ${i + 1} at ${duration(s.photo.timeMs)}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onPick(s.id)}
              className="absolute -bottom-3 flex size-6 -translate-x-1/2 items-center justify-center rounded-full border border-zinc-200 bg-white text-[11px] font-semibold text-zinc-600 hover:border-brand-500 max-lg:size-8"
              style={{ left: pct(s.photo.timeMs) }}
            >
              {i + 1}
            </button>
          ),
        )}
        <div
          role="slider"
          tabIndex={0}
          aria-label={`Frame for slide ${index + 1}`}
          aria-valuemin={0}
          aria-valuemax={Math.round(durationMs / 100) / 10}
          aria-valuenow={Math.round(timeMs / 100) / 10}
          aria-valuetext={`${duration(timeMs)}: ${said.text}`}
          onKeyDown={(e) => {
            const by = e.shiftKey ? 100 : 1000
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              e.stopPropagation()
              step(e.key === 'ArrowLeft' ? -by : by)
            }
          }}
          className="absolute -top-1.5 -bottom-1.5 w-1.5 -translate-x-1/2 rounded-full bg-brand-600 outline-none after:absolute after:-inset-x-4 after:inset-y-0 focus-visible:ring-4 focus-visible:ring-brand-100"
          style={{ left: pct(timeMs), visibility: inside(timeMs) ? undefined : 'hidden' }}
        >
          <span className="absolute -top-6 left-1/2 -translate-x-1/2 rounded-full bg-brand-600 px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">{index + 1}</span>
        </div>
      </div>
      </div>
      <p className="mt-5 text-sm text-zinc-600">
        <span className="font-medium text-zinc-900">At {duration(timeMs)} you said:</span> “{said.text}”
      </p>
      {previewMs !== null && (
        <div className="mt-3 border-t border-zinc-100 pt-3">
          <PreviewBar ms={previewMs} saving={saving} onCancel={onCancel} onSave={onSave} />
        </div>
      )}
    </section>
  )
}
