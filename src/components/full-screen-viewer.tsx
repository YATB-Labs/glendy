// Anything as large as the window allows, over the page or a dialog: a picture that zooms to a point and drags, or a body
// with controls of its own, such as a player, with a filmstrip to go from one to the next. FeedPreview shows slides in it,
// and FileViewer (file-viewer.tsx) files.
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { Chevron, useSize } from '#/components/carousel-editor/shared'
import { useI18n } from '#/i18n/react'
import { FIT, clampPan, zoomAt, type PanZoom, type Size } from '#/lib/pan-zoom'
import { clampSlideIndex } from '#/lib/safe-zones'

const TAP_ZOOM = 2.5
const ZOOM_STEP = 1.5
const KEY_PAN = 80
const SWIPE = 40
/** Of a picture in the filmstrip. */
export const THUMB_HEIGHT = 64

const NOTHING: Size = { width: 0, height: 0 }

const ROUND = 'flex cursor-pointer items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-brand-500'
const NAV = `${ROUND} absolute top-1/2 size-11 -translate-y-1/2 bg-zinc-800/90 text-white hover:bg-zinc-700 aria-disabled:cursor-default aria-disabled:opacity-30`

/** A round button in the viewer's top row. */
export const VIEWER_BUTTON = `${ROUND} size-11 bg-zinc-800 hover:bg-zinc-700`

type Point = { x: number; y: number }

export type ViewerItem = {
  id: string
  /** Names it while it shows. */
  label: string
  /** Names its button in the filmstrip. */
  goLabel: string
  thumb: ReactNode
} & (
  | {
      /** The size it has at zoom 1. */
      fit: (viewport: Size) => Size
      /** Draws it at its zoomed size, so that text stays sharp. */
      draw: (size: Size) => ReactNode
    }
  | { body: ReactNode }
)

