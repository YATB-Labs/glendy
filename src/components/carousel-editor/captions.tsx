// Remove captions (docs/design/carousel-editor.md, "The slide panel: Remove captions"). The edit runs on the server;
// the editor tracks the newest edit per slide, polls the working ones, and when one is applied reads the carousel
// again so the clean photo shows without a reload.
import { use, useEffect, useEffectEvent, useState } from 'react'
import { photoUrl, preloadPhoto } from '#/components/carousel-slide'
import { CARD, buttonClass } from '#/components/ui'
import { ASPECT_RATIO, slidePhoto, type Aspect, type ImageSource, type Op, type Slide } from '#/lib/carousel-doc'
import type { CarouselSync } from '#/lib/carousel-sync'
import type { PhotoEditView } from '#/server/carousel/photo-edits'
import { fetchCarousel, fetchPhotoEdit, fetchPhotoVersions, removeSlideCaptions, stopPhotoEdit } from '#/server/carousel/functions'
import { MomentsContext, useSource } from './shared'
import { siteConfig } from '#/lib/site'

type PhotoRef = { photoId: string; timeMs: number | null }
/** What the server knows about one slide's photo: the frame it came from and its No captions version. */
type Versions = { original: PhotoRef; noCaptions: PhotoRef | null }
type Toast = { slideId: string; sourcePhotoId: string; resultPhotoId: string; index: number }

const versionsKey = (slideId: string, photoId: string) => `${slideId}:${photoId}`

