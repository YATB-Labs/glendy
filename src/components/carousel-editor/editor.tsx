// The carousel editor (docs/design/carousel-editor.md, "The editor"). The document lives in a CarouselSync: every
// gesture applies at once and is sent as one batch of ops, and undo and redo ask the server, which keeps the history.
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { CAROUSEL_ERROR_COPY, duration } from '#/components/carousel'
import { CarouselSlide, photoUrl, preloadPhoto } from '#/components/carousel-slide'
import { CARD, FormError, GlendyMark, buttonClass } from '#/components/ui'
import { ASPECTS, ASPECT_RATIO, defaultTextLayer, newId, type Aspect, type CarouselDoc, type Layer, type LayerPatch, type Op, type ShapeLayer, type Slide } from '#/lib/carousel-doc'
import { createCarouselSync, type CarouselSync, type SyncProblem, type SyncState } from '#/lib/carousel-sync'
import type { CarouselView } from '#/server/carousel/carousels'
import { copyCarousel, editCarousel, redoCarouselEdit, removeCarousel, startCarousel, undoCarouselEdit, useThisMoment as captureMoment } from '#/server/carousel/functions'
import { CaptionToast, CaptionTools, SlideOverlay, usePhotoEdits } from './captions'
import { ExportSheet } from './export-sheet'
import { Inspector, DraftText } from './inspector'
import { SourceContext, segmentAt, useSize, useSource, type EditorSource } from './shared'
import { FrameTimeline, PreviewBar } from './timeline'
import { Canvas, PHOTO, Workspace } from './workspace'

export type { EditorSource } from './shared'

const PROBLEM_COPY: Record<SyncProblem, string> = {
  slide_not_found: 'That slide is gone. It may have been removed somewhere else.',
  layer_not_found: 'That layer is gone. It may have been removed somewhere else.',
  last_slide: 'A carousel needs at least one slide.',
  too_many_slides: 'Instagram takes up to 20 slides, so that is the limit.',
  too_many_layers: 'A slide holds up to 100 layers.',
  id_taken: 'That change was already made.',
  photo_not_found: "That photo isn't from this video.",
  invalid_value: "Glendy couldn't save that value. Try another.",
  not_found: 'This carousel is gone. It may have been deleted.',
  not_draft: "This carousel can't be edited right now.",
  nothing_to_undo: 'Nothing to undo yet.',
  nothing_to_redo: 'Nothing to redo.',
  conflict: "That slide changed since, so Glendy can't undo it.",
  out_of_range: 'That moment is past the end of the video.',
  frame_failed: "Glendy couldn't cut that frame from your video. Try again.",
  unreachable: "Glendy couldn't reach the server, so that didn't happen. Try again.",
}

const SAVE_COPY: Record<SyncState['save'], string> = { saved: 'Saved', saving: 'Saving…', retrying: 'Not saved. Retrying.' }

export type CarouselEditorProps = {
  carousel: CarouselView
  doc: CarouselDoc | null
  source: EditorSource
  /** The conversion's carousels, newest first, for the title menu. */
  carousels: CarouselView[]
  /** "My video · TikTok · 0:48", under the generating card. */
  videoLine: string
}

