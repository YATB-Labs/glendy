// The carousel editor (docs/design/carousel-editor.md, "The editor"). The document lives in a CarouselSync: every
// gesture applies at once and is sent as one batch of ops, and undo and redo ask the server, which keeps the history.
import { Fragment, use, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { photoUrl, preloadPhoto } from '#/components/carousel-slide'
import { ASPECT_RATIO, aspectOps, defaultTextLayer, emptyPhotoLayer, fullBleedImage, newId, round, slidePhoto, type Aspect, type CarouselDoc, type Crop, type ImageLayer, type ImageSource, type Layer, type LayerPatch, type Op, type ShapeLayer, type Slide } from '#/lib/carousel-doc'
import { createCarouselSync, type SyncProblem } from '#/lib/carousel-sync'
import type { ConversationMessageView, ConversionError, ConversionStatus } from '#/lib/carousel'
import type { CarouselView } from '#/server/carousel/carousels'
import type { PostSummary } from '#/server/carousel/conversions'
import { editCarousel, redoCarouselEdit, undoCarouselEdit, useThisMoment as captureMoment } from '#/server/carousel/functions'
import { CaptionToast, CaptionTools, SlideOverlay, usePhotoEdits } from './captions'
import { EditControls, EditorPage, TopBar } from './chrome'
import { ExportSheet } from './export-sheet'
import { Inspector } from './inspector'
import { Conversation } from './conversation'
import { Pending } from './pending'
import { ShortcutSheet } from './shortcut-sheet'
import { plural } from '#/lib/format'
import { MomentsContext, NONE, SourceContext, imageFiles, layerSelection, selectedId, useLayerMoment, useSource, type EditorSource, type Moments, type Selection } from './shared'
import { useBrandLibrary } from './library'
import { LibraryToast, SourceCard, defaultTab, type SourceTab } from './source-card'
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
  photo_not_found: "That photo isn't from this video.",
  asset_not_found: "That picture isn't in your library.",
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
  /** The conversation that wrote the draft, so far; empty before it starts. */
  messages: ConversationMessageView[]
  source: EditorSource
  /** The video's post, whose cover shows while Glendy watches it. */
  post: PostSummary
  /** The video's prep, which a first carousel waits on. */
  conversion: { status: ConversionStatus; errorCode: ConversionError | null }
  /** "My video · TikTok · 0:48", under the request in Glendy's panel. */
  videoLine: string
  /** The conversion's photos with the video moment each shows. */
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

/** A copy with fresh ids, for Duplicate slide. */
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
  const { conversionId, brandId, videoUrl } = useSource()
  const [sync, { doc, save, busy, problem }] = useSync(carousel.id, initial, carousel.revision)
  const library = useBrandLibrary(brandId)
  // The focused slide. Null after a click on the empty canvas, which also closes the inspector and the timeline.
  const [slideId, setSlideId] = useState<string | null>(initial.slides[0].id)
  const [picked, setPicked] = useState<Selection>(NONE)
  // A moment the creator is previewing on the timeline. Nothing is cut from the video until Use this moment.
  const [previewMs, setPreviewMs] = useState<number | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [showKeys, setShowKeys] = useState(false)
  const [sheet, setSheet] = useState<'source' | 'edit' | null>(null)
  // The source card's tab, once the creator has picked one for a photo slot. Until then it follows where the picture is from.
  const [tabPick, setTabPick] = useState<{ layerId: string; tab: SourceTab } | null>(null)
  // Photo slots waiting on an upload, and the one input every Upload button opens.
  const [filling, setFilling] = useState<ReadonlySet<string>>(new Set())
  const picker = useRef<HTMLInputElement>(null)
  const pickFor = useRef<string | null>(null)
  const [dismissed, setDismissed] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const [exporting, setExporting] = useState(false)
  const desktop = useIsDesktop()

  const focused = slideId !== null
  // With no slide focused, the slide-level handlers below fall back to slide 1, but nothing on screen reaches them.
  const slide = doc.slides.find((s) => s.id === slideId) ?? doc.slides[0]
  const slideIndex = doc.slides.indexOf(slide)
  // The slide's photo from the video, which Remove captions acts on.
  const photo = slidePhoto(slide)
  const picks = selectedId(picked) ? (slide.layers.find((l) => l.id === selectedId(picked)) ?? null) : null
  // Crop mode ends when its photo is gone or empty, such as on an undo of Use this moment.
  const selection = picked.kind === 'crop' && !(picks?.type === 'image' && picks.source) ? (picks ? layerSelection(picks.id) : NONE) : picked
  const layer = picks
  // A selected photo slot, empty or full: the source card is for it.
  const photoLayer = layer?.type === 'image' ? layer : null
  const moment = useLayerMoment(photoLayer)
  const hasVideo = videoUrl !== null
  const tab: SourceTab = !photoLayer ? 'library' : tabPick?.layerId === photoLayer.id ? tabPick.tab : defaultTab(photoLayer, hasVideo, !library.loaded || library.assets.length > 0)
  const edits = usePhotoEdits({ carouselId: carousel.id, slide, sync })
  const syncNotice = problem && problem.id !== dismissed ? PROBLEM_COPY[problem.code] : null
  const notice = syncNotice ?? library.error
  useEffect(() => {
    if (!problem) return
    const timer = setTimeout(() => setDismissed(problem.id), 6000)
    return () => clearTimeout(timer)
  }, [problem])

  const dispatch = (...ops: Op[]) => sync.dispatch(ops)
  // A moment previewed for one photo slot is dropped when the creator moves to another thing.
  const setSelection = (next: Selection) => {
    if (selectedId(next) !== selectedId(picked)) setPreviewMs(null)
    setPicked(next)
  }
  const selectSlide = (id: string | null) => {
    setSlideId(id)
    setPreviewMs(null)
    setSelection(NONE)
    if (id === null) setSheet(null)
  }

  function addSlide() {
    // The new slide keeps this one's photo, full bleed at its default crop, under a fresh text layer.
    const fresh: Slide = { id: newId('sl'), layers: [...(photo ? [fullBleedImage(photo.source, doc.aspect)] : []), defaultTextLayer()] }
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
    if (dispatch({ op: 'layer.add', slideId: slide.id, layer: next })) setSelection(layerSelection(next.id))
  }
  const updateLayer = (target: Layer, patch: LayerPatch) =>
    dispatch({ op: 'layer.update', slideId: slide.id, layerId: target.id, patch })
  const removeLayer = (target: Layer) => {
    if (dispatch({ op: 'layer.remove', slideId: slide.id, layerId: target.id })) setSelection(NONE)
  }
  const orderLayer = (target: Layer, toIndex: number) => toIndex >= 0 && dispatch({ op: 'layer.move', slideId: slide.id, layerId: target.id, toIndex })

  const setCrop = (target: ImageLayer, crop: Crop) => dispatch({ op: 'layer.setCrop', slideId: slide.id, layerId: target.id, crop })
  const enterCrop = (id: string) => setSelection({ kind: 'crop', id })
  const toggleCrop = (id: string) => setSelection(selection.kind === 'crop' && selection.id === id ? layerSelection(id) : { kind: 'crop', id })

  // An empty square in the middle of the slide, selected, with the source card open to fill it.
  function addPhoto() {
    const slot = emptyPhotoLayer(doc.aspect)
    if (!dispatch({ op: 'layer.add', slideId: slide.id, layer: slot })) return
    setSelection(layerSelection(slot.id))
    setSheet('source')
  }
  // A slot's picture from the library, or from a frame (`null` empties it). Checks the slot is still there: an upload takes a while.
  function setSource(slideId: string, layerId: string, source: ImageSource | null) {
    const there = sync.getState().doc.slides.find((s) => s.id === slideId)?.layers.some((l) => l.id === layerId)
    if (there) dispatch({ op: 'layer.setSource', slideId, layerId, source })
  }
  /** Uploads photos to the library. The first fills a photo slot, or a new one when `layerId` is null; the rest only join the library. */
  async function placePhotos(files: File[], layerId: string | null) {
    const images = imageFiles(files)
    if (images.length === 0) return
    let slot = layerId
    if (slot === null) {
      const added = emptyPhotoLayer(doc.aspect)
      if (!dispatch({ op: 'layer.add', slideId: slide.id, layer: added })) return
      setSelection(layerSelection(added.id))
      slot = added.id
    }
    const target = { slideId: slide.id, layerId: slot }
    setFilling((f) => new Set(f).add(target.layerId))
    const [first] = await library.upload(images)
    setFilling((f) => new Set([...f].filter((id) => id !== target.layerId)))
    if (first) setSource(target.slideId, target.layerId, { kind: 'library', assetId: first.id })
  }
  /** Opens the file picker; what is chosen fills the photo slot `layerId`, or goes on a new slot for null. */
  function pickPhotos(layerId: string | null) {
    pickFor.current = layerId
    picker.current?.click()
  }
  // Jumps to a slide's person placeholder and opens the source card on it. Glendy draws the placeholder as an html layer, which a photo can't fill: it becomes an empty photo slot in its place.
  function openPerson(target: Slide) {
    selectSlide(target.id)
    const person = target.layers.find((l) => (l.type === 'html' || l.type === 'image') && l.role === 'person')
    if (!person) return
    if (person.type === 'html') {
      const slot: ImageLayer = { ...emptyPhotoLayer(doc.aspect), x: person.x, y: person.y, w: person.w, h: person.h, rotation: person.rotation, name: 'Person', role: 'person' }
      if (!dispatch({ op: 'layer.add', slideId: target.id, layer: slot, index: target.layers.indexOf(person) }, { op: 'layer.remove', slideId: target.id, layerId: person.id })) return
      setPicked(layerSelection(slot.id))
    } else setPicked(layerSelection(person.id))
    if (!desktop) setSheet('source')
  }
  const preview = (timeMs: number) => setPreviewMs(timeMs === moment ? null : timeMs)
  // The preview stays on screen until the new photo has loaded, so nothing flashes.
  async function saveMoment() {
    if (previewMs === null || capturing || !photoLayer) return
    setCapturing(true)
    const captured = await sync.capture(slide.id, previewMs, photoLayer.id)
    if (captured) await preloadPhoto(photoUrl(conversionId, captured.photoId))
    setCapturing(false)
    if (captured) setPreviewMs(null)
  }
  const undo = () => void sync.undo()
  const redo = () => void sync.redo()

  // Keyboard shortcuts. Skipped while typing in a field or editing text on the canvas.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (exporting) return
    const target = e.target as HTMLElement
    if (e.key === 'Escape') {
      if (showKeys) return setShowKeys(false)
      if (previewMs !== null && !capturing) return setPreviewMs(null)
      if (selection.kind === 'crop') return setSelection(layerSelection(selection.id))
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
    } else if (e.key === 'Enter' && layer?.type === 'image' && layer.source && layer.fit === 'cover' && (target === document.body || target.closest('[data-layer]'))) {
      e.preventDefault()
      toggleCrop(layer.id)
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
    } else if (e.key === 'p' && !mod) {
      addPhoto()
    } else if (e.key === '?') {
      setShowKeys((v) => !v)
    }
  })
  // An image on the clipboard goes in the selected empty photo slot, or on a new one.
  const onPaste = useEffectEvent((e: ClipboardEvent) => {
    if (exporting || !focused || (e.target as HTMLElement).closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) return
    const files = imageFiles(e.clipboardData?.files ?? [])
    if (files.length === 0) return
    e.preventDefault()
    void placePhotos(files, photoLayer && !photoLayer.source ? photoLayer.id : null)
  })
  useEffect(() => {
    // A file dropped off a target would make the browser open it and leave the editor.
    const keepHere = (e: DragEvent) => e.dataTransfer?.types.includes('Files') && e.preventDefault()
    window.addEventListener('keydown', onKey)
    window.addEventListener('paste', onPaste)
    window.addEventListener('dragover', keepHere)
    window.addEventListener('drop', keepHere)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('dragover', keepHere)
      window.removeEventListener('drop', keepHere)
    }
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
      onCropMode={toggleCrop}
      onRemovePhoto={(target) => setSource(slide.id, target.id, null)}
      library={library}
      onDuplicate={() => duplicateSlide(slide)}
      onRemove={() => removeSlide(slide)}
      onSelect={setSelection}
      canRemove={doc.slides.length > 1}
      photoTools={
        // Remove captions acts on the slide's photo from the video.
        photoLayer?.source && photoLayer.source.kind !== 'library' && photoLayer.id === photo?.id ? (
          <CaptionTools key={slide.id} edits={edits} slide={slide} slides={doc.slides} aspect={doc.aspect} dispatch={(op) => dispatch(op)} />
        ) : undefined
      }
    />
  )
  // Toasts sit above the source card, which fills the canvas's bottom on desktop.
  const above = desktop && photoLayer ? 'bottom-[20.5rem]' : 'bottom-20'
  const sourceCard =
    photoLayer && (
      <SourceCard
        layer={photoLayer}
        index={slideIndex}
        tab={tab}
        onTab={(next) => {
          setPreviewMs(null)
          setTabPick({ layerId: photoLayer.id, tab: next })
        }}
        hasVideo={hasVideo}
        library={library}
        onPick={(asset) => setSource(slide.id, photoLayer.id, { kind: 'library', assetId: asset.id })}
        onUpload={() => pickPhotos(photoLayer.id)}
        onDropFiles={(files) => void library.upload(imageFiles(files))}
        className={desktop ? undefined : 'h-64'}
        timeline={<FrameTimeline layer={photoLayer} index={slideIndex} previewMs={previewMs} saving={capturing} onPreview={preview} onCancel={() => setPreviewMs(null)} onSave={saveMoment} />}
      />
    )

  return (
    <EditorPage mood="happy" panel={<DraftSummary doc={doc} messages={messages} videoLine={videoLine} onPerson={(target) => openPerson(target)} />}>
      <TopBar carousel={carousel} title={doc.title} onTitle={(title) => title !== doc.title && dispatch({ op: 'doc.setTitle', title })} whenSaved={sync.whenSaved}>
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
        <section aria-label="Canvas" className="relative flex min-w-0 flex-1 flex-col bg-zinc-50">
          {desktop && (
            <div className="flex justify-center pt-4">
              <CanvasTools
                disabled={!focused}
                onText={() => addLayer(defaultTextLayer())}
                onShape={(shape) => addLayer(shapeLayer(shape, doc.aspect))}
                onPhoto={addPhoto}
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
                previewMs={tab === 'video' ? previewMs : null}
                previewLayerId={photoLayer?.id ?? null}
                selection={selection}
                filling={filling}
                onSelect={setSelection}
                onPatch={updateLayer}
                onCrop={(crop) => photoLayer && setCrop(photoLayer, crop)}
                onCropMode={enterCrop}
                onUpload={pickPhotos}
                onDropFiles={(files, layerId) => void placePhotos(files, layerId)}
              />
            )}
          />
          {!desktop && sheet !== 'source' && previewMs !== null && (
            <div className="absolute inset-x-4 top-4 z-10 mx-auto w-fit rounded-full border border-zinc-100 bg-white py-1.5 pr-1.5 pl-4 shadow-soft">
              <PreviewBar ms={previewMs} saving={capturing} onCancel={() => setPreviewMs(null)} onSave={saveMoment} oneLine />
            </div>
          )}
          {desktop && sourceCard && <div className="flex justify-center px-6 pb-4">{sourceCard}</div>}
          {!notice && <CaptionToast edits={edits} slides={doc.slides} dispatch={(op) => dispatch(op)} />}
          {!notice && !edits.toast && <LibraryToast library={library} className={above} />}
          {notice && (
            <p role="alert" className={`absolute inset-x-4 ${above} z-10 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-red-50 px-4 py-2 text-sm text-red-800 shadow-soft`}>
              <span className="flex-1">{notice}</span>
              <button type="button" onClick={() => (syncNotice && problem ? setDismissed(problem.id) : library.dismissError())} aria-label="Dismiss" className="text-red-800/70 hover:text-red-900">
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
          photo={Boolean(photoLayer)}
          onSheet={(next) => setSheet((v) => (v === next ? null : next))}
          onText={() => (addLayer(defaultTextLayer()), setSheet('edit'))}
          onShape={(shape) => (addLayer(shapeLayer(shape, doc.aspect)), setSheet('edit'))}
          onPhoto={() => (photoLayer ? setSheet((v) => (v === 'source' ? null : 'source')) : addPhoto())}
        >
          {sheet === 'source' && sourceCard ? sourceCard : sheet === 'edit' ? inspector : null}
        </PhoneDock>
      )}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <p aria-live="polite" className="sr-only">
        {library.status}
      </p>
      <input
        ref={picker}
        type="file"
        accept="image/*"
        multiple
        hidden
        tabIndex={-1}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          // Cleared, so choosing the same file again still fires.
          e.currentTarget.value = ''
          void placePhotos(files, pickFor.current)
        }}
      />
      {showKeys && <ShortcutSheet onClose={() => setShowKeys(false)} />}
      {exporting && <ExportSheet carouselId={carousel.id} doc={doc} sync={sync} onClose={() => setExporting(false)} />}
    </EditorPage>
  )
}

