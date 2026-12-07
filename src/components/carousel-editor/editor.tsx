// The carousel editor (docs/design/carousel-editor.md, "The editor"). The document lives in a CarouselSync: every
// gesture applies at once and is sent as one batch of ops, and undo and redo ask the server, which keeps the history.
import { use, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from 'react'
import { photoUrl, preloadPhoto } from '#/components/carousel-slide'
import { ASPECT_RATIO, aspectOps, defaultTextLayer, fittedImage, fullBleedImage, newId, round, slidePhoto, type Aspect, type CarouselDoc, type Crop, type Layer, type LayerPatch, type Op, type ShapeLayer, type Slide } from '#/lib/carousel-doc'
import { createCarouselSync, type SyncProblem } from '#/lib/carousel-sync'
import type { ConversationMessageView, TaskView } from '#/lib/carousel'
import type { CarouselView } from '#/server/carousel/carousels'
import type { Prep } from '#/server/carousel/editor'
import type { PostSummary } from '#/server/carousel/boards'
import { editCarousel, redoCarouselEdit, undoCarouselEdit, useThisMoment as captureMoment } from '#/server/carousel/functions'
import { CaptionToast, CaptionTools, SlideOverlay, usePhotoEdits } from './captions'
import { EditControls, EditorPage, TopBar } from './chrome'
import { ExportSheet } from './export-sheet'
import { SaveAsStyleSheet } from './save-as-style-sheet'
import { Inspector } from './inspector'
import { Conversation } from './conversation'
import { Pending } from './pending'
import { UPLOAD_ACCEPT, UPLOAD_ERROR_COPY, uploadPhoto } from './upload'
import { ShortcutSheet } from './shortcut-sheet'
import { plural } from '#/lib/format'
import { MomentsContext, NONE, SourceContext, layerSelection, useMoment, useSource, type EditorSource, type Moments, type Selection } from './shared'
import { FrameTimeline, PreviewBar } from './timeline'
import { Canvas, Workspace } from './workspace'
import { siteConfig } from '#/lib/site'

export type { EditorSource } from './shared'

const PROBLEM_COPY: Record<SyncProblem, string> = {
  slide_not_found: 'That slide is gone. It may have been removed somewhere else.',
  layer_not_found: 'That layer is gone. It may have been removed somewhere else.',
  last_slide: 'A carousel needs at least one slide.',
  too_many_slides: 'Instagram takes up to 20 slides, so that is the limit.',
  too_many_layers: 'A slide holds up to 100 layers.',
  id_taken: 'That change was already made.',
  photo_not_found: "That photo isn't on this board.",
  invalid_value: `${siteConfig.name} couldn't save that value. Try another.`,
  not_found: 'This carousel is gone. It may have been deleted.',
  not_draft: "This carousel can't be edited right now.",
  nothing_to_undo: 'Nothing to undo yet.',
  nothing_to_redo: 'Nothing to redo.',
  conflict: `That slide changed since, so ${siteConfig.name} can't undo it.`,
  out_of_range: 'That moment is past the end of the video.',
  frame_failed: `${siteConfig.name} couldn't cut that frame from your video. Try again.`,
  unreachable: `${siteConfig.name} couldn't reach the server, so that didn't happen. Try again.`,
}

export type CarouselEditorProps = {
  carousel: CarouselView
  doc: CarouselDoc | null
  /** The board's chat with Glendy, which wrote the draft. */
  messages: ConversationMessageView[]
  /** The newest task on the carousel, which drafted or edited it, whose steps the panel shows. */
  task: TaskView | null
  source: EditorSource
  /** The video's post, whose cover shows while Glendy watches it; null on a board started from scratch. */
  post: PostSummary | null
  /** The source video's prep, which a draft waits on. */
  prep: Prep
  /** "My video · TikTok · 0:48", under the request in Glendy's panel. */
  videoLine: string
  /** The board's photos with the video moment each shows. */
  photos: { id: string; timeMs: number | null }[]
}

export function CarouselEditor(props: CarouselEditorProps) {
  // Grows as the editor cuts frames and edits photos, so every photo on a slide has its moment.
  const [moments, setMoments] = useState<Moments>(() => new Map(props.photos.map((p) => [p.id, p.timeMs])))
  const photos = useMemo(
    () => ({ moments, remember: (more: { photoId: string; timeMs: number | null }[]) => setMoments((m) => new Map([...m, ...more.map((p) => [p.photoId, p.timeMs] as const)])) }),
    [moments],
  )
  return (
    <SourceContext value={props.source}>
      <MomentsContext value={photos}>
        {props.doc && props.carousel.status === 'draft' ? <DraftEditor {...props} doc={props.doc} /> : <Pending {...props} />}
      </MomentsContext>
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

function useSync(carouselId: string, doc: CarouselDoc, revision: number) {
  const { remember } = use(MomentsContext)
  const [sync] = useState(() =>
    createCarouselSync({ doc, revision }, {
      edit: (batch) => editCarousel({ data: { carouselId, ...batch } }),
      undo: () => undoCarouselEdit({ data: { carouselId } }),
      redo: () => redoCarouselEdit({ data: { carouselId } }),
      // The new photo's moment is known before the slide shows it, so the slide never reads as "Your own photo".
      capture: async (moment) => {
        const result = await captureMoment({ data: { carouselId, ...moment } })
        if (result.ok) remember([result])
        return result
      },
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

/** A copy with fresh ids, for Duplicate slide and Add alternate. */
const cloneSlide = (slide: Slide): Slide => ({ ...slide, id: newId('sl'), layers: slide.layers.map((l) => ({ ...l, id: newId('ly') })) })

const shapeLayer = (shape: ShapeLayer['shape'], aspect: Aspect): ShapeLayer => ({
  id: newId('ly'),
  type: 'shape',
  shape,
  x: 0.35,
  // Centered: h is a fraction of the width, y of the height.
  y: round(0.5 - 0.15 * ASPECT_RATIO[aspect]),
  w: 0.3,
  h: 0.3,
  rotation: 0,
  opacity: 1,
  fill: '#548cff',
})

function DraftEditor({ carousel, doc: initial, messages, videoLine }: CarouselEditorProps & { doc: CarouselDoc }) {
  const { boardId, sourceId } = useSource()
  const { remember } = use(MomentsContext)
  const [sync, { doc, save, busy, problem }] = useSync(carousel.id, initial, carousel.revision)
  // The focused slide. Null after a click on the empty canvas, which also closes the inspector and the timeline.
  const [slideId, setSlideId] = useState<string | null>(initial.slides[0].id)
  const [picked, setSelection] = useState<Selection>(NONE)
  // A moment the creator is previewing on the timeline. Nothing is cut from the video until Use this moment.
  const [previewMs, setPreviewMs] = useState<number | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [showKeys, setShowKeys] = useState(false)
  const [sheet, setSheet] = useState<'frame' | 'edit' | null>(null)
  const [dismissed, setDismissed] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const [exporting, setExporting] = useState(false)
  const [savingAsStyle, setSavingAsStyle] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadNotice, setUploadNotice] = useState<string | null>(null)
  // A file dragged over the canvas, which a drop adds to the current slide.
  const [dropping, setDropping] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const desktop = useIsDesktop()

  const focused = slideId !== null
  // With no slide focused, the slide-level handlers below fall back to slide 1, but nothing on screen reaches them.
  // An alternate that stopped being selected, such as on an undo of Use this, focuses its slot's slide.
  const slide = doc.slides.find((s) => s.id === slideId) ?? doc.slides.find((s) => doc.alternates?.[s.id]?.some((a) => a.id === slideId)) ?? doc.slides[0]
  const alternates = doc.alternates?.[slide.id] ?? []
  const slideIndex = doc.slides.indexOf(slide)
  // The image layer the photo tools act on, and the video moment it shows.
  const photo = slidePhoto(slide)
  const moment = useMoment(photo?.photoId)
  // Crop mode ends when its photo leaves the slide, such as on an undo of Use this moment.
  const selection = picked.kind === 'crop' && !photo ? NONE : picked
  const layer = selection.kind === 'layer' ? (slide.layers.find((l) => l.id === selection.id) ?? null) : null
  const adjusting = selection.kind === 'crop'
  const edits = usePhotoEdits({ carouselId: carousel.id, slide, sync })
  const notice = uploadNotice ?? (problem && problem.id !== dismissed ? PROBLEM_COPY[problem.code] : null)
  useEffect(() => {
    if (!problem) return
    const timer = setTimeout(() => setDismissed(problem.id), 6000)
    return () => clearTimeout(timer)
  }, [problem])
  useEffect(() => {
    if (!uploadNotice) return
    const timer = setTimeout(() => setUploadNotice(null), 6000)
    return () => clearTimeout(timer)
  }, [uploadNotice])

  const dispatch = (...ops: Op[]) => sync.dispatch(ops)
  const selectSlide = (id: string | null) => {
    setSlideId(id)
    setPreviewMs(null)
    setSelection(NONE)
    if (id === null) setSheet(null)
  }

  function addSlide() {
    // The new slide keeps this one's photo, full bleed at its default crop, under a fresh text layer.
    const fresh: Slide = { id: newId('sl'), layers: [...(photo ? [fullBleedImage(photo.photoId, doc.aspect)] : []), defaultTextLayer()] }
    if (dispatch({ op: 'slide.add', after: slide.id, slide: fresh })) selectSlide(fresh.id)
  }
  function duplicateSlide(target: Slide) {
    const copy = cloneSlide(target)
    if (dispatch({ op: 'slide.add', after: target.id, slide: copy })) selectSlide(copy.id)
  }
  function removeSlide(target: Slide) {
    const i = doc.slides.indexOf(target)
    // The newest alternate takes the slide's place.
    const next = doc.alternates?.[target.id]?.at(-1) ?? doc.slides[i + 1] ?? doc.slides[i - 1]
    if (dispatch({ op: 'slide.remove', slideId: target.id }) && next) selectSlide(next.id)
  }
  function addAlternate(target: Slide) {
    if (dispatch({ op: 'slide.addAlternate', slideId: target.id, slide: cloneSlide(target) })) setAnnouncement(`Alternate added to slide ${slideIndex + 1}`)
  }
  function pickAlternate(alternate: Slide) {
    if (dispatch({ op: 'slide.select', slideId: alternate.id })) selectSlide(alternate.id)
  }
  function moveSlide(id: string, toIndex: number) {
    if (toIndex < 0 || toIndex >= doc.slides.length) return
    const from = doc.slides.findIndex((s) => s.id === id)
    if (dispatch({ op: 'slide.move', slideId: id, toIndex })) setAnnouncement(`Slide ${from + 1} moved to position ${toIndex + 1}`)
  }
  function addLayer(next: Layer) {
    if (dispatch({ op: 'layer.add', slideId: slide.id, layer: next })) setSelection(layerSelection(next.id))
  }
  const updateLayer = (target: Layer, patch: LayerPatch) =>
    dispatch({ op: 'layer.update', slideId: slide.id, layerId: target.id, patch })
  const removeLayer = (target: Layer) => {
    if (dispatch({ op: 'layer.remove', slideId: slide.id, layerId: target.id })) setSelection(NONE)
  }
  const orderLayer = (target: Layer, toIndex: number) => toIndex >= 0 && dispatch({ op: 'layer.move', slideId: slide.id, layerId: target.id, toIndex })

  // Saves the file as a photo of the board, then adds it to the slide that was current as a new image layer, whole and
  // centered, over what the slide already has.
  async function addImage(file: File) {
    if (uploading) return
    const target = slide.id
    setUploading(true)
    setUploadNotice(null)
    const result = await uploadPhoto(boardId, newId('ph'), file)
    if (result.ok) {
      remember([{ photoId: result.photo.id, timeMs: null }])
      await preloadPhoto(photoUrl(boardId, result.photo.id))
      const image = fittedImage(result.photo.id, result.photo, doc.aspect)
      if (dispatch({ op: 'layer.add', slideId: target, layer: image })) setSelection(layerSelection(image.id))
    } else setUploadNotice(UPLOAD_ERROR_COPY[result.error])
    setUploading(false)
  }
  const pickImage = () => fileInput.current?.click()
  const hasFile = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  function dropImage(e: DragEvent) {
    if (!hasFile(e)) return
    e.preventDefault()
    setDropping(false)
    const file = e.dataTransfer.files[0]
    if (file && focused) void addImage(file)
  }

  const setCrop = (crop: Crop) => photo && dispatch({ op: 'layer.update', slideId: slide.id, layerId: photo.id, patch: { crop } })
  const preview = (timeMs: number) => setPreviewMs(timeMs === moment ? null : timeMs)
  // The preview stays on screen until the new photo has loaded, so nothing flashes.
  async function saveMoment() {
    if (previewMs === null || capturing) return
    setCapturing(true)
    const captured = await sync.capture(slide.id, previewMs)
    if (captured) await preloadPhoto(photoUrl(boardId, captured.photoId))
    setCapturing(false)
    if (captured) setPreviewMs(null)
  }
  const undo = () => void sync.undo()
  const redo = () => void sync.redo()

  // Keyboard shortcuts. Skipped while typing in a field or editing text on the canvas.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (exporting || savingAsStyle) return
    const target = e.target as HTMLElement
    if (e.key === 'Escape') {
      if (showKeys) return setShowKeys(false)
      if (previewMs !== null && !capturing) return setPreviewMs(null)
      if (sheet) return setSheet(null)
      return selection.kind === 'none' ? selectSlide(null) : setSelection(NONE)
    }
    if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return
    const mod = e.metaKey || e.ctrlKey
    if (!focused) {
      if (e.key === 'PageDown' || e.key === 'PageUp') {
        e.preventDefault()
        selectSlide(doc.slides[e.key === 'PageDown' ? 0 : doc.slides.length - 1].id)
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (e.key === '?') setShowKeys((v) => !v)
      return
    }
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
      setSelection({ kind: 'layer', id: layer.id, editing: true })
    } else if (layer && e.key.startsWith('Arrow') && !e.altKey) {
      e.preventDefault()
      const dx = e.key === 'ArrowLeft' ? -nudge : e.key === 'ArrowRight' ? nudge : 0
      const dy = e.key === 'ArrowUp' ? -nudge : e.key === 'ArrowDown' ? nudge : 0
      updateLayer(layer, { x: round(layer.x + dx), y: round(layer.y + dy) })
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
  })
  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const inspector = (
    <Inspector
      slide={slide}
      index={slideIndex}
      selection={selection}
      onUpdate={updateLayer}
      onOrder={orderLayer}
      onRemoveLayer={removeLayer}
      onCrop={setCrop}
      onAdjust={() => setSelection(adjusting ? NONE : { kind: 'crop' })}
      onDuplicate={() => duplicateSlide(slide)}
      onRemove={() => removeSlide(slide)}
      onSelect={setSelection}
      canRemove={doc.slides.length > 1 || alternates.length > 0}
      alternates={alternates}
      aspect={doc.aspect}
      onAddAlternate={() => addAlternate(slide)}
      onUseAlternate={pickAlternate}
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
    />
  )
  const adjustPhoto = () => setSelection(adjusting ? NONE : { kind: 'crop' })
  // A photo cut from the video has a moment to move, and a slide with no photo can take one; your own photo has neither.
  // A board with no source video has no moments.
  const fromVideo = sourceId !== null && focused && (photo === null || moment !== null)

  return (
    <EditorPage mood="happy" panel={<DraftSummary doc={doc} messages={messages} videoLine={videoLine} />}>
      <TopBar carousel={carousel} title={doc.title} onTitle={(title) => title !== doc.title && dispatch({ op: 'doc.setTitle', title })} whenSaved={sync.whenSaved} onSaveAsStyle={() => setSavingAsStyle(true)}>
        <EditControls
          save={save}
          busy={busy}
          aspect={doc.aspect}
          onAspect={(aspect) => aspect !== doc.aspect && dispatch(...aspectOps(doc, aspect))}
          onUndo={undo}
          onRedo={redo}
          onExport={() => setExporting(true)}
        />
      </TopBar>
      <div className="flex min-h-0 flex-1">
        <section
          aria-label="Canvas"
          className="relative flex min-w-0 flex-1 flex-col bg-zinc-50"
          onDragEnter={(e) => hasFile(e) && focused && setDropping(true)}
          onDragOver={(e) => hasFile(e) && e.preventDefault()}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
          onDrop={dropImage}
        >
          {dropping && (
            <div aria-hidden className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-3xl border-2 border-dashed border-brand-500 bg-brand-50/70">
              <p className="rounded-full bg-white px-4 py-2 text-sm font-medium text-brand-700 shadow-soft">Drop it on slide {slideIndex + 1}</p>
            </div>
          )}
          {desktop && (
            <div className="flex justify-center pt-4">
              <CanvasTools
                disabled={!focused}
                canAdjust={Boolean(photo)}
                adjusting={adjusting}
                onText={() => addLayer(defaultTextLayer())}
                onShape={(shape) => addLayer(shapeLayer(shape, doc.aspect))}
                onImage={pickImage}
                uploading={uploading}
                onAdjust={adjustPhoto}
                onKeys={() => setShowKeys(true)}
              />
            </div>
          )}
          <Workspace
            doc={doc}
            current={focused ? slide.id : null}
            showZoom={desktop || !sheet}
            touch={!desktop}
            onPick={selectSlide}
            onBackground={() => selectSlide(null)}
            onAdd={addSlide}
            overlay={(s) => <SlideOverlay edits={edits} slide={s} />}
            renderCurrent={(width) => (
              <Canvas
                slide={edits.shown}
                aspect={doc.aspect}
                width={width}
                previewMs={previewMs}
                selection={selection}
                onSelect={setSelection}
                onPatch={updateLayer}
                onCrop={setCrop}
              />
            )}
          />
          {!desktop && sheet !== 'frame' && previewMs !== null && (
            <div className="absolute inset-x-4 top-4 z-10 mx-auto w-fit rounded-full border border-zinc-100 bg-white py-1.5 pr-1.5 pl-4 shadow-soft">
              <PreviewBar ms={previewMs} saving={capturing} onCancel={() => setPreviewMs(null)} onSave={saveMoment} oneLine />
            </div>
          )}
          {desktop && fromVideo && <div className="flex justify-center px-6 pb-4">{timeline}</div>}
          {!notice && <CaptionToast edits={edits} slides={doc.slides} dispatch={(op) => dispatch(op)} />}
          {notice && (
            <p role="alert" className="absolute inset-x-4 bottom-20 z-10 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-red-50 px-4 py-2 text-sm text-red-800 shadow-soft">
              <span className="flex-1">{notice}</span>
              <button type="button" onClick={() => (setUploadNotice(null), problem && setDismissed(problem.id))} aria-label="Dismiss" className="text-red-800/70 hover:text-red-900">
                ×
              </button>
            </p>
          )}
        </section>
        {desktop && focused && <aside className="w-[340px] shrink-0 overflow-y-auto border-l border-zinc-100 p-4">{inspector}</aside>}
      </div>
      {!desktop && (
        <PhoneDock
          sheet={sheet}
          disabled={!focused}
          frame={fromVideo}
          onSheet={(next) => setSheet((v) => (v === next ? null : next))}
          photo={!layer}
          onText={() => (addLayer(defaultTextLayer()), setSheet('edit'))}
          onShape={(shape) => (addLayer(shapeLayer(shape, doc.aspect)), setSheet('edit'))}
          onImage={pickImage}
          uploading={uploading}
          onPhoto={() => (layer && setSelection(NONE), setSheet('edit'))}
        >
          {sheet === 'frame' && fromVideo ? timeline : sheet === 'edit' ? inspector : null}
        </PhoneDock>
      )}
      <input
        ref={fileInput}
        type="file"
        accept={UPLOAD_ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void addImage(file)
        }}
      />
      <p aria-live="polite" className="sr-only">
        {uploading ? 'Adding your photo…' : announcement}
      </p>
      {showKeys && <ShortcutSheet onClose={() => setShowKeys(false)} />}
      {exporting && <ExportSheet carouselId={carousel.id} doc={doc} sync={sync} onClose={() => setExporting(false)} />}
      {savingAsStyle && <SaveAsStyleSheet carouselId={carousel.id} brandId={carousel.brandId} doc={doc} sync={sync} onClose={() => setSavingAsStyle(false)} />}
    </EditorPage>
  )
}

/**
 * Glendy's panel once the draft is ready: the conversation that wrote it, then how many slides it made and which hold a
 * person placeholder for a photo of the creator.
 */
function DraftSummary({ doc, messages, videoLine }: { doc: CarouselDoc; messages: ConversationMessageView[]; videoLine: string }) {
  const people = doc.slides.flatMap((s, i) => (s.layers.some((l) => l.type === 'html' && l.role === 'person') ? [`${i + 1}`] : []))
  const list = new Intl.ListFormat('en', { type: 'conjunction' }).format(people)
  return (
    <div className="space-y-3 text-sm">
      {messages.length > 0 && <Conversation messages={messages} videoLine={videoLine} />}
      <p className="rounded-2xl bg-zinc-50 p-4">
        Your draft is ready: {plural(doc.slides.length, 'slide')}, each built from layers you can change.
      </p>
      {people.length > 0 && (
        <p className="rounded-2xl bg-zinc-50 p-4">
          {people.length === 1 ? `Slide ${list} has` : `Slides ${list} have`} a person placeholder for your photo.
        </p>
      )}
      <p className="px-1 text-zinc-600">Pick a layer on a slide to move it, resize it, change its opacity or delete it.</p>
    </div>
  )
}

type DockProps = {
  sheet: 'frame' | 'edit' | null
  onSheet: (s: 'frame' | 'edit') => void
  /** No slide is focused, so no tool has a slide to act on. */
  disabled: boolean
  /** The Edit sheet shows the slide panel rather than a layer's. */
  photo: boolean
  frame: boolean
  onText: () => void
  onShape: (s: 'rect' | 'ellipse') => void
  onImage: () => void
  uploading: boolean
  onPhoto: () => void
  children: ReactNode
}

/** Phones get every tool: a bar along the bottom, and a sheet above it for the frame timeline or the inspector. */
function PhoneDock({ sheet, onSheet, disabled, photo, frame, onText, onShape, onImage, uploading, onPhoto, children }: DockProps) {
  const tool = 'flex h-14 min-w-0 flex-1 items-center justify-center rounded-2xl text-xs font-medium text-zinc-700 disabled:text-zinc-300 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'
  return (
    <div className="border-t border-zinc-100 bg-white">
      {children && (
        <section aria-label={sheet === 'frame' ? 'Frame' : 'Edit'} className="max-h-[38dvh] overflow-y-auto rounded-t-3xl px-4 pt-2 pb-4 shadow-[0_-8px_24px_-12px_rgb(49_87_208/0.3)]">
          <span aria-hidden className="mx-auto mb-3 block h-1 w-10 rounded-full bg-zinc-200" />
          {children}
        </section>
      )}
      <fieldset disabled={disabled} role="toolbar" aria-label="Tools" className="flex min-w-0 gap-1 px-2 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
        <button type="button" onClick={onText} className={tool}>
          Text
        </button>
        <button type="button" onClick={() => onShape('rect')} className={tool}>
          Box
        </button>
        <button type="button" onClick={() => onShape('ellipse')} className={tool}>
          Circle
        </button>
        <button type="button" onClick={onImage} disabled={uploading} className={tool}>
          {uploading ? 'Adding…' : 'Image'}
        </button>
        <button type="button" aria-pressed={photo && sheet === 'edit'} onClick={onPhoto} className={tool}>
          Photo
        </button>
        {frame && (
          <button type="button" aria-pressed={sheet === 'frame'} onClick={() => onSheet('frame')} className={tool}>
            Frame
          </button>
        )}
        <button type="button" aria-pressed={!photo && sheet === 'edit'} onClick={() => onSheet('edit')} className={tool}>
          Edit
        </button>
      </fieldset>
    </div>
  )
}

type CanvasToolsProps = {
  disabled: boolean
  canAdjust: boolean
  adjusting: boolean
  uploading: boolean
  onText: () => void
  onShape: (s: 'rect' | 'ellipse') => void
  onImage: () => void
  onAdjust: () => void
  onKeys: () => void
}

function CanvasTools({ disabled, canAdjust, adjusting, uploading, onText, onShape, onImage, onAdjust, onKeys }: CanvasToolsProps) {
  const tool = 'h-11 rounded-full px-4 text-sm font-medium text-zinc-700 not-disabled:hover:bg-zinc-100 disabled:text-zinc-300 focus-visible:outline-2 focus-visible:outline-brand-500 sm:h-9 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'
  return (
    <div role="toolbar" aria-label="Add to slide" className="flex flex-wrap items-center gap-1 rounded-full border border-zinc-100 bg-white p-1 shadow-soft">
      <button type="button" disabled={disabled} onClick={onText} className={tool} title="Add text (T)">
        Text
      </button>
      <button type="button" disabled={disabled} onClick={() => onShape('rect')} className={tool}>
        Box
      </button>
      <button type="button" disabled={disabled} onClick={() => onShape('ellipse')} className={tool}>
        Circle
      </button>
      <button type="button" disabled={disabled || uploading} onClick={onImage} className={tool} title="Add a photo of your own, or drop one on the slide">
        {uploading ? 'Adding…' : 'Image'}
      </button>
      <span className="mx-1 h-5 w-px bg-zinc-200" />
      <button type="button" disabled={disabled || !canAdjust} aria-pressed={adjusting} onClick={onAdjust} className={tool}>
        Adjust photo
      </button>
      <button type="button" onClick={onKeys} className={tool} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
        ?
      </button>
    </div>
  )
}
