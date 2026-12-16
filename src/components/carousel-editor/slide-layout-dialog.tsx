import { useId, useMemo } from 'react'
import { CarouselSlide } from '#/components/carousel-slide'
import { Dialog } from '#/components/sheet'
import { buttonClass } from '#/components/ui'
import type { Aspect } from '#/lib/carousel-doc'
import { SLIDE_LAYOUTS, buildLayoutSlide, type SlideLayoutId, type SlideLayoutTarget, type SlidePalette } from '#/lib/slide-layouts'

const PREVIEW_WIDTH: Record<Aspect, number> = {
  '1:1': 112,
  '4:5': 104,
  '9:16': 84,
}

type Props = {
  target: SlideLayoutTarget
  aspect: Aspect
  palette: SlidePalette
  onPick: (layout: SlideLayoutId) => void
  onEmptySlot?: () => void
  onClose: () => void
}

export function SlideLayoutDialog({ target, aspect, palette, onPick, onEmptySlot, onClose }: Props) {
  const titleId = useId()
  const previewWidth = PREVIEW_WIDTH[aspect]

  const previews = useMemo(
    () => SLIDE_LAYOUTS.map((layout) => ({ ...layout, slide: buildLayoutSlide(layout.id, aspect, palette, { preview: true }) })),
    [aspect, palette],
  )

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 id={titleId} className="pr-8 text-lg font-semibold text-zinc-900">
        {target === 'final' ? 'Add slide' : 'New frame'}
      </h2>
      <div className="mt-4 grid max-h-[65dvh] grid-cols-2 gap-3 overflow-y-auto pr-0.5 sm:grid-cols-3">
        {previews.map(({ id, label, slide }) => (
          <button
            key={id}
            type="button"
            onClick={() => onPick(id)}
            className="group flex cursor-pointer flex-col items-center gap-2 rounded-2xl border border-zinc-200 bg-zinc-50 p-3 text-center transition-colors hover:border-brand-500 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500"
          >
            <span aria-hidden className="pointer-events-none block overflow-hidden rounded-xl shadow-xs ring-1 ring-black/10">
              <CarouselSlide slide={slide} aspect={aspect} width={previewWidth} photoSrc={() => ''} />
            </span>
            <span className="text-xs font-semibold text-zinc-900 group-hover:text-brand-700">{label}</span>
          </button>
        ))}
      </div>
      {target === 'final' && onEmptySlot && (
        <div className="mt-4 flex justify-end border-t border-zinc-100 pt-3">
          <button type="button" onClick={onEmptySlot} className={buttonClass('secondary', 'sm')}>
            Empty slot
          </button>
        </div>
      )}
    </Dialog>
  )
}
