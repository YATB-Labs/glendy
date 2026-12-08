// The carousel editor (docs/design/carousel-editor.md, "The editor"). The document lives in a CarouselSync: every
// gesture applies at once and is sent as one batch of ops, and undo and redo ask the server, which keeps the history.
import { Link } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useState, useSyncExternalStore, type ReactNode } from 'react'
import { photoUrl, preloadPhoto } from '#/components/carousel-slide'
import { buttonClass } from '#/components/ui'
import { ASPECT_RATIO, DEFAULT_CROP, defaultTextLayer, newId, round, type Aspect, type CarouselDoc, type Layer, type LayerPatch, type Op, type ShapeLayer, type Slide, type TextLayer } from '#/lib/carousel-doc'
import { createCarouselSync, type SyncProblem } from '#/lib/carousel-sync'
import type { ConversationMessageView, ConversionError, ConversionStatus } from '#/lib/carousel'
import type { CarouselView } from '#/server/carousel/carousels'
import type { PostSummary } from '#/server/carousel/conversions'
import type { ChatView, TurnView } from '#/lib/takes'
import { askGlendyInChat, editCarousel, fetchCarouselChat, redoCarouselEdit, undoCarouselEdit, useThisMoment as captureMoment } from '#/server/carousel/functions'
import { CaptionToast, CaptionTools, SlideOverlay, usePhotoEdits } from './captions'
import { EditControls, EditorPage, TopBar } from './chrome'
import { ExportSheet } from './export-sheet'
import { LayerStack } from './layer-stack'
import { Properties } from './inspector'
import { chatError, GlendyChat } from './glendy-chat'
import { LIVE_MS } from './live-slots'
import { UploadsPanel } from './uploads'
import { Pending } from './pending'
import { ShortcutSheet } from './shortcut-sheet'
import { plural } from '#/lib/format'
import { NONE, SourceContext, layerSelection, useSource, type EditorSource, type Selection } from './shared'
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
  /** Glendy's chat once there is a draft: that conversation, then every ask since. */
  chat: ChatView | null
  source: EditorSource
  /** The video's post, whose cover shows while Glendy watches it. */
  post: PostSummary
  /** The video's prep, which a first carousel waits on. */
  conversion: { status: ConversionStatus; errorCode: ConversionError | null }
  /** "My video · TikTok · 0:48", under the request in Glendy's panel. */
  videoLine: string
}

export function CarouselEditor(props: CarouselEditorProps) {
  return (
    <SourceContext value={props.source}>
      {props.doc && props.carousel.status === 'draft' ? <DraftEditor {...props} doc={props.doc} /> : <Pending {...props} />}
    </SourceContext>
  )
}

type Sheet = 'frame' | 'layers' | 'edit'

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
  y: round(0.5 - 0.15 * ASPECT_RATIO[aspect]),
  w: 0.3,
  h: 0.3,
  rotation: 0,
  opacity: 1,
  fill: '#548cff',
})

