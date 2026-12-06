// The board's freeform canvas (docs/design/carousel-boards.md, PR 6): every carousel on the board with its slides, on
// one surface. Scroll or drag the background to pan, ⌘-scroll or the zoom buttons to zoom. Dragging a carousel moves
// it, saved on release. A click on a slide, or on a carousel's title, tags it in the message box, and shift-click adds
// to the tags (PR 7b). A double-click, or Enter, opens its editor.
import { Link, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useEffectEvent, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { MiniButton, useSize } from '#/components/carousel-editor/shared'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, FormError } from '#/components/ui'
import { HEADER_H, SLIDE_GAP, SLIDE_W, boardLayout, fitView, zoomAt, type Box, type View } from '#/lib/board-canvas'
import { ASPECT_RATIO } from '#/lib/carousel-doc'
import type { CanvasCarousel } from '#/server/carousel/carousels'
import { placeCarousel } from '#/server/carousel/functions'

const STATUS: Record<CanvasCarousel['status'], string | null> = { generating: 'Drafting…', failed: "Couldn't write it", draft: null }

type Spot = { x: number; y: number }
type Drag = { id: string; pointer: number; x: number; y: number; from: Spot; zoom: number; moved: boolean }

/** Where the dragged carousel is now, in whole world units. */
const spotOf = (d: Drag, e: { clientX: number; clientY: number }): Spot => ({
  x: Math.round(d.from.x + (e.clientX - d.x) / d.zoom),
  y: Math.round(d.from.y + (e.clientY - d.y) / d.zoom),
})

/** A slide or carousel the canvas shows as tagged gets this ring. */
const TAGGED = 'ring-2 ring-brand-500'
const HOVER = 'group-hover:ring-2 group-hover:ring-brand-500/40'

