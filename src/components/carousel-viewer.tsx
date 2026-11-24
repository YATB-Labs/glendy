// A carousel shown in full: a side sheet on desktop, a bottom sheet on mobile. Any carousel with image slides can
// open in it, whatever it came from.
import { useEffect, useRef, useState } from 'react'

export type ViewerCarousel = {
  title: string
  /** A short label above the title, such as the platform. */
  eyebrow?: string
  caption?: string | null
  /** Where the carousel lives online, with the link's text. */
  link?: { href: string; label: string }
  slides: { id: string; src: string }[]
}

const MAX_DOTS = 10
const reducedMotion =() => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function Chevron({ flip }: { flip?: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={`size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${flip ? 'rotate-180' : ''}`}>
      <path d="m6 3 5 5-5 5" />
    </svg>
  )
}

/** Opens while `carousel` is set; `onClose` runs on Escape, the close button, or a click outside. */
export function CarouselViewer({ carousel, onClose }: { carousel: ViewerCarousel | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = dialog.current
    if (carousel && !d?.open) d?.showModal()
    if (!carousel && d?.open) d.close()
  }, [carousel])

  return (
    <dialog
      ref={dialog}
      aria-labelledby="carousel-viewer-title"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-white p-0 shadow-xl outline-none backdrop:bg-zinc-900/35 sm:inset-y-2 sm:right-2 sm:left-auto sm:h-[calc(100dvh-1rem)] sm:max-h-none sm:max-w-md sm:rounded-3xl motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out max-sm:motion-safe:starting:open:translate-y-full sm:motion-safe:starting:open:translate-x-full"
    >
      {carousel && <Sheet carousel={carousel} onClose={() => dialog.current?.close()} />}
    </dialog>
  )
}

function Sheet({ carousel, onClose }: { carousel: ViewerCarousel; onClose: () => void }) {
  const pager = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const count = carousel.slides.length

  function go(to: number) {
    const el = pager.current
    if (!el) return
    el.scrollTo({ left: Math.max(0, Math.min(count - 1, to)) * el.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }

  return (
    <div
      className="flex h-full max-h-[92dvh] flex-col overflow-y-auto outline-none sm:max-h-none"
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') go(index + 1)
        else if (e.key === 'ArrowLeft') go(index - 1)
      }}
    >
      <div aria-hidden className="mx-auto mt-2 h-1.5 w-10 flex-none rounded-full bg-zinc-200 sm:hidden" />
      <div className="flex items-start justify-between gap-3 px-6 pt-4 sm:pt-6">
        <div className="min-w-0">
          {carousel.eyebrow && <p className="text-xs font-medium text-zinc-500">{carousel.eyebrow}</p>}
          <h2 id="carousel-viewer-title" className="truncate text-lg font-semibold">
            {carousel.title}
          </h2>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="size-11 flex-none rounded-full text-xl text-zinc-500 transition-colors hover:bg-zinc-100 sm:size-9">
          ×
        </button>
      </div>

      <div className="relative mt-4 px-6">
        <div
          ref={pager}
          tabIndex={0}
          role="group"
          aria-roledescription="carousel"
          aria-label={`${count} ${count === 1 ? 'slide' : 'slides'}`}
          onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
          className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain rounded-2xl bg-zinc-100 [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          {carousel.slides.map((s, i) => (
            <div key={s.id} role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${count}`} className="aspect-[4/5] w-full flex-none snap-center">
              <img src={s.src} alt={`Slide ${i + 1}`} loading={i < 2 ? 'eager' : 'lazy'} draggable={false} className="size-full object-contain" />
            </div>
          ))}
        </div>
        {count > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous slide"
              disabled={index === 0}
              onClick={() => go(index - 1)}
              className="absolute top-1/2 left-8 hidden size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-zinc-700 shadow-md transition-opacity hover:bg-white disabled:opacity-0 sm:flex"
            >
              <Chevron flip />
            </button>
            <button
              type="button"
              aria-label="Next slide"
              disabled={index === count - 1}
              onClick={() => go(index + 1)}
              className="absolute top-1/2 right-8 hidden size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-zinc-700 shadow-md transition-opacity hover:bg-white disabled:opacity-0 sm:flex"
            >
              <Chevron />
            </button>
          </>
        )}
      </div>

      {count > 1 && (
        <div className="mt-3 flex items-center justify-center gap-1.5" aria-live="polite">
          {count > MAX_DOTS && (
            <span aria-hidden className="text-sm text-zinc-500 tabular-nums">
              {index + 1} / {count}
            </span>
          )}
          {count <= MAX_DOTS && carousel.slides.map((s, i) => (
            <button
              key={s.id}
              type="button"
              aria-label={`Go to slide ${i + 1}`}
              aria-current={i === index}
              onClick={() => go(i)}
              className={`h-1.5 rounded-full transition-all ${i === index ? 'w-4 bg-brand-500' : 'w-1.5 bg-zinc-300 hover:bg-zinc-400'}`}
            />
          ))}
          <span className="sr-only">
            Slide {index + 1} of {count}
          </span>
        </div>
      )}

      <div className="flex flex-col gap-4 px-6 pt-5 pb-8">
        {carousel.caption && <p className="text-sm whitespace-pre-line text-zinc-700">{carousel.caption}</p>}
        {carousel.link && (
          <a href={carousel.link.href} target="_blank" rel="noreferrer" className="text-sm font-medium text-brand-700 hover:underline">
            {carousel.link.label} ↗
          </a>
        )}
      </div>
    </div>
  )
}
