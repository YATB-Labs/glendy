import { useId } from 'react'
import { CarouselSlide } from '#/components/carousel-slide'
import { Dialog } from '#/components/sheet'
import { buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { isPreset, type Aspect, type AspectPreset } from '#/lib/carousel-doc'
import { fitSlideSize } from '#/lib/safe-zones'
import { SLIDE_LAYOUTS, buildLayoutSlide, type SlideLayoutId, type SlideLayoutTarget, type SlidePalette } from '#/lib/slide-layouts'

const PREVIEW_WIDTH: Record<AspectPreset, number> = {
  '1:1': 112,
  '4:5': 104,
  '9:16': 84,
  '16:9': 112,
}

const LAYOUT_LABEL = {
  hook: 'editor.layoutHook',
  'title-body': 'editor.layoutTitleBody',
  list: 'editor.layoutList',
  quote: 'editor.layoutQuote',
  cta: 'editor.layoutCta',
  blank: 'editor.layoutBlank',
} as const satisfies Record<SlideLayoutId, PlainKey>

type Props = {
  target: SlideLayoutTarget
  aspect: Aspect
  palette: SlidePalette
  onPick: (layout: SlideLayoutId) => void
  onEmptySlot?: () => void
  onClose: () => void
}

export function SlideLayoutDialog({ target, aspect, palette, onPick, onEmptySlot, onClose }: Props) {
  const { t } = useI18n()
  const titleId = useId()
  const previewWidth = isPreset(aspect) ? PREVIEW_WIDTH[aspect] : fitSlideSize(112, 150, aspect).width

  const previews = SLIDE_LAYOUTS.map((layout) => ({ ...layout, slide: buildLayoutSlide(layout.id, aspect, palette, { preview: true }) }))

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 id={titleId} className="pe-8 text-lg font-semibold text-zinc-900">
        {target === 'final' ? t('editor.addSlide') : t('editor.newFrame')}
      </h2>
      <div className="mt-4 grid max-h-[65dvh] grid-cols-2 gap-3 overflow-y-auto pe-0.5 sm:grid-cols-3">
        {previews.map(({ id, slide }) => (
          <button
            key={id}
            type="button"
            onClick={() => onPick(id)}
            className="group flex cursor-pointer flex-col items-center gap-2 rounded-2xl border border-zinc-200 bg-zinc-50 p-3 text-center transition-colors hover:border-brand-500 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500"
          >
            <span aria-hidden className="pointer-events-none block overflow-hidden rounded-xl shadow-xs ring-1 ring-black/10">
              <CarouselSlide slide={slide} aspect={aspect} width={previewWidth} photoSrc={() => ''} />
            </span>
            <span className="text-xs font-semibold text-zinc-900 group-hover:text-brand-700">{t(LAYOUT_LABEL[id])}</span>
          </button>
        ))}
      </div>
      {onEmptySlot && (
        <div className="mt-4 flex justify-end border-t border-zinc-100 pt-3">
          <button type="button" onClick={onEmptySlot} className={buttonClass('secondary', 'sm')}>
            {t('editor.emptySlot')}
          </button>
        </div>
      )}
    </Dialog>
  )
}