function DraftEditor({ carousel, doc: initial, messages, chat, videoLine }: CarouselEditorProps & { doc: CarouselDoc }) {
  const { conversionId } = useSource()
  const [sync, { doc, save, busy, problem }] = useSync(carousel.id, initial, carousel.revision)
  // The focused slide. Null after a click on the empty canvas, which also closes the inspector and the timeline.
  const [slideId, setSlideId] = useState<string | null>(initial.slides[0].id)
  const [selection, setSelection] = useState<Selection>(NONE)
  // A moment the creator is previewing on the timeline. Nothing is cut from the video until Use this moment.
  const [previewMs, setPreviewMs] = useState<number | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [showKeys, setShowKeys] = useState(false)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [dismissed, setDismissed] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const [exporting, setExporting] = useState(false)
  const desktop = useIsDesktop()

  const focused = slideId !== null
  // With no slide focused, the slide-level handlers below fall back to slide 1, but nothing on screen reaches them.
  const slide = doc.slides.find((s) => s.id === slideId) ?? doc.slides[0]
  const slideIndex = doc.slides.indexOf(slide)
  const layer = selection.kind === 'layer' ? (slide.layers.find((l) => l.id === selection.id) ?? null) : null
  const adjusting = selection.kind === 'crop'
  const edits = usePhotoEdits({ carouselId: carousel.id, slide, sync })
  const notice = problem && problem.id !== dismissed ? PROBLEM_COPY[problem.code] : null
  useEffect(() => {
    if (!problem) return
    const timer = setTimeout(() => setDismissed(problem.id), 6000)
    return () => clearTimeout(timer)
  }, [problem])

  const dispatch = (...ops: Op[]) => sync.dispatch(ops)
  const selectSlide = (id: string | null) => {
    setSlideId(id)
    setPreviewMs(null)
    setSelection(NONE)
    if (id === null) setSheet(null)
  }

  function addSlide() {
    const fresh: Slide = { id: newId('sl'), photo: slide.photo && { ...slide.photo, crop: DEFAULT_CROP }, layers: [defaultTextLayer()] }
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
  const duplicateLayer = (target: Layer) => addLayer({ ...target, id: newId('ly'), x: target.x + 0.03, y: target.y + 0.03 })
  const orderLayer = (target: Layer, toIndex: number) => toIndex >= 0 && dispatch({ op: 'layer.move', slideId: slide.id, layerId: target.id, toIndex })

  const preview = (timeMs: number) => setPreviewMs(timeMs === slide.photo?.timeMs ? null : timeMs)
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
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (exporting) return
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
      if (layer) duplicateLayer(layer)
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

  const stack = (onOpen?: () => void) => (
    <LayerStack slide={slide} index={slideIndex} selection={selection} onSelect={setSelection} onOrder={orderLayer} onOpen={onOpen} />
  )
  const properties = (
    <Properties
      slide={slide}
      index={slideIndex}
      adjusting={adjusting}
      layer={layer}
      onUpdate={updateLayer}
      onOrder={orderLayer}
      onRemoveLayer={removeLayer}
      onDuplicateLayer={duplicateLayer}
      onCrop={(crop) => dispatch({ op: 'slide.setCrop', slideId: slide.id, crop })}
      onAdjust={() => setSelection(adjusting ? NONE : { kind: 'crop' })}
      onDuplicate={() => duplicateSlide(slide)}
      onRemove={() => removeSlide(slide)}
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
    />
  )
  // A photo cut from the video has a moment to move, and a slide with no photo can take one; your own photo has neither.
  const fromVideo = focused && (slide.photo === null || slide.photo.timeMs !== null)

  return (
    <EditorPage
      mood="happy"
      panel={<EditorChat carousel={carousel} doc={doc} initial={chat ?? { messages, turns: [], writing: [], busy: false }} videoLine={videoLine} />}
      tools={[
        { label: 'Text', icon: <TextIcon />, panel: <TextPanel disabled={!focused} onAdd={(patch) => addLayer(defaultTextLayer(patch))} /> },
        { label: 'Elements', icon: <ElementsIcon />, panel: <ElementsPanel disabled={!focused} onAdd={(shape) => addLayer(shapeLayer(shape, doc.aspect))} /> },
        { label: 'Uploads', icon: <UploadsIcon />, panel: <UploadsPanel brandId={carousel.brandId} /> },
      ]}
    >
      <TopBar carousel={carousel} title={doc.title} onTitle={(title) => title !== doc.title && dispatch({ op: 'doc.setTitle', title })} whenSaved={sync.whenSaved}>
        <EditControls
          save={save}
          busy={busy}
          aspect={doc.aspect}
          onAspect={(aspect) => aspect !== doc.aspect && dispatch({ op: 'doc.setAspect', aspect })}
          onUndo={undo}
          onRedo={redo}
          onExport={() => setExporting(true)}
        />
      </TopBar>
      <div className="flex min-h-0 flex-1">
        <section aria-label="Canvas" className="relative flex min-w-0 flex-1 flex-col bg-zinc-50">
          <Workspace
            doc={doc}
            current={focused ? slide.id : null}
            showZoom={desktop || !sheet}
            touch={!desktop}
            onPick={selectSlide}
            onBackground={() => selectSlide(null)}
            onAdd={addSlide}
            overlay={(s) => <SlideOverlay edits={edits} slide={s} />}
            currentAction={
              <Link to="/carousels/$conversionId/$carouselId/slides/$slideId" params={{ conversionId, carouselId: carousel.id, slideId: slide.id }} className={`${buttonClass('primary', 'sm')} shrink-0`}>
                Edit this slide
              </Link>
            }
            renderCurrent={(width) => (
              <Canvas
                slide={edits.shown}
                aspect={doc.aspect}
                width={width}
                previewMs={previewMs}
                selection={selection}
                onSelect={setSelection}
                onTap={desktop ? undefined : () => !sheet && setSheet('layers')}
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
          {desktop && fromVideo && <div className="flex justify-center px-6 pb-4">{timeline}</div>}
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
        {desktop && focused && (
          <aside className="w-[340px] shrink-0 overflow-y-auto border-l border-zinc-100 p-4">
            <div role="region" aria-label="Inspector">
              {stack()}
              <div className="mt-4 border-t border-zinc-100 pt-4">{properties}</div>
            </div>
          </aside>
        )}
      </div>
      {!desktop && (
        <PhoneDock
          sheet={sheet}
          disabled={!focused}
          frame={fromVideo}
          onSheet={(next) => setSheet((v) => (v === next ? null : next))}
          onText={() => (addLayer(defaultTextLayer()), setSheet('edit'))}
          onShape={(shape) => (addLayer(shapeLayer(shape, doc.aspect)), setSheet('edit'))}
        >
          {sheet === 'frame' && fromVideo ? (
            timeline
          ) : sheet === 'layers' ? (
            <div role="region" aria-label="Inspector">
              {stack(() => setSheet('edit'))}
            </div>
          ) : sheet === 'edit' ? (
            <div role="region" aria-label="Inspector">
              <button type="button" onClick={() => setSheet('layers')} className="mb-2 -ml-2 inline-flex h-11 items-center gap-1 rounded-full pr-3 pl-1 text-sm font-medium text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500">
                <svg aria-hidden viewBox="0 0 24 24" className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
                  <path d="m15 6-6 6 6 6" />
                </svg>
                Layers
              </button>
              {properties}
            </div>
          ) : null}
        </PhoneDock>
      )}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {showKeys && <ShortcutSheet onClose={() => setShowKeys(false)} />}
      {exporting && <ExportSheet carouselId={carousel.id} doc={doc} sync={sync} onClose={() => setExporting(false)} />}
    </EditorPage>
  )
}

type EditorChatProps = { carousel: CarouselView; doc: CarouselDoc; initial: ChatView; videoLine: string }

/** Glendy's panel in the editor: the chat, and a composer that asks Glendy about the slides a message names. */
function EditorChat({ carousel, doc, initial, videoLine }: EditorChatProps) {
  const [chat, setChat] = useState(initial)
  const [error, setError] = useState<string | null>(null)

  const poll = async () => {
    const result = await fetchCarouselChat({ data: { carouselId: carousel.id } }).catch(() => null)
    if (result?.ok) setChat(result.chat)
  }
  const tick = useEffectEvent(() => void poll())
  useEffect(() => {
    if (!chat.busy) return
    const timer = setInterval(tick, LIVE_MS)
    return () => clearInterval(timer)
  }, [chat.busy])

  const send = async (text: string) => {
    setError(null)
    const result = await askGlendyInChat({ data: { carouselId: carousel.id, requestKey: crypto.randomUUID(), text } }).catch(() => null)
    if (!result?.ok) {
      setError(chatError(result?.error ?? 'unreachable'))
      return false
    }
    await poll()
    return true
  }
  return (
    <GlendyChat
      chat={chat}
      carousel={{ id: carousel.id, conversionId: carousel.conversionId, aspect: doc.aspect, slides: doc.slides }}
      videoLine={videoLine}
      summary={<DraftNote doc={doc} />}
      placeholder={`Ask ${siteConfig.name}…`}
      error={error}
      onSend={send}
      retry={(turn: TurnView) => (turn.slideId === null ? () => void send(turn.text) : null)}
    />
  )
}

/** Glendy's note once the draft is ready: how many slides it made, and which hold a person placeholder for a photo of the creator. */
function DraftNote({ doc }: { doc: CarouselDoc }) {
  const people = doc.slides.flatMap((s, i) => (s.layers.some((l) => l.type === 'html' && l.role === 'person') ? [`${i + 1}`] : []))
  const list = new Intl.ListFormat('en', { type: 'conjunction' }).format(people)
  return (
    <div className="space-y-3 text-sm">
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
  sheet: Sheet | null
  onSheet: (s: Sheet) => void
  /** No slide is focused, so no tool has a slide to act on. */
  disabled: boolean
  frame: boolean
  onText: () => void
  onShape: (s: 'rect' | 'ellipse') => void
  children: ReactNode
}

const SHEET_LABEL: Record<Sheet, string> = { frame: 'Frame', layers: 'Layers', edit: 'Edit' }

/** Phones get every tool: a bar along the bottom, and a sheet above it for the frame timeline, the layer stack or a layer's properties. */
function PhoneDock({ sheet, onSheet, disabled, frame, onText, onShape, children }: DockProps) {
  const tool = 'flex h-14 min-w-0 flex-1 items-center justify-center rounded-2xl text-xs font-medium text-zinc-700 disabled:text-zinc-300 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'
  return (
    <div className="border-t border-zinc-100 bg-white">
      {children && (
        <section aria-label={sheet ? SHEET_LABEL[sheet] : undefined} className="max-h-[38dvh] overflow-y-auto rounded-t-3xl px-4 pt-2 pb-4 shadow-[0_-8px_24px_-12px_rgb(49_87_208/0.3)]">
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
        {frame && (
          <button type="button" aria-pressed={sheet === 'frame'} onClick={() => onSheet('frame')} className={tool}>
            Frame
          </button>
        )}
        <button type="button" aria-pressed={sheet === 'layers'} onClick={() => onSheet('layers')} className={tool}>
          Layers
        </button>
        <button type="button" aria-pressed={sheet === 'edit'} onClick={() => onSheet('edit')} className={tool}>
          Edit
        </button>
      </fieldset>
    </div>
  )
}

// Canva-style presets: each adds a text layer in the default style at a heading, subheading or body size.
const TEXT_PRESETS: { label: string; className: string; patch: Partial<TextLayer> }[] = [
  { label: 'Add a heading', className: 'text-xl font-extrabold', patch: {} },
  { label: 'Add a subheading', className: 'text-base font-bold', patch: { text: 'Your subheading', size: 0.045, weight: 700 } },
  { label: 'Add a little body text', className: 'text-sm', patch: { text: 'Your body text', size: 0.032, weight: 400 } },
]

function TextPanel({ disabled, onAdd }: { disabled: boolean; onAdd: (patch: Partial<TextLayer>) => void }) {
  return (
    <div className="space-y-2">
      {TEXT_PRESETS.map((p) => (
        <button
          key={p.label}
          type="button"
          disabled={disabled}
          onClick={() => onAdd(p.patch)}
          className={`block w-full rounded-2xl border border-zinc-200 px-4 py-3 text-left text-zinc-900 transition-colors not-disabled:hover:border-brand-500 not-disabled:hover:bg-brand-50 disabled:text-zinc-300 focus-visible:outline-2 focus-visible:outline-brand-500 ${p.className}`}
        >
          {p.label}
        </button>
      ))}
      {disabled && <p className="px-1 pt-1 text-sm text-zinc-600">Pick a slide to add text to it.</p>}
    </div>
  )
}

const SHAPES = [
  { shape: 'rect', label: 'Box', hint: 'A rectangle to frame or sit behind text' },
  { shape: 'ellipse', label: 'Circle', hint: 'A round shape for badges and accents' },
] as const

function ElementsPanel({ disabled, onAdd }: { disabled: boolean; onAdd: (shape: 'rect' | 'ellipse') => void }) {
  return (
    <div className="space-y-2">
      {SHAPES.map(({ shape, label, hint }) => (
        <button
          key={shape}
          type="button"
          disabled={disabled}
          onClick={() => onAdd(shape)}
          aria-label={`Add a ${label.toLowerCase()}`}
          className="flex w-full items-center gap-4 rounded-2xl border border-zinc-200 px-4 py-3 text-left text-zinc-900 transition-colors not-disabled:hover:border-brand-500 not-disabled:hover:bg-brand-50 disabled:text-zinc-300 focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          <span aria-hidden className={`size-10 shrink-0 border-2 border-current ${shape === 'rect' ? 'rounded-lg' : 'rounded-full'}`} />
          <span>
            <span className="block text-sm font-semibold">{label}</span>
            <span className={`block text-xs ${disabled ? '' : 'text-zinc-600'}`}>{hint}</span>
          </span>
        </button>
      ))}
      {disabled && <p className="px-1 pt-1 text-sm text-zinc-600">Pick a slide to add a shape to it.</p>}
    </div>
  )
}

function ElementsIcon() {
  return (
    <svg viewBox="0 0 24 24" className={ICON}>
      <rect x="3" y="3" width="8" height="8" rx="2" />
      <circle cx="17" cy="7" r="4" />
      <path d="M7 14l4 7H3z" />
      <rect x="13" y="13" width="8" height="8" rx="4" />
    </svg>
  )
}

const ICON = 'size-6 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]'

function UploadsIcon() {
  return (
    <svg viewBox="0 0 24 24" className={ICON}>
      <path d="M7 18a4.5 4.5 0 1 1 .9-8.9A6 6 0 0 1 19 11a3.5 3.5 0 0 1-1 6.9" />
      <path d="M12 12v8" />
      <path d="m9 15 3-3 3 3" />
    </svg>
  )
}

function TextIcon() {
  return (
    <svg viewBox="0 0 24 24" className={ICON}>
      <path d="M5 6V4h14v2" />
      <path d="M12 4v16" />
      <path d="M9 20h6" />
    </svg>
  )
}
