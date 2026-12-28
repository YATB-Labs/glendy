// The style page's "Made in Glendy": carousels the creator made here and saved into the style, from the editor's Share
// sheet or from the Add a carousel dialog below. Their slides are the carousel's newest ready export, so a style follows each Download.
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { CarouselViewer, type ViewerCarousel } from '#/components/carousel-viewer'
import { CardMenu, MENU_ITEM, SlideStrip, TILE } from '#/components/inspiration-carousels'
import { Dialog } from '#/components/sheet'
import { CARD, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n } from '#/i18n/translate'
import { MAX_CAROUSELS, STYLE_ERROR_KEY, type MadeCarouselState, type StyleError } from '#/lib/styles'
import { fetchCarousels, startExport } from '#/server/carousel/functions'
import type { CarouselListItem } from '#/server/carousel/carousels'
import { fetchStyle, removeMadeFromStyle, saveToStyle } from '#/server/styles/functions'
import type { MadeCarouselView } from '#/server/styles/made-carousel-view'

const PILL: Record<MadeCarouselState, string> = {
  drawing: 'bg-zinc-100 text-zinc-600',
  ready: 'bg-brand-50 text-brand-700',
  failed: 'bg-red-50 text-red-800',
}

const status = (t: I18n['t'], c: MadeCarouselView) =>
  c.state === 'ready' ? t('carousels.slideCount', { count: c.slides.length }) : t(c.state === 'drawing' ? 'styles.madeDrawing' : 'styles.madeDrawFailed')

const load = (styleId: string) =>
  fetchStyle({ data: { styleId } })
    .then((r) => (r.ok ? r.style.madeCarousels : null))
    .catch(() => null)

const editorLink = (c: MadeCarouselView) => `/carousels/${c.conversionId}/${c.carouselId}`

const toViewer = (t: I18n['t'], c: MadeCarouselView): ViewerCarousel => ({
  title: c.title || t('carousels.untitledCarousel'),
  eyebrow: t('styles.madeEyebrow'),
  link: { href: editorLink(c), label: t('styles.madeOpen') },
  slides: c.slides.map((s) => ({ id: String(s.ordinal), src: s.url })),
})

/**
 * `ensureCreated` saves a brand-new style first, so a carousel can be the first thing added. `brandId` is the style's
 * brand; a style not yet saved has none and the dialog lists the first brand's carousels, as the style will belong to.
 */
export function MadeCarousels({
  styleId,
  brandId,
  initial,
  ensureCreated,
}: {
  styleId: string
  brandId: string | undefined
  initial: MadeCarouselView[]
  ensureCreated: () => Promise<boolean>
}) {
  const { t } = useI18n()
  const [carousels, setCarousels] = useState(initial)
  const [picking, setPicking] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  const drawing = carousels.some((c) => c.state === 'drawing')
  const refresh = () => load(styleId).then((latest) => latest && setCarousels(latest))

  // Polls while a carousel's slides draw; each tick reads the style through its operation.
  useEffect(() => {
    if (!drawing) return
    const timer = setInterval(() => void load(styleId).then((latest) => latest && setCarousels(latest)), 2000)
    return () => clearInterval(timer)
  }, [drawing, styleId])

  async function retry(carouselId: string) {
    // A fresh export, not a re-save, which would reset the slides picked for this style.
    await startExport({ data: { carouselId } }).catch(() => null)
    await refresh()
  }

  async function remove(carouselId: string) {
    await removeMadeFromStyle({ data: { styleId, carouselId } }).catch(() => null)
    await refresh()
  }

  const viewed = carousels.find((c) => c.carouselId === viewing && c.slides.length > 0)
  const full = carousels.length >= MAX_CAROUSELS
  return (
    <section aria-labelledby="made-heading" className="mt-10">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-3">
          <h2 id="made-heading" className="text-lg font-semibold tracking-tight">
            {t('styles.madeIn')}
          </h2>
          {carousels.length > 0 && (
            <span className="text-sm text-zinc-500">
              {t('styles.editorCount', { count: carousels.length, max: MAX_CAROUSELS })}
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={full}
          onClick={() => void ensureCreated().then((ok) => ok && setPicking(true))}
          className={buttonClass('secondary', 'sm')}
        >
          {t('styles.madeAdd')}
        </button>
      </div>
      {full && <p className="mt-2 text-sm text-zinc-500">{t(STYLE_ERROR_KEY.too_many_carousels)}</p>}

      {carousels.length > 0 && (
        <ul className="mt-4 flex flex-col gap-3">
          {carousels.map((c) => (
            <MadeCard key={c.carouselId} carousel={c} onView={() => setViewing(c.carouselId)} onRetry={() => void retry(c.carouselId)} onRemove={() => void remove(c.carouselId)} />
          ))}
        </ul>
      )}
      {picking && (
        <PickCarousel
          styleId={styleId}
          brandId={brandId}
          added={carousels.map((c) => c.carouselId)}
          onClose={() => setPicking(false)}
          onSaved={() => {
            setPicking(false)
            void refresh()
          }}
        />
      )}
      <CarouselViewer carousel={viewed ? toViewer(t, viewed) : null} onClose={() => setViewing(null)} />
    </section>
  )
}

function MadeCard({ carousel: c, onView, onRetry, onRemove }: { carousel: MadeCarouselView; onView: () => void; onRetry: () => void; onRemove: () => void }) {
  const { t } = useI18n()
  const title = c.title || t('carousels.untitledCarousel')
  const viewable = c.slides.length > 0
  return (
    <li data-made-carousel={c.carouselId} className={`@container relative flex flex-col gap-3 p-4 transition-colors has-[>button:hover]:bg-zinc-50 ${CARD}`}>
      {viewable && (
        <button type="button" onClick={onView} aria-label={t('styles.madeView', { title })} className="absolute inset-0 cursor-pointer rounded-[inherit] focus-visible:outline-2 focus-visible:outline-brand-500" />
      )}
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold">{title}</span>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${PILL[c.state]}`}>{status(t, c)}</span>
        </div>
        <CardMenu label={title} onRemove={onRemove}>
          <Link role="menuitem" to="/carousels/$conversionId/$carouselId" params={{ conversionId: c.conversionId, carouselId: c.carouselId }} className={MENU_ITEM}>
            {t('styles.madeOpen')}
          </Link>
        </CardMenu>
      </div>
      {viewable && <SlideStrip slides={c.slides.map((s) => ({ key: String(s.ordinal), src: s.url }))} />}
      {c.state === 'drawing' && (
        <div aria-hidden className="flex gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className={`${TILE} motion-safe:animate-pulse`} />
          ))}
        </div>
      )}
      {c.state === 'failed' && (
        <>
          <p className="text-sm text-red-700">{t('styles.madeFailedNote')}</p>
          <div>
            <button type="button" onClick={onRetry} className={buttonClass('secondary', 'sm')}>
              {t('common.retry')}
            </button>
          </div>
        </>
      )}
    </li>
  )
}