export function usePhotoEdits({ carouselId, slide, sync }: { carouselId: string; slide: Slide; sync: CarouselSync }) {
  const { conversionId } = useSource()
  const { moments, remember } = use(MomentsContext)
  // The newest edit asked for on each slide, null when there is none for its current photo.
  const [edits, setEdits] = useState<Record<string, PhotoEditView | null>>({})
  // By versionsKey, so a read that lands after the creator moved on files itself under the photo it was for.
  const [versions, setVersions] = useState<Record<string, Versions>>({})
  const [toast, setToast] = useState<Toast | null>(null)
  // A version the creator is looking at on the slide without having switched to it, for the photo it was picked on.
  const [comparing, setComparing] = useState<{ key: string; photoId: string } | null>(null)
  const [problem, setProblem] = useState(false)

  const photoOf = (slideId: string) => {
    const slide = sync.getState().doc.slides.find((s) => s.id === slideId)
    return slide && slidePhoto(slide)?.source.photoId
  }
  // The server reads its saved document, so queued edits go first, such as a new slide or a photo layer moved back.
  async function readVersions(slideId: string) {
    await sync.whenSaved()
    const photoId = photoOf(slideId)
    return fetchPhotoVersions({ data: { carouselId, slideId } }).then((result) => {
      // A read is for the photo the server saw on the slide, which an edit made since may have changed.
      if (!photoId || !result.ok || result.photoId !== photoId) return
      remember([result.original, ...(result.noCaptions ? [result.noCaptions] : [])])
      setVersions((all) => ({ ...all, [versionsKey(slideId, photoId)]: { original: result.original, noCaptions: result.noCaptions } }))
      // An edit started here on this photo is at least as new as the read, and a read for a photo the slide left is stale.
      setEdits((all) => (photoOf(slideId) !== photoId || all[slideId]?.sourcePhotoId === photoId ? all : { ...all, [slideId]: result.edit }))
    }, () => {})
  }
  const readCurrent = useEffectEvent(() => readVersions(slide.id))
  const shownPhotoId = slidePhoto(slide)?.source.photoId
  useEffect(() => {
    void readCurrent()
  }, [slide.id, shownPhotoId])

  const working = Object.values(edits).filter((e) => e?.status === 'working') as PhotoEditView[]
  const poll = useEffectEvent(async () => {
    for (const { id } of working) {
      const result = await fetchPhotoEdit({ data: { editId: id } }).catch(() => null)
      if (!result?.ok || result.edit.status === 'working') continue
      const edit = result.edit
      if (edit.status === 'ready' && edit.applied && edit.resultPhotoId) {
        // An edit shows the moment its source does.
        remember([{ photoId: edit.resultPhotoId, timeMs: moments.get(edit.sourcePhotoId) ?? null }])
        const [fresh] = await Promise.all([fetchCarousel({ data: { carouselId } }).catch(() => null), preloadPhoto(photoUrl(conversionId, edit.resultPhotoId))])
        if (fresh?.ok && fresh.doc) sync.resync({ doc: fresh.doc, revision: fresh.carousel.revision })
        const index = sync.getState().doc.slides.findIndex((s) => s.id === edit.slideId)
        setToast({ slideId: edit.slideId, sourcePhotoId: edit.sourcePhotoId, resultPhotoId: edit.resultPhotoId, index })
      } else if (edit.status === 'ready') {
        // An edit that finishes without being applied (the slide moved on) still adds a No captions version, so read again.
        void readVersions(edit.slideId)
      }
      // Replaced only if it is still the slide's newest edit.
      setEdits((all) => (all[edit.slideId]?.id === edit.id ? { ...all, [edit.slideId]: edit } : all))
    }
  })
  const workingIds = working.map((e) => e.id).join()
  useEffect(() => {
    if (!workingIds) return
    let polling = false
    const timer = setInterval(async () => {
      if (polling) return
      polling = true
      await poll()
      polling = false
    }, 1000)
    return () => clearInterval(timer)
  }, [workingIds])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 8000)
    return () => clearTimeout(timer)
  }, [toast])

  /** Starts Remove captions on each slide. The server works on its saved document, so queued edits go first. */
  async function remove(slideIds: string[]) {
    setProblem(false)
    await sync.whenSaved()
    const results = await Promise.all(slideIds.map((slideId) => removeSlideCaptions({ data: { carouselId, slideId } }).catch(() => null)))
    const ok = results.flatMap((r) => (r?.ok ? [r.edit] : []))
    if (ok.length < slideIds.length) setProblem(true)
    setEdits((all) => ({ ...all, ...Object.fromEntries(ok.map((e) => [e.slideId, e])) }))
  }

  async function cancel(edit: PhotoEditView) {
    const result = await stopPhotoEdit({ data: { editId: edit.id } }).catch(() => null)
    // already_finished: the next poll shows how it ended.
    if (result?.ok) setEdits((all) => ({ ...all, [edit.slideId]: result.edit }))
  }

  const photo = slidePhoto(slide)
  const key = versionsKey(slide.id, photo?.source.photoId ?? '')
  // A slide with no photo has nothing to remove captions from.
  const loaded = (photo && versions[key]) ?? null
  const edit = edits[slide.id] ?? null
  // Dropped by itself once the slide's photo or the current slide changes, since it was keyed to the old one.
  const compared = comparing?.key === key && comparing.photoId !== photo?.source.photoId ? comparing.photoId : null
  return {
    versions: loaded,
    edit,
    working: new Set(working.map((e) => e.slideId)),
    problem,
    toast,
    dismissToast: () => setToast(null),
    compared,
    comparedLabel: compared && loaded ? versionLabel(loaded, compared) : null,
    /** Shows another version on the slide without saving it; null goes back to the photo the slide uses. */
    compare: (photoId: string | null) => setComparing(photoId ? { key, photoId } : null),
    /** The slide as it shows while the creator compares a version. */
    /** The source of the version being compared, to save it with layer.setSource. */
    comparedSource: compared && loaded ? versionSource(loaded, compared) : null,
    shown: compared && loaded && photo ? { ...slide, layers: slide.layers.map((l) => (l.id === photo.id ? { ...photo, source: versionSource(loaded, compared) } : l)) } : slide,
    /** What a photo of this slide is as a source, for putting back the photo an edit started from. */
    sourceOf: (slideId: string, photoId: string): ImageSource => {
      const known = versions[versionsKey(slideId, photoId)]
      return known && known.original.photoId !== photoId ? { kind: 'edit', photoId } : { kind: 'frame', photoId, timeMs: moments.get(photoId) ?? known?.original.timeMs ?? 0 }
    },
    remove,
    cancel,
  }
}

