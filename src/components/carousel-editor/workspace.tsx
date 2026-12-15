// The infinite canvas (docs/design/carousel-editor.md, "Layout" and "Canvas interactions"): every slide in a row in
// world units, pan and zoom, and the current slide drawn editable. Gestures stay local until release and then send
// one op through the editor's callbacks.
import { use, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { CarouselSlide, LayerContent, TurnedCrop, layerBox, photoAspect, photoUrl, textStyles } from '#/components/carousel-slide'
import { ASSET_DRAG } from './uploads'
import { ASPECT_RATIO, MAX_TEXT, round, type Aspect, type CarouselDoc, type Layer, type LayerPatch, type PhotoLayer, type Slide, type TextLayer } from '#/lib/carousel-doc'
import { cropFor, cropFrame, placePhoto, resizeFrame, rotate, turn, type Frame, type Vec } from '#/lib/carousel-geometry'
import { liveSlotOf, type LiveSlots } from '#/lib/live-work'
import { SlideSlot } from './live-slots'
import { MiniButton, Photos, clamp, layerLabel, layerSelection, useSize, useSource, type Selection } from './shared'
import { PreviewVideo } from './timeline'

// Every slide is SLIDE_W world units wide, in one row with GAP between.
const SLIDE_W = 400
const GAP = 80
const HEADER = 48
const MIN_ZOOM = 0.15
const MAX_ZOOM = 4
type View = { zoom: number; cx: number; cy: number }

type WorkspaceProps = {
  doc: CarouselDoc
  /** The focused slide, drawn editable, or null when the creator clicked off every slide. */
  current: string | null
  showZoom: boolean
  /** A phone: the canvas refits when a sheet opens or closes. */
  touch: boolean
  onPick: (id: string) => void
  onBackground: () => void
  onAdd: () => void
  /** Drawn over each slide, such as the shimmer while its captions come off. */
  overlay: (slide: Slide) => ReactNode
  renderCurrent: (width: number) => ReactNode
  /** Beside the focused slide's label, such as Explore takes. */
  currentAction?: ReactNode
  /** A slide to outline, such as the one a number in "Add this photo to which slide?" points at. */
  outlined?: string | null
  /** An Uploads tile dropped on a slide, at fractions of its width and height, with the tile's asset as JSON. */
  onDropAsset?: (slideId: string, at: { x: number; y: number }, asset: string) => void
  /** The slides Glendy works on from the chat, drawn as it works, the focused one too. */
  live?: LiveSlots
  /** A live slot has drawn its last layer. */
  onDrawn?: (key: string) => void
}

/** Every slide on one surface, like Canva: scroll or drag the background to pan, pinch or ⌘-scroll to zoom. */
export function Workspace({ doc, current, showZoom, touch, onPick, onBackground, onAdd, overlay, renderCurrent, currentAction, outlined, onDropAsset, live = {}, onDrawn }: WorkspaceProps) {
  const { conversionId } = useSource()
  const [ref, size] = useSize<HTMLDivElement>()
  const height = SLIDE_W / ASPECT_RATIO[doc.aspect]
  const index = doc.slides.findIndex((s) => s.id === current)
  const slideX = (i: number) => i * (SLIDE_W + GAP)
  const fit = (i: number): View => {
    const zoom = clamp(Math.min((size.height - HEADER - 48) / height, (size.width - 48) / SLIDE_W), MIN_ZOOM, MAX_ZOOM)
    return { zoom, cx: slideX(i) + SLIDE_W / 2, cy: height / 2 - HEADER / 2 / zoom }
  }
  // Pans the current slide into view if any of it is off screen. A slide already on screen stays put.
  const follow = (v: View): View => {
    if (index < 0) return v
    const left = (slideX(index) - v.cx) * v.zoom + size.width / 2
    return left < 0 || left + SLIDE_W * v.zoom > size.width ? { ...v, cx: slideX(index) + SLIDE_W / 2 } : v
  }
  const [view, setView] = useState<View | null>(null)
  const [focused, setFocused] = useState(current)
  const [fitted, setFitted] = useState({ width: 0, height: 0, aspect: doc.aspect })
  // Fit on first measure, when the shape changes, and on phones when a sheet opens or closes. On desktop the inspector
  // and the timeline come and go with the focused slide, and the slides stay where they were on screen.
  if (size.width > 0 && (fitted.width === 0 || doc.aspect !== fitted.aspect || (touch && size.height !== fitted.height))) {
    setFitted({ width: size.width, height: size.height, aspect: doc.aspect })
    setView(fit(Math.max(index, 0)))
  } else if (view && (size.width !== fitted.width || size.height !== fitted.height)) {
    setFitted({ width: size.width, height: size.height, aspect: doc.aspect })
    setView(follow({ ...view, cx: view.cx + (size.width - fitted.width) / 2 / view.zoom, cy: view.cy + (size.height - fitted.height) / 2 / view.zoom }))
  }
  if (view && focused !== current) {
    setFocused(current)
    setView(follow(view))
  }
  // Glendy's cursor is followed like a teammate's: a slide it starts on off screen pans the slides it works on into
  // view, zoomed out to fit them if need be. Slides it leaves, or the creator panning away, move nothing.
  const onScreen = (v: View, i: number) => (slideX(i) - v.cx) * v.zoom + size.width / 2 >= 0 && (slideX(i) + SLIDE_W - v.cx) * v.zoom + size.width / 2 <= size.width
  const working = doc.slides.flatMap((s, i) => (live[s.id]?.work ? [i] : []))
  const [followed, setFollowed] = useState<number[]>([])
  if (view && working.join() !== followed.join()) {
    setFollowed(working)
    if (working.some((i) => !followed.includes(i) && !onScreen(view, i))) {
      const [first, last] = [Math.min(...working), Math.max(...working)]
      const span = slideX(last) + SLIDE_W - slideX(first)
      const zoom = clamp(Math.min(view.zoom, (size.width - 48) / span), MIN_ZOOM, MAX_ZOOM)
      setView({ zoom, cx: slideX(first) + span / 2, cy: height / 2 - HEADER / 2 / zoom })
    }
  }

  const zoomAt = (v: View, factor: number, px: number, py: number): View => {
    const zoom = clamp(v.zoom * factor, MIN_ZOOM, MAX_ZOOM)
    const wx = (px - size.width / 2) / v.zoom + v.cx
    const wy = (py - size.height / 2) / v.zoom + v.cy
    return { zoom, cx: wx - (px - size.width / 2) / zoom, cy: wy - (py - size.height / 2) / zoom }
  }

  // One pointer on the background (or on a slide outside crop mode) pans once it moves 4px. Two touches pinch.
  const pan = useRef<{ id: number; x: number; y: number; view: View; moved: boolean } | null>(null)
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; view: View; mx: number; my: number } | null>(null)
  const local = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const pinchState = () => {
    const [a, b] = [...touches.current.values()]
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }
  }

  const onWheel = useEffectEvent((e: WheelEvent) => {
    e.preventDefault()
    const { x, y } = local(e)
    setView((v) => {
      if (!v) return v
      if (!(e.ctrlKey || e.metaKey)) return { ...v, cx: v.cx + e.deltaX / v.zoom, cy: v.cy + e.deltaY / v.zoom }
      return zoomAt(v, Math.exp(-e.deltaY * 0.01), x, y)
    })
  })
  // Wheel needs a non-passive listener to stop the page from scrolling or zooming.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ref])

  const v = view
  const sx = (wx: number) => (v ? (wx - v.cx) * v.zoom + size.width / 2 : 0)
  const sy = (wy: number) => (v ? (wy - v.cy) * v.zoom + size.height / 2 : 0)
  const w = v ? SLIDE_W * v.zoom : 0
  const h = v ? height * v.zoom : 0

  return (
    <div
      ref={ref}
      data-workspace
      className="relative min-h-0 flex-1 touch-none overflow-hidden overscroll-none select-none"
      onPointerDownCapture={(e) => {
        if (e.pointerType !== 'touch') return
        touches.current.set(e.pointerId, local(e))
        if (touches.current.size === 2 && view) {
          pan.current = null
          pinch.current = { ...pinchState(), view }
          e.stopPropagation()
        }
      }}
      onPointerMoveCapture={(e) => {
        if (!touches.current.has(e.pointerId)) return
        touches.current.set(e.pointerId, local(e))
        if (!pinch.current || touches.current.size < 2) return
        e.stopPropagation()
        const now = pinchState()
        const start = pinch.current
        const zoomed = zoomAt(start.view, now.dist / start.dist, start.mx, start.my)
        setView({ ...zoomed, cx: zoomed.cx - (now.mx - start.mx) / zoomed.zoom, cy: zoomed.cy - (now.my - start.my) / zoomed.zoom })
      }}
      onPointerUpCapture={(e) => {
        touches.current.delete(e.pointerId)
        if (touches.current.size < 2) pinch.current = null
      }}
      onPointerCancelCapture={(e) => {
        touches.current.delete(e.pointerId)
        if (touches.current.size < 2) pinch.current = null
      }}
      onPointerDown={(e) => {
        if (!view || pinch.current) return
        pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, view, moved: false }
      }}
      onPointerMove={(e) => {
        const p = pan.current
        if (!p || p.id !== e.pointerId || pinch.current) return
        const dx = e.clientX - p.x
        const dy = e.clientY - p.y
        if (!p.moved && Math.hypot(dx, dy) < 4) return
        if (!p.moved) e.currentTarget.setPointerCapture(e.pointerId)
        p.moved = true
        setView({ ...p.view, cx: p.view.cx - dx / p.view.zoom, cy: p.view.cy - dy / p.view.zoom })
      }}
      onPointerUp={(e) => {
        if (pan.current && !pan.current.moved && e.target === e.currentTarget) onBackground()
        pan.current = null
      }}
    >
      {v &&
        doc.slides.map((s, i) => {
          const left = sx(slideX(i))
          if (left > size.width + w || left + w < -w) return null
          const isCurrent = s.id === current
          const slot = liveSlotOf(live, s)
          const dropping = (e: DragEvent) => Boolean(onDropAsset) && e.dataTransfer.types.includes(ASSET_DRAG)
          return (
            <div key={s.id} data-slide={i + 1} className="absolute" style={{ left, top: sy(0) - HEADER, width: w }}>
              <div className="flex h-12 items-center gap-2 pb-2">
                <button
                  type="button"
                  onClick={() => onPick(s.id)}
                  aria-current={isCurrent ? 'true' : undefined}
                  className={`truncate text-xs font-semibold tabular-nums ${isCurrent ? 'text-brand-700' : 'text-zinc-500 hover:text-zinc-900'}`}
                >
                  Slide {i + 1}
                </button>
                {isCurrent && currentAction}
              </div>
              <div
                className={`relative rounded-xl ${outlined === s.id ? 'outline-4 outline-offset-4 outline-brand-500' : ''}`}
                onDragOver={(e) => {
                  if (!dropping(e)) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'copy'
                }}
                onDrop={(e) => {
                  if (!dropping(e)) return
                  e.preventDefault()
                  const r = e.currentTarget.getBoundingClientRect()
                  onDropAsset?.(s.id, { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) }, e.dataTransfer.getData(ASSET_DRAG))
                }}
              >
                {slot ? (
                  <div className={`rounded-xl ${slot.work ? 'ring-2 ring-brand-500 ring-offset-2' : ''}`}>
                    <SlideSlot
                      key={slot.key}
                      slide={slot.slide}
                      under={slot.under}
                      preview
                      work={slot.work}
                      label={`Slide ${i + 1}`}
                      aspect={doc.aspect}
                      photoSrc={(id) => photoUrl(conversionId, id)}
                      onDrawn={() => onDrawn?.(slot.key)}
                    />
                  </div>
                ) : isCurrent ? (
                  renderCurrent(w)
                ) : (
                  <button
                    type="button"
                    aria-label={`Slide ${i + 1}`}
                    onClick={() => onPick(s.id)}
                    className="block overflow-hidden rounded-xl shadow-soft hover:ring-2 hover:ring-brand-500/40 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none"
                  >
                    <CarouselSlide slide={s} aspect={doc.aspect} width={w} photoSrc={(id) => photoUrl(conversionId, id)} />
                  </button>
                )}
                {overlay(s)}
              </div>
            </div>
          )
        })}
      {v && (
        <button
          type="button"
          onClick={onAdd}
          className="absolute flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-zinc-300 text-sm font-medium text-zinc-600 hover:border-brand-500 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-500"
          style={{ left: sx(slideX(doc.slides.length)), top: sy(0), width: w, height: h }}
        >
          <span aria-hidden className="text-xl">
            +
          </span>
          Add slide
        </button>
      )}
      {v && showZoom && (
        <div role="group" aria-label="Zoom" className="absolute right-3 bottom-3 flex items-center gap-1 rounded-full border border-zinc-100 bg-white p-1 shadow-soft">
          <MiniButton label="Zoom out" onClick={() => setView(zoomAt(v, 1 / 1.25, size.width / 2, size.height / 2))}>
            −
          </MiniButton>
          <output aria-label="Zoom level" className="w-12 text-center text-xs font-medium text-zinc-700 tabular-nums">
            {Math.round(v.zoom * 100)}%
          </output>
          <MiniButton label="Zoom in" onClick={() => setView(zoomAt(v, 1.25, size.width / 2, size.height / 2))}>
            +
          </MiniButton>
          <button type="button" onClick={() => setView(fit(Math.max(index, 0)))} className="h-11 rounded-full px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 lg:h-7">
            Fit
          </button>
        </div>
      )}
    </div>
  )
}

