// A carousel shown in full: a side sheet on desktop, a bottom sheet on mobile. Any carousel with image slides can
// open in it, whatever it came from.
import { useEffect, useRef, useState } from 'react'
import { Sheet, SheetHeader } from '#/components/sheet'
import { useI18n } from '#/i18n/react'

export type ViewerCarousel = {
  title: string
  /** A short label above the title, such as the platform. */
  eyebrow?: string
  caption?: string | null
  /** Where the carousel lives online, with the link's text. */
  link?: { href: string; label: string }
  slides: { id: string; src: string }[]
  /** The slide to open on, 0 by default. */
  start?: number
}

const MAX_DOTS = 10
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function Chevron({ flip }: { flip?: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={`size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${flip ? 'rotate-180' : ''}`}>
      <path d="m6 3 5 5-5 5" />
    </svg>
  )
}

/** Opens while `carousel` is set; `onClose` runs on Escape, the close button, or a click outside. */
export function CarouselViewer({ carousel, onClose }: { carousel: ViewerCarousel | null; onClose: () => void }) {
  return (
    <Sheet open={carousel !== null} onClose={onClose} labelledBy="carousel-viewer-title">
      {carousel && <Slides carousel={carousel} onClose={onClose} />}
    </Sheet>
  )
}

function Slides({ carousel, onClose }: { carousel: ViewerCarousel; onClose: () => void }) {
  const { t } = useI18n()
  const pager = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const count = carousel.slides.length

  // After the frame the sheet opens in, when the pager has its width.
  useEffect(() => {
    if (!carousel.start) return
    const frame = requestAnimationFrame(() => pager.current && (pager.current.scrollLeft = carousel.start! * pager.current.clientWidth))
    return () => cancelAnimationFrame(frame)
  }, [carousel.start])

  function go(to: number) {
    const el = pager.current
    if (!el) return
    el.scrollTo({ left: Math.max(0, Math.min(count - 1, to)) * el.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }

  return (
    <div
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') go(index + 1)
        else if (e.key === 'ArrowLeft') go(index - 1)
      }}
    >
      <SheetHeader id="carousel-viewer-title" eyebrow={carousel.eyebrow} title={carousel.title} onClose={onClose} />

      <div dir="ltr" className="relative mt-4 px-6">
        <div
          ref={pager}
          tabIndex={0}
          role="group"
          aria-roledescription={t('carousels.viewerRoleCarousel')}
          aria-label={t('carousels.slideCount', { count })}
          onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
          className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain rounded-2xl bg-zinc-100 [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          {carousel.slides.map((s, i) => (
            <div key={s.id} role="group" aria-roledescription={t('carousels.viewerRoleSlide')} aria-label={t('carousels.viewerPosition', { index: i + 1, count })} className="aspect-[4/5] w-full flex-none snap-center">
              <img src={s.src} alt={t('carousels.viewerSlideAlt', { index: i + 1 })} loading={i < 2 ? 'eager' : 'lazy'} draggable={false} className="size-full object-contain" />
            </div>
          ))}
        </div>
        {count > 1 && (
          <>
            <button
              type="button"
              aria-label={t('carousels.viewerPrevious')}
              disabled={index === 0}
              onClick={() => go(index - 1)}
              className="absolute top-1/2 start-8 hidden size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-zinc-700 shadow-md transition-opacity hover:bg-white disabled:opacity-0 sm:flex"
            >
              <Chevron flip />
            </button>
            <button
              type="button"
              aria-label={t('carousels.viewerNext')}
              disabled={index === count - 1}
              onClick={() => go(index + 1)}
              className="absolute top-1/2 end-8 hidden size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-zinc-700 shadow-md transition-opacity hover:bg-white disabled:opacity-0 sm:flex"
            >
              <Chevron />
            </button>
          </>
        )}
      </div>

      {count > 1 && (
        <div dir="ltr" className="mt-3 flex items-center justify-center gap-1.5" aria-live="polite">
          {count > MAX_DOTS && (
            <span aria-hidden className="text-sm text-zinc-500 tabular-nums">
              {index + 1} / {count}
            </span>
          )}
          {count <= MAX_DOTS && carousel.slides.map((s, i) => (
            <button
              key={s.id}
              type="button"
              aria-label={t('carousels.viewerGoTo', { index: i + 1 })}
              aria-current={i === index}
              onClick={() => go(i)}
              className={`h-1.5 rounded-full transition-all ${i === index ? 'w-4 bg-brand-500' : 'w-1.5 bg-zinc-300 hover:bg-zinc-400'}`}
            />
          ))}
          <span className="sr-only">
            {t('carousels.viewerStatus', { index: index + 1, count })}
          </span>
        </div>
      )}

      <div className="flex flex-col gap-4 px-6 pt-5 pb-8">
        {carousel.caption && <p dir="auto" className="text-sm whitespace-pre-line text-zinc-700">{carousel.caption}</p>}
        {carousel.link && (
          <a href={carousel.link.href} target="_blank" rel="noreferrer" className="text-sm font-medium text-brand-700 hover:underline">
            {carousel.link.label} ↗
          </a>
        )}
      </div>
    </div>
  )
}
