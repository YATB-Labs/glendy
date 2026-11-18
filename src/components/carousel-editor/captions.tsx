// Remove captions (docs/design/carousel-editor.md, "The Photo panel: Remove captions"). The edit runs on the server;
// the editor tracks the newest edit per slide, polls the working ones, and when one is applied reads the carousel
// again so the clean photo shows without a reload.
import { useEffect, useEffectEvent, useState } from 'react'
import { photoUrl, preloadPhoto } from '#/components/carousel-slide'
import { CARD, buttonClass } from '#/components/ui'
import { ASPECT_RATIO, type Aspect, type Op, type Slide } from '#/lib/carousel-doc'
import type { CarouselSync } from '#/lib/carousel-sync'
import type { PhotoEditView } from '#/server/carousel/photo-edits'
import { fetchCarousel, fetchPhotoEdit, fetchPhotoVersions, removeSlideCaptions, stopPhotoEdit } from '#/server/carousel/functions'
import { useSource } from './shared'
import { siteConfig } from '#/lib/site'

type PhotoRef = { photoId: string; timeMs: number | null }
/** What the server knows about one slide's photo: the frame it came from and its No captions version. */
type Versions = { original: PhotoRef; noCaptions: PhotoRef | null }
type Toast = { slideId: string; sourcePhotoId: string; resultPhotoId: string; index: number }

const versionsKey = (slideId: string, photoId: string) => `${slideId}:${photoId}`

