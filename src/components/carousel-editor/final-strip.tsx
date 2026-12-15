import { useState } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { buttonClass } from '#/components/ui'
import { ASPECT_RATIO, finalSlots, MAX_POOL, MAX_SLIDES, type CarouselDoc } from '#/lib/carousel-doc'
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
}

export function FinalStrip({ doc, current, dropTargetIndex, onFocus, onUnlink, onPickEmptySlot, onRemoveSlot, onAddSlot }: Props) {
  const { conversionId } = useSource()
  const [mode, setMode] = useState<'Full' | 'Compact'>('Full')
  const full = mode === 'Full'
  const slots = finalSlots(doc)
  const slidesById = new Map(doc.slides.map((s) => [s.id, s]))
  const emptyHeight = Math.round(118 / ASPECT_RATIO[doc.aspect])

  return (
    <section aria-label="Final Carousel" className="z-10 shrink-0 border-b border-zinc-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 px-3 pt-2 sm:px-4">
        <h2 className="text-sm font-semibold">Final Carousel</h2>
        <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium tabular-nums text-zinc-600">
          {doc.slides.length} / {slots.length}
        </span>
        <div role="group" aria-label="Final Carousel layout" className="ml-auto flex rounded-full bg-zinc-100 p-0.5">
          {(['Full', 'Compact'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={mode === option}
              onClick={() => setMode(option)}
              className={`${buttonClass('secondary', 'sm')} h-7 px-2 text-xs aria-pressed:bg-white aria-pressed:text-brand-700 aria-pressed:shadow-sm sm:h-7`}
            >
              {option}
            </button>
          ))}
        </div>
        <button type="button" className={`${buttonClass('secondary', 'sm')} h-8 px-3 text-xs sm:h-8`} onClick={onAddSlot} disabled={slots.length >= MAX_SLIDES}>
          + Add slot
        </button>
      </div>
      <ol className="flex gap-2 overflow-x-auto px-3 py-2.5 sm:px-4">
        {slots.map((slotId, index) => {
          const slide = slotId ? slidesById.get(slotId) : undefined
          const isDrop = dropTargetIndex === index
          if (!slide) {
            return (
              <li
                key={`empty-${index}`}
                data-final-slot={index}
                className={`group relative shrink-0 border border-dashed p-1 ${full ? 'rounded-2xl' : 'rounded-full'} ${isDrop ? 'border-brand-600 bg-brand-100 ring-2 ring-brand-500' : 'border-zinc-300 bg-zinc-50'}`}
              >
                <button
                  type="button"
                  onClick={() => onPickEmptySlot(index)}
                  className={`${buttonClass('secondary', 'sm')} h-auto justify-start bg-transparent px-0 text-xs text-zinc-500 hover:bg-transparent sm:h-auto ${full ? 'flex-col items-start gap-1 rounded-xl' : 'gap-1.5 pr-6 pl-2'}`}
                >
                  {full ? (
                    <span style={{ width: 118, height: emptyHeight }} className="flex flex-col items-center justify-center gap-1 rounded-xl text-center text-xs text-zinc-500">
                      <span className="text-base font-semibold leading-none">+</span>
                      <span>Drop frame</span>
                    </span>
                  ) : (
                    <span className="flex size-[26px] items-center justify-center rounded-full bg-zinc-200/70 text-xs font-semibold text-zinc-500">+</span>
                  )}
                  <span className={full ? 'px-1 pb-0.5 text-zinc-500' : ''}>Slide {index + 1}</span>
                </button>
                {slots.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove empty Slide ${index + 1} slot`}
                    title="Remove empty slot"
                    onClick={() => onRemoveSlot(index)}
                    className={`${buttonClass('secondary', 'sm')} absolute h-5 w-5 p-0 text-xs sm:h-5 ${full ? 'top-2 right-2 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100' : 'top-1/2 right-1 -translate-y-1/2'}`}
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
              className={`group relative shrink-0 border p-1 ${full ? 'rounded-2xl' : 'rounded-full'} ${isDrop ? 'border-brand-600 bg-brand-100 ring-2 ring-brand-500' : current === slide.id ? 'border-brand-500 bg-brand-50' : 'border-zinc-200 bg-white'}`}
            >
              <button
                type="button"
                aria-current={current === slide.id ? 'true' : undefined}
                onClick={() => onFocus(slide.id)}
                className={`${buttonClass('secondary', 'sm')} h-auto justify-start bg-transparent px-0 text-xs hover:bg-transparent sm:h-auto ${full ? 'flex-col items-start gap-1 rounded-xl' : 'gap-1.5 pr-5'}`}
              >
                <span className={`pointer-events-none block shrink-0 overflow-hidden ${full ? 'rounded-xl' : 'rounded-full'}`}>
                  <CarouselSlide slide={slide} aspect={doc.aspect} width={full ? 118 : 26} photoSrc={(id) => photoUrl(conversionId, id)} />
                </span>
                <span className={full ? 'px-1 pb-0.5' : ''}>Slide {index + 1}</span>
              </button>
              <button
                type="button"
                aria-label={`Remove Slide ${index + 1} from carousel`}
                title="Remove from carousel (leaves slot empty)"
                disabled={(doc.board?.pool.length ?? 0) >= MAX_POOL}
                onClick={() => onUnlink(slide.id)}
                className={`${buttonClass('secondary', 'sm')} absolute h-5 w-5 p-0 text-xs disabled:opacity-0 sm:h-5 ${full ? 'top-2 right-2 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100' : 'top-1/2 right-1 -translate-y-1/2'}`}
              >
                ×
              </button>
            </li>
          )
        })}
      </ol>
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
  const { conversionId } = useSource()
  const slots = finalSlots(doc)
  const slidesById = new Map(doc.slides.map((s) => [s.id, s]))
  const currentSlot = slots.indexOf(slideId)
  const inCarousel = currentSlot >= 0
  const thumbWidth = 28
  const thumbHeight = Math.round(thumbWidth / ASPECT_RATIO[doc.aspect])

  return (
    <div className="mt-3 space-y-2 border-t border-zinc-100 pt-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
        {inCarousel ? 'Final carousel slot' : 'Use in final carousel'}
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
              className={`flex w-full items-center gap-2.5 rounded-xl border px-2 py-1.5 text-left motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 ${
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
                  Slide {index + 1}
                  {isEmpty ? ' (Empty)' : ''}
                </span>
                <span className={`block truncate text-[11px] ${isEmpty ? 'font-medium text-brand-700' : 'text-zinc-500'}`}>
                  {isCurrent
                    ? 'Current slot'
                    : isEmpty
                      ? 'Fill empty slot'
                      : inCarousel
                        ? `Move to Slide ${index + 1}`
                        : 'Replace · current stays on board'}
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
          disabled={slots.length >= MAX_SLIDES}
          onClick={onAppendSlot}
          className="flex w-full items-center gap-2.5 rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 px-2 py-1.5 text-left motion-safe:transition-colors hover:border-brand-500 hover:bg-brand-50/50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span
            style={{ width: thumbWidth, height: thumbHeight }}
            className="flex shrink-0 items-center justify-center rounded-md border border-dashed border-zinc-300 bg-white text-xs font-semibold text-zinc-500"
          >
            +
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-zinc-900">Add as Slide {slots.length + 1}</span>
            <span className="block truncate text-[11px] text-zinc-500">Append a new slot</span>
          </span>
        </button>
      </div>
      {inCarousel && (
        <button
          type="button"
          disabled={(doc.board?.pool.length ?? 0) >= MAX_POOL}
          onClick={onRemoveFromCarousel}
          className={`${buttonClass('secondary', 'sm')} w-full`}
        >
          Remove from carousel
        </button>
      )}
    </div>
  )
}