export function BoardCanvas({
  boardId,
  carousels,
  tagged,
  onTag,
}: {
  boardId: string
  carousels: CanvasCarousel[]
  /** The keys tagged in the message box: carousel and slide ids. */
  tagged: ReadonlySet<string>
  /** A click on a carousel or slide, by its key, or on empty canvas (null). */
  onTag: (key: string | null, shift: boolean) => void
}) {
  const place = useServerFn(placeCarousel)
  const navigate = useNavigate()
  const [ref, size] = useSize<HTMLDivElement>()
  // Where the creator dropped carousels, ahead of the server.
  const [dropped, setDropped] = useState<ReadonlyMap<string, Spot>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const placed = carousels.map((c) => ({ ...c, ...dropped.get(c.id) }))
  const boxes = boardLayout(placed)
  // Null until the creator pans, zooms or drags: until then the canvas fits every carousel as they come and grow.
  const [view, setView] = useState<View | null>(null)
  const v = view ?? fitView(boxes, size)

  const pan = useRef<{ pointer: number; x: number; y: number; view: View; moved: boolean } | null>(null)
  const drag = useRef<Drag | null>(null)
  // A drag ends with a click on the carousel, which must not tag it.
  const dragged = useRef(false)
  // Each carousel's newest drag, so a failed save only takes back the drag the creator made last.
  const latest = useRef(new Map<string, number>())

  const onWheel = useEffectEvent((e: WheelEvent) => {
    e.preventDefault()
    const r = ref.current!.getBoundingClientRect()
    setView((prev) => {
      const at = prev ?? v
      if (!(e.ctrlKey || e.metaKey)) return { ...at, cx: at.cx + e.deltaX / at.zoom, cy: at.cy + e.deltaY / at.zoom }
      return zoomAt(at, Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top, size)
    })
  })
  // Wheel needs a non-passive listener to stop the page from scrolling or zooming.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ref])

  function startDrag(e: ReactPointerEvent, id: string, box: Box) {
    e.stopPropagation()
    dragged.current = false
    if (e.button !== 0) return
    drag.current = { id, pointer: e.pointerId, x: e.clientX, y: e.clientY, from: { x: box.x, y: box.y }, zoom: v.zoom, moved: false }
  }

  function moveDrag(e: ReactPointerEvent) {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved) {
      e.currentTarget.setPointerCapture(e.pointerId)
      // The view holds still while a carousel moves.
      setView(v)
    }
    d.moved = true
    setDropped((m) => new Map(m).set(d.id, spotOf(d, e)))
  }

  /** A drag the system cancelled puts the carousel back. */
  function cancelDrag(e: ReactPointerEvent) {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    drag.current = null
    if (d.moved) setDropped((m) => new Map(m).set(d.id, d.from))
  }

  function endDrag(e: ReactPointerEvent) {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    drag.current = null
    if (!d.moved) return
    dragged.current = true
    const spot = spotOf(d, e)
    const n = (latest.current.get(d.id) ?? 0) + 1
    latest.current.set(d.id, n)
    setDropped((m) => new Map(m).set(d.id, spot))
    setError(null)
    void place({ data: { carouselId: d.id, ...spot } })
      .catch(() => null)
      .then((result) => {
        if (result?.ok || latest.current.get(d.id) !== n) return
        // Back where it was, which for one the canvas placed is the same spot as no spot.
        setDropped((m) => new Map(m).set(d.id, d.from))
        setError("Couldn't move it there. Try again.")
      })
  }

  return (
    <div
      ref={ref}
      data-board-canvas
      className={`relative h-[70vh] min-h-96 touch-none overflow-hidden overscroll-none bg-zinc-50! select-none ${CARD}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        pan.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, view: v, moved: false }
      }}
      onPointerMove={(e) => {
        const p = pan.current
        if (!p || p.pointer !== e.pointerId) return
        const dx = e.clientX - p.x
        const dy = e.clientY - p.y
        if (!p.moved && Math.hypot(dx, dy) < 4) return
        if (!p.moved) e.currentTarget.setPointerCapture(e.pointerId)
        p.moved = true
        setView({ ...p.view, cx: p.view.cx - dx / p.view.zoom, cy: p.view.cy - dy / p.view.zoom })
      }}
      onPointerUp={(e) => {
        const p = pan.current
        if (!p || p.pointer !== e.pointerId) return
        pan.current = null
        // A click on empty canvas, not a pan.
        if (!p.moved) onTag(null, e.shiftKey)
      }}
      onPointerCancel={(e) => pan.current?.pointer === e.pointerId && (pan.current = null)}
    >
      <div
        className={`absolute top-0 left-0 origin-top-left ${size.width ? '' : 'invisible'}`}
        style={{ transform: `translate(${size.width / 2 - v.cx * v.zoom}px, ${size.height / 2 - v.cy * v.zoom}px) scale(${v.zoom})` }}
      >
        {placed.map((c, i) => {
          const box = boxes[i]
          const title = c.title || 'Untitled carousel'
          const open = () => void navigate({ to: '/carousels/$boardId/$carouselId', params: { boardId, carouselId: c.id } })
          return (
            // The header comes last so it reads after the slides, and shows on top.
            <Link
              key={c.id}
              to="/carousels/$boardId/$carouselId"
              params={{ boardId, carouselId: c.id }}
              aria-label={title}
              draggable={false}
              onDragStart={(e) => e.preventDefault()}
              data-tagged={tagged.has(c.id) || undefined}
              onClick={(e) => {
                if (dragged.current) {
                  dragged.current = false
                  return e.preventDefault()
                }
                // Enter on the focused card opens it, and so does ⌘-click, in a new tab.
                if (e.detail === 0 || e.metaKey || e.ctrlKey) return
                e.preventDefault()
                onTag((e.target as Element).closest('[data-slide]')?.getAttribute('data-slide') ?? c.id, e.shiftKey)
              }}
              // Two quick shift- or ⌘-clicks only tag.
              onDoubleClick={(e) => !(e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) && open()}
              onPointerDown={(e) => startDrag(e, c.id, box)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={cancelDrag}
              className={`group absolute flex cursor-grab flex-col-reverse rounded-xl ${tagged.has(c.id) ? `${TAGGED} ring-offset-4 ring-offset-zinc-50` : ''} focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500 active:cursor-grabbing`}
              style={{ left: box.x, top: box.y, width: box.width }}
            >
              <div aria-hidden className="flex" style={{ gap: SLIDE_GAP }}>
                {c.slides.length ? (
                  c.slides.map((s) => (
                    <div key={s.id} data-slide={s.id} data-tagged={tagged.has(s.id) || undefined} className={`overflow-hidden rounded-xl shadow-soft ${tagged.has(s.id) ? TAGGED : HOVER}`}>
                      <CarouselSlide slide={s} aspect={c.aspect} width={SLIDE_W} photoSrc={(id) => photoUrl(boardId, id)} />
                    </div>
                  ))
                ) : (
                  <div className={`flex items-center justify-center rounded-xl border border-zinc-100 bg-white ${HOVER}`} style={{ width: SLIDE_W, height: SLIDE_W / ASPECT_RATIO[c.aspect] }}>
                    <GlendyMark size={48} mood={c.status === 'failed' ? 'error' : 'thinking'} />
                  </div>
                )}
              </div>
              <div className="flex flex-col justify-center px-1" style={{ height: HEADER_H }}>
                <p className="truncate text-sm font-medium text-zinc-900">{title}</p>
                <p className={`truncate text-xs ${c.status === 'failed' ? 'text-red-700' : 'text-zinc-500'}`}>{STATUS[c.status] ?? `${c.slides.length} slides`}</p>
              </div>
            </Link>
          )
        })}
      </div>
      <div className="absolute bottom-3 left-3 max-w-[60%] empty:hidden">
        <FormError message={error} />
      </div>
      <div
        role="group"
        aria-label="Zoom"
        className="absolute right-3 bottom-3 flex items-center gap-1 rounded-full border border-zinc-100 bg-white p-1 shadow-soft"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <MiniButton label="Zoom out" onClick={() => setView(zoomAt(v, 1 / 1.25, size.width / 2, size.height / 2, size))}>
          −
        </MiniButton>
        <span aria-label="Zoom level" className="w-12 text-center text-xs font-medium text-zinc-700 tabular-nums">
          {Math.round(v.zoom * 100)}%
        </span>
        <MiniButton label="Zoom in" onClick={() => setView(zoomAt(v, 1.25, size.width / 2, size.height / 2, size))}>
          +
        </MiniButton>
        <button type="button" onClick={() => setView(null)} className="h-11 rounded-full px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 lg:h-7">
          Fit
        </button>
      </div>
    </div>
  )
}