export function usePhotoEdits({ carouselId, slide, sync }: { carouselId: string; slide: Slide; sync: CarouselSync }) {
  const { conversionId } = useSource()
  // The newest edit asked for on each slide, null when there is none for its current photo.
  const [edits, setEdits] = useState<Record<string, PhotoEditView | null>>({})
  // By versionsKey, so a read that lands after the creator moved on files itself under the photo it was for.
  const [versions, setVersions] = useState<Record<string, Versions>>({})
  const [toast, setToast] = useState<Toast | null>(null)
  const [holding, setHolding] = useState(false)
  const [problem, setProblem] = useState(false)

  const photoOf = (slideId: string) => sync.getState().doc.slides.find((s) => s.id === slideId)?.photo.photoId
  function readVersions(slideId: string) {
    const photoId = photoOf(slideId)
    return fetchPhotoVersions({ data: { carouselId, slideId } }).then((result) => {
      if (!photoId || !result.ok) return
      setVersions((all) => ({ ...all, [versionsKey(slideId, photoId)]: { original: result.original, noCaptions: result.noCaptions } }))
      // An edit started here on this photo is at least as new as the read, and a read for a photo the slide left is stale.
      setEdits((all) => (photoOf(slideId) !== photoId || all[slideId]?.sourcePhotoId === photoId ? all : { ...all, [slideId]: result.edit }))
    }, () => {})
  }
  const readCurrent = useEffectEvent(() => readVersions(slide.id))
  useEffect(() => {
    void readCurrent()
  }, [slide.id, slide.photo.photoId])

  const working = Object.values(edits).filter((e) => e?.status === 'working') as PhotoEditView[]
  const poll = useEffectEvent(async () => {
    for (const { id } of working) {
      const result = await fetchPhotoEdit({ data: { editId: id } }).catch(() => null)
      if (!result?.ok || result.edit.status === 'working') continue
      const edit = result.edit
      if (edit.status === 'ready' && edit.applied && edit.resultPhotoId) {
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

  const loaded = versions[versionsKey(slide.id, slide.photo.photoId)] ?? null
  const edit = edits[slide.id] ?? null
  return {
    versions: loaded,
    edit,
    working: new Set(working.map((e) => e.slideId)),
    problem,
    toast,
    dismissToast: () => setToast(null),
    holding,
    setHolding,
    /** The slide as it shows while the creator holds to see the original. */
    shown: holding && loaded?.noCaptions?.photoId === slide.photo.photoId ? { ...slide, photo: { ...slide.photo, photoId: loaded.original.photoId } } : slide,
    remove,
    cancel,
  }
}

export type PhotoEdits = ReturnType<typeof usePhotoEdits>

type CaptionToolsProps = { edits: PhotoEdits; slide: Slide; slides: Slide[]; aspect: Aspect; dispatch: (op: Op) => void }

/** The Photo panel's Remove captions card, in whichever state the slide's newest edit is. */
export function CaptionTools({ edits, slide, slides, aspect, dispatch }: CaptionToolsProps) {
  const { conversionId } = useSource()
  const [bulk, setBulk] = useState<string | null>(null)
  const { versions, edit } = edits
  if (!versions) return null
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
    const others = slides.filter((s) => s.id !== slide.id).map((s) => s.id)
    const more = `${others.length} ${others.length === 1 ? 'slide' : 'slides'}`
    const choices: [string, PhotoRef][] = [
      ['Original', versions.original],
      ['No captions', versions.noCaptions],
    ]
    return (
      <section aria-label="Remove captions" className={card}>
        <div role="radiogroup" aria-label="Show on the slide">
          <p className="text-sm font-medium text-zinc-700">Show on the slide</p>
          <div className="mt-2 grid grid-cols-2 gap-3">
            {choices.map(([label, photo]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={slide.photo.photoId === photo.photoId}
                onClick={() => slide.photo.photoId !== photo.photoId && dispatch({ op: 'slide.setPhoto', slideId: slide.id, photoId: photo.photoId, timeMs: slide.photo.timeMs })}
                className="group text-left text-sm font-medium text-zinc-700"
              >
                <span
                  className="block w-full overflow-hidden rounded-2xl bg-zinc-900 ring-offset-2 group-aria-checked:ring-2 group-aria-checked:ring-brand-500 group-focus-visible:ring-2 group-focus-visible:ring-brand-500"
                  style={{ aspectRatio: ASPECT_RATIO[aspect] }}
                >
                  <img src={photoUrl(conversionId, photo.photoId)} alt="" className="size-full object-cover" draggable={false} />
                </span>
                <span className="mt-1.5 block">{label}</span>
              </button>
            ))}
          </div>
        </div>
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

/** Drawn over a slide on the canvas: a shimmer while its captions come off, and Hold to see original once they have. */
export function SlideOverlay({ edits, slide, current }: { edits: PhotoEdits; slide: Slide; current: boolean }) {
  const hold = (on: boolean) => edits.setHolding(on)
  if (edits.working.has(slide.id)) {
    return (
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl bg-white/15">
        <div className="absolute inset-0 bg-[linear-gradient(110deg,transparent_30%,rgb(255_255_255/0.45)_50%,transparent_70%)] bg-[length:250%_100%] motion-safe:animate-shimmer" />
        <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-zinc-900/80 px-3 py-1 text-xs font-medium whitespace-nowrap text-white">Removing captions…</span>
      </div>
    )
  }
  if (!current || !edits.versions?.noCaptions || edits.versions.noCaptions.photoId !== slide.photo.photoId) return null
  return (
    <button
      type="button"
      aria-pressed={edits.holding}
      onPointerDown={(e) => {
        // Holding is not a click on the slide: it neither selects the photo nor pans the canvas.
        e.stopPropagation()
        hold(true)
      }}
      onPointerUp={() => hold(false)}
      onPointerLeave={() => hold(false)}
      onPointerCancel={() => hold(false)}
      onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), hold(true))}
      onKeyUp={() => hold(false)}
      onBlur={() => hold(false)}
      className="absolute top-3 left-1/2 z-10 h-11 -translate-x-1/2 touch-none rounded-full bg-zinc-900/80 px-4 text-xs font-medium whitespace-nowrap text-white select-none hover:bg-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 lg:h-8"
    >
      Hold to see original
    </button>
  )
}

/** "Captions removed from slide 4 · Undo". Undo puts the photo the edit started from back, as one slide.setPhoto. */
export function CaptionToast({ edits, slides, dispatch }: { edits: PhotoEdits; slides: Slide[]; dispatch: (op: Op) => void }) {
  const { toast } = edits
  if (!toast) return null
  const slide = slides.find((s) => s.id === toast.slideId)
  const undo = () => {
    if (slide?.photo.photoId === toast.resultPhotoId) dispatch({ op: 'slide.setPhoto', slideId: slide.id, photoId: toast.sourcePhotoId, timeMs: slide.photo.timeMs })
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
