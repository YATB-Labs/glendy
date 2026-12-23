// Remove captions (docs/design/carousel-editor.md, "Remove captions"). The edit runs on the server; the editor tracks
// the newest edit per photo layer, polls the working ones, and when one is applied reads the carousel again so the
// clean photo shows without a reload.
import { use, useEffect, useEffectEvent, useState } from 'react'
import { photoUrl, preloadPhoto } from '#/components/carousel-slide'
import { CARD, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import type { Op, PhotoLayer, Slide } from '#/lib/carousel-doc'
import type { CarouselSync } from '#/lib/carousel-sync'
import type { PhotoEditView } from '#/server/carousel/photo-edits'
import { fetchCarousel, fetchPhotoEdit, fetchPhotoVersions, removeSlideCaptions, stopPhotoEdit } from '#/server/carousel/functions'
import { Photos, momentOf, useSource } from './shared'

type PhotoRef = { photoId: string; timeMs: number | null }
/** What the server knows about one layer's photo: the frame it came from and its No captions version. */
type Versions = { original: PhotoRef; noCaptions: PhotoRef | null }
/** A photo layer, by the slide it is on. */
type Target = { slideId: string; layerId: string }
type Toast = Target & { sourcePhotoId: string; resultPhotoId: string; index: number }

const versionsKey = (layerId: string, photoId: string) => `${layerId}:${photoId}`

export function usePhotoEdits({ carouselId, slide, layer, sync }: { carouselId: string; slide: Slide; layer: PhotoLayer | null; sync: CarouselSync }) {
  const { conversionId } = useSource()
  // The newest edit asked for on each photo layer, null when there is none for its current photo.
  const [edits, setEdits] = useState<Record<string, PhotoEditView | null>>({})
  // By versionsKey, so a read that lands after the creator moved on files itself under the photo it was for.
  const [versions, setVersions] = useState<Record<string, Versions>>({})
  const [toast, setToast] = useState<Toast | null>(null)
  // A version the creator is looking at in the layer without having switched to it, for the photo it was picked on.
  const [comparing, setComparing] = useState<{ key: string; photoId: string } | null>(null)
  const [problem, setProblem] = useState(false)

  const photoOf = ({ slideId, layerId }: Target) => {
    const l = sync.getState().doc.slides.find((s) => s.id === slideId)?.layers.find((x) => x.id === layerId)
    return l?.type === 'photo' ? l.photoId : undefined
  }
  // The server reads its saved document, so queued edits go first, and the answer is filed under the photo it was for.
  async function readVersions(target: Target) {
    await sync.whenSaved()
    return fetchPhotoVersions({ data: { carouselId, ...target } }).then((result) => {
      if (!result.ok) return
      const { photoId } = result
      setVersions((all) => ({ ...all, [versionsKey(target.layerId, photoId)]: { original: result.original, noCaptions: result.noCaptions } }))
      // An edit started here on this photo is at least as new as the read, and a read for a photo the layer left is stale.
      // A working edit stays for the poll to settle: a live resync can put its result in the layer first, and the poll
      // raises the toast with Undo.
      setEdits((all) => {
        const mine = all[target.layerId]
        return photoOf(target) !== photoId || mine?.sourcePhotoId === photoId || mine?.status === 'working' ? all : { ...all, [target.layerId]: result.edit }
      })
    }, () => {})
  }
  const readCurrent = useEffectEvent(() => layer && readVersions({ slideId: slide.id, layerId: layer.id }))
  useEffect(() => {
    void readCurrent()
  }, [layer?.id, layer?.photoId])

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
        setToast({ slideId: edit.slideId, layerId: edit.layerId, sourcePhotoId: edit.sourcePhotoId, resultPhotoId: edit.resultPhotoId, index })
      } else if (edit.status === 'ready') {
        // An edit that finishes without being applied (the layer moved on) still adds a No captions version, so read again.
        void readVersions(edit)
      }
      // Replaced only if it is still the layer's newest edit.
      setEdits((all) => (all[edit.layerId]?.id === edit.id ? { ...all, [edit.layerId]: edit } : all))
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

  /** Starts Remove captions on each photo layer. The server works on its saved document, so queued edits go first. */
  async function remove(targets: Target[]) {
    setProblem(false)
    await sync.whenSaved()
    const results = await Promise.all(targets.map((t) => removeSlideCaptions({ data: { carouselId, ...t } }).catch(() => null)))
    const ok = results.flatMap((r) => (r?.ok ? [r.edit] : []))
    if (ok.length < targets.length) setProblem(true)
    setEdits((all) => ({ ...all, ...Object.fromEntries(ok.map((e) => [e.layerId, e])) }))
  }

  async function cancel(edit: PhotoEditView) {
    const result = await stopPhotoEdit({ data: { editId: edit.id } }).catch(() => null)
    // already_finished: the next poll shows how it ended.
    if (result?.ok) setEdits((all) => ({ ...all, [edit.layerId]: result.edit }))
  }

  const key = versionsKey(layer?.id ?? '', layer?.photoId ?? '')
  const loaded = (layer && versions[key]) ?? null
  const edit = (layer && edits[layer.id]) ?? null
  // Dropped by itself once the layer's photo or the selection changes, since it was keyed to the old one.
  const compared = layer && comparing?.key === key && comparing.photoId !== layer.photoId ? comparing.photoId : null
  return {
    versions: loaded,
    edit,
    /** The slides with a photo layer losing its captions. */
    working: new Set(working.map((e) => e.slideId)),
    problem,
    toast,
    dismissToast: () => setToast(null),
    compared,
    comparedLabel: compared && loaded ? versionLabel(loaded, compared) : null,
    /** Shows another version in the layer without saving it; null goes back to the photo the layer uses. */
    compare: (photoId: string | null) => setComparing(photoId ? { key, photoId } : null),
    /** The slide as it shows while the creator compares a version. */
    shown: compared && layer ? { ...slide, layers: slide.layers.map((l) => (l.id === layer.id ? { ...layer, photoId: compared } : l)) } : slide,
    remove,
    cancel,
  }
}