/** Text typed in place. Commits once, on blur or Esc, as one layer.update. */
function EditableText({ layer, width, onDone }: { layer: TextLayer; width: number; onDone: (text: string) => void }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!ref.current) return
    ref.current.focus()
    document.getSelection()?.selectAllChildren(ref.current)
  }, [])
  const { block, span } = textStyles(layer, width)
  return (
    <div style={block}>
      <span
        ref={ref}
        role="textbox"
        aria-label="Text"
        aria-multiline
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        onBlur={(e) => onDone(e.currentTarget.innerText.replace(/\n$/, '').slice(0, MAX_TEXT))}
        onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
        className="outline-none"
        style={span}
      >
        {layer.text}
      </span>
    </div>
  )
}


// Snapping (docs/design/carousel-editor.md): a moving layer's left edge, center and right edge snap to the slide's
// center line and its 6% safe margin, within 1.5% of the slide.
const SNAP = 0.015
const SAFE = 0.06
/** The smallest a box gets from its handles, as a fraction of the slide's width. */
const MIN_SIDE = 0.02

/** A layer's box on the slide in pixels, by its center. A text layer's height is measured, since it follows the words. */
const frameOf = (l: Layer, width: number, height: number, measured: number): Frame => {
  const h = l.type === 'text' ? measured : l.h * width
  return { cx: (l.x + l.w / 2) * width, cy: l.y * height + h / 2, w: l.w * width, h, rotation: l.rotation }
}
const scaled = (f: Frame, k: number): Frame => ({ ...f, cx: f.cx * k, cy: f.cy * k, w: f.w * k, h: f.h * k })
/** The fields a box in pixels sets back on its layer. */
const boxOf = (f: Frame, width: number, height: number) => ({ x: round((f.cx - f.w / 2) / width), y: round((f.cy - f.h / 2) / height), w: round(f.w / width), h: round(f.h / width) })
const RESIZE_CURSOR = (hx: number, hy: number) => (hx && hy ? (hx * hy > 0 ? 'cursor-nwse-resize' : 'cursor-nesw-resize') : hx ? 'cursor-ew-resize' : 'cursor-ns-resize')
const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const
const HANDLE = 'pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 touch-none border-2 border-brand-500 bg-white shadow-sm'

