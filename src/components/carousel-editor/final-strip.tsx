import { useState, type ReactNode } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { aspectRatio, finalSlots, type CarouselDoc } from '#/lib/carousel-doc'
import { useSource } from './shared'

type Props = {
  doc: CarouselDoc
  current: string | null
  dropTargetIndex: number | null
  onFocus: (slideId: string) => void
  onUnlink: (slideId: string) => void
  onPickEmptySlot: (index: number) => void
  onRemoveSlot: (index: number) => void
  onAddSlot: () => void
  onPreview: () => void
  /** Shown on a slide's thumbnail, such as how many comments it has. */
  badge: (slideId: string) => ReactNode
}

export function FinalStrip({ doc, current, dropTargetIndex, onFocus, onUnlink, onPickEmptySlot, onRemoveSlot, onAddSlot, onPreview, badge }: Props) {
  const { t } = useI18n()
  const { conversionId } = useSource()
  const [collapsed, setCollapsed] = useState(false)
  const slots = finalSlots(doc)
  const slidesById = new Map(doc.slides.map((s) => [s.id, s]))
  // As tall as a 9:16 thumbnail at most, so a taller custom size leaves the board its room.
  const thumbWidth = Math.min(118, Math.round(210 * aspectRatio(doc.aspect)))
  const emptyHeight = Math.round(thumbWidth / aspectRatio(doc.aspect))

  return (
    <section aria-label={t('editor.stripTitle')} className="z-10 shrink-0 border-b border-zinc-200 bg-white">
      <div className={`flex flex-wrap items-center gap-2 px-3 sm:px-4 ${collapsed ? 'py-2' : 'pt-2'}`}>
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full py-1 pe-2 ps-1 text-sm font-semibold text-zinc-900 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            className={`size-4 fill-none stroke-zinc-500 stroke-2 [stroke-linecap:round] [stroke-linejoin:round] motion-safe:transition-transform ${collapsed ? '-rotate-90 rtl:rotate-90' : ''}`}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
          <span>{t('editor.stripTitle')}</span>
        </button>
        <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium tabular-nums text-zinc-600">
          {doc.slides.length} / {slots.length}
        </span>
        <div className="ms-auto flex items-center gap-2">
          <button
            type="button"
            disabled={doc.slides.length === 0}
            onClick={onPreview}
            className={`${buttonClass('secondary', 'sm')} h-8 gap-1.5 px-3 text-xs sm:h-8`}
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="size-3.5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"
            >
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
            {t('common.preview')}
          </button>
          <button
            type="button"
            className={`${buttonClass('secondary', 'sm')} h-8 px-3 text-xs sm:h-8`}
            onClick={() => {
              if (collapsed) setCollapsed(false)
              onAddSlot()
            }}
          >
            {t('editor.stripAddSlide')}
          </button>
        </div>
      </div>
      {!collapsed && (
        <ol dir="ltr" className="flex gap-2 overflow-x-auto px-3 py-2.5 sm:px-4">
          {slots.map((slotId, index) => {
            const slide = slotId ? slidesById.get(slotId) : undefined
            const isDrop = dropTargetIndex === index
            if (!slide) {
              return (
                <li
                  key={`empty-${index}`}
                  data-final-slot={index}
                  className={`group relative shrink-0 rounded-2xl border border-dashed p-1 ${isDrop ? 'border-brand-600 bg-brand-100 ring-2 ring-brand-500' : 'border-zinc-300 bg-zinc-50'}`}
                >
                  <button
                    type="button"
                    onClick={() => onPickEmptySlot(index)}
                    className={`${buttonClass('secondary', 'sm')} h-auto flex-col items-start justify-start gap-1 rounded-xl bg-transparent px-0 text-xs text-zinc-500 hover:bg-transparent sm:h-auto`}
                  >
                    <span style={{ width: thumbWidth, height: emptyHeight }} className="flex flex-col items-center justify-center gap-1 rounded-xl text-center text-xs text-zinc-500">
                      <span className="text-base font-semibold leading-none">+</span>
                      <span>{t('editor.stripDrop')}</span>
                    </span>
                    <span className="px-1 pb-0.5 text-zinc-500">{t('editor.slideNumber', { number: index + 1 })}</span>
                  </button>
                  {slots.length > 1 && (
                    <button
                      type="button"
                      aria-label={t('editor.stripRemoveEmptyLabel', { number: index + 1 })}
                      title={t('editor.stripRemoveEmpty')}
                      onClick={() => onRemoveSlot(index)}
                      className={`${buttonClass('secondary', 'sm')} absolute top-2 end-2 h-5 w-5 p-0 text-xs opacity-100 sm:h-5 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100`}
                    >
                      ×
                    </button>
                  )}
                </li>
              )
            }
            return (
              <li
                key={slide.id}
                data-final-slot={index}
                className={`group relative shrink-0 rounded-2xl border p-1 ${isDrop ? 'border-brand-600 bg-brand-100 ring-2 ring-brand-500' : current === slide.id ? 'border-brand-500 bg-brand-50' : 'border-zinc-200 bg-white'}`}
              >
                <button
                  type="button"
                  aria-current={current === slide.id ? 'true' : undefined}
                  onClick={() => onFocus(slide.id)}
                  className={`${buttonClass('secondary', 'sm')} h-auto flex-col items-start justify-start gap-1 rounded-xl bg-transparent px-0 text-xs hover:bg-transparent sm:h-auto`}
                >
                  <span className="pointer-events-none block shrink-0 overflow-hidden rounded-xl">
                    <CarouselSlide slide={slide} aspect={doc.aspect} width={thumbWidth} photoSrc={(id) => photoUrl(conversionId, id)} />
                  </span>
                  <span className="px-1 pb-0.5">{t('editor.slideNumber', { number: index + 1 })}</span>
                </button>
                <button
                  type="button"
                  aria-label={t('editor.stripRemoveLabel', { number: index + 1 })}
                  title={t('editor.stripRemoveHint')}
                  onClick={() => onUnlink(slide.id)}
                  className={`${buttonClass('secondary', 'sm')} absolute top-2 end-2 h-5 w-5 p-0 text-xs opacity-100 sm:h-5 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100`}
                >
                  ×
                </button>
                {badge(slide.id)}
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

type SlotPickerProps = {
  doc: CarouselDoc
  slideId: string
  onUseSlot: (index: number) => void
  onAppendSlot: () => void
  onRemoveFromCarousel: () => void
  onHoverSlot: (index: number | null) => void
}

/** Right-sidebar control for placing, swapping, or removing a board slide in the Final Carousel. */
export function CarouselSlotPicker({ doc, slideId, onUseSlot, onAppendSlot, onRemoveFromCarousel, onHoverSlot }: SlotPickerProps) {
  const { t } = useI18n()
  const { conversionId } = useSource()
  const slots = finalSlots(doc)
  const slidesById = new Map(doc.slides.map((s) => [s.id, s]))
  const currentSlot = slots.indexOf(slideId)
  const inCarousel = currentSlot >= 0
  const thumbWidth = 28
  const thumbHeight = Math.round(thumbWidth / aspectRatio(doc.aspect))

  return (
    <div className="mt-3 space-y-2 border-t border-zinc-100 pt-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
        {inCarousel ? t('editor.slotInCarousel') : t('editor.slotUse')}
      </p>
      <div className="space-y-1.5">
        {slots.map((occupantId, index) => {
          const occupant = occupantId ? slidesById.get(occupantId) : undefined
          const isCurrent = occupantId === slideId
          const isEmpty = !occupant
          return (
            <button
              key={occupant ? occupant.id : `empty-${index}`}
              type="button"
              disabled={isCurrent}
              onClick={() => onUseSlot(index)}
              onPointerEnter={() => onHoverSlot(index)}
              onPointerLeave={() => onHoverSlot(null)}
              onFocus={() => onHoverSlot(index)}
              onBlur={() => onHoverSlot(null)}
              className={`flex w-full items-center gap-2.5 rounded-xl border px-2 py-1.5 text-start motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 ${
                isCurrent
                  ? 'border-brand-500 bg-brand-50'
                  : isEmpty
                    ? 'border-dashed border-brand-200 bg-brand-50/70 hover:border-brand-500 hover:bg-brand-100/70'
                    : 'border-zinc-200 bg-white hover:border-brand-500 hover:bg-brand-50/50'
              }`}
            >
              {occupant ? (
                <span className="pointer-events-none block shrink-0 overflow-hidden rounded-md border border-zinc-200">
                  <CarouselSlide slide={occupant} aspect={doc.aspect} width={thumbWidth} photoSrc={(id) => photoUrl(conversionId, id)} />
                </span>
              ) : (
                <span
                  style={{ width: thumbWidth, height: thumbHeight }}
                  className="flex shrink-0 items-center justify-center rounded-md border border-dashed border-brand-300 bg-white text-xs font-semibold text-brand-600"
                >
                  +
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-zinc-900">
                  {t(isEmpty ? 'editor.slotEmptyName' : 'editor.slideNumber', { number: index + 1 })}
                </span>
                <span className={`block truncate text-[11px] ${isEmpty ? 'font-medium text-brand-700' : 'text-zinc-500'}`}>
                  {isCurrent
                    ? t('editor.slotCurrent')
                    : isEmpty
                      ? t('editor.slotFill')
                      : inCarousel
                        ? t('editor.slotMove', { number: index + 1 })
                        : t('editor.slotReplace')}
                </span>
              </span>
              {isCurrent && (
                <span aria-hidden className="text-xs font-bold text-brand-600">
                  ✓
                </span>
              )}
            </button>
          )
        })}
        <button
          type="button"
          onClick={onAppendSlot}
          className="flex w-full items-center gap-2.5 rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 px-2 py-1.5 text-start motion-safe:transition-colors hover:border-brand-500 hover:bg-brand-50/50 focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          <span
            style={{ width: thumbWidth, height: thumbHeight }}
            className="flex shrink-0 items-center justify-center rounded-md border border-dashed border-zinc-300 bg-white text-xs font-semibold text-zinc-500"
          >
            +
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-zinc-900">{t('editor.slotAdd', { number: slots.length + 1 })}</span>
            <span className="block truncate text-[11px] text-zinc-500">{t('editor.slotAppend')}</span>
          </span>
        </button>
      </div>
      {inCarousel && (
        <button
          type="button"
          onClick={onRemoveFromCarousel}
          className={`${buttonClass('secondary', 'sm')} w-full`}
        >
          {t('editor.slotRemove')}
        </button>
      )}
    </div>
  )
}