export type PhotoEdits = ReturnType<typeof usePhotoEdits>

/** The original is a frame of the video; the No captions version is an edit of it. */
const versionSource = (versions: Versions, photoId: string): ImageSource =>
  photoId === versions.original.photoId ? { kind: 'frame', photoId, timeMs: versions.original.timeMs ?? 0 } : { kind: 'edit', photoId }

const versionLabel = (versions: Versions, photoId: string) => (photoId === versions.noCaptions?.photoId ? 'No captions' : 'Original')

type CaptionToolsProps = { edits: PhotoEdits; slide: Slide; slides: Slide[]; aspect: Aspect; dispatch: (op: Op) => void }

/** The slide panel's Remove captions card, in whichever state the slide's newest edit is. */
export function CaptionTools({ edits, slide, slides, aspect, dispatch }: CaptionToolsProps) {
  const { conversionId } = useSource()
  const [bulk, setBulk] = useState<string | null>(null)
  const { versions, edit } = edits
  const photo = slidePhoto(slide)
  if (!versions || !photo) return null
  const card = `p-4 ${CARD}`
  const startError = edits.problem && <p className="mt-2 text-sm text-red-800">{siteConfig.name} couldn't start that. Try again.</p>

  if (edit?.status === 'working') {
    return (
      <section aria-label="Remove captions" className={card}>
        <p role="status" className="font-semibold">
          Removing captions…
        </p>
        <p className="mt-1 text-sm text-zinc-600">About 20 seconds. Keep editing, or leave: {siteConfig.name} swaps in the clean photo when it's done.</p>
        <button type="button" onClick={() => void edits.cancel(edit)} className={`mt-3 ${buttonClass('secondary', 'sm')}`}>
          Cancel
        </button>
      </section>
    )
  }

  if (edit?.status === 'failed' && !versions.noCaptions) {
    return (
      <section aria-label="Remove captions" className={card}>
        <p role="alert" className="rounded-2xl bg-red-50 px-3 py-2 text-sm text-red-800">
          Couldn't remove the captions. The image model didn't finish. Your original photo is unchanged.
        </p>
        <button type="button" onClick={() => void edits.remove([slide.id])} className={`mt-3 ${buttonClass('secondary', 'sm')}`}>
          Try again
        </button>
        {startError}
      </section>
    )
  }

  if (versions.noCaptions) {
    const others = slides.filter((s) => s.id !== slide.id && slidePhoto(s)).map((s) => s.id)
    const more = `${others.length} ${others.length === 1 ? 'slide' : 'slides'}`
    const choices: [string, PhotoRef][] = [
      ['Original', versions.original],
      ['No captions', versions.noCaptions],
    ]
    const looking = edits.compared ?? photo.source.photoId
    return (
      <section aria-label="Remove captions" className={card}>
        <div role="radiogroup" aria-label="Versions">
          <p className="text-sm font-medium text-zinc-700">Versions</p>
          <p className="mt-0.5 text-xs text-zinc-500">Pick one to compare it on the slide.</p>
          <div className="mt-2 grid grid-cols-2 gap-3">
            {choices.map(([label, version]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={looking === version.photoId}
                onClick={() => edits.compare(version.photoId === photo.source.photoId ? null : version.photoId)}
                className="group text-left text-sm font-medium text-zinc-700"
              >
                <span
                  className="block w-full overflow-hidden rounded-2xl bg-zinc-900 ring-offset-2 group-aria-checked:ring-2 group-aria-checked:ring-brand-500 group-focus-visible:ring-2 group-focus-visible:ring-brand-500"
                  style={{ aspectRatio: ASPECT_RATIO[aspect] }}
                >
                  <img src={photoUrl(conversionId, version.photoId)} alt="" className="size-full object-cover" draggable={false} />
                </span>
                <span className="mt-1.5 block">{label}</span>
                {version.photoId === photo.source.photoId && <span className="block text-xs font-normal text-zinc-500">On the slide</span>}
              </button>
            ))}
          </div>
        </div>
        {edits.compared && (
          <div className="mt-3 rounded-2xl bg-brand-50 p-3">
            <p className="text-sm text-zinc-700">
              Comparing <span className="font-medium">{edits.comparedLabel}</span>. Nothing changes until you use it.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  dispatch({ op: 'layer.setSource', slideId: slide.id, layerId: photo.id, source: edits.comparedSource! })
                  edits.compare(null)
                }}
                className={buttonClass('primary', 'sm')}
              >
                Use this version
              </button>
              <button type="button" onClick={() => edits.compare(null)} className={buttonClass('secondary', 'sm')}>
                Back to current
              </button>
            </div>
          </div>
        )}
        {others.length > 0 &&
          (bulk ? (
            <p role="status" className="mt-3 text-sm text-zinc-600">
              {bulk}
            </p>
          ) : (
            <button
              type="button"
              onClick={() => {
                setBulk(`Removing captions from the other ${more}…`)
                void edits.remove(others)
              }}
              className="mt-3 text-sm font-medium text-brand-700 hover:underline"
            >
              Remove captions from the other {more}
            </button>
          ))}
        {startError}
      </section>
    )
  }

  return (
    <section aria-label="Remove captions" className={card}>
      <h3 className="font-semibold">Captions in the photo?</h3>
      <p className="mt-1 text-sm text-zinc-600">If your video had subtitles, {siteConfig.name} can erase them from this photo and change nothing else.</p>
      <button type="button" onClick={() => void edits.remove([slide.id])} className={`mt-3 ${buttonClass('secondary', 'sm')}`}>
        Remove captions
      </button>
      {startError}
    </section>
  )
}

