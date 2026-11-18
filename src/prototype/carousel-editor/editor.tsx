// Throwaway clickable prototype of the carousel editor (docs/design/carousel-editor.md). Fixture data, nothing saves.
// Every change goes through `dispatch(ops)`, the same batch shape applyCarouselOps takes, and the Ops panel shows
// the JSON a headless client would send for the same action.
import { createContext, use, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { CARD, GlendyMark, INPUT, TEXTAREA, buttonClass } from '#/components/ui'
import { duration } from '#/components/carousel'
import {
  ASPECTS,
  ASPECT_RATIO,
  EXPORT_SIZE,
  applyAll,
  cloneSlide,
  newId,
  shapeLayer,
  textLayer,
  type Box,
  type CarouselDoc,
  type Crop,
  type Layer,
  type Op,
  type OpError,
  type Slide,
  type TextLayer,
} from './doc'
import { DRAFT, FIXTURE_SOURCE, lineFrame, type Segment, type Source } from './fixture'

// The prepped video the editor works on: the fixture by default, or a real local conversion.
const SourceContext = createContext<Source>(FIXTURE_SOURCE)

export type Screen = 'editor' | 'generating' | 'failed' | 'export'

// Layer colors are the creator's content, not UI styling, so they are values in the document.
const SWATCHES = ['#ffffff', '#000000', '#548cff', '#facc15', '#f472b6', '#22c55e']
const SNAP = 0.015
const SAFE = 0.06

const OP_ERROR_COPY: Record<OpError, string> = {
  slide_not_found: 'That slide is gone. Someone else may have removed it.',
  layer_not_found: 'That layer is gone. Someone else may have removed it.',
  last_slide: 'A carousel needs at least one slide.',
  too_many_slides: 'Instagram takes up to 20 slides, so that is the limit.',
  id_taken: 'That change was already made.',
}

type Logged = { revision: number; actor: 'you'; ops: Op[] }

type PrototypeProps = { screen: Screen; onScreen: (s: Screen) => void; source?: Source; draft?: CarouselDoc; label?: string }

export function CarouselEditorPrototype({ screen, onScreen, source = FIXTURE_SOURCE, draft = DRAFT, label }: PrototypeProps) {
  const [doc, setDoc] = useState<CarouselDoc>(draft)
  const [undoStack, setUndo] = useState<Op[][]>([])
  const [redoStack, setRedo] = useState<Op[][]>([])
  const [log, setLog] = useState<Logged[]>([])
  const [slideId, setSlideId] = useState(draft.slides[0].id)
  const [layerId, setLayerId] = useState<string | null>(null)
  // A moment the creator is previewing on the timeline. Nothing is cut from the video until they press Use this moment.
  const [previewMs, setPreviewMs] = useState<number | null>(null)
  const [adjusting, setAdjusting] = useState(false)
  const [scriptView, setScriptView] = useState(false)
  const [showOps, setShowOps] = useState(false)
  const [showKeys, setShowKeys] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [sheet, setSheet] = useState<'frame' | 'edit' | null>(null)
  const desktop = useIsDesktop()

  const slide = doc.slides.find((s) => s.id === slideId) ?? doc.slides[0]
  const layer = slide.layers.find((l) => l.id === layerId) ?? null

  function run(ops: Op[], into: 'undo' | 'redo' | 'fresh') {
    const result = applyAll(doc, ops)
    if (!result.ok) {
      setNotice(OP_ERROR_COPY[result.error])
      return false
    }
    setDoc(result.doc)
    setNotice(null)
    setLog((l) => [{ revision: (l[0]?.revision ?? 7) + 1, actor: 'you' as const, ops }, ...l].slice(0, 30))
    if (into === 'redo') setRedo((r) => [...r, result.inverse])
    else {
      setUndo((u) => [...u, result.inverse])
      if (into === 'fresh') setRedo([])
    }
    return true
  }
  const dispatch = (...ops: Op[]) => run(ops, 'fresh')
  const undo = () => {
    const last = undoStack.at(-1)
    if (!last) return
    setUndo((u) => u.slice(0, -1))
    run(last, 'redo')
  }
  const redo = () => {
    const last = redoStack.at(-1)
    if (!last) return
    setRedo((r) => r.slice(0, -1))
    run(last, 'undo')
  }

  const selectSlide = (id: string) => {
    setSlideId(id)
    setPreviewMs(null)
    setLayerId(null)
    setAdjusting(false)
  }
  const slideIndex = doc.slides.findIndex((s) => s.id === slide.id)

  function addSlide() {
    const fresh: Slide = { id: newId('sl'), photo: { ...slide.photo, crop: { zoom: 1, cx: 0.5, cy: 0.5 } }, layers: [textLayer()] }
    if (dispatch({ op: 'slide.add', after: slide.id, slide: fresh })) selectSlide(fresh.id)
  }
  function duplicateSlide(target: Slide) {
    const copy = cloneSlide(target)
    if (dispatch({ op: 'slide.add', after: target.id, slide: copy })) selectSlide(copy.id)
  }
  function removeSlide(target: Slide) {
    const i = doc.slides.findIndex((s) => s.id === target.id)
    const next = doc.slides[i + 1] ?? doc.slides[i - 1]
    if (dispatch({ op: 'slide.remove', slideId: target.id }) && next) selectSlide(next.id)
  }
  function addLayer(next: Layer) {
    if (dispatch({ op: 'layer.add', slideId: slide.id, layer: next })) setLayerId(next.id)
  }
  const updateLayer = (patch: Partial<Layer>, target = layer) =>
    target && dispatch({ op: 'layer.update', slideId: slide.id, layerId: target.id, patch })

  const preview = (timeMs: number) => setPreviewMs(timeMs === slide.photo.timeMs ? null : timeMs)
  // The real build calls captureFrame: the server cuts this moment from the video, stores it as a photo and applies
  // slide.setPhoto, about 1 to 3 seconds later. The prototype applies it at once with a made-up photo id.
  function saveMoment() {
    if (previewMs === null) return
    dispatch({ op: 'slide.setPhoto', slideId: slide.id, photoId: newId('ph'), timeMs: previewMs })
    setPreviewMs(null)
  }

  // Keyboard shortcuts. Skipped while typing in a field or editing text on the canvas.
  function onKey(e: KeyboardEvent) {
    const target = e.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable="true"]') || screen !== 'editor') return
    const mod = e.metaKey || e.ctrlKey
    const nudge = e.shiftKey ? 0.05 : 0.005
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    } else if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      if (layer) addLayer({ ...layer, id: newId('ly'), box: { ...layer.box, x: layer.box.x + 0.03, y: layer.box.y + 0.03 } })
      else duplicateSlide(slide)
    } else if (mod && (e.key === ']' || e.key === '[')) {
      e.preventDefault()
      if (!layer) return
      const at = slide.layers.indexOf(layer)
      dispatch({ op: 'layer.move', slideId: slide.id, layerId: layer.id, toIndex: e.key === ']' ? at + 1 : Math.max(0, at - 1) })
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (layer) {
        dispatch({ op: 'layer.remove', slideId: slide.id, layerId: layer.id })
        setLayerId(null)
      }
    } else if (e.key === 'Escape') {
      setLayerId(null)
      setAdjusting(false)
      setShowKeys(false)
    } else if (layer && e.key.startsWith('Arrow')) {
      e.preventDefault()
      const dx = e.key === 'ArrowLeft' ? -nudge : e.key === 'ArrowRight' ? nudge : 0
      const dy = e.key === 'ArrowUp' ? -nudge : e.key === 'ArrowDown' ? nudge : 0
      updateLayer({ box: { ...layer.box, x: layer.box.x + dx, y: layer.box.y + dy } })
    } else if (!layer && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && e.altKey) {
      e.preventDefault()
      dispatch({ op: 'slide.move', slideId: slide.id, toIndex: slideIndex + (e.key === 'ArrowRight' ? 1 : -1) })
    } else if (!layer && (e.key === 'PageDown' || e.key === 'PageUp')) {
      const next = doc.slides[slideIndex + (e.key === 'PageDown' ? 1 : -1)]
      if (next) selectSlide(next.id)
    } else if (e.key === 't' && !mod) {
      addLayer(textLayer())
    } else if (e.key === '?') {
      setShowKeys((v) => !v)
    }
  }
  // Resubscribes every render so the handler always sees the current doc. Fine for a prototype.
  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const inspector = (
    <Inspector
      doc={doc}
      slide={slide}
      index={slideIndex}
      layer={layer}
      onUpdate={(patch) => updateLayer(patch)}
      onOrder={(toIndex) => layer && dispatch({ op: 'layer.move', slideId: slide.id, layerId: layer.id, toIndex })}
      onRemoveLayer={() => {
        if (!layer) return
        dispatch({ op: 'layer.remove', slideId: slide.id, layerId: layer.id })
        setLayerId(null)
      }}
      onFrame={preview}
      onZoom={(zoom) => dispatch({ op: 'slide.setCrop', slideId: slide.id, crop: { ...slide.photo.crop, zoom } })}
      onDuplicate={() => duplicateSlide(slide)}
      onRemove={() => removeSlide(slide)}
      onSelectLayer={setLayerId}
    />
  )
  const timeline = <FrameTimeline doc={doc} slide={slide} previewMs={previewMs} onPreview={preview} onCancel={() => setPreviewMs(null)} onSave={saveMoment} onPick={selectSlide} />
  const editing = screen === 'editor' || screen === 'export'

  return (
    <SourceContext value={source}>
    <div className="flex h-dvh flex-col overflow-hidden bg-white">
      <DevBar screen={screen} onScreen={onScreen} label={label} showOps={showOps} onShowOps={() => setShowOps((v) => !v)} />
      <TopBar
        doc={doc}
        busy={!editing}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        onUndo={undo}
        onRedo={redo}
        onTitle={(title) => title !== doc.title && dispatch({ op: 'doc.setTitle', title })}
        onAspect={(aspect) => dispatch({ op: 'doc.setAspect', aspect })}
        scriptView={scriptView}
        onScriptView={() => setScriptView((v) => !v)}
        onExport={() => onScreen('export')}
      />
      {!editing ? (
        <Pending failed={screen === 'failed'} onRetry={() => onScreen('generating')} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <section aria-label="Canvas" className="relative flex min-w-0 flex-1 flex-col bg-zinc-50">
            {scriptView ? (
              <div className="flex flex-1 justify-center overflow-y-auto px-4 py-5">
                <ScriptView doc={doc} onSelect={(id) => (selectSlide(id), setScriptView(false))} onText={(s, l, text) => dispatch({ op: 'layer.update', slideId: s, layerId: l, patch: { text } })} />
              </div>
            ) : (
              <>
                {desktop && (
                  <div className="flex justify-center pt-4">
                    <CanvasTools adjusting={adjusting} onText={() => addLayer(textLayer())} onShape={(shape) => addLayer(shapeLayer(shape))} onAdjust={() => (setAdjusting((v) => !v), setLayerId(null))} onKeys={() => setShowKeys(true)} />
                  </div>
                )}
                <Workspace
                  doc={doc}
                  current={slide.id}
                  showZoom={desktop || !sheet}
                  onPick={selectSlide}
                  onBackground={() => (setLayerId(null), setAdjusting(false))}
                  onAdd={addSlide}
                  onDuplicate={duplicateSlide}
                  onRemove={removeSlide}
                  onMove={(id, toIndex) => dispatch({ op: 'slide.move', slideId: id, toIndex })}
                  renderCurrent={(width) => (
                    <Canvas
                      slide={slide}
                      aspect={doc.aspect}
                      width={width}
                      timeMs={previewMs ?? slide.photo.timeMs}
                      selected={layerId}
                      adjusting={adjusting}
                      onSelect={setLayerId}
                      onBox={(target, patch) => updateLayer(patch, target)}
                      onText={(target, text) => target.type === 'text' && text !== target.text && updateLayer({ text }, target)}
                      onCrop={(crop) => dispatch({ op: 'slide.setCrop', slideId: slide.id, crop })}
                    />
                  )}
                />
                {!desktop && sheet !== 'frame' && previewMs !== null && (
                  <div className="absolute inset-x-4 top-4 z-10 mx-auto w-fit rounded-full border border-zinc-100 bg-white py-1.5 pr-1.5 pl-4 shadow-soft">
                    <PreviewBar ms={previewMs} onCancel={() => setPreviewMs(null)} onSave={saveMoment} oneLine />
                  </div>
                )}
                {notice && (
                  <p role="alert" className="absolute inset-x-4 top-20 mx-auto max-w-md rounded-2xl bg-red-50 px-4 py-2 text-center text-sm text-red-800">
                    {notice}
                  </p>
                )}
                {desktop && <div className="flex justify-center px-6 pb-4">{timeline}</div>}
              </>
            )}
          </section>
          {desktop && <aside className="w-80 shrink-0 overflow-y-auto border-l border-zinc-100 p-4">{inspector}</aside>}
        </div>
      )}
      {!desktop && editing && !scriptView && (
        <PhoneDock
          sheet={sheet}
          onSheet={(next) => setSheet((v) => (v === next ? null : next))}
          adjusting={adjusting}
          layerLabel={layer ? (layer.type === 'text' ? 'Edit text' : 'Edit shape') : 'Slide'}
          onText={() => (addLayer(textLayer()), setSheet('edit'))}
          onShape={(shape) => (addLayer(shapeLayer(shape)), setSheet('edit'))}
          onAdjust={() => (setAdjusting((v) => !v), setLayerId(null), setSheet('edit'))}
        >
          {sheet === 'frame' ? timeline : sheet === 'edit' ? inspector : null}
        </PhoneDock>
      )}
      {screen === 'export' && <ExportDialog doc={doc} onClose={() => onScreen('editor')} />}
      {showOps && <OpsPanel log={log} onClose={() => setShowOps(false)} />}
      {showKeys && <ShortcutSheet onClose={() => setShowKeys(false)} />}
    </div>
    </SourceContext>
  )
}

