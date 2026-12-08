// The infinite canvas (docs/design/carousel-editor.md, "Layout" and "Canvas interactions"): every slide in a row in
// world units, pan and zoom, and the current slide drawn editable. Gestures stay local until release and then send
// one op through the editor's callbacks.
import { use, useEffect, useEffectEvent, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { duration } from '#/components/carousel'
import { CarouselSlide, LayerContent, SlidePhoto, coverBox, layerBox, photoUrl, textStyles } from '#/components/carousel-slide'
import { ASSET_DRAG } from './uploads'
import { ASPECT_RATIO, DEFAULT_CROP, MAX_TEXT, round, type Aspect, type CarouselDoc, type Crop, type Layer, type LayerPatch, type Slide, type TextLayer } from '#/lib/carousel-doc'
import { MiniButton, PhotoNames, clamp, layerLabel, layerSelection, useSize, useSource, type Selection } from './shared'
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
}

/** Every slide on one surface, like Canva: scroll or drag the background to pan, pinch or ⌘-scroll to zoom. */
export function Workspace({ doc, current, showZoom, touch, onPick, onBackground, onAdd, overlay, renderCurrent, currentAction, outlined, onDropAsset }: WorkspaceProps) {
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
                  Slide {i + 1} {s.photo && s.photo.timeMs !== null && <span className="font-normal">· {duration(s.photo.timeMs)}</span>}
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
                {isCurrent ? (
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

type Geometry = { x: number; y: number; w: number; h?: number; size?: number }
// `box` resizes an html layer's width and height apart: its markup reflows at the new size.
type Drag = { id: string; mode: 'move' | 'width' | 'scale' | 'box'; startX: number; startY: number; from: Geometry; heightFrac: number; wasSelected: boolean }

type CanvasProps = {
  slide: Slide
  aspect: Aspect
  width: number
  /** A moment previewed from the timeline, drawn from the source video under the layers, or in `previewLayer`. */
  previewMs: number | null
  /** The photo layer the previewed moment is for, or null for the slide's photo. */
  previewLayer?: string | null
  selection: Selection
  onSelect: (selection: Selection) => void
  /** A tap on a layer that did not move it. Phones open the layer stack here. */
  onTap?: () => void
  onPatch: (layer: Layer, patch: LayerPatch) => void
  onCrop: (crop: Crop) => void
}

/** The editable slide: select, drag with snapping guides, resize, type in place, and pan the photo in crop mode. */
export function Canvas({ slide, aspect, width, previewMs, previewLayer = null, selection, onSelect, onTap, onPatch, onCrop }: CanvasProps) {
  const { conversionId, videoUrl } = useSource()
  const names = use(PhotoNames)
  const photoSrc = (id: string) => photoUrl(conversionId, id)
  const selected = selection.kind === 'layer' ? selection.id : null
  const editing = selection.kind === 'layer' && selection.editing ? selection.id : null
  const adjusting = selection.kind === 'crop'
  const height = width / ASPECT_RATIO[aspect]
  const [drag, setDrag] = useState<Drag | null>(null)
  const [moved, setMoved] = useState<{ id: string; geometry: Geometry } | null>(null)
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] })
  const [pan, setPan] = useState<{ startX: number; startY: number; crop: Crop; w: number; h: number } | null>(null)
  const [cropPreview, setCropPreview] = useState<Crop | null>(null)
  const photoImg = useRef<HTMLDivElement>(null)
  const tap = useRef<{ x: number; y: number } | null>(null)

  function start(e: ReactPointerEvent, layer: Layer, mode: Drag['mode']) {
    // A click inside the text being typed places the caret; it neither drags nor reaches the slide.
    e.stopPropagation()
    if (editing === layer.id) return
    finishTyping()
    onSelect(layerSelection(layer.id))
    const el = (e.currentTarget as HTMLElement).closest('[data-layer]') as HTMLElement
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const from = { x: layer.x, y: layer.y, w: layer.w, ...(layer.type === 'text' ? { size: layer.size } : { h: layer.h }) }
    setDrag({ id: layer.id, mode, startX: e.clientX, startY: e.clientY, from, heightFrac: el.offsetHeight / height, wasSelected: selected === layer.id })
  }

  // Typing ends through EditableText's blur, which commits the words, before anything else changes the selection.
  const finishTyping = () => editing && (document.activeElement as HTMLElement | null)?.blur()
  const editText = (layer: Layer) => layer.type === 'text' && onSelect({ kind: 'layer', id: layer.id, editing: true })

  function moveDrag(e: ReactPointerEvent) {
    if (!drag) return
    // A finger that jitters is still a tap, so a move under 4px is not a drag (the workspace pans at the same distance).
    if (!moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 4) return
    const { from } = drag
    const dx = (e.clientX - drag.startX) / width
    const dy = (e.clientY - drag.startY) / height
    if (drag.mode === 'width') return setMoved({ id: drag.id, geometry: { ...from, w: Math.max(0.1, from.w + dx) } })
    // h is a fraction of the width, so a drag down converts through the slide's shape.
    if (drag.mode === 'box') return setMoved({ id: drag.id, geometry: { ...from, w: Math.max(0.02, from.w + dx), h: Math.max(0.02, (from.h ?? 0) + (dy * height) / width) } })
    if (drag.mode === 'scale') {
      const k = Math.max(0.2, (from.w + dx) / from.w)
      return setMoved({ id: drag.id, geometry: { ...from, w: from.w * k, ...(from.h && { h: from.h * k }), ...(from.size && { size: from.size * k }) } })
    }
    let x = from.x + dx
    let y = from.y + dy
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
    setMoved({ id: drag.id, geometry: { ...from, x, y } })
  }

  function endDrag() {
    const layer = slide.layers.find((l) => l.id === drag?.id)
    if (layer && drag && moved) {
      const g = moved.geometry
      const patch: LayerPatch =
        drag.mode === 'move' ? { x: round(g.x), y: round(g.y) } : { w: round(g.w), ...(g.h !== undefined && { h: round(g.h) }), ...(g.size !== undefined && drag.mode === 'scale' && { size: round(g.size) }) }
      onPatch(layer, patch)
    } else if (layer?.type === 'text' && drag?.mode === 'move' && drag.wasSelected) {
      // A tap on text that is already selected edits it, which is the only way in on a phone.
      editText(layer)
    } else if (drag?.mode === 'move') {
      onTap?.()
    }
    setDrag(null)
    setMoved(null)
    setGuides({ x: [], y: [] })
  }

  const crop = cropPreview ?? slide.photo?.crop ?? null
  return (
    <div
      data-canvas
      className={`relative shadow-soft ring-2 ring-brand-500 select-none ${adjusting ? 'cursor-grab' : ''}`}
      style={{ width, height, borderRadius: 12, overflow: 'hidden' }}
      onPointerDown={(e) => {
        finishTyping()
        tap.current = { x: e.clientX, y: e.clientY }
        // Outside crop mode the drag falls through to the workspace, which pans.
        if (!adjusting || !slide.photo) return
        e.stopPropagation()
        e.currentTarget.setPointerCapture(e.pointerId)
        const img = photoImg.current?.querySelector('img')
        const aspect = img?.naturalWidth ? img.naturalWidth / img.naturalHeight : 9 / 16
        const box = coverBox(slide.photo.crop, aspect, width, height)
        setPan({ startX: e.clientX, startY: e.clientY, crop: slide.photo.crop, w: box.w, h: box.h })
      }}
      onPointerMove={(e) => {
        if (drag) return moveDrag(e)
        if (!pan) return
        setCropPreview({ ...pan.crop, cx: round(clamp(pan.crop.cx - (e.clientX - pan.startX) / pan.w)), cy: round(clamp(pan.crop.cy - (e.clientY - pan.startY) / pan.h)) })
      }}
      onPointerUp={(e) => {
        if (drag) return endDrag()
        if (pan && cropPreview) onCrop(cropPreview)
        // A tap on the slide off any layer goes back to the slide itself.
        else if (tap.current && Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) < 4 && selection.kind === 'layer') onSelect({ kind: 'none' })
        tap.current = null
        setPan(null)
        setCropPreview(null)
      }}
    >
      <div ref={photoImg} className="absolute inset-0 overflow-hidden bg-zinc-900">
        {slide.photo && crop && <SlidePhoto src={photoSrc(slide.photo.photoId)} crop={crop} width={width} height={height} />}
        {previewMs !== null && previewLayer === null && videoUrl && <PreviewVideo src={videoUrl} timeMs={previewMs} crop={crop ?? DEFAULT_CROP} width={width} height={height} />}
      </div>
      {slide.layers.map((l) => {
        const g = moved?.id === l.id ? moved.geometry : null
        const shown = (g ? { ...l, ...g } : l) as Layer
        const isSelected = selected === l.id
        return (
          <div
            key={l.id}
            data-layer
            role="button"
            tabIndex={adjusting ? -1 : 0}
            aria-label={layerLabel(l, names)}
            aria-pressed={isSelected}
            onFocus={() => selected !== l.id && onSelect(layerSelection(l.id))}
            onPointerDown={(e) => start(e, l, 'move')}
            onDoubleClick={() => editText(l)}
            onKeyDown={(e) => e.key === 'Enter' && l.type === 'text' && editing !== l.id && (e.preventDefault(), e.stopPropagation(), editText(l))}
            className={`touch-none outline-none ${adjusting ? 'pointer-events-none' : 'cursor-move'} ${isSelected ? 'ring-2 ring-brand-500' : 'hover:ring-1 hover:ring-brand-500/60 focus-visible:ring-2 focus-visible:ring-brand-500'}`}
            style={{ ...layerBox(shown, width, height), borderRadius: 6 }}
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
              <div className="relative size-full overflow-hidden">
                <PreviewVideo src={videoUrl} timeMs={previewMs} crop={shown.crop} width={shown.w * width} height={shown.h * width} />
              </div>
            ) : (
              <LayerContent layer={shown} width={width} photoSrc={photoSrc} />
            )}
            {isSelected && editing !== l.id && (
              <>
                {l.type === 'text' && (
                  <span
                    aria-hidden
                    data-handle="width"
                    onPointerDown={(e) => start(e, l, 'width')}
                    className="absolute top-1/2 -right-2 h-6 w-3 -translate-y-1/2 cursor-ew-resize rounded-full border-2 border-brand-500 bg-white max-lg:-right-3 max-lg:h-9 max-lg:w-5"
                  />
                )}
                <span
                  aria-hidden
                  data-handle="scale"
                  onPointerDown={(e) => start(e, l, l.type === 'html' ? 'box' : 'scale')}
                  className="absolute -right-2 -bottom-2 size-4 cursor-nwse-resize rounded-full border-2 border-brand-500 bg-white max-lg:-right-3 max-lg:-bottom-3 max-lg:size-6"
                />
              </>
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
      {adjusting && (
        <span className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-zinc-900/80 px-3 py-1 text-xs font-medium whitespace-nowrap text-white">
          Drag to move the photo. Zoom in the panel.
        </span>
      )}
    </div>
  )
}