export function CarouselEditor(props: CarouselEditorProps) {
  return (
    <SourceContext value={props.source}>
      {props.doc && props.carousel.status === 'draft' ? <DraftEditor {...props} doc={props.doc} /> : <Pending {...props} />}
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

/** Below md the app bar is a top strip, so the editor covers it and keeps its own back link. */
const SHELL = 'flex h-dvh flex-col overflow-hidden bg-white max-md:fixed max-md:inset-0 max-md:z-20'

function useSync(carouselId: string, doc: CarouselDoc, revision: number) {
  const [sync] = useState(() =>
    createCarouselSync({ doc, revision }, {
      edit: (batch) => editCarousel({ data: { carouselId, ...batch } }),
      undo: () => undoCarouselEdit({ data: { carouselId } }),
      redo: () => redoCarouselEdit({ data: { carouselId } }),
      capture: (moment) => captureMoment({ data: { carouselId, ...moment } }),
    }),
  )
  const state = useSyncExternalStore(sync.subscribe, sync.getState, sync.getState)
  // Leaving with edits still unsent would lose them.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => sync.unsaved() && e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [sync])
  return [sync, state] as const
}

/** A copy with fresh ids, for Duplicate slide. */
const cloneSlide = (slide: Slide): Slide => ({ ...slide, id: newId('sl'), layers: slide.layers.map((l) => ({ ...l, id: newId('ly') })) })

const shapeLayer = (shape: ShapeLayer['shape'], aspect: Aspect): ShapeLayer => ({
  id: newId('ly'),
  type: 'shape',
  shape,
  x: 0.35,
  // Centered: h is a fraction of the width, y of the height.
  y: Math.round((0.5 - 0.15 * ASPECT_RATIO[aspect]) * 1e4) / 1e4,
  w: 0.3,
  h: 0.3,
  rotation: 0,
  opacity: 1,
  fill: '#548cff',
})

function DraftEditor({ carousel, doc: initial, carousels }: CarouselEditorProps & { doc: CarouselDoc }) {
  const { conversionId } = useSource()
  const [sync, { doc, save, busy, problem }] = useSync(carousel.id, initial, carousel.revision)
  const [slideId, setSlideId] = useState(initial.slides[0].id)
  const [selected, setSelected] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  // A moment the creator is previewing on the timeline. Nothing is cut from the video until Use this moment.
  const [previewMs, setPreviewMs] = useState<number | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const [scriptView, setScriptView] = useState(false)
  const [showKeys, setShowKeys] = useState(false)
  const [sheet, setSheet] = useState<'frame' | 'edit' | null>(null)
  const [dismissed, setDismissed] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const [exporting, setExporting] = useState(false)
  const desktop = useIsDesktop()

  const slide = doc.slides.find((s) => s.id === slideId) ?? doc.slides[0]
  const slideIndex = doc.slides.indexOf(slide)
  const layer = slide.layers.find((l) => l.id === selected) ?? null
  const edits = usePhotoEdits({ carouselId: carousel.id, slide, sync })
  const notice = problem && problem.id !== dismissed ? PROBLEM_COPY[problem.code] : null
  useEffect(() => {
    if (!problem) return
    const timer = setTimeout(() => setDismissed(problem.id), 6000)
    return () => clearTimeout(timer)
  }, [problem])

  const dispatch = (...ops: Op[]) => sync.dispatch(ops)
  const selectSlide = (id: string) => {
    setSlideId(id)
    setPreviewMs(null)
    setSelected(null)
    setEditing(null)
    setAdjusting(false)
  }
  const select = (id: string | null) => {
    setSelected(id)
    if (id !== PHOTO) setAdjusting(false)
  }

  function addSlide() {
    const fresh: Slide = { id: newId('sl'), photo: { ...slide.photo, crop: { zoom: 1, cx: 0.5, cy: 0.5 } }, layers: [defaultTextLayer()] }
    if (dispatch({ op: 'slide.add', after: slide.id, slide: fresh })) selectSlide(fresh.id)
  }
  function duplicateSlide(target: Slide) {
    const copy = cloneSlide(target)
    if (dispatch({ op: 'slide.add', after: target.id, slide: copy })) selectSlide(copy.id)
  }
  function removeSlide(target: Slide) {
    const i = doc.slides.indexOf(target)
    const next = doc.slides[i + 1] ?? doc.slides[i - 1]
    if (dispatch({ op: 'slide.remove', slideId: target.id }) && next) selectSlide(next.id)
  }
  function moveSlide(id: string, toIndex: number) {
    if (toIndex < 0 || toIndex >= doc.slides.length) return
    const from = doc.slides.findIndex((s) => s.id === id)
    if (dispatch({ op: 'slide.move', slideId: id, toIndex })) setAnnouncement(`Slide ${from + 1} moved to position ${toIndex + 1}`)
  }
  function addLayer(next: Layer) {
    if (!dispatch({ op: 'layer.add', slideId: slide.id, layer: next })) return
    setSelected(next.id)
    setAdjusting(false)
  }
  const updateLayer = (target: Layer, patch: LayerPatch) =>
    dispatch({ op: 'layer.update', slideId: slide.id, layerId: target.id, patch })
  const removeLayer = (target: Layer) => {
    if (dispatch({ op: 'layer.remove', slideId: slide.id, layerId: target.id })) setSelected(null)
  }
  const orderLayer = (target: Layer, toIndex: number) => toIndex >= 0 && dispatch({ op: 'layer.move', slideId: slide.id, layerId: target.id, toIndex })

  const preview = (timeMs: number) => setPreviewMs(timeMs === slide.photo.timeMs ? null : timeMs)
  // The preview stays on screen until the new photo has loaded, so nothing flashes.
  async function saveMoment() {
    if (previewMs === null || capturing) return
    setCapturing(true)
    const photoId = await sync.capture(slide.id, previewMs)
    if (photoId) await preloadPhoto(photoUrl(conversionId, photoId))
    setCapturing(false)
    if (photoId) setPreviewMs(null)
  }
  const undo = () => void sync.undo()
  const redo = () => void sync.redo()

  // Keyboard shortcuts. Skipped while typing in a field or editing text on the canvas.
  function onKey(e: KeyboardEvent) {
    if (exporting) return
    const target = e.target as HTMLElement
    if (e.key === 'Escape') {
      if (showKeys) return setShowKeys(false)
      if (previewMs !== null && !capturing) return setPreviewMs(null)
      if (sheet) return setSheet(null)
      setSelected(null)
      setAdjusting(false)
      return
    }
    if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') || scriptView) return
    const mod = e.metaKey || e.ctrlKey
    const nudge = e.shiftKey ? 0.05 : 0.005
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    } else if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      if (layer) addLayer({ ...layer, id: newId('ly'), x: layer.x + 0.03, y: layer.y + 0.03 })
      else duplicateSlide(slide)
    } else if (mod && (e.key === ']' || e.key === '[')) {
      e.preventDefault()
      if (layer) orderLayer(layer, slide.layers.indexOf(layer) + (e.key === ']' ? 1 : -1))
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (layer) removeLayer(layer)
    } else if (e.key === 'Enter' && layer?.type === 'text') {
      e.preventDefault()
      setEditing(layer.id)
    } else if (layer && e.key.startsWith('Arrow') && !e.altKey) {
      e.preventDefault()
      const dx = e.key === 'ArrowLeft' ? -nudge : e.key === 'ArrowRight' ? nudge : 0
      const dy = e.key === 'ArrowUp' ? -nudge : e.key === 'ArrowDown' ? nudge : 0
      updateLayer(layer, { x: Math.round((layer.x + dx) * 1e4) / 1e4, y: Math.round((layer.y + dy) * 1e4) / 1e4 })
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && e.altKey) {
      e.preventDefault()
      moveSlide(slide.id, slideIndex + (e.key === 'ArrowRight' ? 1 : -1))
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault()
      const next = doc.slides[slideIndex + (e.key === 'PageDown' ? 1 : -1)]
      if (next) selectSlide(next.id)
    } else if (e.key === 't' && !mod) {
      addLayer(defaultTextLayer())
    } else if (e.key === '?') {
      setShowKeys((v) => !v)
    }
  }
  // Resubscribes every render, so the handler always sees the current document.
  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const inspector = (
    <Inspector
      slide={slide}
      index={slideIndex}
      selected={layer ? layer.id : selected === PHOTO ? PHOTO : null}
      adjusting={adjusting}
      onUpdate={updateLayer}
      onOrder={orderLayer}
      onRemoveLayer={removeLayer}
      onPreview={preview}
      onCrop={(crop) => dispatch({ op: 'slide.setCrop', slideId: slide.id, crop })}
      onAdjust={() => setAdjusting((v) => !v)}
      onDuplicate={() => duplicateSlide(slide)}
      onRemove={() => removeSlide(slide)}
      onSelect={select}
      canRemove={doc.slides.length > 1}
      photoTools={<CaptionTools key={slide.id} edits={edits} slide={slide} slides={doc.slides} aspect={doc.aspect} dispatch={(op) => dispatch(op)} />}
    />
  )
  const timeline = (
    <FrameTimeline
      doc={doc}
      slide={slide}
      previewMs={previewMs}
      saving={capturing}
      onPreview={preview}
      onCancel={() => setPreviewMs(null)}
      onSave={saveMoment}
      onPick={selectSlide}
    />
  )
  const adjustPhoto = () => {
    setSelected(PHOTO)
    setAdjusting((v) => !v)
  }

  return (
    <div className={SHELL}>
      <TopBar
        carousel={carousel}
        carousels={carousels}
        title={doc.title}
        aspect={doc.aspect}
        save={save}
        busy={busy}
        onTitle={(title) => title !== doc.title && dispatch({ op: 'doc.setTitle', title })}
        onAspect={(aspect) => aspect !== doc.aspect && dispatch({ op: 'doc.setAspect', aspect })}
        onUndo={undo}
        onRedo={redo}
        scriptView={scriptView}
        onScriptView={() => setScriptView((v) => !v)}
        onExport={() => setExporting(true)}
        whenSaved={sync.whenSaved}
      />
      <div className="flex min-h-0 flex-1">
        <section aria-label="Canvas" className="relative flex min-w-0 flex-1 flex-col bg-zinc-50">
          {scriptView ? (
            <div className="flex flex-1 justify-center overflow-y-auto px-4 py-5">
              <ScriptView
                doc={doc}
                onSelect={(id) => (selectSlide(id), setScriptView(false))}
                onText={(s, l, text) => dispatch({ op: 'layer.update', slideId: s, layerId: l, patch: { text } })}
              />
            </div>
          ) : (
            <>
              {desktop && (
                <div className="flex justify-center pt-4">
                  <CanvasTools
                    adjusting={adjusting}
                    onText={() => addLayer(defaultTextLayer())}
                    onShape={(shape) => addLayer(shapeLayer(shape, doc.aspect))}
                    onAdjust={adjustPhoto}
                    onKeys={() => setShowKeys(true)}
                  />
                </div>
              )}
              <Workspace
                doc={doc}
                current={slide.id}
                showZoom={desktop || !sheet}
                touch={!desktop}
                onPick={selectSlide}
                onBackground={() => (setSelected(null), setAdjusting(false), setEditing(null))}
                onAdd={addSlide}
                onDuplicate={duplicateSlide}
                onRemove={removeSlide}
                onMove={moveSlide}
                overlay={(s) => <SlideOverlay edits={edits} slide={s} current={s.id === slide.id} />}
                renderCurrent={(width) => (
                  <Canvas
                    slide={edits.shown}
                    aspect={doc.aspect}
                    width={width}
                    previewMs={previewMs}
                    selected={selected}
                    editing={editing}
                    adjusting={adjusting}
                    onSelect={select}
                    onEditing={setEditing}
                    onPatch={updateLayer}
                    onCrop={(crop) => dispatch({ op: 'slide.setCrop', slideId: slide.id, crop })}
                  />
                )}
              />
              {!desktop && sheet !== 'frame' && previewMs !== null && (
                <div className="absolute inset-x-4 top-4 z-10 mx-auto w-fit rounded-full border border-zinc-100 bg-white py-1.5 pr-1.5 pl-4 shadow-soft">
                  <PreviewBar ms={previewMs} saving={capturing} onCancel={() => setPreviewMs(null)} onSave={saveMoment} oneLine />
                </div>
              )}
              {desktop && <div className="flex justify-center px-6 pb-4">{timeline}</div>}
            </>
          )}
          {!notice && <CaptionToast edits={edits} slides={doc.slides} dispatch={(op) => dispatch(op)} />}
          {notice && (
            <p role="alert" className="absolute inset-x-4 bottom-20 z-10 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-red-50 px-4 py-2 text-sm text-red-800 shadow-soft">
              <span className="flex-1">{notice}</span>
              <button type="button" onClick={() => problem && setDismissed(problem.id)} aria-label="Dismiss" className="text-red-800/70 hover:text-red-900">
                ×
              </button>
            </p>
          )}
        </section>
        {desktop && <aside className="w-80 shrink-0 overflow-y-auto border-l border-zinc-100 p-4">{inspector}</aside>}
      </div>
      {!desktop && !scriptView && (
        <PhoneDock
          sheet={sheet}
          onSheet={(next) => setSheet((v) => (v === next ? null : next))}
          photo={selected === PHOTO}
          onText={() => (addLayer(defaultTextLayer()), setSheet('edit'))}
          onShape={(shape) => (addLayer(shapeLayer(shape, doc.aspect)), setSheet('edit'))}
          onPhoto={() => (setSelected(PHOTO), setSheet('edit'))}
        >
          {sheet === 'frame' ? timeline : sheet === 'edit' ? inspector : null}
        </PhoneDock>
      )}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {showKeys && <ShortcutSheet onClose={() => setShowKeys(false)} />}
      {exporting && <ExportSheet carouselId={carousel.id} doc={doc} sync={sync} onClose={() => setExporting(false)} />}
    </div>
  )
}