export type PhotoEdits = ReturnType<typeof usePhotoEdits>

const versionLabel = (versions: Versions, photoId: string): PlainKey => (photoId === versions.noCaptions?.photoId ? 'editorPanels.captionsNone' : 'editorPanels.captionsOriginal')

type CaptionToolsProps = { edits: PhotoEdits; slide: Slide; layer: PhotoLayer; slides: Slide[]; dispatch: (op: Op) => void }

/** A photo layer's Remove captions card, for a photo from the video, in whichever state its newest edit is. */
export function CaptionTools({ edits, slide, layer: photo, slides, dispatch }: CaptionToolsProps) {
  const { t, rich } = useI18n()
  const { conversionId } = useSource()
  const photos = use(Photos)
  const [bulk, setBulk] = useState<number | null>(null)
  const { versions, edit } = edits
  if (!versions || momentOf(photo, photos) === null) return null
  const target = { slideId: slide.id, layerId: photo.id }
  const card = `p-4 ${CARD}`
  const startError = edits.problem && <p className="mt-2 text-sm text-red-800">{t('editorPanels.captionsStartFailed')}</p>

  if (edit?.status === 'working') {
    return (
      <section aria-label={t('editorPanels.captionsRemove')} className={card}>
        <p role="status" className="font-semibold">
          {t('editorPanels.captionsRemoving')}
        </p>
        <p className="mt-1 text-sm text-zinc-600">{t('editorPanels.captionsWait')}</p>
        <button type="button" onClick={() => void edits.cancel(edit)} className={`mt-3 ${buttonClass('secondary', 'sm')}`}>
          {t('common.cancel')}
        </button>
      </section>
    )
  }

  if (edit?.status === 'failed' && !versions.noCaptions) {
    return (
      <section aria-label={t('editorPanels.captionsRemove')} className={card}>
        <p role="alert" className="rounded-2xl bg-red-50 px-3 py-2 text-sm text-red-800">
          {t('editorPanels.captionsFailed')}
        </p>
        <button type="button" onClick={() => void edits.remove([target])} className={`mt-3 ${buttonClass('secondary', 'sm')}`}>
          {t('common.retry')}
        </button>
        {startError}
      </section>
    )
  }

  if (versions.noCaptions) {
    // The carousel's other photos from the video.
    const others = slides.flatMap((s) => s.layers.flatMap((l) => (l.type === 'photo' && l.id !== photo.id && momentOf(l, photos) !== null ? [{ slideId: s.id, layerId: l.id }] : [])))
    const choices: [PlainKey, PhotoRef][] = [
      ['editorPanels.captionsOriginal', versions.original],
      ['editorPanels.captionsNone', versions.noCaptions],
    ]
    const looking = edits.compared ?? photo.photoId
    return (
      <section aria-label={t('editorPanels.captionsRemove')} className={card}>
        <div role="radiogroup" aria-label={t('editorPanels.captionsVersions')}>
          <p className="text-sm font-medium text-zinc-700">{t('editorPanels.captionsVersions')}</p>
          <p className="mt-0.5 text-xs text-zinc-500">{t('editorPanels.captionsCompareHint')}</p>
          <div className="mt-2 grid grid-cols-2 gap-3">
            {choices.map(([label, version]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={looking === version.photoId}
                onClick={() => edits.compare(version.photoId === photo.photoId ? null : version.photoId)}
                className="group text-start text-sm font-medium text-zinc-700"
              >
                <span
                  className="block w-full overflow-hidden rounded-2xl bg-zinc-900 ring-offset-2 group-aria-checked:ring-2 group-aria-checked:ring-brand-500 group-focus-visible:ring-2 group-focus-visible:ring-brand-500"
                  style={{ aspectRatio: photo.w / photo.h }}
                >
                  <img src={photoUrl(conversionId, version.photoId)} alt="" className="size-full object-cover" draggable={false} />
                </span>
                <span className="mt-1.5 block">{t(label)}</span>
                {version.photoId === photo.photoId && <span className="block text-xs font-normal text-zinc-500">{t('editorPanels.captionsOnSlide')}</span>}
              </button>
            ))}
          </div>
        </div>
        {edits.compared && (
          <div className="mt-3 rounded-2xl bg-brand-50 p-3">
            <p className="text-sm text-zinc-700">
              {rich('editorPanels.captionsComparing', { version: t(edits.comparedLabel!), strong: (words) => <span className="font-medium">{words}</span> })}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  dispatch({ op: 'layer.update', slideId: slide.id, layerId: photo.id, patch: { photoId: edits.compared! } })
                  edits.compare(null)
                }}
                className={buttonClass('primary', 'sm')}
              >
                {t('editorPanels.useVersion')}
              </button>
              <button type="button" onClick={() => edits.compare(null)} className={buttonClass('secondary', 'sm')}>
                {t('editorPanels.captionsBack')}
              </button>
            </div>
          </div>
        )}
        {others.length > 0 &&
          (bulk !== null ? (
            <p role="status" className="mt-3 text-sm text-zinc-600">
              {t('editorPanels.captionsRemovingOthers', { count: bulk })}
            </p>
          ) : (
            <button
              type="button"
              onClick={() => {
                setBulk(others.length)
                void edits.remove(others)
              }}
              className="mt-3 text-sm font-medium text-brand-700 hover:underline"
            >
              {t('editorPanels.captionsRemoveOthers', { count: others.length })}
            </button>
          ))}
        {startError}
      </section>
    )
  }

  return (
    <section aria-label={t('editorPanels.captionsRemove')} className={card}>
      <h3 className="font-semibold">{t('editorPanels.captionsQuestion')}</h3>
      <p className="mt-1 text-sm text-zinc-600">{t('editorPanels.captionsExplain')}</p>
      <button type="button" onClick={() => void edits.remove([target])} className={`mt-3 ${buttonClass('secondary', 'sm')}`}>
        {t('editorPanels.captionsRemove')}
      </button>
      {startError}
    </section>
  )
}