/**
 * Glendy's panel once the draft is ready: the conversation that wrote it, then how many slides it made and which hold a
 * person placeholder for a photo of the creator.
 */
function DraftSummary({ doc, messages, videoLine, onPerson }: { doc: CarouselDoc; messages: ConversationMessageView[]; videoLine: string; onPerson: (slide: Slide) => void }) {
  const people = doc.slides.filter((s) => s.layers.some((l) => (l.type === 'html' || l.type === 'image') && l.role === 'person'))
  // Each slide number jumps to its placeholder.
  const list = new Intl.ListFormat('en', { type: 'conjunction' }).formatToParts(people.map((_, i) => String(i)))
  return (
    <div className="space-y-3 text-sm">
      {messages.length > 0 && <Conversation messages={messages} videoLine={videoLine} />}
      <p className="rounded-2xl bg-zinc-50 p-4">
        Your draft is ready: {plural(doc.slides.length, 'slide')}, each built from layers you can change.
      </p>
      {people.length > 0 && (
        <p className="rounded-2xl bg-zinc-50 p-4">
          {people.length === 1 ? 'Slide ' : 'Slides '}
          {list.map((part, i) =>
            part.type === 'element' ? (
              <button key={i} type="button" onClick={() => onPerson(people[Number(part.value)])} className="font-semibold text-brand-700 underline underline-offset-2 hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-brand-500">
                {doc.slides.indexOf(people[Number(part.value)]) + 1}
              </button>
            ) : (
              <Fragment key={i}>{part.value}</Fragment>
            ),
          )}
          {people.length === 1 ? ' has' : ' have'} a person placeholder for your photo.
        </p>
      )}
      <p className="px-1 text-zinc-600">Pick a layer on a slide to move it, resize it, change its opacity or delete it.</p>
    </div>
  )
}