/** Drawn over a slide on the canvas: a shimmer while its captions come off. */
export function SlideOverlay({ edits, slide }: { edits: PhotoEdits; slide: Slide }) {
  if (edits.working.has(slide.id)) {
    return (
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl bg-white/15">
        <div className="absolute inset-0 bg-[linear-gradient(110deg,transparent_30%,rgb(255_255_255/0.45)_50%,transparent_70%)] bg-[length:250%_100%] motion-safe:animate-shimmer" />
        <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-zinc-900/80 px-3 py-1 text-xs font-medium whitespace-nowrap text-white">Removing captions…</span>
      </div>
    )
  }
  return null
}

/** "Captions removed from slide 4 · Undo". Undo puts the photo the edit started from back, as one layer.setSource. */
export function CaptionToast({ edits, slides, dispatch }: { edits: PhotoEdits; slides: Slide[]; dispatch: (op: Op) => void }) {
  const { toast } = edits
  if (!toast) return null
  const slide = slides.find((s) => s.id === toast.slideId)
  const undo = () => {
    const photo = slide && slidePhoto(slide)
    if (slide && photo?.source.photoId === toast.resultPhotoId) dispatch({ op: 'layer.setSource', slideId: slide.id, layerId: photo.id, source: edits.sourceOf(slide.id, toast.sourcePhotoId) })
    edits.dismissToast()
  }
  return (
    <p role="status" className="absolute inset-x-4 bottom-20 z-10 mx-auto flex w-fit items-center gap-3 rounded-full bg-zinc-900 py-1.5 pr-1.5 pl-4 text-sm text-white shadow-soft">
      Captions removed from slide {toast.index + 1}
      <button type="button" onClick={undo} className="h-9 rounded-full px-3 font-semibold text-brand-100 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-brand-500">
        Undo
      </button>
    </p>
  )
}
