import { useRef, type Ref } from 'react'
import { CARD } from '#/components/ui'
import { siteConfig } from '#/lib/site'
import { GlendyChat, type GlendyChatProps } from './glendy-chat'

type Props = Omit<GlendyChatProps, 'spotlight' | 'placeholder'> & {
  open: boolean
  onOpenChange: (open: boolean) => void
  slideId: string | null
  inputRef: Ref<HTMLInputElement>
}

export function GlendySpotlight({ open, onOpenChange, slideId, inputRef, ...chat }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const context = chat.carousel.slides.findIndex((slide) => slide.id === slideId)
  return (
    <div
      ref={root}
      className={`absolute inset-x-2 bottom-3 z-20 mx-auto max-w-lg sm:inset-x-5 motion-safe:transition-[border-radius] ${CARD} ${open ? '' : 'rounded-full'}`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return
        event.preventDefault()
        event.stopPropagation()
        onOpenChange(false)
        root.current?.querySelector<HTMLButtonElement>('button[aria-controls]')?.focus()
      }}
    >
      <GlendyChat
        {...chat}
        placeholder={`Ask ${siteConfig.name}…`}
        spotlightInputRef={inputRef}
        spotlight={{
          open,
          onOpen: () => onOpenChange(true),
          onClose: () => {
            onOpenChange(false)
            root.current?.querySelector<HTMLButtonElement>('button[aria-controls]')?.focus()
          },
          context: context >= 0 ? `Slide ${context + 1}` : 'Carousel',
          slideId,
        }}
      />
    </div>
  )
}