/** Drawn over a slide on the canvas: a shimmer while its captions come off. */
export function SlideOverlay({ edits, slide }: { edits: PhotoEdits; slide: Slide }) {
  const { t } = useI18n()
  if (edits.working.has(slide.id)) {
    return (
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl bg-white/15">
        <div className="absolute inset-0 bg-[linear-gradient(110deg,transparent_30%,rgb(255_255_255/0.45)_50%,transparent_70%)] bg-[length:250%_100%] motion-safe:animate-shimmer" />
        <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-zinc-900/80 px-3 py-1 text-xs font-medium whitespace-nowrap text-white">{t('editorPanels.captionsRemoving')}</span>
      </div>
    )
  }
  return null
}

/** "Captions removed from slide 4 · Undo". Undo puts the photo the edit started from back, as one layer.update. */
export function CaptionToast({ edits, slides, dispatch }: { edits: PhotoEdits; slides: Slide[]; dispatch: (op: Op) => void }) {
  const { t } = useI18n()
  const { toast } = edits
  if (!toast) return null
  const layer = slides.find((s) => s.id === toast.slideId)?.layers.find((l) => l.id === toast.layerId)
  const undo = () => {
    if (layer?.type === 'photo' && layer.photoId === toast.resultPhotoId) dispatch({ op: 'layer.update', slideId: toast.slideId, layerId: layer.id, patch: { photoId: toast.sourcePhotoId } })
    edits.dismissToast()
  }
  return (
    <p role="status" className="absolute inset-x-4 bottom-20 z-10 mx-auto flex w-fit items-center gap-3 rounded-full bg-zinc-900 py-1.5 pe-1.5 ps-4 text-sm text-white shadow-soft">
      {t('editorPanels.captionsRemoved', { number: toast.index + 1 })}
      <button type="button" onClick={undo} className="h-9 rounded-full px-3 font-semibold text-brand-100 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-brand-500">
        {t('editorPanels.undo')}
      </button>
    </p>
  )
}
