// The carousel editor (docs/design/carousel-editor.md, "The editor"). The document lives in a CarouselSync: every
// gesture applies at once and is sent as one batch of ops, and undo and redo ask the server, which keeps the history.
import { useRouteContext, useRouter } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { photoUrl, preloadPhoto } from '#/components/carousel-slide'
import { CARD, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { isRtl } from '#/lib/direction'
import {
  ASPECT_RATIO,
  BOARD_ID,
  duplicateFrameOps,
  defaultBoard,
  docContainers,
  finalSlots,
  findContainer,
  frameSequenceOps,
  reparentOps,
  slidePhotos,
  DEFAULT_CROP,
  defaultShapeLayer,
  defaultTextLayer,
  newId,
  photoLayer,
  round,
  type Aspect,
  type CarouselDoc,
  type Layer,
  type LayerPatch,
  type Op,
  type ShapeLayer,
  type Slide,
  type TextLayer,
} from '#/lib/carousel-doc'
import type { Day } from '#/lib/calendar'
import { alignShifts, distributeShifts, type AlignKind, type DistributeAxis, type Frame, type Vec } from '#/lib/carousel-geometry'
import { createCarouselSync, type SyncProblem } from '#/lib/carousel-sync'
import { repeatLayerOps, repeatTargetSlides } from '#/lib/carousel-repeat'
import { hasHtmlText } from '#/lib/html-layer'
import { centerLayer, PASTE_OFFSET, pasteLayerFromClipboard, toClipboard, type LayerClipboard } from '#/lib/layer-clipboard'
import type { ConversationMessageView, ConversionError, ConversionStatus } from '#/lib/carousel'
import type { CarouselView } from '#/server/carousel/carousels'
import type { PostSummary } from '#/server/carousel/conversions'
import type { ChatView, SentAsk } from '#/lib/takes'
import type { BrandAssetView } from '#/server/library/assets'
import { askGlendyInChat, cutMoment, editCarousel, fetchCarousel, fetchCarouselPhotos, importCarouselFrames, pickUpload, redoCarouselEdit, undoCarouselEdit } from '#/server/carousel/functions'
import type { ImportFramesError } from '#/server/carousel/import-frames'
import { CaptionToast, CaptionTools, SlideOverlay, usePhotoEdits } from './captions'
import { EditControls, EditorPage, TopBar } from './chrome'
import { ShareSheet } from './share-sheet'
import { LayerStack } from './layer-stack'
import { Properties } from './inspector'
import { CarouselSlotPicker, FinalStrip } from './final-strip'
import { FRAME_MENU_WIDTH, FrameMenu, type FrameMenuAt } from './frame-menu'
import { useGlendyAgentEnabled } from '#/components/agent-handoff'
import { GlendyChat } from './glendy-chat'
import { GlendyMark } from '#/components/glendy-mark'
import { useCarouselLive } from './use-carousel-live'
import { AddressComments, AddressCommentsDialog, CommentCount, CommentHint, CommentPanel, CommentToast } from './slide-comments'
import { useSlideComments } from './use-slide-comments'
import { UploadsPanel, type Incoming } from './uploads'
import { CarouselsPanel } from './carousels-panel'
import { Pending } from './pending'
import { ShortcutSheet } from './shortcut-sheet'
import { SlideLayoutDialog } from './slide-layout-dialog'
import { addLayoutOps, extractSlidePalette, type SlideLayoutId, type SlideLayoutTarget } from '#/lib/slide-layouts'
import { NONE, Photos, SourceContext, layerSelection, layersSelection, momentOf, selectedIds, selectionKey, useSource, type EditorSource, type PhotoInfos, type Selection } from './shared'
import { FrameTimeline, PreviewBar } from './timeline'
import { Canvas, Workspace, measureLayerFrames, type BoardView } from './workspace'
import { siteConfig } from '#/lib/site'

export type { EditorSource } from './shared'

const PROBLEM_COPY = {
  slide_not_found: 'editor.problemSlideGone',
  layer_not_found: 'editor.problemLayerGone',
  last_slide: 'editor.problemLastSlide',
  too_many_layers: 'editor.problemTooManyLayers',
  id_taken: 'editor.problemAlreadyMade',
  photo_not_found: 'editor.problemPhotoNotFromVideo',
  invalid_value: 'editor.problemInvalidValue',
  not_found: 'editor.problemCarouselGone',
  not_draft: 'editor.problemNotDraft',
  nothing_to_undo: 'editor.problemNothingToUndo',
  nothing_to_redo: 'editor.problemNothingToRedo',
  conflict: 'editor.problemConflict',
  stale_revision: 'editor.problemStale',
  out_of_range: 'editor.problemPastEnd',
  frame_failed: 'editor.problemFrameFailed',
  unreachable: 'editor.problemUnreachable',
} as const satisfies Record<SyncProblem | 'out_of_range' | 'frame_failed', PlainKey>

/** Why slides from another carousel didn't come in. */
const IMPORT_COPY = {
  invalid_input: 'editor.importFailed',
  invalid_op: 'editor.importFailed',
  not_found: PROBLEM_COPY.not_found,
  not_draft: PROBLEM_COPY.not_draft,
  source_not_found: 'editor.importSourceGone',
  source_not_draft: 'editor.importSourceNotDraft',
  frame_not_found: 'editor.importFrameGone',
  slide_not_found: PROBLEM_COPY.slide_not_found,
  photo_missing: 'editor.importPhotoMissing',
  doc_too_large: 'editor.importTooLarge',
  unreachable: PROBLEM_COPY.unreachable,
} as const satisfies Record<ImportFramesError | 'unreachable', PlainKey>

/** Why a photo from Uploads didn't go on the slide. */
const PICK_COPY = { not_found: 'editor.pickGone', not_ready: 'editor.pickNotReady' } as const satisfies Record<string, PlainKey>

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
  /** The photos the carousel's layers can show, each with its video moment or upload name. */
  photos?: { photoId: string; timeMs: number | null; name: string | null }[]
}

export function CarouselEditor(props: CarouselEditorProps) {
  return (
    <SourceContext value={props.source}>
      {props.doc && props.carousel.status === 'draft' ? <DraftEditor {...props} doc={props.doc} /> : <Pending {...props} />}
    </SourceContext>
  )
}

type Sheet = 'chat' | 'elements' | 'uploads' | 'carousels' | 'frame' | 'layers' | 'edit'
type ShareMode = 'share' | 'preview'

const DESKTOP = '(min-width: 1024px)'
// Wide enough for the app nav, a tool panel and the inspector at once.
const ROOMY = '(min-width: 1280px)'
/** Desktop docks the timeline and the inspector beside the canvas. Phones put them in bottom sheets. */
function useMinWidth(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const media = matchMedia(query)
      media.addEventListener('change', onChange)
      return () => media.removeEventListener('change', onChange)
    },
    () => matchMedia(query).matches,
    () => true,
  )
}