type TopBarProps = {
  carousel: CarouselView
  carousels: CarouselView[]
  title: string
  aspect: Aspect
  save: SyncState['save'] | null
  busy: boolean
  disabled?: boolean
  onTitle: (title: string) => void
  onAspect: (aspect: Aspect) => void
  onUndo: () => void
  onRedo: () => void
  scriptView: boolean
  onScriptView: () => void
  onExport: () => void
  whenSaved: CarouselSync['whenSaved']
}

function TopBar(props: TopBarProps) {
  const { title, aspect, save, busy, disabled, onTitle, onAspect, onUndo, onRedo, scriptView, onScriptView, onExport } = props
  // Phones: back, title, undo, redo and Export on one row, the slide shape and Script on a second.
  return (
    <header className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-3 py-2 sm:gap-3 sm:px-4 sm:py-3">
      <Link to="/carousels" aria-label="Back to Video to carousel" className="flex h-11 items-center px-1 text-sm font-medium text-brand-700 hover:underline sm:h-9">
        ←<span className="ml-1 hidden sm:inline">Video to carousel</span>
      </Link>
      <div className="flex min-w-0 flex-1 items-center sm:max-w-80 sm:flex-none">
        <input
          aria-label="Carousel title"
          defaultValue={title}
          key={title}
          maxLength={120}
          disabled={disabled}
          onBlur={(e) => onTitle(e.currentTarget.value.trim() || title)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className="h-11 min-w-0 flex-1 rounded-full border border-transparent px-2 text-base font-semibold hover:border-zinc-200 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none disabled:hover:border-transparent sm:h-9 sm:px-3"
        />
        <TitleMenu {...props} />
      </div>
      <span role="status" className="hidden text-xs whitespace-nowrap text-zinc-500 sm:inline">
        {save ? SAVE_COPY[save] : ''}
      </span>
      <button type="button" aria-label="Undo" onClick={onUndo} disabled={disabled || busy} className={`${buttonClass('secondary', 'sm')} max-sm:px-3 sm:ml-auto`} title="Undo (⌘Z)">
        <span aria-hidden className="sm:hidden">
          ↶
        </span>
        <span className="hidden sm:inline">Undo</span>
      </button>
      <button type="button" aria-label="Redo" onClick={onRedo} disabled={disabled || busy} className={`${buttonClass('secondary', 'sm')} max-sm:px-3`} title="Redo (⇧⌘Z)">
        <span aria-hidden className="sm:hidden">
          ↷
        </span>
        <span className="hidden sm:inline">Redo</span>
      </button>
      <div className="flex items-center justify-between gap-2 max-sm:order-last max-sm:w-full">
        <div role="radiogroup" aria-label="Slide shape" className="flex rounded-full bg-zinc-100 p-1">
          {ASPECTS.map((a) => (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={aspect === a}
              disabled={disabled}
              onClick={() => onAspect(a)}
              className="h-9 rounded-full px-3 text-sm font-medium text-zinc-600 aria-checked:bg-white aria-checked:text-zinc-900 aria-checked:shadow-sm sm:h-7"
            >
              {a}
            </button>
          ))}
        </div>
        <span role="status" className="text-xs text-zinc-500 sm:hidden">
          {save ? SAVE_COPY[save] : ''}
        </span>
        <button type="button" aria-pressed={scriptView} onClick={onScriptView} disabled={disabled} className={`${buttonClass('secondary', 'sm')} aria-pressed:bg-brand-50 aria-pressed:text-brand-700`}>
          Script
        </button>
      </div>
      <button type="button" onClick={onExport} disabled={disabled} className={buttonClass('primary', 'sm')}>
        Export
      </button>
    </header>
  )
}

/** The title menu: the conversion's other carousels, a new version, a copy, the source video and Delete. */
function TitleMenu({ carousel, carousels, disabled, whenSaved }: TopBarProps) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState<'version' | 'duplicate' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { conversionId } = carousel
  const openCarousel = (carouselId: string) => navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId, carouselId } })

  async function run(kind: NonNullable<typeof pending>, action: () => Promise<boolean>) {
    setPending(kind)
    setError(null)
    // A copy or a new version starts from what the server has, so send the edits first.
    await whenSaved()
    const done = await action().catch(() => false)
    if (!done) setError("Glendy couldn't do that. Try again.")
    setPending(null)
  }
  const writeVersion = () =>
    run('version', async () => {
      const result = await startCarousel({ data: { conversionId } })
      if (result.ok) await openCarousel(result.carousel.id)
      return result.ok
    })
  const duplicate = () =>
    run('duplicate', async () => {
      const result = await copyCarousel({ data: { carouselId: carousel.id } })
      if (result.ok) await openCarousel(result.carousel.id)
      return result.ok
    })
  const remove = () =>
    run('delete', async () => {
      await removeCarousel({ data: { carouselId: carousel.id } })
      await navigate({ to: '/carousels/$conversionId', params: { conversionId } })
      return true
    })

  const item = 'flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50 lg:min-h-9'
  const others = carousels.filter((c) => c.id !== carousel.id)
  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        setOpen(false)
      }}
    >
      <button
        type="button"
        aria-label="Carousel menu"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => (setOpen((v) => !v), setConfirming(false))}
        className="flex size-11 items-center justify-center rounded-full text-zinc-600 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9"
      >
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" aria-label="Carousel" className={`absolute top-full left-0 z-40 mt-2 w-72 p-2 ${CARD}`}>
            {others.length > 0 && (
              <>
                <p className="px-3 pt-1 pb-1.5 text-xs font-semibold tracking-wide text-zinc-500 uppercase">Other versions</p>
                <ul>
                  {others.map((c) => (
                    <li key={c.id}>
                      <Link role="menuitem" to="/carousels/$conversionId/$carouselId" params={{ conversionId, carouselId: c.id }} onClick={() => setOpen(false)} className={item}>
                        <span className="min-w-0 flex-1 truncate">{c.title || (c.status === 'generating' ? 'Writing…' : 'Untitled carousel')}</span>
                        <span className="shrink-0 text-xs text-zinc-500">{c.status === 'draft' ? `${c.revision} edits` : c.status === 'generating' ? 'Writing' : "Couldn't write"}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <hr className="my-2 border-zinc-100" />
              </>
            )}
            <button type="button" role="menuitem" onClick={writeVersion} disabled={pending !== null} className={item}>
              {pending === 'version' ? 'Starting…' : 'Write another version'}
            </button>
            <button type="button" role="menuitem" onClick={duplicate} disabled={pending !== null || disabled} className={item}>
              {pending === 'duplicate' ? 'Duplicating…' : 'Duplicate'}
            </button>
            <Link role="menuitem" to="/carousels/$conversionId" params={{ conversionId }} search={{ source: true }} className={item}>
              Source video
            </Link>
            <hr className="my-2 border-zinc-100" />
            {confirming ? (
              <div role="group" aria-label="Delete this carousel" className="px-3 py-1">
                <p className="text-sm text-zinc-700">Delete this carousel? Its slides and edits go with it.</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" onClick={remove} disabled={pending !== null} className={buttonClass('danger', 'sm')}>
                    {pending === 'delete' ? 'Deleting…' : 'Yes, delete'}
                  </button>
                  <button type="button" onClick={() => setConfirming(false)} disabled={pending !== null} className={buttonClass('secondary', 'sm')}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" role="menuitem" onClick={() => setConfirming(true)} className={`${item} text-red-700`}>
                Delete carousel
              </button>
            )}
            <FormError message={error} />
          </div>
        </>
      )}
    </div>
  )
}