type Choices = { at: 'loading' } | { at: 'failed' } | { at: 'ready'; carousels: CarouselListItem[] }

// shortcut: the brand's 100 newest carousels, no paging; add a "show more" when a brand outgrows it.
const CHOICES = 100

/** The brand's carousels with a draft to pick from. Picking one saves it into the style with every slide. */
function PickCarousel({ styleId, brandId, added, onClose, onSaved }: { styleId: string; brandId: string | undefined; added: string[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const [choices, setChoices] = useState<Choices>({ at: 'loading' })
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<StyleError | 'conversion_id' | 'unreachable' | null>(null)

  useEffect(() => {
    let ignore = false
    fetchCarousels({ data: { brandId, limit: CHOICES } })
      .then((r) => !ignore && setChoices(r.ok ? { at: 'ready', carousels: r.carousels.filter((c) => c.status === 'draft' && c.cover) } : { at: 'failed' }))
      .catch(() => !ignore && setChoices({ at: 'failed' }))
    return () => {
      ignore = true
    }
  }, [brandId])

  async function pick(carouselId: string) {
    if (pending) return
    setPending(carouselId)
    setError(null)
    const result = await saveToStyle({ data: { carouselId, add: [{ kind: 'existing', styleId }] } }).catch(() => null)
    const failure = result && (result.ok ? result.results.find((r) => 'error' in r) : result)
    if (result?.ok && !failure) return onSaved()
    setPending(null)
    setError(failure && 'error' in failure ? failure.error : 'unreachable')
  }

  return (
    <Dialog labelledBy="pick-carousel-heading" onClose={onClose}>
      <h2 id="pick-carousel-heading" className="text-xl font-semibold tracking-tight">
        {t('styles.madeAdd')}
      </h2>
      {choices.at === 'loading' && (
        <p role="status" className="mt-4 text-sm text-zinc-600">
          {t('styles.madeLoading')}
        </p>
      )}
      {choices.at === 'failed' && (
        <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {t('styles.madeLoadFailed')}
        </p>
      )}
      {choices.at === 'ready' && choices.carousels.length === 0 && (
        <div className="mt-4 flex flex-col items-start gap-3">
          <p className="text-sm text-zinc-600">{t('styles.madeNone')}</p>
          <Link to="/carousels" className={buttonClass('secondary', 'sm')}>
            {t('styles.madeMake')}
          </Link>
        </div>
      )}
      {choices.at === 'ready' && choices.carousels.length > 0 && (
        <ul className="mt-4 flex max-h-[60dvh] flex-col gap-1 overflow-y-auto">
          {choices.carousels.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={pending !== null}
                onClick={() => void pick(c.id)}
                className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-2xl p-2 text-start transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-default disabled:opacity-60"
              >
                <span className="shrink-0 overflow-hidden rounded-lg">
                  <CarouselSlide slide={c.cover!.slide} aspect={c.cover!.aspect} width={48} photoSrc={(id) => photoUrl(c.conversionId, id)} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{c.title || t('carousels.untitledCarousel')}</span>
                  <span className="block text-xs text-zinc-500">
                    {t('carousels.slideCount', { count: c.slideCount ?? 0 })}
                    {added.includes(c.id) && ` · ${t('styles.madeAdded')}`}
                  </span>
                </span>
                {pending === c.id && <span className="text-xs text-zinc-500">{t('styles.madeAdding')}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {t(error === 'unreachable' ? 'styles.madeUnreachable' : STYLE_ERROR_KEY[error === 'conversion_id' ? 'not_found' : error])}
        </p>
      )}
    </Dialog>
  )
}