type DockProps = {
  sheet: 'source' | 'edit' | null
  onSheet: (s: 'edit') => void
  /** No slide is focused, so no tool has a slide to act on. */
  disabled: boolean
  /** A photo slot is selected, so Photo opens its source sheet. */
  photo: boolean
  onText: () => void
  onShape: (s: 'rect' | 'ellipse') => void
  onPhoto: () => void
  children: ReactNode
}

/** Phones get every tool: a bar along the bottom, and a sheet above it for a photo's source or the inspector. */
function PhoneDock({ sheet, onSheet, disabled, photo, onText, onShape, onPhoto, children }: DockProps) {
  const tool = 'flex h-14 min-w-0 flex-1 items-center justify-center rounded-2xl text-xs font-medium text-zinc-700 disabled:text-zinc-300 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'
  return (
    <div className="border-t border-zinc-100 bg-white">
      {children && (
        <section aria-label={sheet === 'source' ? 'Source' : 'Edit'} className="max-h-[38dvh] overflow-y-auto rounded-t-3xl px-4 pt-2 pb-4 shadow-[0_-8px_24px_-12px_rgb(49_87_208/0.3)]">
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
        <button type="button" aria-pressed={photo && sheet === 'source'} onClick={onPhoto} className={tool}>
          Photo
        </button>
        <button type="button" aria-pressed={sheet === 'edit'} onClick={() => onSheet('edit')} className={tool}>
          Edit
        </button>
      </fieldset>
    </div>
  )
}

type CanvasToolsProps = { disabled: boolean; onText: () => void; onShape: (s: 'rect' | 'ellipse') => void; onPhoto: () => void; onKeys: () => void }

function CanvasTools({ disabled, onText, onShape, onPhoto, onKeys }: CanvasToolsProps) {
  const tool = 'h-11 rounded-full px-4 text-sm font-medium text-zinc-700 not-disabled:hover:bg-zinc-100 disabled:text-zinc-300 focus-visible:outline-2 focus-visible:outline-brand-500 sm:h-9'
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
      <button type="button" disabled={disabled} onClick={onPhoto} className={tool} title="Add photo (P)">
        Photo
      </button>
      <span className="mx-1 h-5 w-px bg-zinc-200" />
      <button type="button" onClick={onKeys} className={tool} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
        ?
      </button>
    </div>
  )
}
