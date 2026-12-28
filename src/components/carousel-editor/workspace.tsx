// The freeform board and editable canvas. Gestures preview locally and commit on release.
import { use, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react'
import { CarouselSlide, LayerContent, TurnedCrop, layerBox, photoAspect, photoUrl, textStyles } from '#/components/carousel-slide'
import { buttonClass } from '#/components/ui'
import { LOCALES } from '#/i18n/config'
import { useI18n } from '#/i18n/react'
import { ASSET_DRAG } from './uploads'
import { FRAME_DRAG } from './carousels-panel'
import type { FrameMenuAt } from './frame-menu'
import { ASPECT_RATIO, BOARD_ID, DEFAULT_TEXT_LINE_HEIGHT, MAX_TEXT, finalSlots, framePos, round, type Aspect, type CarouselDoc, type Layer, type LayerPatch, type Op, type PhotoLayer, type Slide, type TextLayer } from '#/lib/carousel-doc'
import { cropFor, cropFrame, frameIntersectsRect, frameLines, photoLookStyle, photoRadius, placePhoto, resizeFrame, rotate, snapAxis, turn, unionLines, type Frame, type Vec } from '#/lib/carousel-geometry'
import { isLineShape } from '#/lib/carousel-shape'
import { hasHtmlText } from '#/lib/html-layer'
import { actorPresentation } from '#/lib/agent-actor'
import { liveSlotOf, type LiveSlots } from '#/lib/live-work'
import { SlideSlot } from './live-slots'
import { CommentPins, CommentTool, GhostPin } from './slide-comments'
import type { SlideComments } from './use-slide-comments'
import { MiniButton, NONE, Photos, clamp, isLayerSelected, layerLabel, layerSelection, layersSelection, selectedIds, toggleLayerSelection, useSize, useSource, type Selection } from './shared'
import { PreviewVideo } from './timeline'
import { HEADER, MAX_ZOOM, MIN_ZOOM, SLIDE_W, fitBoardBox, isSlideOnScreen, revealSpot, workspaceBottomClearance, type BoardViewState as View } from './workspace-fit'

const FRAME_ACTION = `${buttonClass('secondary', 'sm')} h-7 shrink-0 px-2 text-xs sm:h-7`

/** On a pin or a button that floats over the board, which has a click of its own. */
const overBoard = (target: EventTarget) => (target as Element).closest('[data-over]') !== null

const isTyping = (target: EventTarget) => (target as HTMLElement).closest('input, textarea, [contenteditable]') !== null

type MoveLayer = (layer: Layer, position: Vec, pointer: Vec) => boolean
export type BoardView = { center: () => Vec; focus: (slideId: string) => void }

type WorkspaceProps = {
  boardRef: Ref<BoardView>
  doc: CarouselDoc
  /** The focused slide, drawn editable, or null when the creator clicked off every slide. */
  current: string | null
  showZoom: boolean
  /** A phone: the canvas refits when a sheet opens or closes. */
  touch: boolean
  onPick: (id: string) => void
  onBackground: () => void
  onFrameDrop: (op: Op) => void
  onSlotHover: (index: number | null) => void
  onFrameMenu: (at: FrameMenuAt) => void
  onAddBoardSlide: () => void
  onReparent: (layerId: string, from: string, to: string, position: Vec) => void
  /** Drawn over each slide, such as the shimmer while its captions come off. */
  overlay: (slide: Slide) => ReactNode
  renderCurrent: (width: number, onMoveLayer: MoveLayer) => ReactNode
  renderLoose: (width: number, onMoveLayer: MoveLayer) => ReactNode
  /** A slide to outline, such as the one a number in "Add this photo to which slide?" points at. */
  outlined?: string | null
  /** An Uploads tile dropped on a slide, at fractions of its width and height, with the tile's asset as JSON. */
  onDropAsset?: (slideId: string, at: { x: number; y: number }, asset: string) => void
  /** A slide from the Carousels panel dropped on the board, at board coordinates in frame widths and heights, as FRAME_DRAG's JSON. */
  onDropFrame?: (at: { x: number; y: number }, frame: string) => void
  /** The slides an agent works on, drawn as it works, the focused one too. */
  live?: LiveSlots
  /** A live slot has drawn its last layer. */
  onDrawn?: (key: string) => void
  /** Slide the creator is actively editing (inline text, crop, or live slider), so live draw never unmounts it. */
  editingSlideId?: string | null
  comments: SlideComments
  onCommentTool: () => void
}

/** Every slide on one surface, like Canva: scroll or drag the background to pan, pinch or ⌘-scroll to zoom. */
export function Workspace({
  boardRef, doc, current, showZoom, touch, onPick, onBackground, onFrameDrop, onSlotHover, onFrameMenu,
  onAddBoardSlide, onReparent, overlay, renderCurrent, renderLoose, outlined,
  onDropAsset, onDropFrame, live = {}, onDrawn, editingSlideId = null, comments, onCommentTool,
}: WorkspaceProps) {
  const { t, lang } = useI18n()
  const { conversionId } = useSource()
  const [ref, size] = useSize<HTMLDivElement>()
  // With the Comment tool on, a click on a slide is only ever a comment, and a drag anywhere pans.
  const commenting = comments.tool
  const height = SLIDE_W / ASPECT_RATIO[doc.aspect]
  const pool = doc.board?.pool ?? []
  const frames = [...doc.slides, ...pool]
  const currentFrame = frames.find((frame) => frame.id === current)?.id
  const world = (slideId: string) => {
    const origin = framePos(doc, slideId) ?? { x: 0, y: 0 }
    return { x: origin.x * SLIDE_W, y: origin.y * height }
  }
  const bottomClearance = workspaceBottomClearance(showZoom, touch)
  const fitBox = (box: { x: number; y: number; width: number; height: number }, maxZoom = MAX_ZOOM): View =>
    fitBoardBox(box, size, bottomClearance, maxZoom)
  const fit = (id: string, maxZoom?: number): View => fitBox({ ...world(id), width: SLIDE_W, height }, maxZoom)
  const onScreen = (v: View, id: string) => isSlideOnScreen(v, world(id), height, size, bottomClearance)
  const follow = (v: View, id = currentFrame): View => {
    if (!id || onScreen(v, id)) return v
    return fit(id, v.zoom)
  }
  const [view, setView] = useState<View | null>(null)
  const [focused, setFocused] = useState(current)
  const [fitted, setFitted] = useState({ width: 0, height: 0, aspect: doc.aspect })
  // A phone's view from before the comment drawer opened, to go back to.
  const [away, setAway] = useState<View | null>(null)
  const [revealed, setRevealed] = useState('')
  useImperativeHandle(boardRef, () => ({
    center: () => ({ x: (view?.cx ?? 0) / SLIDE_W, y: (view?.cy ?? 0) / height }),
    focus: (id) => setView((value) => value ? follow(value, id) : fit(id)),
  }))
  const drawer = touch && comments.panel
  const fittedNow = { width: size.width, height: size.height, aspect: doc.aspect }
  if (view && drawer && !away) setAway(view)
  if (view && away && (size.width !== fitted.width || size.height !== fitted.height)) {
    // The strip and the dock make room for the drawer, and their return is what brings the old view back.
    setFitted(fittedNow)
    if (!drawer) {
      setView(away)
      setAway(null)
    }
  } else if (size.width > 0 && (fitted.width === 0 || doc.aspect !== fitted.aspect || (touch && size.height !== fitted.height))) {
    setFitted(fittedNow)
    const initialFrame = currentFrame ?? doc.slides[0]?.id ?? pool[0]?.id
    setView(initialFrame ? fit(initialFrame) : fitBox({ x: 0, y: 0, width: SLIDE_W, height }))
  } else if (view && (size.width !== fitted.width || size.height !== fitted.height)) {
    setFitted(fittedNow)
    // The slides stay where they are on screen when the inspector or the comments open at the end edge. In a
    // right-to-left language that is the board's left edge, which moves with them.
    const side = LOCALES[lang].dir === 'rtl' ? -1 : 1
    setView(follow({ ...view, cx: view.cx + (side * (size.width - fitted.width)) / 2 / view.zoom, cy: view.cy + (size.height - fitted.height) / 2 / view.zoom }))
  }
  if (view && focused !== current) {
    setFocused(current)
    setView(follow(view))
  }
  // An open comment comes into view once, and again when the room around it changes. After that the creator can pan away.
  const spot = comments.panel && (!touch || comments.drawerHeight > 0) ? comments.spot : null
  const reveal = spot?.slideId ? [spot.slideId, spot.x, spot.y, size.width, size.height, touch && comments.drawerHeight].join() : ''
  if (view && size.width === fitted.width && size.height === fitted.height && reveal !== revealed) {
    setRevealed(reveal)
    if (spot?.slideId) setView(revealSpot(view, world(spot.slideId), height, spot, size, touch ? comments.drawerHeight : null))
  }
  // Follow newly started work only. Leaving a frame or panning away should not move the creator's viewport,
  // and fitting only newly started frames avoids pulling the viewport toward older active frames.
  const working = frames.filter((slide) => live[slide.id]?.work).map((slide) => slide.id).sort()
  const [followed, setFollowed] = useState<string[]>([])
  if (view && working.join() !== followed.join()) {
    setFollowed(working)
    const newlyStarted = working.filter((id) => !followed.includes(id))
    if (newlyStarted.some((id) => !onScreen(view, id))) {
      const positions = newlyStarted.map(world)
      const left = Math.min(...positions.map(({ x }) => x))
      const top = Math.min(...positions.map(({ y }) => y))
      const width = Math.max(...positions.map(({ x }) => x)) + SLIDE_W - left
      const span = Math.max(...positions.map(({ y }) => y)) + height - top
      setView(fitBox({ x: left, y: top, width, height: span }, view.zoom))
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
  /** The last press did not pan. */
  const aimed = useRef(false)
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

  /** The pin under the mouse, and the outline of the layer it points at. */
  const [ghost, setGhost] = useState<{ left: number; top: number; line: { left: number; top: number; width: number; height: number } | null } | null>(null)
  const onWheel = useEffectEvent((e: WheelEvent) => {
    e.preventDefault()
    setGhost(null)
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

  const frameDrag = useRef<{ id: string; pointerId: number; start: Vec; active: boolean } | null>(null)
  const suppressFrameClick = useRef(false)
  const [lifted, setLifted] = useState<{ id: string; dx: number; dy: number } | null>(null)
  const at = (slideId: string) => {
    const { x, y } = world(slideId)
    const moved = lifted?.id === slideId ? lifted : null
    return { left: sx(x) + (moved?.dx ?? 0), top: sy(y) + (moved?.dy ?? 0) }
  }
  /** The slide spot and layer outline under a point in the workspace's pixels, or null beside the slides. */
  const spotAt = (x: number, y: number) => {
    const slide = [...frames].reverse().find(({ id }) => {
      const { left, top } = at(id)
      return x >= left && x <= left + w && y >= top && y <= top + h
    })
    if (!slide) return null
    const { left, top } = at(slide.id)
    // Its layers as they are drawn, in the same order. A slide an agent is drawing now may not have them all yet.
    const drawn = [...ref.current!.querySelectorAll(`[data-board-frame="${slide.id}"] [data-layer-box]`)]
    const board = ref.current!.getBoundingClientRect()
    const layers = drawn.length === slide.layers.length ? slide.layers.map((layer, i) => ({ id: layer.id, box: drawn[i].getBoundingClientRect() })) : []
    const layer = layers.reverse().find(({ box }) => x >= box.left - board.left && x <= box.right - board.left && y >= box.top - board.top && y <= box.bottom - board.top)
    return {
      spot: { slideId: slide.id, x: clamp((x - left) / w), y: clamp((y - top) / h), layerId: layer?.id ?? null },
      line: layer ? { left: layer.box.left - board.left - 4, top: layer.box.top - board.top - 4, width: layer.box.width + 8, height: layer.box.height + 8 } : null,
    }
  }
  const aim = comments.view.kind === 'placing' ? ghost : null
  /** A click on a slide, its handle or its badge. */
  const pick = (event: MouseEvent<HTMLElement>) => {
    const id = event.currentTarget.closest<HTMLElement>('[data-frame-handle]')?.dataset.frameHandle
    if (!id) return
    // With the tool on, the board's onClick places pointer clicks, so only the keyboard's are handled here.
    const keyboard = event.detail === 0
    if (commenting) {
      if (!keyboard) return
      const { left, top } = at(id)
      return comments.place(spotAt(left + w / 2, top + h / 2)?.spot ?? null)
    }
    if (keyboard || !suppressFrameClick.current) onPick(id)
  }
  const slotAt = (x: number, y: number) => {
    const slot = document.elementsFromPoint(x, y).map((el) => el.closest<HTMLElement>('[data-final-slot]')).find(Boolean)
    return slot ? Number(slot.dataset.finalSlot) : null
  }
  function startFrame(e: ReactPointerEvent<HTMLElement>) {
    const id = e.currentTarget.dataset.frameHandle
    if (commenting || e.button !== 0 || !id || isTyping(e.target)) return
    e.stopPropagation()
    suppressFrameClick.current = false
    frameDrag.current = { id, pointerId: e.pointerId, start: { x: e.clientX, y: e.clientY }, active: false }
  }
  function openFrameMenu(e: MouseEvent<HTMLElement>) {
    const id = e.currentTarget.dataset.frameMenu
    // Words being typed keep the browser's menu, for paste and spelling. A long press on a phone stays a drag.
    if (commenting || !id || isTyping(e.target) || (e.nativeEvent as PointerEvent).pointerType === 'touch') return
    e.preventDefault()
    // Ctrl-click on a Mac is a primary press too. The menu takes its release, which would leave the frame on the pointer.
    frameDrag.current = null
    pan.current = null
    onFrameMenu({ id, x: e.clientX, y: e.clientY })
  }
  function moveFrame(e: ReactPointerEvent<HTMLElement>) {
    const drag = frameDrag.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const dx = e.clientX - drag.start.x
    const dy = e.clientY - drag.start.y
    if (!drag.active && Math.hypot(dx, dy) < 4) return
    if (!drag.active) e.currentTarget.setPointerCapture(e.pointerId)
    drag.active = true
    setLifted({ id: drag.id, dx, dy })
    onSlotHover(slotAt(e.clientX, e.clientY))
  }
  function endFrame(e: ReactPointerEvent) {
    const drag = frameDrag.current
    if (!drag || drag.pointerId !== e.pointerId) return
    e.stopPropagation()
    frameDrag.current = null
    suppressFrameClick.current = drag.active
    setLifted(null)
    onSlotHover(null)
    if (e.type !== 'pointerup' || !drag.active || !w || !h) return
    const at = slotAt(e.clientX, e.clientY)
    const origin = framePos(doc, drag.id)
    if (!origin) return
    if (at !== null) {
      onFrameDrop(pool.some((slide) => slide.id === drag.id)
        ? { op: 'slide.link', slideId: drag.id, toIndex: at, swap: true }
        : { op: 'slide.move', slideId: drag.id, toIndex: at })
    } else {
      onFrameDrop({ op: 'frame.place', slideId: drag.id, x: origin.x + (e.clientX - drag.start.x) / w, y: origin.y + (e.clientY - drag.start.y) / h })
    }
  }
  const moveLayer = (from: string): MoveLayer => (layer, position, pointer) => {
    const over = document.elementsFromPoint(pointer.x, pointer.y)
    if (!over.some((el) => el.matches('[data-workspace]'))) return true
    const frame = over.map((el) => el.closest<HTMLElement>('[data-board-frame]')).find((el) => {
      if (!el) return false
      const bounds = el.getBoundingClientRect()
      return pointer.x >= bounds.left && pointer.x <= bounds.right && pointer.y >= bounds.top && pointer.y <= bounds.bottom
    })
    const to = frame?.dataset.boardFrame ?? BOARD_ID
    if (from === to) return false
    const source = framePos(doc, from) ?? { x: 0, y: 0 }
    const target = framePos(doc, to) ?? { x: 0, y: 0 }
    onReparent(layer.id, from, to, { x: position.x + source.x - target.x, y: position.y + source.y - target.y })
    return true
  }

  return (
    <div
      ref={ref}
      data-workspace
      dir="ltr"
      className={`relative min-h-0 flex-1 touch-none overflow-hidden overscroll-none bg-[radial-gradient(var(--color-zinc-300)_1px,transparent_1px)] bg-size-[18px_18px] select-none ${aim ? 'cursor-none **:cursor-none' : ''}`}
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
      onDragOver={(e) => {
        if (!(onDropAsset && e.dataTransfer.types.includes(ASSET_DRAG)) && !(onDropFrame && e.dataTransfer.types.includes(FRAME_DRAG))) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(e) => {
        if (!w || !h) return
        const point = local(e)
        const at = { x: (point.x - sx(0)) / w, y: (point.y - sy(0)) / h }
        if (onDropFrame && e.dataTransfer.types.includes(FRAME_DRAG)) {
          e.preventDefault()
          onDropFrame(at, e.dataTransfer.getData(FRAME_DRAG))
        } else if (onDropAsset && e.dataTransfer.types.includes(ASSET_DRAG)) {
          e.preventDefault()
          onDropAsset(BOARD_ID, at, e.dataTransfer.getData(ASSET_DRAG))
        }
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !view || pinch.current) return
        pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, view, moved: false }
      }}
      onPointerLeave={() => setGhost(null)}
      onPointerMove={(e) => {
        const p = pan.current
        if (commenting) {
          const { x, y } = local(e)
          const under = e.pointerType === 'mouse' && !p?.moved && comments.view.kind === 'placing' && !overBoard(e.target) ? spotAt(x, y) : null
          setGhost(under && { left: x, top: y, line: under.line })
        } else if (ghost) setGhost(null)
        if (!p || p.id !== e.pointerId || pinch.current) return
        const dx = e.clientX - p.x
        const dy = e.clientY - p.y
        if (!p.moved && Math.hypot(dx, dy) < 4) return
        if (!p.moved) e.currentTarget.setPointerCapture(e.pointerId)
        p.moved = true
        setView({ ...p.view, cx: p.view.cx - dx / p.view.zoom, cy: p.view.cy - dy / p.view.zoom })
      }}
      onClick={(e) => {
        // Not on pointerup: a phone's drawer opens under the finger, and the click that follows would close it again.
        if (!commenting || !aimed.current || e.detail === 0 || overBoard(e.target)) return
        const { x, y } = local(e)
        setGhost(null)
        comments.place(spotAt(x, y)?.spot ?? null)
      }}
      // Focus on a slide or a pin out of view scrolls the board, which has to pan instead.
      onScroll={(e) => {
        const { scrollLeft, scrollTop } = e.currentTarget
        e.currentTarget.scrollTo(0, 0)
        setView((v) => v && { ...v, cx: v.cx + scrollLeft / v.zoom, cy: v.cy + scrollTop / v.zoom })
      }}
      onPointerUp={(e) => {
        const clicked = pan.current && !pan.current.moved
        pan.current = null
        aimed.current = clicked === true
        if (clicked && !commenting && e.target === e.currentTarget) onBackground()
      }}
    >
      {commenting && <div aria-hidden className="pointer-events-none absolute inset-0 bg-zinc-50/70" />}
      {v &&
        frames.map((s) => {
          const preview = lifted?.id === s.id
          const { left, top } = at(s.id)
          if (!preview && (left > size.width + w || left + w < -w || top > size.height + h || top + h < -h)) return null
          const slotIndex = finalSlots(doc).indexOf(s.id)
          const linked = slotIndex >= 0
          const label = linked ? t('editor.slideNumber', { number: slotIndex + 1 }) : t('editor.frame')
          const isCurrent = s.id === current
          const slot = s.id === editingSlideId ? null : liveSlotOf(live, s)
          const dropping = (e: DragEvent) => Boolean(onDropAsset) && e.dataTransfer.types.includes(ASSET_DRAG)
          return (
            <div
              key={s.id}
              data-slide={linked ? slotIndex + 1 : undefined}
              className={`group/frame absolute ${preview ? 'z-[3]' : isCurrent ? 'z-[1]' : ''}`}
              style={{ left, top: top - HEADER, width: w }}
              data-frame-menu={s.id}
              // A layer that takes the focus is selected, and the frame's menu leaves the selection alone.
              onMouseDown={(e) => e.button === 2 && !isTyping(e.target) && e.preventDefault()}
              onContextMenu={openFrameMenu}
            >
              <div className={`flex h-12 items-end pb-1.5 whitespace-nowrap ${commenting ? 'pointer-events-none' : ''}`} onPointerDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={pick}
                  data-frame-handle={s.id}
                  onPointerDown={startFrame}
                  onPointerMove={moveFrame}
                  onPointerUp={endFrame}
                  onPointerCancel={endFrame}
                  onLostPointerCapture={endFrame}
                  aria-label={t('editor.frameDrag', { label })}
                  aria-current={isCurrent ? 'true' : undefined}
                  className="group flex h-7 min-w-0 flex-1 cursor-grab touch-none items-center justify-center rounded-full px-0.5 focus-visible:outline-2 focus-visible:outline-brand-500 active:cursor-grabbing"
                >
                  <span
                    aria-hidden
                    className="inline-flex h-4 w-8 items-center justify-center rounded-full opacity-0 motion-safe:transition-opacity group-hover/frame:opacity-100 group-aria-[current=true]:opacity-100"
                  >
                    <span className="h-1 w-6 rounded-full bg-zinc-300" />
                  </span>
                </button>
              </div>
              <div
                data-board-frame={s.id}
                data-frame-handle={s.id}
                onPointerDown={startFrame}
                onPointerMove={moveFrame}
                onPointerUp={endFrame}
                onPointerCancel={endFrame}
                onLostPointerCapture={endFrame}
                className={`relative rounded-xl touch-none motion-safe:transition-transform ${
                  isCurrent ? '-translate-y-0.5 shadow-lg shadow-brand-600/20 ring-[2.5px] ring-brand-600 ring-offset-[3px] ring-offset-white' : ''
                } ${outlined === s.id ? 'outline-4 outline-offset-4 outline-brand-500' : ''}`}
                onDragOver={(e) => {
                  if (!dropping(e)) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'copy'
                }}
                onDrop={(e) => {
                  if (!dropping(e)) return
                  e.preventDefault()
                  e.stopPropagation()
                  const r = e.currentTarget.getBoundingClientRect()
                  onDropAsset?.(s.id, { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) }, e.dataTransfer.getData(ASSET_DRAG))
                }}
              >
                {slot ? (
                  <div className={`rounded-xl ${slot.work ? `ring-2 ${actorPresentation(slot.actor).ring} ring-offset-2` : ''}`}>
                    <SlideSlot
                      key={slot.key}
                      slide={slot.slide}
                      under={slot.under}
                      preview
                      work={slot.work}
                      actor={slot.actor}
                      startedAt={slot.startedAt}
                      label={label}
                      aspect={doc.aspect}
                      photoSrc={(id) => photoUrl(conversionId, id)}
                      onDrawn={() => onDrawn?.(slot.key)}
                    />
                  </div>
                ) : isCurrent ? (
                  renderCurrent(w, moveLayer(s.id))
                ) : (
                  <button
                    type="button"
                    aria-label={label}
                    onClick={pick}
                    className="block cursor-grab overflow-hidden rounded-xl shadow-soft hover:ring-2 hover:ring-brand-500/40 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none active:cursor-grabbing"
                  >
                    <CarouselSlide slide={s} aspect={doc.aspect} width={w} photoSrc={(id) => photoUrl(conversionId, id)} />
                  </button>
                )}
                {overlay(s)}
                {linked && (
                  <button
                    type="button"
                    data-frame-handle={s.id}
                    onClick={(event) => {
                      event.stopPropagation()
                      pick(event)
                    }}
                    onPointerDown={startFrame}
                    onPointerMove={moveFrame}
                    onPointerUp={endFrame}
                    onPointerCancel={endFrame}
                    onLostPointerCapture={endFrame}
                    aria-label={t('editor.frameDrag', { label })}
                    className={`${commenting ? 'pointer-events-none' : ''} absolute -bottom-4 left-1/2 z-[2] inline-flex -translate-x-1/2 cursor-grab touch-none items-center gap-1.5 rounded-full bg-zinc-900 py-1 pe-3 ps-1.5 text-xs font-semibold whitespace-nowrap text-white shadow-md shadow-zinc-900/25 ring-2 ring-white hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 active:cursor-grabbing`}
                  >
                    <span className="flex size-5 items-center justify-center rounded-full bg-white text-[11px] font-bold tabular-nums text-zinc-900">
                      {slotIndex + 1}
                    </span>
                    <span>{label}</span>
                  </button>
                )}
              </div>
            </div>
          )
        })}
      {v && doc.board?.loose.layers.length ? (
        <div inert={commenting} className={`pointer-events-none absolute z-[2] ${commenting ? 'opacity-30' : ''}`} style={{ left: sx(0), top: sy(0) }}>
          {renderLoose(w, moveLayer(BOARD_ID))}
        </div>
      ) : null}
      {v && (
        <div className="pointer-events-none absolute inset-0 z-[3]">
          {aim?.line && <div aria-hidden style={aim.line} className="absolute rounded-md border-[1.5px] border-dashed border-brand-500" />}
          {aim && <GhostPin left={aim.left} top={aim.top} />}
          <CommentPins
            comments={comments}
            current={current}
            place={(spot) => {
              const slide = at(spot.slideId)
              const left = slide.left + spot.x * w
              const top = slide.top + spot.y * h
              return left < -40 || left > size.width + 40 || top < -40 || top > size.height + 40 ? null : { left, top }
            }}
          />
        </div>
      )}
      {v && showZoom && (
        <div data-over className="pointer-events-none absolute start-1 end-3 bottom-4 z-[4] flex flex-wrap items-center justify-end gap-1.5 *:pointer-events-auto">
          <CommentTool on={commenting} onToggle={onCommentTool} />
          <button
            type="button"
            onClick={onAddBoardSlide}
            className="flex h-9 max-w-max grow basis-0 items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3.5 text-xs font-semibold text-zinc-900 shadow-soft transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500"
          >
            <span aria-hidden className="text-sm leading-none">+</span>
            {t('editor.newFrame')}
          </button>
          <div role="group" aria-label={t('editor.zoom')} className="flex items-center gap-1 rounded-full border border-zinc-100 bg-white p-1 shadow-soft">
            <MiniButton label={t('editor.zoomOut')} onClick={() => setView(zoomAt(v, 1 / 1.25, size.width / 2, size.height / 2))}>
              −
            </MiniButton>
            <output aria-label={t('editor.zoomLevel')} className="w-12 text-center text-xs font-medium text-zinc-700 tabular-nums">
              {Math.round(v.zoom * 100)}%
            </output>
            <MiniButton label={t('editor.zoomIn')} onClick={() => setView(zoomAt(v, 1.25, size.width / 2, size.height / 2))}>
              +
            </MiniButton>
            <button type="button" onClick={() => setView(fit(currentFrame ?? doc.slides[0]?.id ?? pool[0]?.id ?? ''))} className={FRAME_ACTION}>
              {t('editor.zoomFit')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Text typed in place. Commits once, on blur or Esc, as one layer.update. */
function EditableText({ layer, width, onDone }: { layer: TextLayer; width: number; onDone: (text: string) => void }) {
  const { t } = useI18n()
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
        aria-label={t('editor.textbox')}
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


// Snapping (docs/design/carousel-editor.md): a moving layer's edges and center snap to the slide's
// center line, its 6% safe margin, and other layers' edges and centers, within 1.5% of the slide.
const SNAP = 0.015
const SAFE = 0.06
/** The smallest a box gets from its handles, as a fraction of the slide's width. */
const MIN_SIDE = 0.02

/** A layer's box on the slide in pixels, by its center. A text layer's height is measured, since it follows the words. */
const frameOf = (l: Layer, width: number, height: number, measured: number): Frame => {
  const h = l.type === 'text' ? measured : l.h * width
  return { cx: (l.x + l.w / 2) * width, cy: l.y * height + h / 2, w: l.w * width, h, rotation: l.rotation }
}

/** Measures the current slide pixels and each layer's frame from the mounted canvas, for align and distribute. */
export function measureLayerFrames(layers: readonly Layer[], aspect: Aspect): { width: number; height: number; frames: Map<string, Frame> } | null {
  if (layers.length === 0 || typeof document === 'undefined') return null
  let canvas: HTMLElement | null = null
  for (const node of document.querySelectorAll<HTMLElement>('[data-layer]')) {
    if (node.dataset.layer === layers[0].id) {
      canvas = node.closest<HTMLElement>('[data-canvas]')
      break
    }
  }
  if (!canvas) return null
  const width = canvas.offsetWidth
  const height = canvas.offsetHeight || width / ASPECT_RATIO[aspect]
  if (!width || !height) return null
  const heights = new Map<string, number>()
  for (const node of canvas.querySelectorAll<HTMLElement>('[data-layer]')) {
    if (node.dataset.layer) heights.set(node.dataset.layer, node.offsetHeight)
  }
  const frames = new Map<string, Frame>()
  for (const layer of layers) {
    const measured = heights.get(layer.id) || (layer.type === 'text' ? layer.size * width * (layer.lineHeight ?? DEFAULT_TEXT_LINE_HEIGHT) : layer.h * width)
    frames.set(layer.id, frameOf(layer, width, height, measured))
  }
  return { width, height, frames }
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

type SnapTargets = { x: number[]; y: number[] }

type Drag =
  | { kind: 'move'; id: string; start: Vec; from: Layer; box: Frame; targets: SnapTargets; wasSelected: boolean }
  | { kind: 'moveMany'; clickedId: string; start: Vec; items: { layer: Layer; frame: Frame }[]; union: { x: [number, number, number]; y: [number, number, number] }; targets: SnapTargets }
  | { kind: 'resize'; id: string; start: Vec; from: Layer; frame: Frame; hx: number; hy: number }
  | { kind: 'turn'; id: string; start: Vec; center: Vec; from: number }

type Marquee = { pointerId: number; start: Vec; now: Vec; additive: Selection }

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
  onPatchMany?: (entries: { layer: Layer; patch: LayerPatch }[]) => void
  onMoveLayer?: MoveLayer
  loose?: boolean
}

/**
 * The editable slide, like Canva: select, drag with snapping guides, resize from any corner or side, turn, type in
 * place, and crop a photo after a double-click.
 */
export function Canvas({ slide, aspect, width, previewMs, previewLayer, selection, onSelect, onTap, onPatch, onPatchMany, onMoveLayer, loose = false }: CanvasProps) {
  const { t } = useI18n()
  const { conversionId, videoUrl } = useSource()
  const photos = use(Photos)
  const photoSrc = (id: string) => photoUrl(conversionId, id)
  const selected = selection.kind === 'layer' ? selection.id : null
  const editing = selection.kind === 'layer' && selection.editing ? selection.id : null
  const selectedLayers = slide.layers.filter((l) => isLayerSelected(selection, l.id))
  const multiSelected = selectedLayers.length > 1
  const height = width / ASPECT_RATIO[aspect]
  const root = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [moved, setMoved] = useState<{ id: string; patch: LayerPatch; detached?: boolean } | null>(null)
  const [groupShift, setGroupShift] = useState<{ dx: number; dy: number } | null>(null)
  const [marquee, setMarquee] = useState<Marquee | null>(null)
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] })
  const tap = useRef<{ x: number; y: number } | null>(null)
  const pointerDownLayer = useRef(false)

  // The selected layer's drawn height: a text layer's follows its words, so the box around it is measured.
  const [selectedEl, setSelectedEl] = useState<HTMLElement | null>(null)
  const [measured, setMeasured] = useState(0)
  useLayoutEffect(() => {
    if (!selectedEl) return
    const observer = new ResizeObserver(() => setMeasured(selectedEl.offsetHeight))
    observer.observe(selectedEl)
    return () => observer.disconnect()
  }, [selectedEl])

  const shownOf = (l: Layer) => {
    if (groupShift && isLayerSelected(selection, l.id)) {
      return { ...l, x: round(l.x + groupShift.dx), y: round(l.y + groupShift.dy) } as Layer
    }
    return moved?.id === l.id ? ({ ...l, ...moved.patch } as Layer) : l
  }
  const selectedLayer = slide.layers.find((l) => l.id === selected) ?? null

  function readHeights() {
    const heights = new Map<string, number>()
    for (const node of root.current?.querySelectorAll<HTMLElement>('[data-layer]') ?? []) {
      if (node.dataset.layer) heights.set(node.dataset.layer, node.offsetHeight)
    }
    return heights
  }

  function buildSnapTargets(heights: Map<string, number>, excludeIds: ReadonlySet<string>): SnapTargets {
    const targets: SnapTargets = {
      x: [SAFE * width, width / 2, (1 - SAFE) * width],
      y: [SAFE * height, height / 2, (1 - SAFE) * height],
    }
    for (const other of slide.layers) {
      if (excludeIds.has(other.id)) continue
      const measuredOther = heights.get(other.id)
      if (other.type === 'text' && measuredOther === undefined) continue
      const otherLines = frameLines(frameOf(other, width, height, measuredOther ?? 0))
      for (const tx of otherLines.x) if (tx >= 0 && tx <= width) targets.x.push(tx)
      for (const ty of otherLines.y) if (ty >= 0 && ty <= height) targets.y.push(ty)
    }
    return targets
  }

  function start(e: ReactPointerEvent, layer: Layer) {
    // A click inside the text being typed places the caret; it neither drags nor reaches the slide.
    e.stopPropagation()
    if (e.button !== 0 || editing === layer.id) return
    pointerDownLayer.current = true
    finishTyping()
    if (e.shiftKey) {
      onSelect(toggleLayerSelection(selection, layer.id))
      return
    }
    if (multiSelected && isLayerSelected(selection, layer.id)) {
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
      const heights = readHeights()
      const items = selectedLayers.map((l) => ({ layer: l, frame: frameOf(l, width, height, heights.get(l.id) ?? 0) }))
      const union = unionLines(items.map((item) => item.frame))
      if (!union) return
      const targets = buildSnapTargets(heights, new Set(selectedLayers.map((l) => l.id)))
      setDrag({ kind: 'moveMany', clickedId: layer.id, start: { x: e.clientX, y: e.clientY }, items, union, targets })
      return
    }
    onSelect(layerSelection(layer.id))
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const heights = readHeights()
    const targets = buildSnapTargets(heights, new Set([layer.id]))
    const box = frameOf(layer, width, height, heights.get(layer.id) ?? 0)
    setDrag({ kind: 'move', id: layer.id, start: { x: e.clientX, y: e.clientY }, from: layer, box, targets, wasSelected: selected === layer.id })
  }

  function grab(e: ReactPointerEvent, next: Drag) {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setDrag(next)
  }

  // Typing ends through EditableText's blur, which commits the words, before anything else changes the selection.
  const finishTyping = () => editing && (document.activeElement as HTMLElement | null)?.blur()
  // A double-click types in text, focuses an html layer's words, or crops a photo.
  const enter = (layer: Layer) =>
    (layer.type === 'text' || layer.type === 'photo' || (layer.type === 'html' && hasHtmlText(layer.html))) &&
    onSelect({ kind: 'layer', id: layer.id, editing: true })

  const outsideSlide = ({ clientX, clientY }: ReactPointerEvent) => {
    const rect = root.current?.getBoundingClientRect()
    return Boolean(rect && (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom))
  }

  function moveDrag(e: ReactPointerEvent) {
    if (!drag) return
    const delta = { x: e.clientX - drag.start.x, y: e.clientY - drag.start.y }
    if (drag.kind === 'moveMany') {
      if (!groupShift && Math.hypot(delta.x, delta.y) < 4) return
      if (loose) {
        setGuides({ x: [], y: [] })
        return setGroupShift({ dx: delta.x / width, dy: delta.y / height })
      }
      const ownX = drag.union.x.map((v) => v + delta.x)
      const ownY = drag.union.y.map((v) => v + delta.y)
      const sx = snapAxis(ownX, drag.targets.x, SNAP * width)
      const sy = snapAxis(ownY, drag.targets.y, SNAP * height)
      setGuides({ x: sx.guides, y: sy.guides })
      return setGroupShift({ dx: (delta.x + sx.shift) / width, dy: (delta.y + sy.shift) / height })
    }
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
    const { from, box, targets } = drag
    const detached = Boolean(!loose && onMoveLayer && outsideSlide(e))
    if (loose || detached) {
      setGuides({ x: [], y: [] })
      return setMoved({ id: drag.id, patch: { x: round(from.x + delta.x / width), y: round(from.y + delta.y / height) }, detached })
    }
    const own = frameLines({ ...box, cx: box.cx + delta.x, cy: box.cy + delta.y })
    const sx = snapAxis(own.x, targets.x, SNAP * width)
    const sy = snapAxis(own.y, targets.y, SNAP * height)
    const x = from.x + (delta.x + sx.shift) / width
    const y = from.y + (delta.y + sy.shift) / height
    setGuides({ x: sx.guides, y: sy.guides })
    setMoved({ id: drag.id, patch: { x: round(x), y: round(y) } })
  }

  function clearDrag() {
    pointerDownLayer.current = false
    setDrag(null)
    setMoved(null)
    setGroupShift(null)
    setMarquee(null)
    setGuides({ x: [], y: [] })
  }

  function endDrag(e: ReactPointerEvent) {
    e.stopPropagation()
    if (drag?.kind === 'moveMany') {
      if (groupShift) {
        const entries = drag.items
          .map(({ layer }) => ({ layer, patch: { x: round(layer.x + groupShift.dx), y: round(layer.y + groupShift.dy) } }))
          .filter(({ layer, patch }) => patch.x !== layer.x || patch.y !== layer.y)
        if (entries.length) onPatchMany?.(entries)
      } else {
        onSelect(layerSelection(drag.clickedId))
      }
      return clearDrag()
    }
    const layer = slide.layers.find((l) => l.id === drag?.id)
    if (layer && drag?.kind === 'move') {
      const dx = e.clientX - drag.start.x
      const dy = e.clientY - drag.start.y
      if (moved || Math.hypot(dx, dy) >= 4) {
        const position = { x: drag.from.x + dx / width, y: drag.from.y + dy / height }
        if (!(loose || outsideSlide(e)) || !onMoveLayer?.(layer, position, { x: e.clientX, y: e.clientY })) {
          onPatch(layer, !loose && moved && !moved.detached && !outsideSlide(e) ? moved.patch : { x: round(position.x), y: round(position.y) })
        }
      } else if (layer.type === 'text' && drag.wasSelected) {
        enter(layer)
      } else onTap?.()
    } else if (layer && moved) onPatch(layer, moved.patch)
    clearDrag()
  }

  const box = selectedLayer && frameOf(shownOf(selectedLayer), width, height, measured)
  const cropping = selectedLayer?.type === 'photo' && editing === selectedLayer.id ? selectedLayer : null
  const cropRatio = cropping && photoAspect(photoSrc(cropping.photoId))
  const ghost = moved?.detached && selectedLayer ? shownOf(selectedLayer) : null

  return (
    <div
      ref={root}
      data-canvas
      className={`relative select-none ${loose ? 'pointer-events-none' : 'cursor-grab shadow-soft active:cursor-grabbing'}`}
      style={{ width, height, borderRadius: 12 }}
      onPointerDown={(e) => {
        if (loose) return
        if (e.shiftKey && e.button === 0) {
          e.stopPropagation()
          finishTyping()
          e.currentTarget.setPointerCapture(e.pointerId)
          const r = e.currentTarget.getBoundingClientRect()
          const startPoint = { x: e.clientX - r.left, y: e.clientY - r.top }
          setMarquee({ pointerId: e.pointerId, start: startPoint, now: startPoint, additive: selection })
          return
        }
        // The drag falls through to the workspace, which pans.
        finishTyping()
        tap.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerMove={(e) => {
        if (marquee && e.pointerId === marquee.pointerId) {
          const r = e.currentTarget.getBoundingClientRect()
          setMarquee((m) => (m ? { ...m, now: { x: e.clientX - r.left, y: e.clientY - r.top } } : null))
          return
        }
        if (drag) moveDrag(e)
      }}
      onPointerUp={(e) => {
        pointerDownLayer.current = false
        if (marquee && e.pointerId === marquee.pointerId) {
          e.stopPropagation()
          const dx = marquee.now.x - marquee.start.x
          const dy = marquee.now.y - marquee.start.y
          if (Math.hypot(dx, dy) >= 4) {
            const rect = {
              x: Math.min(marquee.start.x, marquee.now.x),
              y: Math.min(marquee.start.y, marquee.now.y),
              w: Math.abs(dx),
              h: Math.abs(dy),
            }
            const heights = readHeights()
            const hitIds = slide.layers
              .filter((l) => frameIntersectsRect(frameOf(l, width, height, heights.get(l.id) ?? 0), rect))
              .map((l) => l.id)
            onSelect(layersSelection([...selectedIds(marquee.additive), ...hitIds]))
          }
          setMarquee(null)
          return
        }
        if (drag) return endDrag(e)
        // A tap on the slide off any layer goes back to the slide itself.
        if (tap.current && Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) < 4 && selection.kind !== 'none') onSelect(NONE)
        tap.current = null
      }}
      onPointerCancel={clearDrag}
      onLostPointerCapture={clearDrag}
    >
      <div className={`absolute inset-0 ${loose ? '' : 'overflow-hidden bg-zinc-900'}`} style={{ borderRadius: 12, ...(!loose && slide.background && { backgroundColor: slide.background }) }}>
        {slide.layers.map((l) => {
          const shown = shownOf(l)
          const isSingleSelected = selected === l.id
          const isMember = isLayerSelected(selection, l.id)
          return (
            <div
              key={l.id}
              ref={isSingleSelected ? setSelectedEl : undefined}
              data-layer={l.id}
              role="button"
              tabIndex={0}
              aria-label={layerLabel(t, l, photos)}
              aria-pressed={isMember}
              onFocus={() => {
                if (pointerDownLayer.current) {
                  pointerDownLayer.current = false
                  return
                }
                if (!isLayerSelected(selection, l.id)) onSelect(layerSelection(l.id))
              }}
              onPointerDown={(e) => start(e, l)}
              onDoubleClick={() => !multiSelected && enter(l)}
              onKeyDown={(e) => e.key === 'Enter' && !multiSelected && (l.type === 'text' || (l.type === 'html' && hasHtmlText(l.html))) && editing !== l.id && (e.preventDefault(), e.stopPropagation(), enter(l))}
              className={`pointer-events-auto touch-none cursor-move outline-none ${
                isSingleSelected
                  ? ''
                  : isMember
                    ? 'ring-2 ring-brand-500'
                    : 'hover:ring-1 hover:ring-brand-500/60 focus-visible:ring-2 focus-visible:ring-brand-500'
              }`}
              // Crop mode draws the photo being cropped itself, so its old frame doesn't show through.
              style={{ ...layerBox(shown, width, height), borderRadius: 6, ...(cropping?.id === l.id && { visibility: 'hidden' }), ...(ghost?.id === l.id && { opacity: 0 }) }}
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
                <TurnedCrop crop={shown.crop} width={shown.w * width} height={shown.h * width} radius={photoRadius(shown.cornerRadius, shown.w * width, shown.h * width)}>
                  {(w, h) => <PreviewVideo src={videoUrl} timeMs={previewMs} crop={shown.crop} width={w} height={h} look={shown} />}
                </TurnedCrop>
              ) : (
                <LayerContent layer={shown} width={width} photoSrc={photoSrc} />
              )}
            </div>
          )
        })}
        {guides.x.map((g) => (
          <span key={`x${g}`} aria-hidden className="pointer-events-none absolute top-0 bottom-0 w-px bg-brand-500" style={{ left: g }} />
        ))}
        {guides.y.map((g) => (
          <span key={`y${g}`} aria-hidden className="pointer-events-none absolute end-0 start-0 h-px bg-brand-500" style={{ top: g }} />
        ))}
        {marquee && Math.hypot(marquee.now.x - marquee.start.x, marquee.now.y - marquee.start.y) >= 4 && (
          <div
            aria-hidden
            data-marquee
            className="pointer-events-none absolute rounded-sm border border-brand-500 bg-brand-500/10"
            style={{
              left: Math.min(marquee.start.x, marquee.now.x),
              top: Math.min(marquee.start.y, marquee.now.y),
              width: Math.abs(marquee.now.x - marquee.start.x),
              height: Math.abs(marquee.now.y - marquee.start.y),
            }}
          />
        )}
      </div>
      {ghost && (
        <div aria-hidden className="pointer-events-none" style={layerBox(ghost, width, height)}>
          <LayerContent layer={ghost} width={width} photoSrc={photoSrc} />
        </div>
      )}
      {/* Outside the slide's clip, so handles on a full-bleed layer stay whole. */}
      {selectedLayer && box && !editing && !ghost && (
        <TransformBox
          frame={box}
          heightSides={selectedLayer.type !== 'text'}
          line={selectedLayer.type === 'shape' && isLineShape(selectedLayer.shape)}
          onResize={(e, hx, hy) => grab(e, { kind: 'resize', id: selectedLayer.id, start: { x: e.clientX, y: e.clientY }, from: selectedLayer, frame: box, hx, hy })}
          onTurn={(e) => {
            const r = root.current!.getBoundingClientRect()
            grab(e, { kind: 'turn', id: selectedLayer.id, start: { x: e.clientX, y: e.clientY }, center: { x: r.left + box.cx, y: r.top + box.cy }, from: selectedLayer.rotation })
          }}
        />
      )}
      {cropping && cropRatio && (
        <div className="pointer-events-auto">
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
        </div>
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
  line = false,
  onResize,
  onTurn,
}: {
  frame: Frame
  /** Text has no height of its own to stretch, so it gets only the left and right sides. */
  heightSides: boolean
  /** Lines and arrows show only their left and right endpoint handles, regardless of height. */
  line?: boolean
  onResize: (e: ReactPointerEvent, hx: number, hy: number) => void
  onTurn: (e: ReactPointerEvent) => void
}) {
  const sides = line
    ? [[-1, 0] as const, [1, 0] as const]
    : [
        ...(f.h > 40 ? [[-1, 0] as const, [1, 0] as const] : []),
        ...(heightSides && f.w > 40 ? [[0, -1] as const, [0, 1] as const] : []),
      ]
  const corners = line ? [] : CORNERS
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
      {corners.map(([hx, hy]) => (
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
  const { t } = useI18n()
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
  const look = photoLookStyle(layer)
  const picture = (dx: number, dy: number) => ({
    left: P.cx - P.w / 2 + dx,
    top: P.cy - P.h / 2 + dy,
    width: P.w,
    height: P.h,
    transform: [P.rotation ? `rotate(${P.rotation}deg)` : '', look.transform ?? ''].filter(Boolean).join(' ') || undefined,
    filter: look.filter,
  })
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
        <div className="absolute isolate overflow-hidden outline-2 outline-brand-500" style={{ left: -F.w / 2, top: -F.h / 2, width: F.w, height: F.h, borderRadius: photoRadius(layer.cornerRadius, F.w, F.h) }}>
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
            className={`pointer-events-auto absolute size-4 touch-none border-white drop-shadow max-lg:size-6 ${RESIZE_CURSOR(hx, hy)} ${hx < 0 ? 'border-s-4' : 'border-e-4'} ${hy < 0 ? 'border-t-4' : 'border-b-4'}`}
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
        {t('common.done')}
      </button>
    </div>
  )
}
