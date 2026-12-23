// A look at a style from the Styles picker, without leaving the page: a quick look first (its guide in brief and each
// inspiration carousel as a stack to flip through), then every detail in the same sheet. A side sheet on desktop, a
// bottom sheet on phones.
import { Link } from '@tanstack/react-router'
import { useEffect, useState, type ReactNode } from 'react'
import { CarouselViewer, type ViewerCarousel } from '#/components/carousel-viewer'
import { GlendyMark } from '#/components/glendy-mark'
import { PLATFORM, handleOf, slideUrl, status, toViewer } from '#/components/inspiration-carousels'
import { Sheet, SheetHeader } from '#/components/sheet'
import { styleImageUrl } from '#/components/styles'
import { Button, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n } from '#/i18n/translate'
import { styleName } from '#/lib/styles'
import { fetchStyle } from '#/server/styles/functions'
import type { StyleView } from '#/server/styles/styles'

export type PreviewStep = 'quick' | 'details'

const ROUND = 'size-11 flex-none cursor-pointer rounded-full text-xl text-zinc-500 transition-colors hover:bg-zinc-100 sm:size-9'

/** One flippable deck in the quick look: an inspiration carousel, or the style's own slides. */
type Deck = { key: string; label: string; viewer: ViewerCarousel }

function decks(t: I18n['t'], style: StyleView): Deck[] {
  const own: Deck[] = style.images.length
    ? [{ key: 'own', label: t('styles.previewSlidesDeck', { count: style.images.length }), viewer: ownSlides(t, style) }]
    : []
  const linked = style.inspirationCarousels
    .filter((c) => c.slides.length > 0)
    .map((c) => ({ key: c.postId, label: `${handleOf(c)} · ${t('carousels.slideCount', { count: c.slides.length })}`, viewer: toViewer(t, style.id, c) }))
  return [...linked, ...own]
}

const ownSlides = (t: I18n['t'], style: StyleView): ViewerCarousel => ({
  title: styleName(style.title, t),
  eyebrow: t('styles.previewSlides'),
  slides: style.images.map((i) => ({ id: i.id, src: styleImageUrl(style.id, i.id) })),
})

export function StylePreview({
  styleId,
  step,
  picked,
  onStep,
  onPick,
  onClose,
}: {
  styleId: string | null
  step: PreviewStep
  picked: boolean
  onStep: (step: PreviewStep) => void
  onPick: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  // The style as read, by id, so a stale read never shows under another style's name.
  const [read, setRead] = useState<{ id: string; style: StyleView | null } | null>(null)
  const [viewing, setViewing] = useState<ViewerCarousel | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!styleId) return
    let live = true
    void fetchStyle({ data: { styleId } })
      .then((r) => (r.ok ? r.style : null), () => null)
      .then((style) => live && setRead({ id: styleId, style }))
    return () => {
      live = false
    }
  }, [styleId, attempt])

  const style = read && read.id === styleId ? read.style : undefined
  return (
    <>
      <Sheet open={styleId !== null} onClose={onClose} labelledBy="style-preview-title" wide={step === 'details'}>
        {style === undefined ? (
          <Status title={t('styles.previewStyle')} onClose={onClose}>
            <GlendyMark size={40} mood="thinking" />
            <p>{t('styles.previewOpening')}</p>
          </Status>
        ) : style === null ? (
          <Status title={t('styles.previewStyle')} onClose={onClose}>
            <GlendyMark size={40} mood="error" />
            <p role="alert">{t('styles.previewFailed')}</p>
            <Button type="button" variant="secondary" className="w-auto!" onClick={() => setAttempt((n) => n + 1)}>
              {t('common.retry')}
            </Button>
          </Status>
        ) : step === 'quick' ? (
          <QuickLook style={style} picked={picked} onPick={onPick} onClose={onClose} onDetails={() => onStep('details')} onView={setViewing} />
        ) : (
          <Details style={style} picked={picked} onPick={onPick} onClose={onClose} onBack={() => onStep('quick')} onView={setViewing} />
        )}
      </Sheet>
      <CarouselViewer carousel={viewing} onClose={() => setViewing(null)} />
    </>
  )
}