/** The editor shell while the draft is written, or after it failed: skeleton slides behind a card. */
function Pending({ carousel, carousels, videoLine }: CarouselEditorProps) {
  const router = useRouter()
  const failed = carousel.status === 'failed'
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const steps = ['Reading what you said', 'Writing your slides', 'Saving a photo for each slide']

  async function retry() {
    setPending(true)
    setError(null)
    const result = await startCarousel({ data: { carouselId: carousel.id } }).catch(() => null)
    if (result?.ok) await router.invalidate()
    else setError(CAROUSEL_ERROR_COPY[result?.ok === false && result.error === 'not_ready' ? 'not_ready' : 'unknown'])
    setPending(false)
  }

  const noop = () => {}
  return (
    <div className={SHELL}>
      <TopBar
        carousel={carousel}
        carousels={carousels}
        title={carousel.title || (failed ? 'Untitled carousel' : 'Writing your slides…')}
        aspect="4:5"
        save={null}
        busy
        disabled
        onTitle={noop}
        onAspect={noop}
        onUndo={noop}
        onRedo={noop}
        scriptView={false}
        onScriptView={noop}
        onExport={noop}
        whenSaved={async () => {}}
      />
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
                {CAROUSEL_ERROR_COPY[carousel.errorCode ?? 'unknown']}
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <button type="button" onClick={retry} disabled={pending} className={buttonClass('primary')}>
                  {pending ? 'Starting…' : 'Try again'}
                </button>
                <Link to="/carousels/$conversionId" params={{ conversionId: carousel.conversionId }} search={{ source: true }} className={buttonClass('secondary')}>
                  Back to your video
                </Link>
              </div>
              <FormError message={error} />
              <p className="mt-4 text-xs text-zinc-500">Even beans have off days.</p>
            </div>
          ) : (
            <div className={`max-w-md p-6 sm:p-8 ${CARD}`}>
              <div className="flex items-center gap-4">
                <GlendyMark size={56} className="motion-safe:animate-bob" />
                <div className="min-w-0">
                  <h1 className="text-xl font-semibold tracking-tight">Glendy's writing your slides</h1>
                  <p className="mt-0.5 truncate text-sm text-zinc-600">{videoLine}</p>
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
    </div>
  )
}

