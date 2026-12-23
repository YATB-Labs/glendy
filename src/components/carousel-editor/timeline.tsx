// Pick a frame (docs/design/carousel-editor.md, "Pick a frame: the timeline"): the source video as one track with a
// handle at the selected photo layer's moment. Moving it only previews; Use this moment cuts the frame on the server
// and puts it in the layer.
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { duration } from '#/components/carousel'
import { coverBox, photoLookStyle, type PhotoLook } from '#/lib/carousel-geometry'
import { CARD, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { Crop } from '#/lib/carousel-doc'
import { clamp, segmentAt, useSize, useSource } from './shared'

/** Longer videos show a window of this much around the handle, so each line is wide enough to read. */
const WINDOW_MS = 30_000

/** The source video paused at a moment, covering a photo layer's box the way its photo would. */
export function PreviewVideo({ src, timeMs, crop, width, height, look }: { src: string; timeMs: number; crop: Crop; width: number; height: number; look?: PhotoLook }) {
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
  const lookStyle = photoLookStyle(look)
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
      style={box ? { width: box.w, height: box.h, left: box.left, top: box.top, ...lookStyle } : { visibility: 'hidden' }}
    />
  )
}

type PreviewBarProps = { ms: number; saving: boolean; onCancel: () => void; onSave: () => void; oneLine?: boolean; saveLabel?: string }

export function PreviewBar({ ms, saving, onCancel, onSave, oneLine, saveLabel }: PreviewBarProps) {
  const { t, rich } = useI18n()
  return (
    <div role="status" className={`flex items-center justify-end gap-2 text-sm whitespace-nowrap ${oneLine ? '' : 'flex-wrap'}`}>
      <span className="me-auto text-zinc-700">
        {rich('editor.previewing', { time: <span className="font-semibold tabular-nums">{duration(ms)}</span> })}
      </span>
      <button type="button" onClick={onCancel} disabled={saving} className={buttonClass('secondary', 'sm')}>
        {t('common.cancel')}
      </button>
      <button type="button" onClick={onSave} disabled={saving} className={buttonClass('primary', 'sm')}>
        {saving ? t('editor.previewSaving') : (saveLabel ?? t('editor.previewUse'))}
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
  /** The number of the slide the photo layer is on. */
  slideNumber: number
  /** The video moment the layer's photo shows. */
  momentMs: number
  previewMs: number | null
  saving: boolean
  onPreview: (ms: number) => void
  onCancel: () => void
  onSave: () => void
}

export function FrameTimeline({ slideNumber, momentMs, previewMs, saving, onPreview, onCancel, onSave }: TimelineProps) {
  const { t, rich } = useI18n()
  const { durationMs, transcript } = useSource()
  const timeMs = previewMs ?? momentMs
  const label = t('editor.timelineLabel', { number: slideNumber })
  const said = segmentAt(transcript, timeMs)?.text ?? t('editor.noSpeech')
  return (
    <section aria-labelledby="frame-heading" className={`w-full max-w-2xl p-4 ${CARD}`}>
      <h2 id="frame-heading" className="text-sm font-semibold">
        {label} <span className="font-normal text-zinc-500 tabular-nums">· {duration(timeMs)}</span>
      </h2>
      <Scrubber
        durationMs={durationMs}
        timeMs={timeMs}
        label={label}
        valueText={`${duration(timeMs)}: ${said}`}
        badge={slideNumber}
        onPreview={onPreview}
        filmstrip={(from, to, width) => <Filmstrip from={from} to={to} width={width} />}
      />
      <p className="mt-5 text-sm text-zinc-600">
        {rich('editor.saidAt', { time: duration(timeMs), words: said, b: (words) => <span className="font-medium text-zinc-900">{words}</span> })}
      </p>
      {previewMs !== null && (
        <div className="mt-3 border-t border-zinc-100 pt-3">
          <PreviewBar ms={previewMs} saving={saving} onCancel={onCancel} onSave={onSave} />
        </div>
      )}
    </section>
  )
}

type ScrubberProps = {
  durationMs: number
  timeMs: number
  label: string
  valueText: string
  /** What the handle's tag says, if anything. */
  badge?: ReactNode
  onPreview: (ms: number) => void
  /** The frames behind the track, for the window [from, to] shown at `width` pixels. */
  filmstrip: (from: number, to: number, width: number) => ReactNode
}

/** A video as one track with a handle at `timeMs`: drag, click or the arrow keys move it. A video over WINDOW_MS shows a
 *  window around the handle, panned by the bar above it or the wheel. */
export function Scrubber({ durationMs, timeMs, label, valueText, badge, onPreview, filmstrip }: ScrubberProps) {
  const [track, { width }] = useSize<HTMLDivElement>()
  const [dragging, setDragging] = useState(false)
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
  return (
    <div ref={scroller} dir="ltr">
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
          <span aria-hidden className="absolute top-0 size-2 -translate-x-1/2 rounded-full bg-brand-600" style={{ left: `${(timeMs / durationMs) * 100}%` }} />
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
        {filmstrip(from, to, width)}
        <div
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={Math.round(durationMs / 100) / 10}
          aria-valuenow={Math.round(timeMs / 100) / 10}
          aria-valuetext={valueText}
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
          {badge !== undefined && <span className="absolute -top-6 left-1/2 -translate-x-1/2 rounded-full bg-brand-600 px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">{badge}</span>}
        </div>
      </div>
    </div>
  )
}
