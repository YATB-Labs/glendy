// The Carousels panel on the editor's rail (docs/design/frame-reuse.md): the brand's other carousels, and inside one
// its slides to copy onto this board. Clicks pick slides in order and Import copies them; a drag drops one where it
// lands. The board stays in view throughout.
import { useEffect, useMemo, useState } from 'react'
import { ago } from '#/components/carousel'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { Button, CHECKBOX, FormError, INPUT } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { CarouselDoc, Slide } from '#/lib/carousel-doc'
import type { CarouselListItem } from '#/server/carousel/carousels'
import { fetchCarousel, fetchCarousels } from '#/server/carousel/functions'
import { useSize } from './shared'

/** The type a dragged slide carries: `{ sourceCarouselId, frameId }` as JSON. */
export const FRAME_DRAG = 'application/x-glendy-frame'

// shortcut: the brand's 100 newest carousels, no paging; add "Show more" when a brand outgrows it.
const CHOICES = 100
const PREVIEWS = 3

type CarouselsPanelProps = {
  carouselId: string
  brandId: string
  /** Copies the frames; resolves to null once they land, else copy saying why not. A retry sends the same batchId, so it lands once. */
  onImport: (input: { batchId: string; sourceCarouselId: string; frameIds: string[]; addToCarousel: boolean }) => Promise<string | null>
}

type List = { at: 'loading' } | { at: 'failed' } | { at: 'ready'; carousels: CarouselListItem[] }

export function CarouselsPanel({ carouselId, brandId, onImport }: CarouselsPanelProps) {
  const i18n = useI18n()
  const { t } = i18n
  const [list, setList] = useState<List>({ at: 'loading' })
  const [open, setOpen] = useState<CarouselListItem | null>(null)
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let ignore = false
    fetchCarousels({ data: { brandId, limit: CHOICES, previews: PREVIEWS } })
      .then((r) => !ignore && setList(r.ok ? { at: 'ready', carousels: r.carousels.filter((c) => c.id !== carouselId && c.status === 'draft' && c.cover) } : { at: 'failed' }))
      .catch(() => !ignore && setList({ at: 'failed' }))
    return () => {
      ignore = true
    }
  }, [brandId, carouselId, attempt])

  if (open) return <SourceCarousel key={open.id} source={open} onBack={() => setOpen(null)} onImport={onImport} />

  const words = query.trim().toLowerCase()
  const shown = list.at === 'ready' ? list.carousels.filter((c) => !words || (c.title || t('editorPanels.untitledCarousel')).toLowerCase().includes(words)) : []
  return (
    <div>
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('editorPanels.carouselsSearch')} aria-label={t('editorPanels.carouselsSearch')} className={`text-sm ${INPUT}`} />
      {list.at === 'loading' && <p className="py-8 text-center text-sm text-zinc-500">{t('common.loading')}</p>}
      {list.at === 'failed' && (
        <div className="mt-3 flex items-center gap-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          <span className="flex-1">{t('editorPanels.carouselsLoadFailed')}</span>
          <button type="button" onClick={() => (setList({ at: 'loading' }), setAttempt((n) => n + 1))} className="font-semibold underline">
            {t('common.retry')}
          </button>
        </div>
      )}
      {list.at === 'ready' && shown.length === 0 && (
        <p className="py-8 text-center text-sm text-zinc-600">{words ? t('editorPanels.nothingMatches', { query: query.trim() }) : t('editorPanels.carouselsEmpty')}</p>
      )}
      <ul aria-label={t('editorPanels.carouselsList')} className="mt-3 flex flex-col gap-1">
        {shown.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => setOpen(c)}
              className="w-full cursor-pointer rounded-2xl border border-zinc-200 p-2 text-start transition-colors hover:border-brand-500 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              <span className="flex gap-1.5" aria-hidden>
                {(c.previews ?? []).map((s) => (
                  <span key={s.id} className="overflow-hidden rounded-lg ring-1 ring-zinc-200">
                    <CarouselSlide slide={s} aspect={c.cover!.aspect} width={56} photoSrc={(id) => photoUrl(c.conversionId, id)} />
                  </span>
                ))}
              </span>
              <span className="mt-2 block truncate text-sm font-semibold text-zinc-900">{c.title || t('editorPanels.untitledCarousel')}</span>
              <span className="block text-xs text-zinc-600">
                {t('editorPanels.carouselsMeta', { count: c.slideCount ?? 0, when: ago(i18n, new Date(c.updatedAt)) })}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

type Source = { at: 'loading' } | { at: 'failed' } | { at: 'ready'; doc: CarouselDoc }