type Drag =
  | { kind: 'move'; id: string; start: Vec; from: Layer; heightFrac: number; wasSelected: boolean }
  | { kind: 'resize'; id: string; start: Vec; from: Layer; frame: Frame; hx: number; hy: number }
  | { kind: 'turn'; id: string; start: Vec; center: Vec; from: number }

type CanvasProps = {
  slide: Slide
  aspect: Aspect
  width: number
  /** A moment previewed from the timeline, drawn from the source video in `previewLayer`. */
  previewMs: number | null
  /** The photo layer the previewed moment is for. */
  previewLayer: string | null
  selection: Selection
  onSelect: (selection: Selection) => void
  /** A tap on a layer that did not move it. Phones open the layer stack here. */
  onTap?: () => void
  onPatch: (layer: Layer, patch: LayerPatch) => void
}

/**
 * The editable slide, like Canva: select, drag with snapping guides, resize from any corner or side, turn, type in
 * place, and crop a photo after a double-click.
 */
export function Canvas({ slide, aspect, width, previewMs, previewLayer, selection, onSelect, onTap, onPatch }: CanvasProps) {
  const { conversionId, videoUrl } = useSource()
  const photos = use(Photos)
  const photoSrc = (id: string) => photoUrl(conversionId, id)
  const selected = selection.kind === 'layer' ? selection.id : null
  const editing = selection.kind === 'layer' && selection.editing ? selection.id : null
  const height = width / ASPECT_RATIO[aspect]
  const root = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [moved, setMoved] = useState<{ id: string; patch: LayerPatch } | null>(null)
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] })
  const tap = useRef<{ x: number; y: number } | null>(null)

  // The selected layer's drawn height: a text layer's follows its words, so the box around it is measured.
  const [selectedEl, setSelectedEl] = useState<HTMLElement | null>(null)
  const [measured, setMeasured] = useState(0)
  useLayoutEffect(() => {
    if (!selectedEl) return
    const observer = new ResizeObserver(() => setMeasured(selectedEl.offsetHeight))
    observer.observe(selectedEl)
    return () => observer.disconnect()
  }, [selectedEl])

  const shownOf = (l: Layer) => (moved?.id === l.id ? ({ ...l, ...moved.patch } as Layer) : l)
  const selectedLayer = slide.layers.find((l) => l.id === selected) ?? null

  function start(e: ReactPointerEvent, layer: Layer) {
    // A click inside the text being typed places the caret; it neither drags nor reaches the slide.
    e.stopPropagation()
    if (editing === layer.id) return
    finishTyping()
    onSelect(layerSelection(layer.id))
    const el = (e.currentTarget as HTMLElement).closest('[data-layer]') as HTMLElement
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setDrag({ kind: 'move', id: layer.id, start: { x: e.clientX, y: e.clientY }, from: layer, heightFrac: el.offsetHeight / height, wasSelected: selected === layer.id })
  }

  function grab(e: ReactPointerEvent, next: Drag) {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setDrag(next)
  }

  // Typing ends through EditableText's blur, which commits the words, before anything else changes the selection.
  const finishTyping = () => editing && (document.activeElement as HTMLElement | null)?.blur()
  // A double-click types in text and crops a photo.
  const enter = (layer: Layer) => (layer.type === 'text' || layer.type === 'photo') && onSelect({ kind: 'layer', id: layer.id, editing: true })

  function moveDrag(e: ReactPointerEvent) {
    if (!drag) return
    const delta = { x: e.clientX - drag.start.x, y: e.clientY - drag.start.y }
    // A finger that jitters is still a tap, so a move under 4px is not a drag (the workspace pans at the same distance).
    if (!moved && Math.hypot(delta.x, delta.y) < 4) return
    if (drag.kind === 'turn') return setMoved({ id: drag.id, patch: { rotation: turn(drag.center, drag.start, { x: e.clientX, y: e.clientY }, drag.from) } })
    if (drag.kind === 'resize') {
      const { from, frame, hx, hy } = drag
      const min = MIN_SIDE * width
      const ratio = from.type === 'photo' ? photoAspect(photoSrc(from.photoId)) : undefined
      // A photo's side crops it, as in Canva: the picture stays where it is and the frame shows more or less of it.
      if (from.type === 'photo' && !(hx && hy) && ratio) {
        const next = cropFrame(frame, placePhoto(from.crop, ratio, frame.w, frame.h), hx, hy, delta, min)
        return setMoved({ id: drag.id, patch: { ...boxOf(next.frame, width, height), crop: cropFor(next.photo, ratio, next.frame.w, next.frame.h) } })
      }
      const f = resizeFrame(frame, hx, hy, delta, min)
      const { x, y, w, h } = boxOf(f, width, height)
      if (from.type !== 'text') return setMoved({ id: drag.id, patch: { x, y, w, h } })
      return setMoved({ id: drag.id, patch: { x, y, w, ...(hx && hy && { size: round(from.size * (f.w / frame.w)) }) } })
    }
    const { from } = drag
    let x = from.x + delta.x / width
    let y = from.y + delta.y / height
    const gx: number[] = []
    const gy: number[] = []
    for (const target of [SAFE, 0.5, 1 - SAFE]) {
      for (const [edge, offset] of [[x, 0], [x + from.w / 2, from.w / 2], [x + from.w, from.w]] as const) {
        if (Math.abs(edge - target) < SNAP && !gx.length) {
          x = target - offset
          gx.push(target)
        }
      }
      const h = drag.heightFrac
      for (const [edge, offset] of [[y, 0], [y + h / 2, h / 2], [y + h, h]] as const) {
        if (Math.abs(edge - target) < SNAP && !gy.length) {
          y = target - offset
          gy.push(target)
        }
      }
    }
    setGuides({ x: gx, y: gy })
    setMoved({ id: drag.id, patch: { x: round(x), y: round(y) } })
  }

  function endDrag() {
    const layer = slide.layers.find((l) => l.id === drag?.id)
    if (layer && drag && moved) {
      onPatch(layer, moved.patch)
    } else if (layer?.type === 'text' && drag?.kind === 'move' && drag.wasSelected) {
      // A tap on text that is already selected edits it, which is the only way in on a phone.
      enter(layer)
    } else if (drag?.kind === 'move') {
      onTap?.()
    }
    setDrag(null)
    setMoved(null)
    setGuides({ x: [], y: [] })
  }

  const box = selectedLayer && frameOf(shownOf(selectedLayer), width, height, measured)
  const cropping = selectedLayer?.type === 'photo' && editing === selectedLayer.id ? selectedLayer : null
  const cropRatio = cropping && photoAspect(photoSrc(cropping.photoId))

  return (
    <div
      ref={root}
      data-canvas
      className="relative shadow-soft ring-2 ring-brand-500 select-none"
      style={{ width, height, borderRadius: 12 }}
      onPointerDown={(e) => {
        // The drag falls through to the workspace, which pans.
        finishTyping()
        tap.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerMove={(e) => drag && moveDrag(e)}
      onPointerUp={(e) => {
        if (drag) return endDrag()
        // A tap on the slide off any layer goes back to the slide itself.
        if (tap.current && Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) < 4 && selection.kind === 'layer') onSelect({ kind: 'none' })
        tap.current = null
      }}
    >
      <div className="absolute inset-0 overflow-hidden bg-zinc-900" style={{ borderRadius: 12 }}>
        {slide.layers.map((l) => {
          const shown = shownOf(l)
          const isSelected = selected === l.id
          return (
            <div
              key={l.id}
              ref={isSelected ? setSelectedEl : undefined}
              data-layer
              role="button"
              tabIndex={0}
              aria-label={layerLabel(l, photos)}
              aria-pressed={isSelected}
              onFocus={() => selected !== l.id && onSelect(layerSelection(l.id))}
              onPointerDown={(e) => start(e, l)}
              onDoubleClick={() => enter(l)}
              onKeyDown={(e) => e.key === 'Enter' && l.type === 'text' && editing !== l.id && (e.preventDefault(), e.stopPropagation(), enter(l))}
              className={`touch-none cursor-move outline-none ${isSelected ? '' : 'hover:ring-1 hover:ring-brand-500/60 focus-visible:ring-2 focus-visible:ring-brand-500'}`}
              // Crop mode draws the photo being cropped itself, so its old frame doesn't show through.
              style={{ ...layerBox(shown, width, height), borderRadius: 6, ...(cropping?.id === l.id && { visibility: 'hidden' }) }}
            >
              {shown.type === 'text' && editing === l.id ? (
                <EditableText
                  layer={shown}
                  width={width}
                  onDone={(text) => {
                    onSelect(layerSelection(l.id))
                    if (l.type === 'text' && text !== l.text) onPatch(l, { text })
                  }}
                />
              ) : shown.type === 'photo' && previewMs !== null && previewLayer === l.id && videoUrl ? (
                <TurnedCrop crop={shown.crop} width={shown.w * width} height={shown.h * width}>
                  {(w, h) => <PreviewVideo src={videoUrl} timeMs={previewMs} crop={shown.crop} width={w} height={h} />}
                </TurnedCrop>
              ) : (
                <LayerContent layer={shown} width={width} photoSrc={photoSrc} />
              )}
            </div>
          )
        })}
        {guides.x.map((g) => (
          <span key={`x${g}`} aria-hidden className="pointer-events-none absolute top-0 bottom-0 w-px bg-brand-500" style={{ left: g * width }} />
        ))}
        {guides.y.map((g) => (
          <span key={`y${g}`} aria-hidden className="pointer-events-none absolute right-0 left-0 h-px bg-brand-500" style={{ top: g * height }} />
        ))}
      </div>
      {/* Outside the slide's clip, so handles on a full-bleed layer stay whole. */}
      {selectedLayer && box && !editing && (
        <TransformBox
          frame={box}
          heightSides={selectedLayer.type !== 'text'}
          onResize={(e, hx, hy) => grab(e, { kind: 'resize', id: selectedLayer.id, start: { x: e.clientX, y: e.clientY }, from: selectedLayer, frame: box, hx, hy })}
          onTurn={(e) => {
            const r = root.current!.getBoundingClientRect()
            grab(e, { kind: 'turn', id: selectedLayer.id, start: { x: e.clientX, y: e.clientY }, center: { x: r.left + box.cx, y: r.top + box.cy }, from: selectedLayer.rotation })
          }}
        />
      )}
      {cropping && cropRatio && (
        <CropMode
          key={cropping.id}
          layer={cropping}
          width={width}
          height={height}
          src={photoSrc(cropping.photoId)}
          ratio={cropRatio}
          onCommit={(patch) => onPatch(cropping, patch)}
          onDone={() => onSelect(layerSelection(cropping.id))}
        />
      )}
    </div>
  )
}