function useSync(carouselId: string, doc: CarouselDoc, revision: number) {
  const [sync] = useState(() =>
    createCarouselSync({ doc, revision }, {
      edit: (batch) => editCarousel({ data: { carouselId, ...batch } }),
      undo: (input) => undoCarouselEdit({ data: { carouselId, ...input } }),
      redo: (input) => redoCarouselEdit({ data: { carouselId, ...input } }),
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

/** The topmost photo layer under a point of the slide, in fractions of its width and height. */
const photoLayerAt = (slide: Slide, aspect: Aspect, at: { x: number; y: number }) =>
  [...slide.layers].reverse().find((l) => l.type === 'photo' && at.x >= l.x && at.x <= l.x + l.w && at.y >= l.y && at.y <= l.y + l.h * ASPECT_RATIO[aspect])

function DraftEditor({ carousel, doc: initial, messages, chat, videoLine, photos: known = [] }: CarouselEditorProps & { doc: CarouselDoc }) {
  const { t } = useI18n()
  const router = useRouter()
  // Glendy's own agent is off at launch, and its chat with it.
  const glendyAgent = useGlendyAgentEnabled()
  const { conversionId, videoUrl, durationMs } = useSource()
  // A carousel made from scratch has no video to cut a frame from.
  const hasVideo = videoUrl !== null
  const [flash, setFlash] = useState<{ text: string } | null>(null)
  const [sync, { doc, save, busy, problem, conflict }] = useSync(carousel.id, initial, carousel.revision)
  const desktop = useMinWidth(DESKTOP)
  const roomy = useMinWidth(ROOMY)
  const { viewer } = useRouteContext({ from: '/_app' })
  const comments = useSlideComments({
    carouselId: carousel.id,
    doc,
    me: viewer.status === 'ready' ? viewer.displayName : '',
    desktop,
    whenSaved: sync.whenSaved,
    onProblem: (text) => setFlash({ text }),
  })
  const glendy = useCarouselLive(
    carousel.id,
    sync,
    chat ?? { messages, turns: [], writing: [], questions: [], busy: false },
    () => setFlash({ text: t(PROBLEM_COPY.not_found) }),
    { chatEnabled: glendyAgent, onComments: () => void comments.refresh() },
  )
  const editBase = useRef<number | null>(null)
  const titleBase = useRef<number | null>(null)
  // The focused slide. Null after a click on the empty canvas, which also closes the inspector and the timeline.
  const [slideId, setSlideId] = useState<string | null>(initial.slides[0]?.id ?? initial.board?.pool[0]?.id ?? null)
  const [selection, setSelection] = useState<Selection>(NONE)
  // A moment the creator is previewing on the timeline. Nothing is cut from the video until Use this moment.
  const [previewMs, setPreviewMs] = useState<number | null>(null)
  // A slider's value on a layer, drawn on the canvas while it moves and saved as one op on release.
  const [live, setLive] = useState<{ id: string; patch: LayerPatch } | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [showKeys, setShowKeys] = useState(false)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [dismissed, setDismissed] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const [shareMode, setShareMode] = useState<ShareMode | null>(null)
  const [sharePlan, setSharePlan] = useState<Day | null>(null)
  /** The planned day as the server has it now: the creator's agent may have scheduled or moved the carousel while this board was open. */
  async function currentPlan() {
    if (!carousel.plannedDay) return null
    const fresh = await fetchCarousel({ data: { carouselId: carousel.id } }).catch(() => null)
    if (!fresh?.ok) return null
    if (fresh.carousel.plannedDay !== carousel.plannedDay) void router.invalidate()
    return fresh.carousel.plannedDay
  }
  async function openShare(mode: ShareMode) {
    // Before the sheet opens, or it would offer to schedule a post the agent already scheduled.
    setSharePlan(await currentPlan())
    setShareMode(mode)
  }
  const [layoutTarget, setLayoutTarget] = useState<SlideLayoutTarget | null>(null)
  // The rail's open panel, starting with Glendy's chat on the left when Glendy's built-in agent is enabled.
  const [rail, setRail] = useState<string | null>(glendyAgent ? siteConfig.name : null)
  const board = useRef<BoardView>(null)
  const clipboard = useRef<LayerClipboard | null>(null)
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null)
  // Each photo's video moment or upload name, which a photo layer shows but doesn't hold.
  const [photoInfos, setPhotoInfos] = useState<PhotoInfos>(() => Object.fromEntries(known.map(({ photoId, ...info }) => [photoId, info])))
  const learn = (photoId: string, info: PhotoInfos[string]) => setPhotoInfos((all) => ({ ...all, [photoId]: info }))
  // The photo layer a click in Uploads swaps, after Replace's From your uploads or Upload new.
  const [swapTarget, setSwapTarget] = useState<{ slideId: string; layerId: string } | null>(null)
  // Upload new carries the photo layer to swap when its file reaches the library.
  const [incoming, setIncoming] = useState<(Incoming & { slideId: string; layerId: string }) | null>(null)
  // No slide is focused, so a photo to add asks which slide; `outlined` is the one a number points at.
  const [placing, setPlacing] = useState(false)
  const [outlined, setOutlined] = useState<string | null>(null)
  const [added, setAdded] = useState<{ text: string; undo: boolean } | null>(null)
  const [frameMenu, setFrameMenu] = useState<FrameMenuAt | null>(null)

  const selectedLayerId = selectedIds(selection)[0] ?? null
  const selectedContainer = slideId ? findContainer(doc, slideId) : undefined
  // Undo or a remote edit can move a selected layer to another container.
  const hasSelection = (item: Slide) => item.layers.some((layer) => layer.id === selectedLayerId)
  const layerContainer = selectedLayerId && !(selectedContainer && hasSelection(selectedContainer))
    ? docContainers(doc).find(hasSelection)
    : undefined
  const container = layerContainer ?? selectedContainer
  const focused = Boolean(container)
  const slide = container ?? doc.slides[0] ?? doc.board?.pool[0] ?? doc.board?.loose ?? defaultBoard().loose
  const slideIndex = doc.slides.indexOf(slide)
  const slotIndex = finalSlots(doc).indexOf(slide.id)
  const linked = focused && slideIndex >= 0
  const loose = slide.id === BOARD_ID
  const frameLabel = loose ? t('editor.looseLayers') : linked ? t('editor.slideNumber', { number: (slotIndex >= 0 ? slotIndex : slideIndex) + 1 }) : t('editor.frame')
  const activeIds = selectedIds(selection)
  const selectedLayers = slide.layers.filter((l) => activeIds.includes(l.id))
  // Narrower than roomy, the comments or a selected layer's inspector cover the open tool panel, so the board never moves mid-drag.
  const covering = desktop && !roomy && rail !== null && (comments.panel || selectedLayers.length > 0)
  // Gone when an agent deletes the frame while its menu is open.
  const menuFrame = frameMenu && findContainer(doc, frameMenu.id)
  const effectiveSelection: Selection = selection.kind === 'layers' ? layersSelection(selectedLayers.map((l) => l.id)) : selection
  const layer = effectiveSelection.kind === 'layer' ? (slide.layers.find((l) => l.id === effectiveSelection.id) ?? null) : null
  const multiSelected = selectedLayers.length > 1
  const photo = layer?.type === 'photo' ? layer : null
  // A photo from the video has a moment, which the frame timeline moves. A photo from Uploads has none.
  const frameMoment = linked && photo ? momentOf(photo, photoInfos) : null
  const framePhoto = frameMoment === null ? null : photo
  const edits = usePhotoEdits({ carouselId: carousel.id, slide, layer: framePhoto, sync })
  // A photo this editor hasn't heard of, such as one Remove captions made, is read with the rest.
  const unknown = [...new Set(docContainers(doc).flatMap(slidePhotos))].filter((id) => !(id in photoInfos)).sort().join(',')
  useEffect(() => {
    if (!unknown) return
    let live = true
    void fetchCarouselPhotos({ data: { carouselId: carousel.id } }).then((r) => {
      if (live && r.ok) setPhotoInfos((all) => ({ ...all, ...Object.fromEntries(r.photos.map(({ photoId, ...info }) => [photoId, info])) }))
    }, () => {})
    return () => {
      live = false
    }
  }, [unknown, carousel.id])
  const activeConflict = conflict && problem && problem.id !== dismissed && conflict.id === problem.id ? conflict : null
  const notice =
    flash?.text ??
    (problem && problem.id !== dismissed
      ? activeConflict && activeConflict.kind !== 'ops'
        ? t(activeConflict.kind === 'undo' ? 'editor.pressUndo' : 'editor.pressRedo')
        : t(PROBLEM_COPY[problem.code])
      : null)
  useEffect(() => {
    if (!problem) return
    // Keep ops conflicts visible until the creator explicitly chooses "Apply mine" or dismisses.
    if (problem.code === 'stale_revision' && conflict?.id === problem.id && conflict.ops) return
    const timer = setTimeout(() => setDismissed(problem.id), 6000)
    return () => clearTimeout(timer)
  }, [problem, conflict])
  useEffect(() => {
    if (!flash && !added) return
    const timer = setTimeout(() => (setFlash(null), setAdded(null)), 6000)
    return () => clearTimeout(timer)
  }, [flash, added])
  const say = (text: string) => setFlash({ text })

  const dispatch = (...ops: Op[]) => sync.dispatch(ops)
  const select = (next: Selection) => {
    comments.dismiss()
    if (selectionKey(next) !== selectionKey(selection)) {
      setPreviewMs(null)
      setSwapTarget(null)
    }
    const wasEditing = selection.kind === 'layer' && selection.editing
    const nowEditing = next.kind === 'layer' && next.editing
    if (!wasEditing && nowEditing) editBase.current = sync.getState().revision
    else if (wasEditing && !nowEditing) editBase.current = null
    setSelection(next)
    if (!desktop && next.kind === 'layer' && next.editing && slide.layers.find((l) => l.id === next.id)?.type === 'html') setSheet('edit')
  }
  const selectSlide = (id: string | null) => {
    comments.dismiss()
    setSlideId(id)
    setPreviewMs(null)
    setSelection(NONE)
    setSwapTarget(null)
    if (id === null) setSheet(null)
  }

  function toggleCommentTool() {
    if (comments.tool) return comments.close()
    selectSlide(null)
    setPlacing(false)
    setOutlined(null)
    comments.startTool()
  }

  function duplicateFrame(target: Slide) {
    const { slide: copy, ops } = duplicateFrameOps(doc, target)
    if (dispatch(...ops)) selectSlide(copy.id)
  }
  async function copyFrameId(id: string) {
    try {
      await navigator.clipboard.writeText(id)
    } catch {
      return say(t('editor.copyFrameIdFailed'))
    }
    const text = t('editor.frameIdCopied')
    setAdded({ text, undo: false })
    setAnnouncement(text)
  }
  function addLayout(target: SlideLayoutTarget, layout: SlideLayoutId) {
    const { slide: fresh, ops } = addLayoutOps(doc, target, layout, focused && !loose ? slide.id : null)
    if (dispatch(...ops)) {
      setLayoutTarget(null)
      selectSlide(fresh.id)
      board.current?.focus(fresh.id)
    }
  }

  function arrangeFrames(op: Op) {
    return op.op === 'frame.place' ? dispatch(op) : dispatch(...frameSequenceOps(doc, op))
  }
  const unlinkSlide = (id: string) => arrangeFrames({ op: 'slide.unlink', slideId: id })
  const placeSlideInSlot = (target: Slide, index: number) => {
    setDropTargetIndex(null)
    if (doc.slides.some((s) => s.id === target.id)) {
      arrangeFrames({ op: 'slide.move', slideId: target.id, toIndex: index })
    } else {
      arrangeFrames({ op: 'slide.link', slideId: target.id, toIndex: index, swap: true })
    }
  }
  const appendSlideToCarousel = (target: Slide) => {
    setDropTargetIndex(null)
    const slots = finalSlots(doc)
    if (doc.slides.some((s) => s.id === target.id)) {
      dispatch({ op: 'slot.add' }, { op: 'slide.move', slideId: target.id, toIndex: slots.length })
    } else {
      arrangeFrames({ op: 'slide.link', slideId: target.id, toIndex: slots.length, swap: false })
    }
  }
  const addSlot = () => dispatch({ op: 'slot.add' })
  const removeSlot = (index: number) => dispatch({ op: 'slot.remove', index })
  const pickEmptySlot = (index: number) => {
    if (focused && !linked && !loose) arrangeFrames({ op: 'slide.link', slideId: slide.id, toIndex: index, swap: true })
    else setFlash({ text: t('editor.emptySlotHint') })
  }
  function reparent(layerId: string, from: string, to: string, at: { x: number; y: number }) {
    const ops = reparentOps(doc, layerId, from, to, at.x, at.y)
    if (ops.length && dispatch(...ops)) {
      selectSlide(to)
      setSelection(layerSelection(layerId))
    }
  }
  const boardCenter = () => board.current?.center() ?? { x: 0.5, y: 0.5 }
  const onToolAdd = (next: Layer) => {
    const target = container?.id ?? BOARD_ID
    return addLayer(target === BOARD_ID ? centerLayer(next, boardCenter(), doc.aspect) : next, target)
  }
  function removeSlide(target: Slide) {
    const isLinked = doc.slides.some((s) => s.id === target.id)
    const ops: Op[] = isLinked
      ? [...frameSequenceOps(doc, { op: 'slide.unlink', slideId: target.id }), { op: 'slide.remove', slideId: target.id }]
      : frameSequenceOps(doc, { op: 'slide.remove', slideId: target.id })
    if (dispatch(...ops)) selectSlide(null)
  }
  function moveSlide(id: string, toIndex: number) {
    if (toIndex < 0 || toIndex >= doc.slides.length) return
    const from = doc.slides.findIndex((s) => s.id === id)
    if (from >= 0 && arrangeFrames({ op: 'slide.move', slideId: id, toIndex })) setAnnouncement(t('editor.movedSlide', { from: from + 1, to: toIndex + 1 }))
  }
  function addLayer(next: Layer, id = slide.id) {
    if (!dispatch({ op: 'layer.add', slideId: id, layer: next })) return
    if (id !== slideId) selectSlide(id)
    setSelection(layerSelection(next.id))
    return true
  }
  const updateLayer = (target: Layer, patch: LayerPatch) => {
    const baseRevision = editBase.current ?? undefined
    editBase.current = null
    return sync.dispatch([{ op: 'layer.update', slideId: slide.id, layerId: target.id, patch }], { baseRevision })
  }
  const updateLayers = (entries: { layer: Layer; patch: LayerPatch }[], targetSlideId = slide.id) =>
    entries.length > 0 && dispatch(...entries.map(({ layer: target, patch }) => ({ op: 'layer.update' as const, slideId: targetSlideId, layerId: target.id, patch })))
  const removeLayer = (target: Layer) => {
    const ok = dispatch({ op: 'layer.remove', slideId: slide.id, layerId: target.id })
    if (ok) setSelection(NONE)
    return ok
  }
  const duplicateLayer = (target: Layer) =>
    addLayer({ ...structuredClone(target), id: newId('ly'), x: round(target.x + PASTE_OFFSET), y: round(target.y + PASTE_OFFSET) })
  const copyLayer = (target: Layer) => {
    clipboard.current = toClipboard(target, slide.id, 'copy')
    setAnnouncement(t('editor.copiedLayer'))
  }
  const cutLayer = (target: Layer) => {
    if (!removeLayer(target)) return
    clipboard.current = toClipboard(target, slide.id, 'cut')
    setAnnouncement(t('editor.cutLayer'))
  }
  const pasteLayer = () => {
    if (!clipboard.current) return
    const targetId = container?.id ?? BOARD_ID
    const { layer: pasted, next } = pasteLayerFromClipboard(clipboard.current, targetId, {
      aspect: doc.aspect,
      boardCenter: targetId === BOARD_ID ? boardCenter() : undefined,
    })
    if (!addLayer(pasted, targetId)) return
    clipboard.current = next
    setAnnouncement(t('editor.pastedLayer'))
  }
  const removeLayers = (targets: Layer[]) => {
    if (targets.length > 0 && dispatch(...targets.map((target) => ({ op: 'layer.remove' as const, slideId: slide.id, layerId: target.id })))) {
      setSelection(NONE)
    }
  }
  // Align and distribute measure the drawn frames, since a text layer's height follows its words.
  const shiftSelectedLayers = (compute: (frames: Frame[]) => Vec[]) => {
    const measured = measureLayerFrames(selectedLayers, doc.aspect)
    if (selectedLayers.length < 2 || !measured) return
    const shifts = compute(selectedLayers.map((l) => measured.frames.get(l.id)!))
    const entries = selectedLayers
      .map((target, i) => ({ layer: target, patch: { x: round(target.x + shifts[i].x / measured.width), y: round(target.y + shifts[i].y / measured.height) } }))
      .filter(({ layer: target, patch }) => patch.x !== target.x || patch.y !== target.y)
    updateLayers(entries)
  }
  const alignSelectedLayers = (align: AlignKind) => shiftSelectedLayers((frames) => alignShifts(frames, align))
  const distributeSelectedLayers = (axis: DistributeAxis) => shiftSelectedLayers((frames) => distributeShifts(frames, axis))
  const orderLayer = (target: Layer, toIndex: number) => toIndex >= 0 && dispatch({ op: 'layer.move', slideId: slide.id, layerId: target.id, toIndex })

  /** A frame cut where slide `targetId` sits in the video, or the midpoint for an unplaced slide / open board. */
  async function slideFrame(targetId: string) {
    const slides = sync.getState().doc.slides
    const index = slides.findIndex((slide) => slide.id === targetId)
    const timeMs = index >= 0 ? Math.floor((durationMs * (index + 0.5)) / slides.length) : Math.floor(durationMs / 2)
    const frame = await cutMoment({ data: { carouselId: carousel.id, timeMs } }).catch(() => null)
    if (frame?.ok) {
      learn(frame.photoId, { timeMs: frame.timeMs, name: null })
      return { photoId: frame.photoId, timeMs: frame.timeMs }
    }
    say(t(PROBLEM_COPY[frame?.error ?? 'unreachable']))
    return null
  }

  /** Adds a photo layer to a slide, centered on `at`, and selects both. */
  async function addPhoto(slideId: string, p: { photoId: string; timeMs: number | null }, at?: { x: number; y: number }) {
    const mediaAspect = (await preloadPhoto(photoUrl(conversionId, p.photoId))) ?? 1
    const now = sync.getState().doc
    const layer = photoLayer({ photoId: p.photoId, mediaAspect }, now.aspect, slideId === BOARD_ID ? undefined : at)
    const next = slideId === BOARD_ID ? centerLayer(layer, at ?? boardCenter(), now.aspect) : layer
    if (!sync.dispatch([{ op: 'layer.add', slideId, layer: next }])) return
    selectSlide(slideId)
    setSelection(layerSelection(next.id))
    // A frame docks its timeline where the toast would sit, and the timeline already shows what was added.
    const number = now.slides.findIndex((s) => s.id === slideId) + 1
    setAdded(p.timeMs === null && number > 0 ? { text: t('editor.addedToSlide', { number }), undo: true } : null)
  }

  /** Swaps what a photo layer shows, keeping its box and its place in the stack. */
  async function swapPhoto(target: { slideId: string; layerId: string }, p: { photoId: string }) {
    await preloadPhoto(photoUrl(conversionId, p.photoId))
    sync.dispatch([{ op: 'layer.update', ...target, patch: { photoId: p.photoId, crop: DEFAULT_CROP } }])
  }

  /** Puts an upload on a slide: in the photo layer `swap` names, or as a new one. */
  async function putUpload(asset: BrandAssetView, place: { slideId: string; at?: { x: number; y: number }; swap?: string }) {
    const picked = await pickUpload({ data: { carouselId: carousel.id, assetId: asset.id } }).catch(() => null)
    if (!picked?.ok) return say(t(picked ? PICK_COPY[picked.error] : PROBLEM_COPY.unreachable))
    learn(picked.photoId, { timeMs: null, name: asset.name })
    const p = { photoId: picked.photoId, timeMs: null }
    if (place.swap) await swapPhoto({ slideId: place.slideId, layerId: place.swap }, p)
    else await addPhoto(place.slideId, p, place.at)
  }

  async function addMoment(targetId: string) {
    if (!desktop) setSheet(null)
    const p = await slideFrame(targetId)
    if (p) await addPhoto(targetId, p, targetId === BOARD_ID ? boardCenter() : undefined)
  }

  function pickTile(asset: BrandAssetView) {
    if (!desktop) setSheet(null)
    if (swapTarget) {
      setSwapTarget(null)
      return void putUpload(asset, { slideId: swapTarget.slideId, swap: swapTarget.layerId })
    }
    const target = container?.id ?? BOARD_ID
    void putUpload(asset, { slideId: target, at: target === BOARD_ID ? boardCenter() : undefined })
  }

  function place(slideId: string) {
    setPlacing(false)
    setOutlined(null)
    void addMoment(slideId)
  }

  function dropTile(slideId: string, at: { x: number; y: number }, json: string) {
    const asset = JSON.parse(json) as BrandAssetView
    const s = findContainer(doc, slideId)
    const hit = s && photoLayerAt(s, doc.aspect, at)
    void putUpload(asset, hit ? { slideId, swap: hit.id } : { slideId, at })
  }

  /** Copies frames from another carousel of the brand onto this board, in one revision that Undo takes back. */
  async function importFrom(input: { batchId: string; sourceCarouselId: string; frameIds: string[]; addToCarousel: boolean; x?: number; y?: number }) {
    await sync.whenSaved()
    const result = await importCarouselFrames({ data: { carouselId: carousel.id, ...input } }).catch(() => null)
    if (!result?.ok) return t(IMPORT_COPY[result?.error ?? 'unreachable'])
    sync.resync({ doc: result.doc, revision: result.revision })
    const first = result.frameIds[0]
    if (first) {
      selectSlide(first)
      board.current?.focus(first)
    }
    const text = t('editor.imported', { count: result.frameIds.length })
    setAdded({ text, undo: true })
    setAnnouncement(text)
    return null
  }

  function dropFrame(at: { x: number; y: number }, json: string) {
    const { sourceCarouselId, frameId } = JSON.parse(json) as { sourceCarouselId: string; frameId: string }
    // Centered under the pointer.
    void importFrom({ batchId: crypto.randomUUID(), sourceCarouselId, frameIds: [frameId], addToCarousel: false, x: round(at.x - 0.5), y: round(at.y - 0.5) }).then((failed) => failed && say(failed))
  }

  function openUploads() {
    if (!desktop) return setSheet('uploads')
    if (covering) setSelection(NONE)
    setRail('uploads')
  }

  const replace = photo && {
    fromVideo: linked && hasVideo ? async () => {
      if (framePhoto) return
      const target = { slideId: slide.id, layerId: photo.id }
      const p = await slideFrame(slide.id)
      if (p) await swapPhoto(target, p)
    } : undefined,
    fromUploads: () => {
      openUploads()
      setSwapTarget({ slideId: slide.id, layerId: photo.id })
    },
    uploadNew: (file: File) => {
      openUploads()
      setIncoming({ files: [file], slideId: slide.id, layerId: photo.id })
    },
  }

  const canRepeatLayer = layer !== null && repeatTargetSlides(doc, slide.id, layer).length > 0
  function repeatLayer(target: Layer) {
    const ops = repeatLayerOps(sync.getState().doc, slide.id, target)
    if (!ops.length || !dispatch(...ops)) return
    const text = t(linked ? 'editor.addedToOthers' : 'editor.addedToCount', { count: ops.length })
    setAdded({ text, undo: true })
    setAnnouncement(text)
  }

  const preview = (timeMs: number) => setPreviewMs(timeMs === frameMoment ? null : timeMs)
  // The preview stays on screen until the new photo has loaded, so nothing flashes.
  async function saveMoment() {
    if (previewMs === null || capturing || !framePhoto) return
    setCapturing(true)
    const target = { slideId: slide.id, layerId: framePhoto.id }
    const frame = await cutMoment({ data: { carouselId: carousel.id, timeMs: previewMs } }).catch(() => null)
    if (frame?.ok) {
      learn(frame.photoId, { timeMs: frame.timeMs, name: null })
      await swapPhoto(target, frame)
    } else say(t(PROBLEM_COPY[frame?.error ?? 'unreachable']))
    setCapturing(false)
    if (frame?.ok) setPreviewMs(null)
  }
  const undo = () => void sync.undo()
  const redo = () => void sync.redo()

  // Keyboard shortcuts. Skipped while typing in a field or editing text on the canvas.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (shareMode !== null || layoutTarget || comments.handoff || e.defaultPrevented || e.isComposing) return
    const target = e.target as HTMLElement
    if (e.key === 'Escape') {
      if (showKeys) return setShowKeys(false)
      if (comments.escape()) return
      if (placing) return (setPlacing(false), setOutlined(null))
      if (previewMs !== null && !capturing) return setPreviewMs(null)
      if (sheet) return (setSheet(null), setSwapTarget(null))
      if (selection.kind === 'layer' && selection.editing) return setSelection(layerSelection(selection.id))
      return selection.kind === 'none' ? selectSlide(null) : setSelection(NONE)
    }
    if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return
    const mod = e.metaKey || e.ctrlKey
    const key = e.key.toLowerCase()
    if (key === 'c' && !mod && !e.altKey && !e.shiftKey) {
      e.preventDefault()
      if (!e.repeat && !showKeys) toggleCommentTool()
      return
    }
    // Delete on a pin or in the panel must not reach the slide behind it.
    if (target.closest('[data-comments]')) return
    const editingLayer = selection.kind === 'layer' && selection.editing
    if (!showKeys && !editingLayer && mod && !e.altKey && !e.shiftKey) {
      const hasTextSelection = window.getSelection()?.isCollapsed === false
      if (key === 'c' && focused && layer && !hasTextSelection) {
        e.preventDefault()
        if (!e.repeat) copyLayer(layer)
        return
      }
      if (key === 'x' && focused && layer && !hasTextSelection) {
        e.preventDefault()
        if (!e.repeat) cutLayer(layer)
        return
      }
      if (key === 'v' && clipboard.current) {
        e.preventDefault()
        pasteLayer()
        return
      }
    }
    if (!focused) {
      if ((e.key === 'PageDown' || e.key === 'PageUp') && doc.slides.length > 0) {
        e.preventDefault()
        selectSlide(doc.slides[e.key === 'PageDown' ? 0 : doc.slides.length - 1].id)
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (e.key === 't' && !mod) onToolAdd(defaultTextLayer())
      else if (e.key === '?') setShowKeys((v) => !v)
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
      else if (!multiSelected && !loose) duplicateFrame(slide)
    } else if (mod && (e.key === ']' || e.key === '[')) {
      e.preventDefault()
      if (layer) orderLayer(layer, slide.layers.indexOf(layer) + (e.key === ']' ? 1 : -1))
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (multiSelected) {
        e.preventDefault()
        removeLayers(selectedLayers)
      } else if (layer) {
        e.preventDefault()
        removeLayer(layer)
      } else if (!loose) {
        e.preventDefault()
        removeSlide(slide)
      }
    } else if (e.key === 'Enter' && (layer?.type === 'text' || layer?.type === 'photo' || (layer?.type === 'html' && hasHtmlText(layer.html)))) {
      e.preventDefault()
      select({ kind: 'layer', id: layer.id, editing: !(selection.kind === 'layer' && selection.editing) })
    } else if (selectedLayers.length > 0 && e.key.startsWith('Arrow') && !e.altKey) {
      e.preventDefault()
      const dx = e.key === 'ArrowLeft' ? -nudge : e.key === 'ArrowRight' ? nudge : 0
      const dy = e.key === 'ArrowUp' ? -nudge : e.key === 'ArrowDown' ? nudge : 0
      if (layer) updateLayer(layer, { x: round(layer.x + dx), y: round(layer.y + dy) })
      else updateLayers(selectedLayers.map((target) => ({ layer: target, patch: { x: round(target.x + dx), y: round(target.y + dy) } })))
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && e.altKey) {
      e.preventDefault()
      moveSlide(slide.id, slideIndex + (e.key === 'ArrowRight' ? 1 : -1))
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault()
      const next = doc.slides[slideIndex + (e.key === 'PageDown' ? 1 : -1)]
      if (next) selectSlide(next.id)
    } else if (e.key === 't' && !mod) {
      onToolAdd(defaultTextLayer())
    } else if (e.key === '?') {
      setShowKeys((v) => !v)
    }
  })
  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const stack = (onOpen?: () => void) => (
    <LayerStack slide={slide} index={slideIndex} label={frameLabel} selection={effectiveSelection} onSelect={select} onOrder={orderLayer} onOpen={onOpen} />
  )
  const properties = (
    <Properties
      slide={slide}
      index={slideIndex}
      label={frameLabel}
      layer={layer}
      editing={selection.kind === 'layer' && selection.editing}
      onStopEditing={() => layer && setSelection(layerSelection(layer.id))}
      selectedLayers={selectedLayers}
      onUpdate={updateLayer}
      onLive={(l, patch) => {
        if (patch && !live) editBase.current = sync.getState().revision
        if (!patch) editBase.current = null
        setLive(patch && { id: l.id, patch })
      }}
      onOrder={orderLayer}
      onRemoveLayer={removeLayer}
      onRemoveLayers={removeLayers}
      onAlign={alignSelectedLayers}
      onDistribute={distributeSelectedLayers}
      onDuplicateLayer={duplicateLayer}
      onRepeatLayer={canRepeatLayer ? repeatLayer : undefined}
      onMenu={loose ? undefined : (e) => {
        const r = e.currentTarget.getBoundingClientRect()
        // Its far edge lines up with the button's.
        setFrameMenu({ id: slide.id, x: isRtl(e.currentTarget) ? r.left + FRAME_MENU_WIDTH : r.right - FRAME_MENU_WIDTH, y: r.bottom + 6 })
      }}
      menuOpen={frameMenu?.id === slide.id}
      onBackground={!loose ? (background) => dispatch({ op: 'slide.setBackground', slideId: slide.id, background }) : undefined}
      frameActions={!loose && (
        <CarouselSlotPicker
          doc={doc}
          slideId={slide.id}
          onUseSlot={(index) => placeSlideInSlot(slide, index)}
          onAppendSlot={() => appendSlideToCarousel(slide)}
          onRemoveFromCarousel={() => unlinkSlide(slide.id)}
          onHoverSlot={setDropTargetIndex}
        />
      )}
      previewMs={previewMs}
      replace={replace ?? undefined}
      onCrop={() => {
        if (!layer) return
        setSelection({ kind: 'layer', id: layer.id, editing: true })
        setSheet(null)
      }}
      photoTools={framePhoto && <CaptionTools key={framePhoto.id} edits={edits} slide={slide} layer={framePhoto} slides={doc.slides} dispatch={(op) => dispatch(op)} />}
    />
  )
  const timeline = frameMoment !== null && (
    <FrameTimeline
      slideNumber={slideIndex + 1}
      momentMs={frameMoment}
      previewMs={previewMs}
      saving={capturing}
      onPreview={preview}
      onCancel={() => setPreviewMs(null)}
      onSave={saveMoment}
    />
  )
  // The timeline shows only while a photo from the video is selected: the moment belongs to the photo.
  const fromVideo = linked && framePhoto !== null
  const withLive = (shown: Slide): Slide =>
    live ? { ...shown, layers: shown.layers.map((l) => l.id === live.id ? { ...l, ...live.patch } as Layer : l) } : shown

  const chatPanel = glendyAgent ? (
    <EditorChat carousel={carousel} doc={doc} chat={glendy.chat} poll={glendy.poll} videoLine={videoLine} whenSaved={sync.whenSaved} />
  ) : undefined
  const uploadsPanel = (
    <UploadsPanel
      brandId={carousel.brandId}
      onPick={pickTile}
      onMoment={hasVideo ? () => void addMoment(container?.id ?? BOARD_ID) : undefined}
      swapping={swapTarget !== null}
      incoming={incoming}
      onIncomingAccepted={() => setIncoming(null)}
      onUploaded={(asset) => {
        if (incoming) {
          if (!desktop) setSheet(null)
          void putUpload(asset, { slideId: incoming.slideId, swap: incoming.layerId })
        }
      }}
    />
  )

  const carouselsPanel = <CarouselsPanel carouselId={carousel.id} brandId={carousel.brandId} onImport={importFrom} />

  return (
    <Photos value={photoInfos}>
    <EditorPage
      open={desktop ? rail : null}
      onOpen={(tool) => {
        if (!roomy) select(NONE)
        setRail(covering ? (tool ?? rail) : tool)
        if (tool !== 'uploads') setSwapTarget(null)
      }}
      mood="happy"
      panel={chatPanel}
      tools={[
        { id: 'text', label: t('editor.toolText'), icon: <TextIcon />, panel: <TextPanel onAdd={(patch) => onToolAdd(defaultTextLayer(patch))} /> },
        { id: 'elements', label: t('editor.toolElements'), icon: <ElementsIcon />, panel: <ElementsPanel onAdd={(shape) => onToolAdd(defaultShapeLayer(shape, doc.aspect))} /> },
        {
          id: 'uploads',
          label: t('common.navUploads'),
          icon: <UploadsIcon />,
          panel: uploadsPanel,
        },
        { id: 'carousels', label: t('common.navCarousels'), icon: <CarouselsIcon />, panel: carouselsPanel },
      ]}
    >
      <TopBar
        carousel={carousel}
        title={doc.title}
        aspect={doc.aspect}
        onTitleFocus={() => {
          titleBase.current = sync.getState().revision
        }}
        onTitle={(title) => {
          const baseRevision = titleBase.current ?? undefined
          titleBase.current = null
          if (title !== doc.title) sync.dispatch([{ op: 'doc.setTitle', title }], { baseRevision })
        }}
        whenSaved={sync.whenSaved}
      >
        <EditControls
          save={save}
          busy={busy}
          aspect={doc.aspect}
          onAspect={(aspect) => aspect !== doc.aspect && dispatch({ op: 'doc.setAspect', aspect })}
          onUndo={undo}
          onRedo={redo}
          onShare={() => void openShare('share')}
        />
      </TopBar>
      <div className="flex min-h-0 flex-1">
        <section aria-label={t('editor.workspaceLabel')} className="flex min-w-0 flex-1 flex-col bg-zinc-50">
          {/* A phone's comment drawer needs the strip's room, and the strip keeps its state. */}
          <div className={!desktop && comments.panel ? 'hidden' : 'contents'}>
            <FinalStrip
              doc={doc}
              current={focused ? slide.id : null}
              dropTargetIndex={dropTargetIndex}
              onFocus={(id) => { selectSlide(id); board.current?.focus(id) }}
              onUnlink={unlinkSlide}
              onPickEmptySlot={pickEmptySlot}
              onRemoveSlot={removeSlot}
              onAddSlot={() => setLayoutTarget('final')}
              onPreview={() => void openShare('preview')}
              badge={(id) => <CommentCount comments={comments} slideId={id} />}
            />
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <Workspace
              boardRef={board}
              doc={doc}
              current={focused ? slide.id : null}
              showZoom={desktop || !sheet}
              touch={!desktop}
              onPick={selectSlide}
              onBackground={() => selectSlide(null)}
              onFrameDrop={arrangeFrames}
              onSlotHover={setDropTargetIndex}
              onFrameMenu={setFrameMenu}
              onAddBoardSlide={() => setLayoutTarget('board')}
              onReparent={reparent}
              overlay={(s) => <SlideOverlay edits={edits} slide={s} />}
              outlined={comments.view.kind === 'draft' ? comments.view.spot.slideId : menuFrame && menuFrame.id !== container?.id ? menuFrame.id : outlined}
              comments={comments}
              onCommentTool={toggleCommentTool}
              onDropAsset={dropTile}
              onDropFrame={dropFrame}
              live={glendy.live}
              onDrawn={glendy.drawn}
              editingSlideId={((selection.kind === 'layer' && selection.editing) || live !== null) && focused ? slide.id : null}
              renderLoose={(width, onMoveLayer) => doc.board && (
                <Canvas
                  loose
                  slide={withLive(doc.board.loose)}
                  aspect={doc.aspect}
                  width={width}
                  previewMs={null}
                  previewLayer={null}
                  selection={loose ? effectiveSelection : NONE}
                  onSelect={(next) => { if (!loose) selectSlide(BOARD_ID); select(next) }}
                  onTap={desktop ? undefined : () => !sheet && setSheet('layers')}
                  onPatch={(target, patch) => dispatch({ op: 'layer.update', slideId: BOARD_ID, layerId: target.id, patch })}
                  onPatchMany={(entries) => updateLayers(entries, BOARD_ID)}
                  onMoveLayer={onMoveLayer}
                />
              )}
              renderCurrent={(width, onMoveLayer) => (
                <Canvas
                  slide={withLive(edits.shown)}
                  aspect={doc.aspect}
                  width={width}
                  previewMs={previewMs}
                  previewLayer={framePhoto?.id ?? null}
                  selection={effectiveSelection}
                  onSelect={select}
                  onTap={desktop ? undefined : () => !sheet && setSheet('layers')}
                  onPatch={updateLayer}
                  onPatchMany={updateLayers}
                  onMoveLayer={onMoveLayer}
                />
              )}
            />
            <CommentHint comments={comments} />
            {desktop && comments.view.kind === 'closed' && <AddressComments comments={comments} className="absolute end-3 top-3.5 z-10 shadow-soft" />}
            <CommentToast comments={comments} className={!desktop && comments.panel ? 'top-20 z-40' : 'bottom-20 z-20'} />
            {!desktop && sheet !== 'frame' && previewMs !== null && (
              <div className="absolute inset-x-4 top-4 z-10 mx-auto w-fit rounded-full border border-zinc-100 bg-white py-1.5 pe-1.5 ps-4 shadow-soft">
                <PreviewBar ms={previewMs} saving={capturing} onCancel={() => setPreviewMs(null)} onSave={saveMoment} oneLine />
              </div>
            )}
            {placing && (
              <div role="dialog" aria-label={t('editor.placeTitle')} className={`absolute inset-x-4 top-4 z-20 mx-auto w-fit max-w-[calc(100%-2rem)] p-4 ${CARD}`}>
                <p className="text-sm font-semibold">{t('editor.placeTitle')}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {doc.slides.map((s, i) => (
                    <button
                      key={s.id}
                      type="button"
                      autoFocus={i === 0}
                      aria-label={t('editor.slideNumber', { number: i + 1 })}
                      onClick={() => place(s.id)}
                      onPointerEnter={() => setOutlined(s.id)}
                      onPointerLeave={() => setOutlined(null)}
                      onFocus={() => setOutlined(s.id)}
                      className="flex size-11 items-center justify-center rounded-full border border-zinc-200 text-sm font-semibold tabular-nums hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-500 lg:size-9"
                    >
                      {i + 1}
                    </button>
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-between gap-4">
                  <p className="text-xs text-zinc-600">{t('editor.placeDrag')}</p>
                  <button type="button" onClick={() => (setPlacing(false), setOutlined(null))} className={buttonClass('secondary', 'sm')}>
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            )}
            {added && !notice && (
              <p role="status" className="absolute inset-x-4 bottom-6 z-20 mx-auto flex min-h-10 w-fit items-center gap-3 rounded-full bg-zinc-900 px-4 text-sm text-white shadow-soft">
                {added.text}
                {added.undo && (
                  <button type="button" onClick={() => (setAdded(null), undo())} className="-me-2.5 rounded-full px-3 py-1 font-semibold hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">
                    {t('editor.undo')}
                  </button>
                )}
              </p>
            )}
            {!notice && !added && <CaptionToast edits={edits} slides={doc.slides} dispatch={(op) => dispatch(op)} />}
            {notice && (
              <p role="alert" className={`absolute inset-x-4 ${!desktop && comments.panel ? 'top-4 z-40' : 'bottom-6 z-20'} mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-red-50 px-4 py-2 text-sm text-red-800 shadow-soft`}>
                <span className="flex-1">{notice}</span>
                {activeConflict?.ops && (
                  <button
                    type="button"
                    onClick={() => {
                      const ops = activeConflict.ops
                      if (problem) setDismissed(problem.id)
                      sync.clearConflict()
                      if (ops) sync.dispatch(ops)
                    }}
                    className="rounded-full bg-red-800 px-3 py-1 text-xs font-semibold text-white hover:bg-red-900 focus-visible:outline-2 focus-visible:outline-red-800"
                  >
                    {t('editor.applyMine')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setFlash(null)
                    if (problem) setDismissed(problem.id)
                    sync.clearConflict()
                  }}
                  aria-label={t('editor.dismiss')}
                  className="text-red-800/70 hover:text-red-900"
                >
                  ×
                </button>
              </p>
            )}
          </div>
          {desktop && fromVideo && <div className="flex justify-center px-6 pb-4">{timeline}</div>}
        </section>
        {desktop && comments.panel && <CommentPanel comments={comments} covering={covering} />}
        {desktop && !comments.panel && focused && (roomy || rail === null || covering) && (
          <aside className={`shrink-0 overflow-y-auto border-zinc-100 p-4 ${covering ? 'absolute inset-y-0 start-20 z-20 w-[320px] border-e bg-white' : 'w-[340px] border-s'}`}>
            <div role="region" aria-label={t('editor.inspector')}>
              {stack()}
              <div className="mt-4 border-t border-zinc-100 pt-4">{properties}</div>
            </div>
          </aside>
        )}
      </div>
      {!desktop && comments.panel && <CommentPanel comments={comments} covering={false} />}
      {!desktop && !comments.panel && (
        <PhoneDock
          sheet={sheet}
          disabled={!focused}
          frame={fromVideo}
          busy={glendy.chat.busy}
          chat={glendyAgent}
          onSheet={(next) => {
            const target = sheet === next ? null : next
            if (target !== 'uploads') setSwapTarget(null)
            setSheet(target)
          }}
          onClose={() => (setSheet(null), setSwapTarget(null))}
          onText={() => { if (onToolAdd(defaultTextLayer())) setSheet('edit') }}
        >
          {sheet === 'chat' && glendyAgent ? (
            chatPanel
          ) : sheet === 'elements' ? (
            <ElementsPanel onAdd={(shape) => { if (onToolAdd(defaultShapeLayer(shape, doc.aspect))) setSheet('edit') }} />
          ) : sheet === 'uploads' ? (
            uploadsPanel
          ) : sheet === 'carousels' ? (
            carouselsPanel
          ) : sheet === 'frame' && fromVideo ? (
            timeline
          ) : sheet === 'layers' ? (
            <div role="region" aria-label={t('editor.inspector')}>
              {stack(() => setSheet('edit'))}
            </div>
          ) : sheet === 'edit' ? (
            <div role="region" aria-label={t('editor.inspector')}>
              <button type="button" onClick={() => setSheet('layers')} className="mb-2 -ms-2 inline-flex h-11 items-center gap-1 rounded-full pe-3 ps-1 text-sm font-medium text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500">
                <svg aria-hidden viewBox="0 0 24 24" className="size-5 rtl:-scale-x-100 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
                  <path d="m15 6-6 6 6 6" />
                </svg>
                {t('editor.layers')}
              </button>
              {properties}
            </div>
          ) : null}
        </PhoneDock>
      )}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {comments.handoff && <AddressCommentsDialog carouselId={carousel.id} onClose={comments.closeHandoff} />}
      {showKeys && <ShortcutSheet onClose={() => setShowKeys(false)} />}
      {shareMode !== null && (
        <ShareSheet
          carouselId={carousel.id}
          brandId={carousel.brandId}
          plannedDay={sharePlan}
          doc={doc}
          sync={sync}
          initialPreview={shareMode === 'preview'}
          selectedSlideId={focused ? slide.id : null}
          onClose={() => {
            setShareMode(null)
            // A post takes the plan's place.
            void currentPlan()
          }}
        />
      )}
      {frameMenu && menuFrame && (
        <FrameMenu
          at={frameMenu}
          onCopyId={() => void copyFrameId(menuFrame.id)}
          onDuplicate={() => duplicateFrame(menuFrame)}
          onDelete={() => removeSlide(menuFrame)}
          onClose={() => {
            setFrameMenu(null)
            // The focus goes back to where it was, and a layer that takes it is selected.
            setSelection(selection)
          }}
        />
      )}
      {layoutTarget && (
        <SlideLayoutDialog
          target={layoutTarget}
          aspect={doc.aspect}
          palette={extractSlidePalette(doc, focused && !loose ? slide : undefined)}
          onPick={(layout) => addLayout(layoutTarget, layout)}
          onEmptySlot={layoutTarget === 'final' ? () => { setLayoutTarget(null); addSlot() } : undefined}
          onClose={() => setLayoutTarget(null)}
        />
      )}
    </EditorPage>
    </Photos>
  )
}

type EditorChatProps = {
  carousel: CarouselView
  doc: CarouselDoc
  chat: ChatView
  poll: () => Promise<void>
  videoLine: string
  whenSaved: () => Promise<void>
}

/** Glendy's panel in the editor: docked on the left rail alongside the board. */
function EditorChat({ carousel, doc, chat, poll, videoLine, whenSaved }: EditorChatProps) {
  const { t } = useI18n()
  const send = async ({ text, requestKey }: SentAsk) => {
    await whenSaved()
    const result = await askGlendyInChat({ data: { carouselId: carousel.id, requestKey, text } }).catch(() => null)
    if (!result?.ok) return result?.error ?? 'unreachable'
    await poll()
    return null
  }
  const drafted = chat.messages.length > 0
  return (
    <GlendyChat
      chat={chat}
      carousel={{ id: carousel.id, conversionId: carousel.conversionId, aspect: doc.aspect, slides: doc.slides }}
      videoLine={videoLine}
      summary={drafted ? <DraftNote doc={doc} /> : undefined}
      empty={<ScratchEmpty />}
      placeholder={t('editor.ask')}
      onSend={send}
      canRetry={(turn) => turn.slideId === null || doc.slides.some((slide) => slide.id === turn.slideId)}
      onAnswered={() => void poll()}
    />
  )
}

/** Glendy's note once the draft is ready: how many slides it made. */
function DraftNote({ doc }: { doc: CarouselDoc }) {
  const { t } = useI18n()
  return (
    <p className="rounded-2xl bg-zinc-50 p-4 text-sm">{t('editor.draftReady', { count: doc.slides.length })}</p>
  )
}

/** Invitation in Glendy's panel on a blank from-scratch carousel before the first ask. */
function ScratchEmpty() {
  const { t } = useI18n()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
      <GlendyMark size={40} mood="idle" />
      <p className="text-sm font-semibold text-zinc-900">{t('editor.scratchEmpty')}</p>
    </div>
  )
}

type DockProps = {
  sheet: Sheet | null
  onSheet: (s: Sheet) => void
  onClose: () => void
  /** No slide is focused, so slide-only tools have no slide to act on. */
  disabled: boolean
  frame: boolean
  busy: boolean
  /** Glendy's chat button, while Glendy's own agent is on. */
  chat: boolean
  onText: () => void
  children: ReactNode
}

const SHEET_LABEL = {
  elements: 'editor.toolElements',
  uploads: 'common.navUploads',
  carousels: 'common.navCarousels',
  frame: 'editor.dockFrame',
  layers: 'editor.layers',
  edit: 'editor.edit',
} as const satisfies Record<Exclude<Sheet, 'chat'>, PlainKey>

/** Phones get every tool: a bar along the bottom, and a sheet above it for Glendy's chat, elements, uploads, the frame timeline, the layer stack or a layer's properties. */
function PhoneDock({ sheet, onSheet, onClose, disabled, frame, busy, chat, onText, children }: DockProps) {
  const { t } = useI18n()
  const sheetName = sheet === null ? undefined : sheet === 'chat' ? siteConfig.name : t(SHEET_LABEL[sheet])
  const tool = 'flex h-14 min-w-0 flex-1 items-center justify-center rounded-2xl text-[11px] font-medium text-zinc-700 disabled:text-zinc-300 aria-pressed:bg-brand-50 aria-pressed:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-500'
  const tall = sheet === 'chat' || sheet === 'uploads' || sheet === 'carousels'
  return (
    // Above the Final Carousel strip (z-10), which overflows the squeezed workspace when a tall sheet is open.
    <div className="relative z-10 border-t border-zinc-100 bg-white">
      {children && (
        <section
          aria-label={sheetName}
          className={
            tall
              ? 'flex h-[58dvh] flex-col rounded-t-3xl pt-2 shadow-[0_-8px_24px_-12px_rgb(49_87_208/0.3)]'
              : 'max-h-[38dvh] overflow-y-auto rounded-t-3xl px-4 pt-2 pb-4 shadow-[0_-8px_24px_-12px_rgb(49_87_208/0.3)]'
          }
        >
          <span aria-hidden className="mx-auto mb-2 block h-1 w-10 shrink-0 rounded-full bg-zinc-200" />
          {tall ? (
            <>
              <div className="mb-2 flex shrink-0 items-center justify-between px-4">
                <h2 className="text-sm font-semibold text-zinc-900">{sheetName}</h2>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('common.close')}
                  className="flex size-9 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500"
                >
                  ×
                </button>
              </div>
              <div className={`min-h-0 flex-1 px-4 pb-3 ${sheet === 'uploads' || sheet === 'carousels' ? 'overflow-y-auto' : ''}`}>{children}</div>
            </>
          ) : (
            children
          )}
        </section>
      )}
      <fieldset role="toolbar" aria-label={t('editor.dockTools')} className="flex min-w-0 gap-0.5 px-1.5 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
        {chat && (
          <button
            type="button"
            aria-label={siteConfig.name}
            aria-pressed={sheet === 'chat'}
            onClick={() => onSheet('chat')}
            className={`${tool} w-11 flex-none`}
          >
            <GlendyMark size={26} mood={busy ? 'thinking' : 'happy'} />
          </button>
        )}
        <button type="button" onClick={onText} className={tool}>
          {t('editor.toolText')}
        </button>
        <button type="button" aria-pressed={sheet === 'elements'} onClick={() => onSheet('elements')} className={tool}>
          {t('editor.toolElements')}
        </button>
        <button type="button" aria-pressed={sheet === 'uploads'} onClick={() => onSheet('uploads')} className={tool}>
          {t('common.navUploads')}
        </button>
        <button type="button" aria-pressed={sheet === 'carousels'} onClick={() => onSheet('carousels')} className={tool}>
          {t('common.navCarousels')}
        </button>
        {frame && (
          <button type="button" aria-pressed={sheet === 'frame'} onClick={() => onSheet('frame')} className={tool}>
            {t('editor.dockFrame')}
          </button>
        )}
        <button type="button" disabled={disabled} aria-pressed={sheet === 'layers'} onClick={() => onSheet('layers')} className={tool}>
          {t('editor.layers')}
        </button>
        <button type="button" disabled={disabled} aria-pressed={sheet === 'edit'} onClick={() => onSheet('edit')} className={tool}>
          {t('editor.edit')}
        </button>
      </fieldset>
    </div>
  )
}

// Canva-style presets: each adds a text layer in the default style at a heading, subheading or body size.
const TEXT_PRESETS: { label: PlainKey; className: string; patch: Partial<TextLayer> }[] = [
  { label: 'editor.presetHeading', className: 'text-xl font-extrabold', patch: { y: 0.28 } },
  { label: 'editor.presetSubheading', className: 'text-base font-bold', patch: { text: 'Your subheading', size: 0.045, weight: 700, y: 0.44 } },
  { label: 'editor.presetBody', className: 'text-sm', patch: { text: 'Your body text', size: 0.032, weight: 400, y: 0.62 } },
]

function TextPanel({ onAdd }: { onAdd: (patch: Partial<TextLayer>) => void }) {
  const { t } = useI18n()
  return (
    <div className="space-y-2">
      {TEXT_PRESETS.map((p) => (
        <button
          key={p.label}
          type="button"
          onClick={() => onAdd(p.patch)}
          className={`block w-full rounded-2xl border border-zinc-200 px-4 py-3 text-start text-zinc-900 transition-colors not-disabled:hover:border-brand-500 not-disabled:hover:bg-brand-50 disabled:text-zinc-300 focus-visible:outline-2 focus-visible:outline-brand-500 ${p.className}`}
        >
          {t(p.label)}
        </button>
      ))}
    </div>
  )
}

const SHAPES: { shape: ShapeLayer['shape']; label: PlainKey; add: PlainKey; icon: ReactNode }[] = [
  { shape: 'rect', label: 'editor.shapeBox', add: 'editor.addBox', icon: <rect x="4" y="4" width="16" height="16" rx="4" /> },
  { shape: 'ellipse', label: 'editor.shapeCircle', add: 'editor.addCircle', icon: <circle cx="12" cy="12" r="8" /> },
  { shape: 'line', label: 'editor.shapeLine', add: 'editor.addLine', icon: <path d="M4 12h16" /> },
  {
    shape: 'arrow',
    label: 'editor.shapeArrow',
    add: 'editor.addArrow',
    icon: (
      <>
        <path d="M4 12h16" />
        <path d="m14 6 6 6-6 6" />
      </>
    ),
  },
]

function ElementsPanel({ onAdd }: { onAdd: (shape: ShapeLayer['shape']) => void }) {
  const { t } = useI18n()
  return (
    <div className="grid grid-cols-2 gap-2">
      {SHAPES.map(({ shape, label, add, icon }) => (
        <button
          key={shape}
          type="button"
          onClick={() => onAdd(shape)}
          aria-label={t(add)}
          className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-zinc-200 px-3 py-4 text-zinc-900 transition-colors not-disabled:hover:border-brand-500 not-disabled:hover:bg-brand-50 disabled:text-zinc-300 focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          <svg aria-hidden viewBox="0 0 24 24" className="size-8 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
            {icon}
          </svg>
          <span className="text-sm font-semibold">{t(label)}</span>
        </button>
      ))}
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

function CarouselsIcon() {
  return (
    <svg viewBox="0 0 24 24" className={ICON}>
      <rect x="7" y="4" width="10" height="16" rx="2" />
      <path d="M4 7v10" />
      <path d="M20 7v10" />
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