const DESKTOP = '(min-width: 1024px)'
/** Desktop docks the timeline and the inspector beside the canvas. Phones put them in bottom sheets. */
function useIsDesktop() {
  return useSyncExternalStore(
    (onChange) => {
      const query = matchMedia(DESKTOP)
      query.addEventListener('change', onChange)
      return () => query.removeEventListener('change', onChange)
    },
    () => matchMedia(DESKTOP).matches,
    () => true,
  )
}

function DevBar({ screen, onScreen, label, showOps, onShowOps }: { screen: Screen; onScreen: (s: Screen) => void; label?: string; showOps: boolean; onShowOps: () => void }) {
  const states: [Screen, string][] = [
    ['generating', 'Writing slides'],
    ['failed', "Couldn't write slides"],
    ['editor', 'Editor'],
    ['export', 'Export'],
  ]
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-900">
      <span className="font-semibold">Prototype</span>
      <span>{label ?? 'Fixture data. Nothing saves.'}</span>
      <span className="mx-1 h-4 w-px bg-amber-200" />
      {states.map(([s, label]) => (
        <button key={s} type="button" aria-pressed={screen === s} onClick={() => onScreen(s)} className="rounded-full px-2.5 py-1 font-medium hover:bg-amber-100 aria-pressed:bg-amber-200">
          {label}
        </button>
      ))}
      <button type="button" aria-pressed={showOps} onClick={onShowOps} className="ml-auto rounded-full px-2.5 py-1 font-medium hover:bg-amber-100 aria-pressed:bg-amber-200">
        Ops log
      </button>
    </div>
  )
}