const TurnIcon = (
  <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-zinc-700 stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
    <path d="M20 12a8 8 0 1 1-2.34-5.66" />
    <path d="M20 4v5h-5" />
  </svg>
)

/** The selected layer's box: a handle at each corner keeps its shape, one on each side stretches it, and the one below turns it. */
function TransformBox({
  frame: f,
  heightSides,
  onResize,
  onTurn,
}: {
  frame: Frame
  /** Text has no height of its own to stretch, so it gets only the left and right sides. */
  heightSides: boolean
  onResize: (e: ReactPointerEvent, hx: number, hy: number) => void
  onTurn: (e: ReactPointerEvent) => void
}) {
  const sides = [
    ...(f.h > 40 ? [[-1, 0] as const, [1, 0] as const] : []),
    ...(heightSides && f.w > 40 ? [[0, -1] as const, [0, 1] as const] : []),
  ]
  return (
    <div aria-hidden data-transform className="pointer-events-none absolute" style={{ left: f.cx, top: f.cy, transform: `rotate(${f.rotation}deg)` }}>
      <div className="absolute rounded-md outline-2 outline-brand-500" style={{ left: -f.w / 2, top: -f.h / 2, width: f.w, height: f.h }} />
      {sides.map(([hx, hy]) => (
        <span
          key={`${hx},${hy}`}
          data-handle={hx ? (hx < 0 ? 'left' : 'right') : hy < 0 ? 'top' : 'bottom'}
          onPointerDown={(e) => onResize(e, hx, hy)}
          className={`${HANDLE} rounded-full ${RESIZE_CURSOR(hx, hy)} ${hx ? 'h-6 w-2.5 max-lg:h-8 max-lg:w-4' : 'h-2.5 w-6 max-lg:h-4 max-lg:w-8'}`}
          style={{ left: (hx * f.w) / 2, top: (hy * f.h) / 2 }}
        />
      ))}
      {CORNERS.map(([hx, hy]) => (
        <span
          key={`${hx},${hy}`}
          data-handle={`${hy < 0 ? 'top' : 'bottom'}-${hx < 0 ? 'left' : 'right'}`}
          onPointerDown={(e) => onResize(e, hx, hy)}
          className={`${HANDLE} size-4 rounded-full max-lg:size-6 ${RESIZE_CURSOR(hx, hy)}`}
          style={{ left: (hx * f.w) / 2, top: (hy * f.h) / 2 }}
        />
      ))}
      <span
        data-handle="turn"
        onPointerDown={onTurn}
        className={`${HANDLE} flex size-7 cursor-grab items-center justify-center rounded-full border-zinc-200 max-lg:size-9`}
        style={{ left: 0, top: f.h / 2 + 28 }}
      >
        {TurnIcon}
      </span>
    </div>
  )
}