type DockProps = {
  sheet: 'frame' | 'edit' | null
  onSheet: (s: 'frame' | 'edit') => void
  photo: boolean
  onText: () => void
  onShape: (s: 'rect' | 'ellipse') => void
  onPhoto: () => void
  children: ReactNode
}

/** Phones get every tool: a bar along the bottom, and a sheet above it for the frame timeline or the inspector. */
function PhoneDock({ sheet, onSheet, photo, onText, onShape, onPhoto, children }: DockProps) {
  const tool = 'flex h-14 min-w-0 flex-1 items-center justify-center rounded-2xl text-xs font-medium text-zinc-700 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'
  return (
    <div className="border-t border-zinc-100 bg-white">
      {children && (
        <section aria-label={sheet === 'frame' ? 'Frame' : 'Edit'} className="max-h-[38dvh] overflow-y-auto rounded-t-3xl px-4 pt-2 pb-4 shadow-[0_-8px_24px_-12px_rgb(49_87_208/0.3)]">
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
        <button type="button" aria-pressed={photo && sheet === 'edit'} onClick={onPhoto} className={tool}>
          Photo
        </button>
        <button type="button" aria-pressed={sheet === 'frame'} onClick={() => onSheet('frame')} className={tool}>
          Frame
        </button>
        <button type="button" aria-pressed={sheet === 'edit'} onClick={() => onSheet('edit')} className={tool}>
          Edit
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
      <button type="button" onClick={onKeys} className={tool} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
        ?
      </button>
    </div>
  )
}

function SlideThumb({ slide, aspect }: { slide: Slide; aspect: Aspect }) {
  const { conversionId } = useSource()
  const [ref, { width }] = useSize<HTMLDivElement>()
  return (
    <div ref={ref} className="overflow-hidden rounded-2xl" style={{ aspectRatio: ASPECT_RATIO[aspect] }}>
      {width > 0 && <CarouselSlide slide={slide} aspect={aspect} width={width} photoUrl={photoUrl(conversionId, slide.photo.photoId)} />}
    </div>
  )
}

/** Every slide's words in one list. Each field writes its own text layer, so the slides stay the one source of truth. */
function ScriptView({ doc, onSelect, onText }: { doc: CarouselDoc; onSelect: (id: string) => void; onText: (slideId: string, layerId: string, text: string) => void }) {
  const { transcript } = useSource()
  return (
    <div className="w-full max-w-2xl">
      <h2 className="font-semibold">Script</h2>
      <p className="mt-0.5 text-sm text-zinc-600">Every slide's words in one place. Edits land on the slides.</p>
      <ol aria-label="Script" className="mt-4 space-y-3">
        {doc.slides.map((s, i) => (
          <li key={s.id} className={`flex gap-4 p-3 ${CARD}`}>
            <button type="button" onClick={() => onSelect(s.id)} aria-label={`Open slide ${i + 1}`} className="w-20 shrink-0">
              <SlideThumb slide={s} aspect={doc.aspect} />
            </button>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs text-zinc-500">
                {s.photo.timeMs !== null && <span className="font-semibold text-brand-700 tabular-nums">{duration(s.photo.timeMs)} · </span>}“{segmentAt(transcript, s.photo.timeMs).text}”
              </p>
              {s.layers.map((l) => (l.type === 'text' ? <DraftText key={l.id} label={`Slide ${i + 1} text`} value={l.text} rows={1} onCommit={(text) => onText(s.id, l.id, text)} /> : null))}
            </div>
          </li>
        ))}
      </ol>
    </div>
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
    ['Esc', 'Deselect, leave crop mode, drop a preview, close a sheet'],
  ]
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-zinc-900/30 p-6" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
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
        <button type="button" onClick={onClose} autoFocus className={`mt-5 w-full ${buttonClass('secondary')}`}>
          Got it
        </button>
      </div>
    </div>
  )
}