type TopBarProps = {
  doc: CarouselDoc
  busy: boolean
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onTitle: (title: string) => void
  onAspect: (aspect: CarouselDoc['aspect']) => void
  scriptView: boolean
  onScriptView: () => void
  onExport: () => void
}

function TopBar({ doc, busy, canUndo, canRedo, onUndo, onRedo, onTitle, onAspect, scriptView, onScriptView, onExport }: TopBarProps) {
  // Phones: back, title, undo, redo and Export on one row, the slide shape and Script on a second.
  return (
    <header className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-3 py-2 sm:gap-3 sm:px-4 sm:py-3">
      <a href="#back" aria-label="Back to Video to carousel" className="flex h-9 items-center px-1 text-sm font-medium text-brand-700 hover:underline">
        ←<span className="ml-1 hidden sm:inline">Video to carousel</span>
      </a>
      <input
        aria-label="Carousel title"
        defaultValue={doc.title}
        key={doc.title}
        onBlur={(e) => onTitle(e.currentTarget.value.trim() || doc.title)}
        className="h-9 min-w-0 flex-1 rounded-full border border-transparent px-2 text-base font-semibold hover:border-zinc-200 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none sm:max-w-72 sm:px-3"
      />
      <span className="hidden text-xs text-zinc-500 sm:inline">{busy ? 'Draft' : 'Saved'}</span>
      <button type="button" aria-label="Undo" onClick={onUndo} disabled={!canUndo || busy} className={`${buttonClass('secondary', 'sm')} max-sm:px-3 sm:ml-auto`} title="Undo (⌘Z)">
        <span aria-hidden className="sm:hidden">↶</span>
        <span className="hidden sm:inline">Undo</span>
      </button>
      <button type="button" aria-label="Redo" onClick={onRedo} disabled={!canRedo || busy} className={`${buttonClass('secondary', 'sm')} max-sm:px-3`} title="Redo (⇧⌘Z)">
        <span aria-hidden className="sm:hidden">↷</span>
        <span className="hidden sm:inline">Redo</span>
      </button>
      <div className="flex items-center justify-between gap-2 max-sm:order-last max-sm:w-full">
        <div role="radiogroup" aria-label="Slide shape" className="flex rounded-full bg-zinc-100 p-1">
          {ASPECTS.map((a) => (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={doc.aspect === a}
              disabled={busy}
              onClick={() => onAspect(a)}
              className="h-8 rounded-full px-3 text-sm font-medium text-zinc-600 aria-checked:bg-white aria-checked:text-zinc-900 aria-checked:shadow-sm sm:h-7"
            >
              {a}
            </button>
          ))}
        </div>
        <button type="button" aria-pressed={scriptView} onClick={onScriptView} disabled={busy} className={`${buttonClass('secondary', 'sm')} aria-pressed:bg-brand-50 aria-pressed:text-brand-700`}>
          Script
        </button>
      </div>
      <button type="button" onClick={onExport} disabled={busy} className={buttonClass('primary', 'sm')}>
        Export
      </button>
    </header>
  )
}

function Pending({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const steps = ['Reading what you said', 'Writing your slides', 'Saving a photo for each slide']
  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-zinc-50 p-6">
      <ul aria-hidden className="absolute inset-0 flex items-center justify-center gap-10">
        {[0, 1, 2, 3, 4].map((i) => (
          <li key={i} className={`aspect-[4/5] w-56 shrink-0 rounded-2xl bg-zinc-100 ${failed ? '' : 'motion-safe:animate-pulse'}`} />
        ))}
      </ul>
      <div className="relative">
        {failed ? (
          <div className={`max-w-md p-6 sm:p-8 ${CARD}`}>
            <h1 className="text-xl font-semibold tracking-tight">Glendy couldn't write your slides</h1>
            <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
              The script writer didn't answer in time. Your video is still prepped, so trying again takes about a minute.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <button type="button" onClick={onRetry} className={buttonClass('primary')}>
                Try again
              </button>
              <a href="#video" className={buttonClass('secondary')}>
                Back to your video
              </a>
            </div>
            <p className="mt-4 text-xs text-zinc-500">Even beans have off days.</p>
          </div>
        ) : (
          <div className={`max-w-md p-6 sm:p-8 ${CARD}`}>
            <div className="flex items-center gap-4">
              <GlendyMark size={56} className="motion-safe:animate-bob" />
              <div>
                <h1 className="text-xl font-semibold tracking-tight">Glendy's writing your slides</h1>
                <p className="mt-0.5 text-sm text-zinc-600">A week in the Bay · TikTok · 0:17</p>
              </div>
            </div>
            <ol aria-label="Progress" className="mt-6 space-y-3">
              {steps.map((label, i) => (
                <li key={label} aria-current={i === 1 ? 'step' : undefined} className={`flex items-center gap-3 text-sm ${i === 1 ? 'font-semibold' : i < 1 ? 'text-zinc-600' : 'text-zinc-500'}`}>
                  <span aria-hidden className={`flex size-6 items-center justify-center rounded-full text-xs ${i < 1 ? 'bg-emerald-50 text-emerald-800' : i === 1 ? 'bg-brand-600 text-white' : 'bg-zinc-100'}`}>
                    {i < 1 ? '✓' : i === 1 ? '•' : ''}
                  </span>
                  {label}
                </li>
              ))}
            </ol>
            <p className="mt-6 text-sm text-zinc-600">About a minute. You can leave this page.</p>
          </div>
        )}
      </div>
    </div>
  )
}

function MiniButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className="flex size-7 items-center justify-center rounded-full bg-white text-sm text-zinc-700 shadow-sm hover:bg-zinc-50 disabled:opacity-40">
      {children}
    </button>
  )
}

/** Measures an element, so a slide renders at any size from the same document. */
function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    if (!ref.current) return
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

function SlideThumb({ slide, aspect }: { slide: Slide; aspect: CarouselDoc['aspect'] }) {
  const [ref, { width }] = useSize<HTMLDivElement>()
  return (
    <div ref={ref} className="overflow-hidden rounded-2xl" style={{ aspectRatio: ASPECT_RATIO[aspect] }}>
      {width > 0 && <SlideView slide={slide} width={width} height={width / ASPECT_RATIO[aspect]} timeMs={slide.photo.timeMs} />}
    </div>
  )
}