export function FullScreenViewer({
  label,
  items,
  index,
  words,
  heading,
  actions,
  onGo,
  onClose,
}: {
  label: string
  items: ViewerItem[]
  index: number
  words: { previous: string; next: string; position: string; role?: string }
  /** What is on show, beside its place in the row. */
  heading?: ReactNode
  /** Buttons for what is on show, beside the one that closes. */
  actions?: ReactNode
  onGo: (to: number) => void
  onClose: () => void
}) {
  const { t, locale } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const [viewRef, viewport] = useSize<HTMLDivElement>()
  const [pan, setPan] = useState<PanZoom>(FIT)
  const [dragging, setDragging] = useState(false)
  const pointers = useRef(new Map<number, Point>())
  // From the first finger down to the last one up: how far it went, and whether a second finger joined.
  const gesture = useRef({ dx: 0, travelled: 0, pinched: false })

  const count = items.length
  const item = items[index]
  const picture = 'draw' in item ? item : null
  const fitted = picture?.fit(viewport) ?? NOTHING
  const settled = (p: PanZoom) => clampPan(p, fitted, viewport)
  const at = settled(pan)
  const zoomed = at.zoom > 1

  useEffect(() => {
    dialog.current?.showModal()
    viewRef.current?.focus()
  }, [viewRef])

  const center: Point = { x: viewport.width / 2, y: viewport.height / 2 }
  const zoomTo = (zoom: number, p: Point) => setPan((from) => settled(zoomAt(settled(from), zoom, p.x, p.y)))
  // From the zoom in the update, not the one drawn: both fingers of a pinch move before the next render.
  const zoomBy = (factor: number, p = center) =>
    setPan((from) => {
      const now = settled(from)
      return settled(zoomAt(now, now.zoom * factor, p.x, p.y))
    })
  const panBy = (dx: number, dy: number) =>
    setPan((from) => {
      const p = settled(from)
      return settled({ ...p, x: p.x + dx, y: p.y + dy })
    })

  function go(to: number) {
    const next = clampSlideIndex(to, count)
    if (next === index) return
    // What has the focus leaves with its item, and the keys would go with it.
    if (viewRef.current?.contains(document.activeElement)) viewRef.current.focus()
    setPan(FIT)
    onGo(next)
  }

  const pointOf = (e: { clientX: number; clientY: number }): Point => {
    const box = viewRef.current!.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !picture) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (pointers.current.size === 0) gesture.current = { dx: 0, travelled: 0, pinched: false }
    else gesture.current.pinched = true
    pointers.current.set(e.pointerId, pointOf(e))
    setDragging(true)
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const from = pointers.current.get(e.pointerId)
    if (!from) return
    const to = pointOf(e)
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1]
    pointers.current.set(e.pointerId, to)
    if (other) {
      const apart = Math.hypot(from.x - other.x, from.y - other.y)
      if (apart > 0) zoomBy(Math.hypot(to.x - other.x, to.y - other.y) / apart, { x: (to.x + other.x) / 2, y: (to.y + other.y) / 2 })
      return
    }
    gesture.current.dx += to.x - from.x
    gesture.current.travelled += Math.hypot(to.x - from.x, to.y - from.y)
    if (zoomed) panBy(to.x - from.x, to.y - from.y)
  }

  function onPointerEnd(e: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(e.pointerId) || pointers.current.size > 0) return
    setDragging(false)
    const { dx, travelled, pinched } = gesture.current
    if (e.type === 'pointercancel' || pinched) return
    if (travelled < 5) zoomTo(zoomed ? 1 : TAP_ZOOM, pointOf(e))
    else if (!zoomed && Math.abs(dx) > SWIPE) go(index + (dx < 0 ? 1 : -1))
  }

  // React listens to wheel passively, which can't stop the browser from zooming the page on a trackpad pinch.
  const onWheel = useEffectEvent((e: WheelEvent) => {
    if (!picture) return
    e.preventDefault()
    if (e.ctrlKey || e.metaKey) zoomBy(Math.exp(-e.deltaY * 0.01), pointOf(e))
    else if (zoomed) panBy(-e.deltaX, -e.deltaY)
  })
  useEffect(() => {
    const view = viewRef.current
    const listener = (e: WheelEvent) => onWheel(e)
    view?.addEventListener('wheel', listener, { passive: false })
    return () => view?.removeEventListener('wheel', listener)
  }, [viewRef])

  function onKeyDown(e: KeyboardEvent) {
    const arrow = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]
    // An audio player's own keys.
    if (e.target instanceof HTMLMediaElement && e.key !== 'Escape') return
    // Escape is handled here, not by the browser: one press can close every dialog that is open.
    if (e.key === 'Escape') {
      if (zoomed) setPan(FIT)
      else dialog.current?.close()
    } else if (e.metaKey || e.ctrlKey || e.altKey) return
    else if (picture && (e.key === '+' || e.key === '=')) zoomBy(ZOOM_STEP)
    else if (picture && e.key === '-') zoomBy(1 / ZOOM_STEP)
    else if (picture && e.key === '0') setPan(FIT)
    else if (arrow && zoomed) panBy(arrow[0] * KEY_PAN, arrow[1] * KEY_PAN)
    else if (arrow?.[0]) go(index - arrow[0])
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <dialog
      ref={dialog}
      aria-label={label}
      onClose={(e) => {
        // React passes it on to a dialog this one is in, which would close too.
        e.stopPropagation()
        onClose()
      }}
      onKeyDown={onKeyDown}
      className="fixed inset-0 m-0 size-full max-h-none max-w-none overflow-hidden bg-zinc-950 p-0 text-white outline-none"
    >
      {/* Takes focus on a click between the controls, so the keys keep working. */}
      <div tabIndex={-1} className="flex size-full flex-col outline-none">
        <div className="flex flex-none items-center justify-between gap-2 p-3">
          <div className={`flex min-w-0 items-center gap-3 ${heading ? 'flex-1' : ''}`}>
            {(count > 1 || !heading) && (
              <span aria-live="polite" className="min-w-11 flex-none text-sm text-zinc-300 tabular-nums">
                <span aria-hidden>
                  {index + 1} / {count}
                </span>
                <span className="sr-only">{words.position}</span>
              </span>
            )}
            {heading}
          </div>
          {picture && (
            <div role="group" aria-label={t('editor.zoom')} className={`flex items-center rounded-full bg-zinc-800 text-sm ${heading ? 'max-sm:hidden' : ''}`}>
              <button type="button" aria-label={t('editor.zoomOut')} onClick={() => zoomBy(1 / ZOOM_STEP)} className={`${ROUND} size-11 hover:bg-zinc-700`}>
                −
              </button>
              <output aria-label={t('editor.zoomLevel')} className="w-12 text-center tabular-nums">
                {new Intl.NumberFormat(locale, { style: 'percent' }).format(at.zoom)}
              </output>
              <button type="button" aria-label={t('editor.zoomIn')} onClick={() => zoomBy(ZOOM_STEP)} className={`${ROUND} size-11 hover:bg-zinc-700`}>
                +
              </button>
              <button type="button" onClick={() => setPan(FIT)} className={`${ROUND} h-11 px-4 hover:bg-zinc-700`}>
                {t('editor.zoomFit')}
              </button>
            </div>
          )}
          <div className="flex flex-none gap-2">
            {actions}
            <button type="button" aria-label={t('common.close')} onClick={() => dialog.current?.close()} className={VIEWER_BUTTON}>
              <span aria-hidden className="text-xl">
                ×
              </span>
            </button>
          </div>
        </div>

        <div dir="ltr" className="relative min-h-0 flex-1">
          <div
            ref={viewRef}
            tabIndex={0}
            role="group"
            aria-roledescription={words.role}
            aria-label={item.label}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            className={`relative size-full overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 ${!picture ? '' : `touch-none select-none ${zoomed ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'}`}`}
          >
            {'body' in item && (
              <div key={item.id} className="size-full">
                {item.body}
              </div>
            )}
            {picture && fitted.width > 0 && (
              <div key={item.id} className="pointer-events-none absolute top-0 start-0" style={{ transform: `translate(${at.x}px, ${at.y}px)` }}>
                {picture.draw({ width: fitted.width * at.zoom, height: fitted.height * at.zoom })}
              </div>
            )}
          </div>
          {count > 1 && (
            <>
              {/* aria-disabled, not disabled: a disabled button that has focus swallows the keys. */}
              <button type="button" aria-label={words.previous} aria-disabled={index === 0} onClick={() => go(index - 1)} className={`${NAV} start-3`}>
                <Chevron flip />
              </button>
              <button type="button" aria-label={words.next} aria-disabled={index === count - 1} onClick={() => go(index + 1)} className={`${NAV} end-3`}>
                <Chevron />
              </button>
            </>
          )}
        </div>

        {count > 1 && (
          <div dir="ltr" className="flex-none overflow-x-auto p-3">
            <div className="mx-auto flex w-max gap-2">
              {items.map((other, i) => (
                <button
                  key={other.id}
                  ref={i === index ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined}
                  type="button"
                  aria-label={other.goLabel}
                  title={other.goLabel}
                  aria-current={i === index}
                  onClick={() => go(i)}
                  className={`cursor-pointer overflow-hidden rounded-lg outline-offset-2 transition-opacity focus-visible:outline-2 focus-visible:outline-white ${i === index ? 'outline-2 outline-brand-500' : 'opacity-55 hover:opacity-100'}`}
                >
                  <span className="pointer-events-none block">{other.thumb}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </dialog>
  )
}