function Status({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <>
      <SheetHeader id="style-preview-title" title={title} onClose={onClose} />
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center text-sm text-zinc-600">{children}</div>
    </>
  )
}

function PickButton({ style, picked, onPick }: { style: StyleView; picked: boolean; onPick: () => void }) {
  const { t } = useI18n()
  if (style.isEmpty || picked) return null
  return (
    <Button type="button" onClick={onPick}>
      {t('styles.editorUse')}
    </Button>
  )
}

function QuickLook({
  style,
  picked,
  onPick,
  onClose,
  onDetails,
  onView,
}: {
  style: StyleView
  picked: boolean
  onPick: () => void
  onClose: () => void
  onDetails: () => void
  onView: (c: ViewerCarousel) => void
}) {
  const { t } = useI18n()
  const shown = decks(t, style)
  return (
    <>
      <SheetHeader id="style-preview-title" title={styleName(style.title, t)} onClose={onClose} />
      <div className="flex flex-col gap-5 px-6 pt-1 pb-6">
        {style.instructions && <p dir="auto" className="line-clamp-3 text-sm whitespace-pre-line text-zinc-700">{style.instructions}</p>}
        {shown.length > 0 && (
          <section aria-label={t('styles.previewInspiration')}>
            <ul className="-mx-6 flex gap-5 overflow-x-auto px-6 pt-3 pb-1 [scrollbar-width:thin]">
              {shown.map((d) => (
                <li key={d.key} className="w-32 flex-none">
                  <Stack deck={d} onOpen={() => onView(d.viewer)} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="button" variant="secondary" onClick={onDetails}>
            {t('styles.previewDetails')}
          </Button>
          <PickButton style={style} picked={picked} onPick={onPick} />
        </div>
      </div>
    </>
  )
}

/** A deck shown as a small stack: a tap flips to its next slide, and the slide count opens it in full. */
function Stack({ deck, onOpen }: { deck: Deck; onOpen: () => void }) {
  const { t } = useI18n()
  const [at, setAt] = useState(0)
  const slides = deck.viewer.slides
  const n = slides.length
  const behind = [slides[(at + 2) % n], slides[(at + 1) % n]].filter((_, i) => n > 2 - i)
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-label={t('styles.previewFlip', { label: deck.label, index: at + 1, count: n })}
        onClick={() => setAt((i) => (i + 1) % n)}
        className="relative aspect-[4/5] w-full cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        {behind.map((s, i) => (
          <img
            key={s.id + i}
            src={s.src}
            alt=""
            loading="lazy"
            className={`absolute inset-0 size-full rounded-xl object-cover opacity-80 ring-1 ring-black/5 ${i === 0 && behind.length === 2 ? 'translate-x-2 -translate-y-1.5 rotate-[4deg]' : 'translate-x-1 -translate-y-0.5 rotate-2'}`}
          />
        ))}
        <img src={slides[at].src} alt="" className="absolute inset-0 size-full rounded-xl bg-zinc-100 object-cover shadow-md ring-1 ring-black/5" />
        <span className="absolute top-1.5 end-1.5 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white">
          {at + 1}/{n}
        </span>
      </button>
      <button type="button" onClick={onOpen} className="cursor-pointer text-start text-xs leading-4 text-zinc-600 hover:text-brand-700">
        {deck.label}
      </button>
    </div>
  )
}

function Details({
  style,
  picked,
  onPick,
  onClose,
  onBack,
  onView,
}: {
  style: StyleView
  picked: boolean
  onPick: () => void
  onClose: () => void
  onBack: () => void
  onView: (c: ViewerCarousel) => void
}) {
  const { t } = useI18n()
  return (
    <>
      <div className="flex items-start gap-2 px-6 pt-4 sm:pt-6">
        <button type="button" aria-label={t('styles.previewBack')} onClick={onBack} className={`-ms-2 ${ROUND}`}>
          ‹
        </button>
        <div className="min-w-0 flex-1 pt-1.5 sm:pt-0.5">
          <h2 id="style-preview-title" className="truncate text-lg font-semibold">
            {styleName(style.title, t)}
          </h2>
        </div>
        <button type="button" aria-label={t('common.close')} onClick={onClose} className={ROUND}>
          ×
        </button>
      </div>
      <div className="flex flex-1 flex-col gap-8 px-6 pt-4 pb-6">
        {style.instructions && (
          <section aria-labelledby="style-guide" className="rounded-3xl bg-brand-50 px-5 py-4">
            <h3 id="style-guide" className="text-sm font-semibold text-brand-700">
              {t('styles.previewGuide')}
            </h3>
            <p dir="auto" className="mt-1.5 text-sm leading-6 whitespace-pre-line text-zinc-800">{style.instructions}</p>
          </section>
        )}

        {style.inspirationCarousels.length > 0 && (
          <section aria-labelledby="style-inspiration" className="flex flex-col gap-5">
            <h3 id="style-inspiration" className="text-base font-semibold">
              {t('styles.inspirationHeading')} <span className="font-medium text-zinc-400">{style.inspirationCarousels.length}</span>
            </h3>
            {style.inspirationCarousels.map((c) => (
              <div key={c.postId} className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-sm font-medium"><bdi>{handleOf(c)}</bdi></span>
                  <span className="text-xs text-zinc-500">
                    {PLATFORM[c.platform]} · {status(t, c)}
                  </span>
                  <a href={c.permalink} target="_blank" rel="noreferrer" className="ms-auto text-xs font-medium text-brand-700 hover:text-brand-600">
                    {t('styles.openOn', { platform: PLATFORM[c.platform] })} ↗
                  </a>
                </div>
                {c.caption && <p dir="auto" className="line-clamp-2 text-sm text-zinc-600">{c.caption}</p>}
                {c.slides.length > 0 && (
                  <SlideRow label={t('styles.previewAuthorSlides', { handle: handleOf(c) })} srcs={c.slides.map((s) => slideUrl(style.id, s.assetId))} onOpen={(start) => onView({ ...toViewer(t, style.id, c), start })} />
                )}
              </div>
            ))}
          </section>
        )}

        {style.images.length > 0 && (
          <section aria-labelledby="style-slides" className="flex flex-col gap-3">
            <h3 id="style-slides" className="text-base font-semibold">
              {t('styles.previewSlides')} <span className="font-medium text-zinc-400">{style.images.length}</span>
            </h3>
            <SlideRow label={t('styles.previewSlides')} srcs={style.images.map((i) => styleImageUrl(style.id, i.id))} onOpen={(start) => onView({ ...ownSlides(t, style), start })} />
          </section>
        )}
      </div>
      <div className="sticky bottom-0 flex flex-col gap-2 border-t border-zinc-100 bg-white px-6 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:flex-row">
        <Link to="/styles/$styleId" params={{ styleId: style.id }} className={`${buttonClass('secondary')} w-full`}>
          {t('styles.menuEdit')}
        </Link>
        <PickButton style={style} picked={picked} onPick={onPick} />
      </div>
    </>
  )
}

function SlideRow({ label, srcs, onOpen }: { label: string; srcs: string[]; onOpen: (start: number) => void }) {
  const { t } = useI18n()
  return (
    <ul aria-label={label} className="-mx-6 flex snap-x gap-2.5 overflow-x-auto px-6 pb-1 [scrollbar-width:thin]">
      {srcs.map((src, i) => (
        <li key={src} className="w-40 flex-none snap-start sm:w-36">
          <button
            type="button"
            aria-label={t('styles.previewOpenSlide', { index: i + 1 })}
            onClick={() => onOpen(i)}
            className="block aspect-[4/5] w-full cursor-zoom-in overflow-hidden rounded-2xl bg-zinc-100 ring-1 ring-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
          >
            <img src={src} alt="" loading="lazy" className="size-full object-cover" />
          </button>
        </li>
      ))}
    </ul>
  )
}