/** One carousel's slides, then its other board frames, to pick in order and import. */
function SourceCarousel({ source, onBack, onImport }: { source: CarouselListItem; onBack: () => void; onImport: CarouselsPanelProps['onImport'] }) {
  const { t } = useI18n()
  const [state, setState] = useState<Source>({ at: 'loading' })
  const [picked, setPicked] = useState<string[]>([])
  const [toCarousel, setToCarousel] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One id per pick: retrying the same slides after a dropped answer imports them once.
  const batchId = useMemo(() => (picked.length ? crypto.randomUUID() : ''), [picked])

  useEffect(() => {
    let ignore = false
    fetchCarousel({ data: { carouselId: source.id } })
      .then((r) => !ignore && setState(r.ok && r.doc ? { at: 'ready', doc: r.doc } : { at: 'failed' }))
      .catch(() => !ignore && setState({ at: 'failed' }))
    return () => {
      ignore = true
    }
  }, [source.id])

  const toggle = (id: string) => setPicked((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]))
  async function submit() {
    if (busy || picked.length === 0) return
    setBusy(true)
    setError(null)
    const failed = await onImport({ batchId, sourceCarouselId: source.id, frameIds: picked, addToCarousel: toCarousel })
    setBusy(false)
    if (failed) setError(failed)
    else setPicked([])
  }

  const doc = state.at === 'ready' ? state.doc : null
  // Three across, less the grid's two 8px gaps.
  const [box, size] = useSize<HTMLDivElement>()
  const thumb = Math.floor(((size.width || 288) - 16) / 3)
  const frames = doc?.board?.pool ?? []
  const grid = (slides: Slide[], kind: 'slide' | 'frame') => (
    <ul aria-label={t(kind === 'slide' ? 'editorPanels.carouselsSlides' : 'editorPanels.carouselsBoardFrames')} className="grid grid-cols-3 gap-2">
      {slides.map((s, i) => {
        const order = picked.indexOf(s.id)
        return (
          <li key={s.id} className="relative">
            <button
              type="button"
              aria-pressed={order >= 0}
              aria-label={
                order >= 0
                  ? t(kind === 'slide' ? 'editorPanels.carouselsSlidePicked' : 'editorPanels.carouselsFramePicked', { number: i + 1, order: order + 1 })
                  : t(kind === 'slide' ? 'editorPanels.slideNumber' : 'editorPanels.carouselsFrame', { number: i + 1 })
              }
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(FRAME_DRAG, JSON.stringify({ sourceCarouselId: source.id, frameId: s.id }))
                e.dataTransfer.effectAllowed = 'copy'
              }}
              onClick={() => toggle(s.id)}
              className={`block w-full cursor-pointer overflow-hidden rounded-xl ring-offset-2 transition-shadow focus-visible:outline-2 focus-visible:outline-brand-500 ${order >= 0 ? 'ring-2 ring-brand-500' : 'ring-1 ring-zinc-200 hover:ring-2 hover:ring-zinc-300'}`}
            >
              <CarouselSlide slide={s} aspect={doc!.aspect} width={thumb} photoSrc={(id) => photoUrl(source.conversionId, id)} />
            </button>
            {order >= 0 && (
              <span aria-hidden className="pointer-events-none absolute top-1.5 end-1.5 flex size-6 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white shadow-soft">
                {order + 1}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )

  return (
    <div ref={box} className="flex min-h-full flex-col">
      <button type="button" onClick={onBack} className="-ms-2 inline-flex h-9 w-fit items-center gap-1 rounded-full pe-3 ps-1 text-sm font-medium text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500">
        <svg aria-hidden viewBox="0 0 24 24" className="size-5 rtl:-scale-x-100 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
          <path d="m15 6-6 6 6 6" />
        </svg>
        {t('editorPanels.carouselsAll')}
      </button>
      <h3 className="mt-1 mb-3 truncate text-sm font-semibold text-zinc-900">{source.title || t('editorPanels.untitledCarousel')}</h3>
      {state.at === 'loading' && <p className="py-8 text-center text-sm text-zinc-500">{t('common.loading')}</p>}
      {state.at === 'failed' && <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">{t('editorPanels.carouselsOpenFailed')}</p>}
      {doc && (
        <div className="flex-1">
          {grid(doc.slides, 'slide')}
          {frames.length > 0 && (
            <>
              <h4 className="mt-4 mb-2 text-xs font-semibold text-zinc-600">{t('editorPanels.carouselsOnBoard')}</h4>
              {grid(frames, 'frame')}
            </>
          )}
        </div>
      )}
      {doc && (
        <div className="sticky bottom-0 -mx-4 mt-4 border-t border-zinc-100 bg-white px-4 pt-3 pb-1">
          <label className="mb-3 flex cursor-pointer items-center gap-2 text-sm text-zinc-700">
            <input type="checkbox" checked={toCarousel} onChange={(e) => setToCarousel(e.target.checked)} className={CHECKBOX} />
            {t('editorPanels.carouselsAlsoAdd')}
          </label>
          <FormError message={error} />
          <Button type="button" disabled={picked.length === 0 || busy} onClick={() => void submit()}>
            {busy ? t('editorPanels.carouselsImporting') : picked.length ? t('editorPanels.carouselsImport', { count: picked.length }) : t('editorPanels.carouselsPickToImport')}
          </Button>
        </div>
      )}
    </div>
  )
}