type CropDraft = { frame: Frame; photo: Frame }
type CropDrag = { kind: 'pan' | 'scale' | 'turn' | 'frame'; start: Vec; hx: number; hy: number; from: CropDraft; center: Vec }

/**
 * Crop mode, after a double-click on a photo, like Canva's: the whole picture shows faded past its frame. Drag the
 * picture to move it, its round corners to zoom it, and the handle below it to turn it; the frame's corners and sides
 * crop. The crop is saved once, as one layer.update, when the mode ends.
 */
function CropMode({
  layer,
  width,
  height,
  src,
  ratio,
  onCommit,
  onDone,
}: {
  layer: PhotoLayer
  width: number
  height: number
  src: string
  /** The picture's width over its height. */
  ratio: number
  onCommit: (patch: LayerPatch) => void
  onDone: () => void
}) {
  // Kept in fractions of the slide's width, so zooming the workspace mid-crop keeps it.
  const [draft, setDraft] = useState<CropDraft>(() => {
    const frame = scaled(frameOf(layer, width, height, 0), 1 / width)
    return { frame, photo: placePhoto(layer.crop, ratio, frame.w, frame.h) }
  })
  const [drag, setDrag] = useState<CropDrag | null>(null)

  // Saved when the mode ends however it ends: Done, Esc, Enter, a click elsewhere or another selection.
  const pending = useRef<LayerPatch | null>(null)
  const commit = useRef(onCommit)
  useLayoutEffect(() => {
    commit.current = onCommit
  })
  useEffect(
    () => () => {
      if (pending.current) commit.current(pending.current)
      pending.current = null
    },
    [],
  )

  function update(next: CropDraft) {
    setDraft(next)
    const { frame, photo } = next
    pending.current = { ...boxOf(scaled(frame, width), width, height), crop: cropFor(photo, ratio, frame.w, frame.h) }
  }

  function grab(e: ReactPointerEvent, kind: CropDrag['kind'], hx = 0, hy = 0) {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const r = (e.currentTarget as HTMLElement).closest('[data-canvas]')!.getBoundingClientRect()
    const c = rotate({ x: draft.photo.cx, y: draft.photo.cy }, draft.frame.rotation)
    setDrag({ kind, start: { x: e.clientX, y: e.clientY }, hx, hy, from: draft, center: { x: r.left + (draft.frame.cx + c.x) * width, y: r.top + (draft.frame.cy + c.y) * width } })
  }

  function move(e: ReactPointerEvent) {
    if (!drag) return
    const { frame, photo } = drag.from
    const delta = { x: (e.clientX - drag.start.x) / width, y: (e.clientY - drag.start.y) / width }
    const local = rotate(delta, -frame.rotation)
    // The picture always covers its frame: a move, zoom or turn that would show past it settles at the nearest that doesn't.
    const settle = (p: Frame) => ({ frame, photo: placePhoto(cropFor(p, ratio, frame.w, frame.h), ratio, frame.w, frame.h) })
    if (drag.kind === 'pan') return update(settle({ ...photo, cx: photo.cx + local.x, cy: photo.cy + local.y }))
    if (drag.kind === 'scale') return update(settle(resizeFrame(photo, drag.hx, drag.hy, local, MIN_SIDE)))
    if (drag.kind === 'turn') return update(settle({ ...photo, rotation: turn(drag.center, drag.start, { x: e.clientX, y: e.clientY }, photo.rotation) }))
    update(cropFrame(frame, photo, drag.hx, drag.hy, delta, MIN_SIDE))
  }

  const F = scaled(draft.frame, width)
  const P = scaled(draft.photo, width)
  const picture = (dx: number, dy: number) => ({ left: P.cx - P.w / 2 + dx, top: P.cy - P.h / 2 + dy, width: P.w, height: P.h, transform: `rotate(${P.rotation}deg)` })
  // How far the turned frame reaches above its center, so Done sits clear of it.
  const reach = Math.abs((F.w / 2) * Math.sin((F.rotation * Math.PI) / 180)) + Math.abs((F.h / 2) * Math.cos((F.rotation * Math.PI) / 180))
  return (
    <div
      data-crop
      className="absolute inset-0"
      onPointerDown={(e) => {
        // A click on the slide off the picture ends the crop, as in Canva.
        e.stopPropagation()
        onDone()
      }}
      onPointerMove={move}
      onPointerUp={(e) => {
        e.stopPropagation()
        setDrag(null)
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onDone()
      }}
    >
      <div className="absolute" style={{ left: F.cx, top: F.cy, transform: `rotate(${F.rotation}deg)` }}>
        <img src={src} alt="" draggable={false} onPointerDown={(e) => grab(e, 'pan')} className="absolute max-w-none cursor-move touch-none opacity-45" style={picture(0, 0)} />
        <div className="absolute overflow-hidden outline-2 outline-brand-500" style={{ left: -F.w / 2, top: -F.h / 2, width: F.w, height: F.h }}>
          <img src={src} alt="" draggable={false} data-crop-photo onPointerDown={(e) => grab(e, 'pan')} className="absolute max-w-none cursor-move touch-none" style={picture(F.w / 2, F.h / 2)} />
        </div>
        {/* The picture's own handles turn with it. */}
        <div className="absolute" style={{ left: P.cx, top: P.cy, transform: `rotate(${P.rotation}deg)` }}>
          {CORNERS.map(([hx, hy]) => (
            <span
              key={`${hx},${hy}`}
              aria-hidden
              data-handle={`photo-${hy < 0 ? 'top' : 'bottom'}-${hx < 0 ? 'left' : 'right'}`}
              onPointerDown={(e) => grab(e, 'scale', hx, hy)}
              className={`${HANDLE} size-4 rounded-full max-lg:size-6 ${RESIZE_CURSOR(hx, hy)}`}
              style={{ left: (hx * P.w) / 2, top: (hy * P.h) / 2 }}
            />
          ))}
          <span
            aria-hidden
            data-handle="photo-turn"
            onPointerDown={(e) => grab(e, 'turn')}
            className={`${HANDLE} flex size-7 cursor-grab items-center justify-center rounded-full border-zinc-200 max-lg:size-9`}
            style={{ left: 0, top: P.h / 2 + 28 }}
          >
            {TurnIcon}
          </span>
        </div>
        {CORNERS.map(([hx, hy]) => (
          <span
            key={`${hx},${hy}`}
            aria-hidden
            data-handle={`crop-${hy < 0 ? 'top' : 'bottom'}-${hx < 0 ? 'left' : 'right'}`}
            onPointerDown={(e) => grab(e, 'frame', hx, hy)}
            className={`pointer-events-auto absolute size-4 touch-none border-white drop-shadow max-lg:size-6 ${RESIZE_CURSOR(hx, hy)} ${hx < 0 ? 'border-l-4' : 'border-r-4'} ${hy < 0 ? 'border-t-4' : 'border-b-4'}`}
            style={{ left: (hx * F.w) / 2 - (hx < 0 ? 2 : 14), top: (hy * F.h) / 2 - (hy < 0 ? 2 : 14) }}
          />
        ))}
        {(
          [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ] as const
        ).map(([hx, hy]) => (
          <span
            key={`${hx},${hy}`}
            aria-hidden
            data-handle={`crop-${hx ? (hx < 0 ? 'left' : 'right') : hy < 0 ? 'top' : 'bottom'}`}
            onPointerDown={(e) => grab(e, 'frame', hx, hy)}
            className={`absolute -translate-x-1/2 -translate-y-1/2 touch-none rounded-full bg-white drop-shadow ${RESIZE_CURSOR(hx, hy)} ${hx ? 'h-6 w-1.5 max-lg:h-8 max-lg:w-2' : 'h-1.5 w-6 max-lg:h-2 max-lg:w-8'}`}
            style={{ left: (hx * F.w) / 2, top: (hy * F.h) / 2 }}
          />
        ))}
      </div>
      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onDone}
        className="absolute -translate-x-1/2 -translate-y-full rounded-full bg-brand-600 px-4 py-1.5 text-sm font-semibold text-white shadow-soft hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 max-lg:py-2.5"
        style={{ left: F.cx, top: F.cy - reach - 12 }}
      >
        Done
      </button>
    </div>
  )
}