/** The slide's photo, cropped to cover the slide. Stands in for the stored JPEG (see Photo in doc.ts); the real build plays the video only while previewing a moment. */
function Frame({ timeMs, crop, width, height }: { timeMs: number; crop: Crop; width: number; height: number }) {
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = video.current
    if (!v) return
    const seek = () => (v.currentTime = timeMs / 1000)
    if (v.readyState >= 1) seek()
    else v.addEventListener('loadedmetadata', seek, { once: true })
  }, [timeMs])
  const { videoUrl, videoAspect } = use(SourceContext)
  const baseW = Math.max(width, height * videoAspect)
  const w = baseW * crop.zoom
  const h = (baseW / videoAspect) * crop.zoom
  const left = Math.min(0, Math.max(width - w, width / 2 - crop.cx * w))
  const top = Math.min(0, Math.max(height - h, height / 2 - crop.cy * h))
  return <video ref={video} src={videoUrl} muted playsInline preload="auto" aria-hidden className="absolute max-w-none" style={{ width: w, height: h, left, top }} />
}

function LayerView({ layer, width }: { layer: Layer; width: number }) {
  if (layer.type === 'shape') {
    return <div className="size-full" style={{ background: layer.fill, borderRadius: layer.shape === 'ellipse' ? '50%' : width * 0.03 }} />
  }
  return <TextContent layer={layer} width={width} />
}

function TextContent({ layer, width, editing, onDone }: { layer: TextLayer; width: number; editing?: boolean; onDone?: (text: string) => void }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!editing || !ref.current) return
    ref.current.focus()
    document.getSelection()?.selectAllChildren(ref.current)
  }, [editing])
  const px = layer.size * width
  return (
    <div style={{ textAlign: layer.align, fontFamily: `'${layer.font}', ui-sans-serif, system-ui`, fontSize: px, fontWeight: layer.weight, lineHeight: 1.35, color: layer.color }}>
      <span
        ref={ref}
        contentEditable={editing ? 'true' : undefined}
        suppressContentEditableWarning
        onBlur={(e) => onDone?.(e.currentTarget.innerText.trim())}
        onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
        className="outline-none"
        style={
          {
            // paint-order puts the stroke behind the fill, so the outline grows outward and the letters keep their weight.
            ...(layer.outline && { WebkitTextStroke: `${px * 0.14}px ${layer.outline}`, paintOrder: 'stroke fill' }),
            ...(layer.background && { background: layer.background, padding: `${px * 0.12}px ${px * 0.32}px`, borderRadius: px * 0.45, boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' }),
          }
        }
      >
        {layer.text}
      </span>
    </div>
  )
}

/** One slide, drawn from the document at any size. The editor canvas, the strip and the export preview all use it. */
function SlideView({ slide, width, height, timeMs }: { slide: Slide; width: number; height: number; timeMs: number }) {
  return (
    <div className="relative overflow-hidden bg-zinc-900" style={{ width, height }}>
      <Frame timeMs={timeMs} crop={slide.photo.crop} width={width} height={height} />
      {slide.layers.map((l) => (
        <div key={l.id} className="absolute" style={{ left: l.box.x * width, top: l.box.y * height, width: l.box.w * width, height: l.type === 'shape' ? l.box.h * height : undefined, opacity: l.opacity }}>
          <LayerView layer={l} width={width} />
        </div>
      ))}
    </div>
  )
}

// The workspace is an infinite canvas in world units: every slide is SLIDE_W wide, in one row with GAP between.
const SLIDE_W = 400
const GAP = 80
const HEADER = 40
const MIN_ZOOM = 0.15
const MAX_ZOOM = 4
type View = { zoom: number; cx: number; cy: number }

type WorkspaceProps = {
  doc: CarouselDoc
  current: string
  onPick: (id: string) => void
  onBackground: () => void
  onAdd: () => void
  onDuplicate: (s: Slide) => void
  onRemove: (s: Slide) => void
  onMove: (id: string, toIndex: number) => void
  showZoom: boolean
  renderCurrent: (width: number) => ReactNode
}

/** Every slide on one surface, like Canva: scroll or drag the background to pan, pinch or ⌘-scroll to zoom. */
function Workspace({ doc, current, showZoom, onPick, onBackground, onAdd, onDuplicate, onRemove, onMove, renderCurrent }: WorkspaceProps) {
  const [ref, size] = useSize<HTMLDivElement>()
  const height = SLIDE_W / ASPECT_RATIO[doc.aspect]
  const index = doc.slides.findIndex((s) => s.id === current)
  const slideX = (i: number) => i * (SLIDE_W + GAP)
  const fit = (i: number): View => {
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min((size.height - HEADER - 48) / height, (size.width - 48) / SLIDE_W)))
    return { zoom, cx: slideX(i) + SLIDE_W / 2, cy: height / 2 - HEADER / 2 / zoom }
  }
  const [view, setView] = useState<View | null>(null)
  const [focused, setFocused] = useState(current)
  const [fittedHeight, setFittedHeight] = useState(0)
  // Fit on first measure, and again when the height changes, so a phone sheet never hides the slide being edited.
  if (size.width > 0 && size.height !== fittedHeight) {
    setFittedHeight(size.height)
    setView(fit(index))
  }
  // Selecting a slide from the timeline or the keyboard brings it into view. A slide already on screen stays put.
  if (view && focused !== current) {
    setFocused(current)
    const left = (slideX(index) - view.cx) * view.zoom + size.width / 2
    if (left < 0 || left + SLIDE_W * view.zoom > size.width) setView({ ...view, cx: slideX(index) + SLIDE_W / 2 })
  }

  const zoomAt = (v: View, factor: number, px: number, py: number): View => {
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor))
    const wx = (px - size.width / 2) / v.zoom + v.cx
    const wy = (py - size.height / 2) / v.zoom + v.cy
    return { zoom, cx: wx - (px - size.width / 2) / zoom, cy: wy - (py - size.height / 2) / zoom }
  }

  // Wheel needs a non-passive listener to stop the page from scrolling or zooming.
  const sizeRef = useRef(size)
  useLayoutEffect(() => {
    sizeRef.current = size
  })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const { width: w, height: h } = sizeRef.current
      setView((v) => {
        if (!v) return v
        if (!(e.ctrlKey || e.metaKey)) return { ...v, cx: v.cx + e.deltaX / v.zoom, cy: v.cy + e.deltaY / v.zoom }
        const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * Math.exp(-e.deltaY * 0.01)))
        const px = e.clientX - r.left - w / 2
        const py = e.clientY - r.top - h / 2
        return { zoom, cx: px / v.zoom + v.cx - px / zoom, cy: py / v.zoom + v.cy - py / zoom }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ref])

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
          return (
            <div key={s.id} data-slide={i + 1} className="absolute" style={{ left, top: sy(0) - HEADER, width: w }}>
              <div className="flex h-10 items-center justify-between gap-2 pb-2">
                <button type="button" onClick={() => onPick(s.id)} className={`truncate text-xs font-semibold tabular-nums ${isCurrent ? 'text-brand-700' : 'text-zinc-500 hover:text-zinc-900'}`}>
                  Slide {i + 1} <span className="font-normal">· {duration(s.photo.timeMs)}</span>
                </button>
                {isCurrent && w > 200 && (
                  <div className="flex shrink-0 gap-1">
                    <MiniButton label="Move slide left" disabled={i === 0} onClick={() => onMove(s.id, i - 1)}>
                      ←
                    </MiniButton>
                    <MiniButton label="Move slide right" disabled={i === doc.slides.length - 1} onClick={() => onMove(s.id, i + 1)}>
                      →
                    </MiniButton>
                    <MiniButton label={`Duplicate slide ${i + 1}`} onClick={() => onDuplicate(s)}>
                      ⧉
                    </MiniButton>
                    <MiniButton label={`Delete slide ${i + 1}`} onClick={() => onRemove(s)}>
                      ×
                    </MiniButton>
                  </div>
                )}
              </div>
              {isCurrent ? (
                renderCurrent(w)
              ) : (
                <button type="button" aria-label={`Slide ${i + 1}`} onClick={() => onPick(s.id)} className="block overflow-hidden rounded-xl shadow-soft hover:ring-2 hover:ring-brand-500/40 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none">
                  <SlideView slide={s} width={w} height={h} timeMs={s.photo.timeMs} />
                </button>
              )}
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
          <button type="button" onClick={() => setView(fit(index))} className="h-7 rounded-full px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100">
            Fit
          </button>
        </div>
      )}
    </div>
  )
}

type DockProps = {
  sheet: 'frame' | 'edit' | null
  onSheet: (s: 'frame' | 'edit') => void
  adjusting: boolean
  layerLabel: string
  onText: () => void
  onShape: (s: 'rect' | 'ellipse') => void
  onAdjust: () => void
  children: ReactNode
}

/** Phones get every tool: a bar along the bottom, and a sheet above it for the frame timeline or the inspector. */
function PhoneDock({ sheet, onSheet, adjusting, layerLabel, onText, onShape, onAdjust, children }: DockProps) {
  const tool = 'flex h-14 min-w-0 flex-1 items-center justify-center rounded-2xl text-xs font-medium text-zinc-700 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'
  return (
    <div className="border-t border-zinc-100 bg-white">
      {children && (
        <section aria-label={sheet === 'frame' ? 'Frame' : layerLabel} className="max-h-[38dvh] overflow-y-auto rounded-t-3xl px-4 pt-2 pb-4 shadow-[0_-8px_24px_-12px_rgb(49_87_208/0.3)]">
          <span aria-hidden className="mx-auto mb-3 block h-1 w-10 rounded-full bg-zinc-200" />
          {children}
        </section>
      )}
      <div role="toolbar" aria-label="Tools" className="flex gap-1 px-2 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
        <button type="button" onClick={onText} className={tool}>
          Text
        </button>
        <button type="button" onClick={() => onShape('rect')} className={tool}>
          Box
        </button>
        <button type="button" onClick={() => onShape('ellipse')} className={tool}>
          Circle
        </button>
        <button type="button" aria-pressed={adjusting} onClick={onAdjust} className={tool}>
          Photo
        </button>
        <button type="button" aria-pressed={sheet === 'frame'} onClick={() => onSheet('frame')} className={tool}>
          Frame
        </button>
        <button type="button" aria-pressed={sheet === 'edit'} onClick={() => onSheet('edit')} className={tool}>
          {layerLabel === 'Slide' ? 'Slide' : 'Edit'}
        </button>
      </div>
    </div>
  )
}

function CanvasTools({ adjusting, onText, onShape, onAdjust, onKeys }: { adjusting: boolean; onText: () => void; onShape: (s: 'rect' | 'ellipse') => void; onAdjust: () => void; onKeys: () => void }) {
  const tool = 'h-11 rounded-full px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 sm:h-9 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'
  return (
    <div role="toolbar" aria-label="Add to slide" className="flex flex-wrap items-center gap-1 rounded-full border border-zinc-100 bg-white p-1 shadow-soft">
      <button type="button" onClick={onText} className={tool} title="Add text (T)">
        Text
      </button>
      <button type="button" onClick={() => onShape('rect')} className={tool}>
        Box
      </button>
      <button type="button" onClick={() => onShape('ellipse')} className={tool}>
        Circle
      </button>
      <span className="mx-1 h-5 w-px bg-zinc-200" />
      <button type="button" aria-pressed={adjusting} onClick={onAdjust} className={tool}>
        Adjust photo
      </button>
      <button type="button" onClick={onKeys} className={`${tool} hidden sm:block`} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
        ?
      </button>
    </div>
  )
}

type CanvasProps = {
  slide: Slide
  aspect: CarouselDoc['aspect']
  width: number
  timeMs: number
  selected: string | null
  adjusting: boolean
  onSelect: (id: string | null) => void
  onBox: (layer: Layer, patch: Partial<Layer>) => void
  onText: (layer: Layer, text: string) => void
  onCrop: (crop: Crop) => void
}

type Drag = { id: string; mode: 'move' | 'width' | 'scale'; startX: number; startY: number; box: Box; size: number; heightFrac: number; wasSelected: boolean }

/** The editable slide: select, drag with snapping guides, resize, double-click to type, and pan the photo. */
function Canvas({ slide, aspect, width, timeMs, selected, adjusting, onSelect, onBox, onText, onCrop }: CanvasProps) {
  const height = width / ASPECT_RATIO[aspect]
  const { videoAspect } = use(SourceContext)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [preview, setPreview] = useState<{ id: string; box: Box; size?: number } | null>(null)
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] })
  const [editing, setEditing] = useState<string | null>(null)
  const [pan, setPan] = useState<{ startX: number; startY: number; crop: Crop } | null>(null)
  const [cropPreview, setCropPreview] = useState<Crop | null>(null)

  function start(e: ReactPointerEvent, layer: Layer, mode: Drag['mode']) {
    if (editing === layer.id) return
    e.stopPropagation()
    onSelect(layer.id)
    const el = (e.currentTarget as HTMLElement).closest('[data-layer]') as HTMLElement
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setDrag({ id: layer.id, mode, startX: e.clientX, startY: e.clientY, box: layer.box, size: layer.type === 'text' ? layer.size : 0, heightFrac: el.offsetHeight / height, wasSelected: selected === layer.id })
  }

  function moveDrag(e: ReactPointerEvent) {
    if (!drag) return
    const dx = (e.clientX - drag.startX) / width
    const dy = (e.clientY - drag.startY) / height
    if (drag.mode === 'width') return setPreview({ id: drag.id, box: { ...drag.box, w: Math.max(0.1, drag.box.w + dx) } })
    if (drag.mode === 'scale') {
      const k = Math.max(0.2, (drag.box.w + dx) / drag.box.w)
      return setPreview({ id: drag.id, box: { ...drag.box, w: drag.box.w * k, h: drag.box.h * k }, size: drag.size * k })
    }
    let x = drag.box.x + dx
    let y = drag.box.y + dy
    const gx: number[] = []
    const gy: number[] = []
    // Snap the layer's edges and center to the slide's center, edges and safe margin.
    for (const target of [SAFE, 0.5, 1 - SAFE]) {
      for (const [edge, offset] of [[x, 0], [x + drag.box.w / 2, drag.box.w / 2], [x + drag.box.w, drag.box.w]] as const) {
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
    setPreview({ id: drag.id, box: { ...drag.box, x, y } })
  }

  function endDrag() {
    const layer = slide.layers.find((l) => l.id === drag?.id)
    if (layer && preview) {
      // Geometry is stored to 4 decimals, about 0.1 px at 1080 wide.
      const box = Object.fromEntries(Object.entries(preview.box).map(([k, v]) => [k, Math.round(v * 1e4) / 1e4])) as Box
      onBox(layer, preview.size && layer.type === 'text' ? { box, size: Math.round(preview.size * 1e4) / 1e4 } : { box })
    } else if (layer?.type === 'text' && drag?.mode === 'move' && drag.wasSelected) {
      // A tap on text that is already selected edits it, which is the only way in on a phone.
      setEditing(layer.id)
    }
    setDrag(null)
    setPreview(null)
    setGuides({ x: [], y: [] })
  }

  const crop = cropPreview ?? slide.photo.crop
  return (
        <div
          className={`relative shadow-soft select-none ${adjusting ? 'cursor-grab ring-2 ring-brand-500' : 'ring-2 ring-brand-500/25'}`}
          style={{ width, height, borderRadius: 12, overflow: 'hidden' }}
          onPointerDown={(e) => {
            onSelect(null)
            setEditing(null)
            // Outside crop mode the drag falls through to the workspace, which pans.
            if (!adjusting) return
            e.stopPropagation()
            e.currentTarget.setPointerCapture(e.pointerId)
            setPan({ startX: e.clientX, startY: e.clientY, crop: slide.photo.crop })
          }}
          onPointerMove={(e) => {
            if (drag) return moveDrag(e)
            if (!pan) return
            const scale = pan.crop.zoom * Math.max(1, (height * videoAspect) / width)
            setCropPreview({ ...pan.crop, cx: clamp(pan.crop.cx - (e.clientX - pan.startX) / (width * scale)), cy: clamp(pan.crop.cy - (e.clientY - pan.startY) / (height * scale)) })
          }}
          onPointerUp={() => {
            if (drag) return endDrag()
            if (pan && cropPreview) onCrop(cropPreview)
            setPan(null)
            setCropPreview(null)
          }}
        >
          <SlideView slide={{ ...slide, photo: { ...slide.photo, crop }, layers: [] }} width={width} height={height} timeMs={timeMs} />
          {slide.layers.map((l) => {
            const box = preview?.id === l.id ? preview.box : l.box
            const shown = preview?.id === l.id && preview.size && l.type === 'text' ? { ...l, size: preview.size } : l
            const isSelected = selected === l.id
            return (
              <div
                key={l.id}
                data-layer
                role="button"
                tabIndex={adjusting ? -1 : 0}
                aria-label={l.type === 'text' ? `Text: ${l.text}` : `${l.shape === 'rect' ? 'Box' : 'Circle'} shape`}
                aria-pressed={isSelected}
                onFocus={() => onSelect(l.id)}
                onPointerDown={(e) => start(e, l, 'move')}
                onDoubleClick={() => l.type === 'text' && setEditing(l.id)}
                onKeyDown={(e) => e.key === 'Enter' && l.type === 'text' && editing !== l.id && (e.preventDefault(), setEditing(l.id))}
                className={`absolute touch-none outline-none ${adjusting ? 'pointer-events-none' : 'cursor-move'} ${isSelected ? 'ring-2 ring-brand-500' : 'hover:ring-1 hover:ring-brand-500/60'}`}
                style={{ left: box.x * width, top: box.y * height, width: box.w * width, height: l.type === 'shape' ? box.h * height : undefined, opacity: l.opacity, borderRadius: 6 }}
              >
                {shown.type === 'text' ? (
                  <TextContent
                    layer={shown}
                    width={width}
                    editing={editing === l.id}
                    onDone={(text) => {
                      setEditing(null)
                      onText(l, text)
                    }}
                  />
                ) : (
                  <LayerView layer={shown} width={width} />
                )}
                {isSelected && editing !== l.id && (
                  <>
                    {l.type === 'text' && (
                      <span
                        aria-hidden
                        onPointerDown={(e) => start(e, l, 'width')}
                        className="absolute top-1/2 -right-2 h-6 w-3 -translate-y-1/2 cursor-ew-resize rounded-full border-2 border-brand-500 bg-white"
                      />
                    )}
                    <span aria-hidden onPointerDown={(e) => start(e, l, 'scale')} className="absolute -right-2 -bottom-2 size-4 cursor-nwse-resize rounded-full border-2 border-brand-500 bg-white" />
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
          {adjusting && <span className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-zinc-900/80 px-3 py-1 text-xs font-medium whitespace-nowrap text-white">Drag to move the photo. Zoom in the panel.</span>}
        </div>
  )
}

const clamp = (n: number) => Math.min(1, Math.max(0, n))

const NO_SPEECH: Segment = { startMs: 0, endMs: 0, text: 'No speech here' }
const segmentAt = (transcript: Segment[], ms: number) => transcript.find((s) => ms >= s.startMs && ms < s.endMs) ?? transcript.filter((s) => s.startMs <= ms).at(-1) ?? NO_SPEECH

type TimelineProps = { doc: CarouselDoc; slide: Slide; previewMs: number | null; onPreview: (ms: number) => void; onCancel: () => void; onSave: () => void; onPick: (id: string) => void }

/** Moving to another moment only previews it. Use this moment cuts the frame and saves it as the slide's photo. */
function PreviewBar({ ms, onCancel, onSave, oneLine }: { ms: number; onCancel: () => void; onSave: () => void; oneLine?: boolean }) {
  return (
    <div role="status" className={`flex items-center justify-end gap-2 text-sm whitespace-nowrap ${oneLine ? '' : 'flex-wrap'}`}>
      <span className="mr-auto text-zinc-700">
        Previewing <span className="font-semibold tabular-nums">{duration(ms)}</span>
      </span>
      <button type="button" onClick={onCancel} className={buttonClass('secondary', 'sm')}>
        Cancel
      </button>
      <button type="button" onClick={onSave} className={buttonClass('primary', 'sm')}>
        Use this moment
      </button>
    </div>
  )
}

/** The source video as a track: what was said, where every slide's photo was cut, and a handle for this slide. Moving it only previews. */
function FrameTimeline({ doc, slide, previewMs, onPreview, onCancel, onSave, onPick }: TimelineProps) {
  const { durationMs: DURATION_MS, transcript } = use(SourceContext)
  const track = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const timeMs = previewMs ?? slide.photo.timeMs
  const step = (ms: number) => onPreview(Math.min(DURATION_MS, Math.max(0, timeMs + ms)))
  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect()
    return Math.round((clamp((clientX - r.left) / r.width) * DURATION_MS) / 100) * 100
  }
  const pct = (ms: number) => `${(ms / DURATION_MS) * 100}%`
  const index = doc.slides.indexOf(slide)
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
      >
        {transcript.map((s) => (
          <span
            key={s.startMs}
            aria-hidden
            className={`absolute inset-y-2 overflow-hidden rounded-xl px-2 py-1 text-[11px] leading-tight ${segmentAt(transcript, timeMs) === s ? 'bg-brand-100 text-brand-700' : 'bg-white text-zinc-600'}`}
            style={{ left: `calc(${pct(s.startMs)} + 2px)`, width: `calc(${pct(s.endMs - s.startMs)} - 4px)` }}
          >
            <span className="line-clamp-2">{s.text}</span>
          </span>
        ))}
        {doc.slides.map((s, i) =>
          s.id === slide.id ? null : (
            <button
              key={s.id}
              type="button"
              aria-label={`Slide ${i + 1} at ${duration(s.photo.timeMs)}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onPick(s.id)}
              className="absolute -bottom-3 flex size-6 -translate-x-1/2 items-center justify-center rounded-full border border-zinc-200 bg-white text-[11px] font-semibold text-zinc-600 hover:border-brand-500"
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
          aria-valuemax={DURATION_MS / 1000}
          aria-valuenow={timeMs / 1000}
          aria-valuetext={`${duration(timeMs)}: ${segmentAt(transcript, timeMs).text}`}
          onKeyDown={(e) => {
            const by = e.shiftKey ? 100 : 1000
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              e.stopPropagation()
              step(e.key === 'ArrowLeft' ? -by : by)
            }
          }}
          className="absolute -top-1.5 -bottom-1.5 w-1.5 -translate-x-1/2 rounded-full bg-brand-600 outline-none focus-visible:ring-4 focus-visible:ring-brand-100"
          style={{ left: pct(timeMs) }}
        >
          <span className="absolute -top-6 left-1/2 -translate-x-1/2 rounded-full bg-brand-600 px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">{index + 1}</span>
        </div>
      </div>
      <p className="mt-5 text-sm text-zinc-600">
        <span className="font-medium text-zinc-900">At {duration(timeMs)} you said:</span> “{segmentAt(transcript, timeMs).text}”
      </p>
      {previewMs !== null && (
        <div className="mt-3 border-t border-zinc-100 pt-3">
          <PreviewBar ms={previewMs} onCancel={onCancel} onSave={onSave} />
        </div>
      )}
    </section>
  )
}

type InspectorProps = {
  doc: CarouselDoc
  slide: Slide
  index: number
  layer: Layer | null
  onUpdate: (patch: Partial<Layer>) => void
  onOrder: (toIndex: number) => void
  onRemoveLayer: () => void
  onFrame: (timeMs: number) => void
  onZoom: (zoom: number) => void
  onDuplicate: () => void
  onRemove: () => void
  onSelectLayer: (id: string) => void
}

function Inspector(props: InspectorProps) {
  const { slide, index, layer } = props
  return (
    <div aria-label="Inspector" role="region">
      {layer ? <LayerPanel {...props} layer={layer} /> : <SlidePanel {...props} />}
      <section aria-labelledby="layers-heading" className="mt-6">
        <h3 id="layers-heading" className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
          Layers on slide {index + 1}
        </h3>
        <ol className="mt-2 flex flex-col-reverse gap-1">
          <li className="rounded-xl px-3 py-2 text-sm text-zinc-500">Photo · {duration(slide.photo.timeMs)}</li>
          {slide.layers.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                aria-current={l.id === layer?.id ? 'true' : undefined}
                onClick={() => props.onSelectLayer(l.id)}
                className="w-full truncate rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-50 aria-[current=true]:bg-brand-50 aria-[current=true]:text-brand-700"
              >
                {l.type === 'text' ? `Text · ${l.text}` : l.shape === 'rect' ? 'Box' : 'Circle'}
              </button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}

function SlidePanel({ slide, index, onFrame, onZoom, onDuplicate, onRemove }: InspectorProps) {
  const { transcript } = use(SourceContext)
  const near = transcript.filter((s) => s.endMs > slide.photo.timeMs - 4000 && s.startMs < slide.photo.timeMs + 4000)
  return (
    <>
      <h2 className="font-semibold">Slide {index + 1}</h2>
      <section aria-labelledby="said-heading" className="mt-4">
        <h3 id="said-heading" className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
          What you said around here
        </h3>
        <ol className="mt-2 space-y-1">
          {near.map((s) => {
            const current = slide.photo.timeMs >= s.startMs && slide.photo.timeMs < s.endMs
            return (
              <li key={s.startMs}>
                <button
                  type="button"
                  onClick={() => onFrame(lineFrame(s))}
                  aria-current={current ? 'true' : undefined}
                  className="flex w-full gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-[current=true]:bg-brand-50"
                >
                  <span className="w-9 shrink-0 pt-0.5 text-xs font-semibold text-brand-700 tabular-nums">{duration(s.startMs)}</span>
                  <span className="text-sm leading-relaxed">{s.text}</span>
                </button>
              </li>
            )
          })}
        </ol>
        <p className="mt-1 px-2.5 text-xs text-zinc-500">Pick a line to preview that moment.</p>
      </section>
      <label className="mt-5 block text-sm">
        <span className="mb-1.5 block font-medium text-zinc-700">Zoom photo</span>
        <input type="range" min={1} max={3} step={0.05} value={slide.photo.crop.zoom} onChange={(e) => onZoom(Number(e.currentTarget.value))} className="w-full accent-brand-600" />
      </label>
      <div className="mt-5 flex gap-2">
        <button type="button" onClick={onDuplicate} className={buttonClass('secondary', 'sm')}>
          Duplicate slide
        </button>
        <button type="button" onClick={onRemove} className={buttonClass('secondary', 'sm')}>
          Delete slide
        </button>
      </div>
    </>
  )
}

function LayerPanel({ slide, layer, onUpdate, onOrder, onRemoveLayer }: InspectorProps & { layer: Layer }) {
  const at = slide.layers.indexOf(layer)
  return (
    <>
      <h2 className="font-semibold">{layer.type === 'text' ? 'Text' : 'Shape'}</h2>
      {layer.type === 'text' && (
        <div className="mt-4 space-y-4">
          <textarea aria-label="Text" key={layer.id + layer.text} defaultValue={layer.text} rows={3} onBlur={(e) => e.currentTarget.value !== layer.text && onUpdate({ text: e.currentTarget.value })} className={TEXTAREA} />
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium text-zinc-700">Size</span>
            <input type="number" min={12} max={240} value={Math.round(layer.size * 1080)} onChange={(e) => onUpdate({ size: Number(e.currentTarget.value) / 1080 })} className={`${INPUT} max-w-28`} />
          </label>
          <Segmented label="Weight" value={String(layer.weight)} options={[['400', 'Regular'], ['700', 'Bold'], ['800', 'Heavy']]} onChange={(v) => onUpdate({ weight: Number(v) as TextLayer['weight'] })} />
          <Segmented label="Align" value={layer.align} options={[['left', 'Left'], ['center', 'Center'], ['right', 'Right']]} onChange={(v) => onUpdate({ align: v as TextLayer['align'] })} />
          <Swatches label="Text color" value={layer.color} onChange={(color) => color && onUpdate({ color })} />
          <Swatches label="Outline" value={layer.outline} onChange={(outline) => onUpdate({ outline })} allowNone />
          <Swatches label="Pill behind text" value={layer.background} onChange={(background) => onUpdate({ background })} allowNone />
        </div>
      )}
      {layer.type === 'shape' && (
        <div className="mt-4 space-y-4">
          <Swatches label="Fill" value={layer.fill} onChange={(fill) => fill && onUpdate({ fill })} />
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium text-zinc-700">Opacity</span>
            <input type="range" min={0.1} max={1} step={0.05} value={layer.opacity} onChange={(e) => onUpdate({ opacity: Number(e.currentTarget.value) })} className="w-full accent-brand-600" />
          </label>
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" onClick={() => onOrder(at + 1)} disabled={at === slide.layers.length - 1} className={buttonClass('secondary', 'sm')} title="⌘]">
          Forward
        </button>
        <button type="button" onClick={() => onOrder(at - 1)} disabled={at === 0} className={buttonClass('secondary', 'sm')} title="⌘[">
          Back
        </button>
        <button type="button" onClick={onRemoveLayer} className={buttonClass('secondary', 'sm')} title="Delete">
          Delete
        </button>
      </div>
    </>
  )
}

function Segmented({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="text-sm">
      <span className="mb-1.5 block font-medium text-zinc-700">{label}</span>
      <div className="flex rounded-full bg-zinc-100 p-1">
        {options.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} className="h-9 flex-1 rounded-full text-sm font-medium text-zinc-600 aria-checked:bg-white aria-checked:text-zinc-900 aria-checked:shadow-sm">
            {l}
          </button>
        ))}
      </div>
    </div>
  )
}

function Swatches({ label, value, onChange, allowNone }: { label: string; value: string | null; onChange: (v: string | null) => void; allowNone?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="text-sm">
      <span className="mb-1.5 block font-medium text-zinc-700">{label}</span>
      <div className="flex flex-wrap gap-2">
        {allowNone && (
          <button type="button" role="radio" aria-checked={value === null} onClick={() => onChange(null)} className="h-9 rounded-full border border-zinc-200 px-3 text-xs font-medium aria-checked:ring-2 aria-checked:ring-brand-500 aria-checked:ring-offset-2">
            None
          </button>
        )}
        {SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={value === c}
            aria-label={c}
            onClick={() => onChange(c)}
            className="size-9 rounded-full border border-zinc-200 aria-checked:ring-2 aria-checked:ring-brand-500 aria-checked:ring-offset-2"
            style={{ background: c }}
          />
        ))}
      </div>
    </div>
  )
}

function ScriptView({ doc, onSelect, onText }: { doc: CarouselDoc; onSelect: (id: string) => void; onText: (slideId: string, layerId: string, text: string) => void }) {
  const { transcript } = use(SourceContext)
  return (
    <div className="w-full max-w-2xl">
      <h2 className="font-semibold">Script</h2>
      <p className="mt-0.5 text-sm text-zinc-600">Every slide's words in one place. Edits land on the slides.</p>
      <ol className="mt-4 space-y-3">
        {doc.slides.map((s, i) => (
          <li key={s.id} className={`flex gap-4 p-3 ${CARD}`}>
            <button type="button" onClick={() => onSelect(s.id)} aria-label={`Open slide ${i + 1}`} className="w-20 shrink-0">
              <SlideThumb slide={s} aspect={doc.aspect} />
            </button>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs text-zinc-500">
                <span className="font-semibold text-brand-700 tabular-nums">{duration(s.photo.timeMs)}</span> · “{segmentAt(transcript, s.photo.timeMs).text}”
              </p>
              {s.layers.map((l) =>
                l.type === 'text' ? (
                  <textarea key={l.id + l.text} aria-label={`Slide ${i + 1} text`} defaultValue={l.text} rows={1} onBlur={(e) => e.currentTarget.value !== l.text && onText(s.id, l.id, e.currentTarget.value)} className={TEXTAREA} />
                ) : null,
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

function ExportDialog({ doc, onClose }: { doc: CarouselDoc; onClose: () => void }) {
  const [stage, setStage] = useState<'choose' | 'rendering' | 'done'>('choose')
  const [w, h] = EXPORT_SIZE[doc.aspect]
  useEffect(() => {
    if (stage !== 'rendering') return
    const timer = setTimeout(() => setStage('done'), 1200)
    return () => clearTimeout(timer)
  }, [stage])
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-zinc-900/30 sm:items-center sm:p-6" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="export-heading" className={`max-h-[92dvh] w-full max-w-2xl overflow-y-auto p-6 ${CARD} rounded-b-none sm:rounded-3xl`}>
        {stage === 'done' ? (
          <div className="text-center">
            <GlendyMark size={72} className="mx-auto motion-safe:animate-wiggle" />
            <h2 id="export-heading" className="mt-3 text-xl font-semibold tracking-tight">
              Your first carousel is ready
            </h2>
            <p className="mt-1 text-sm text-zinc-600">
              {doc.slides.length} images at {w} × {h}, named 01.jpg to {String(doc.slides.length).padStart(2, '0')}.jpg in order.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button type="button" className={buttonClass('primary')}>
                Download .zip
              </button>
              <button type="button" onClick={onClose} className={buttonClass('secondary')}>
                Keep editing
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="export-heading" className="text-xl font-semibold tracking-tight">
                  Export {doc.slides.length} slides
                </h2>
                <p className="mt-0.5 text-sm text-zinc-600">
                  {doc.aspect} · {w} × {h} JPEG · {doc.aspect === '9:16' ? 'best for TikTok photo posts' : 'best for Instagram and Facebook'}
                </p>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className={buttonClass('secondary', 'sm')}>
                ×
              </button>
            </div>
            <ol className="mt-5 flex gap-2 overflow-x-auto pb-2">
              {doc.slides.map((s, i) => (
                <li key={s.id} className="w-24 shrink-0" aria-label={`Slide ${i + 1}`}>
                  <SlideThumb slide={s} aspect={doc.aspect} />
                </li>
              ))}
            </ol>
            <div className="mt-5 flex flex-wrap gap-3">
              <button type="button" onClick={() => setStage('rendering')} disabled={stage === 'rendering'} className={buttonClass('primary')}>
                {stage === 'rendering' ? 'Drawing your slides…' : 'Export and download'}
              </button>
              <button type="button" onClick={onClose} className={buttonClass('secondary')}>
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function OpsPanel({ log, onClose }: { log: Logged[]; onClose: () => void }) {
  return (
    <aside aria-label="Ops log" className={`fixed right-4 bottom-4 z-10 max-h-[50dvh] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto p-4 ${CARD}`}>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">applyCarouselOps calls</h2>
        <button type="button" onClick={onClose} className={buttonClass('secondary', 'sm')}>
          Close
        </button>
      </div>
      <p className="mt-1 text-xs text-zinc-500">What the editor sends. An MCP client or Glendy's agent sends the same.</p>
      {log.length === 0 && <p className="mt-3 text-sm text-zinc-600">Make an edit to see its ops.</p>}
      <ol className="mt-3 space-y-2">
        {log.map((entry) => (
          <li key={entry.revision} className="rounded-2xl bg-zinc-50 p-3">
            <p className="text-xs font-semibold text-zinc-600">
              revision {entry.revision} · {entry.actor}
            </p>
            <pre className="mt-1 overflow-x-auto text-[11px] leading-snug text-zinc-800">{JSON.stringify(entry.ops, (k, v) => (k === 'slide' || k === 'layer' ? { id: v.id, '…': '' } : v), 1)}</pre>
          </li>
        ))}
      </ol>
    </aside>
  )
}

function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['T', 'Add text'],
    ['Enter / double-click', 'Edit the selected text'],
    ['Arrows (Shift for more)', 'Nudge the selected layer'],
    ['⌘D', 'Duplicate the layer, or the slide when nothing is selected'],
    ['⌘] / ⌘[', 'Bring forward / send back'],
    ['Delete', 'Remove the selected layer'],
    ['⌘Z / ⇧⌘Z', 'Undo / redo'],
    ['Page Up / Page Down', 'Previous / next slide'],
    ['⌥← / ⌥→', 'Move the slide left or right'],
    ['Scroll, or drag the background', 'Pan the canvas'],
    ['⌘ + scroll, or pinch', 'Zoom the canvas'],
    ['← / → on the frame handle', 'Preview one second earlier or later (Shift: 0.1 s)'],
    ['Esc', 'Deselect'],
  ]
  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-zinc-900/30 p-6" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="keys-heading" className={`w-full max-w-md p-6 ${CARD}`}>
        <h2 id="keys-heading" className="font-semibold">
          Keyboard shortcuts
        </h2>
        <dl className="mt-4 space-y-2 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="font-medium text-zinc-900">{k}</dt>
              <dd className="text-right text-zinc-600">{v}</dd>
            </div>
          ))}
        </dl>
        <button type="button" onClick={onClose} className={`mt-5 w-full ${buttonClass('secondary')}`}>
          Got it
        </button>
      </div>
    </div>
  )
}
