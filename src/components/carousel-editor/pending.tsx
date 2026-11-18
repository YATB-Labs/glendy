// The editor shell while the draft is written, or after it failed (docs/design/carousel-editor.md, "The editor"):
// the header, and skeleton slides behind a card.
import { CarouselFailedCard } from '#/components/carousel'
import { CARD, GlendyMark } from '#/components/ui'
import type { CarouselView } from '#/server/carousel/carousels'
import { SHELL, TopBar } from './chrome'
import { siteConfig } from '#/lib/site'

const STEPS = ['Reading what you said', 'Writing your slides', 'Saving a photo for each slide']

type PendingProps = {
  carousel: CarouselView
  /** The conversion's carousels, newest first, for the title menu. */
  carousels: CarouselView[]
  /** "My video · TikTok · 0:48", under the generating card. */
  videoLine: string
}

export function Pending({ carousel, carousels, videoLine }: PendingProps) {
  const failed = carousel.status === 'failed'
  return (
    <div className={SHELL}>
      <TopBar carousel={carousel} carousels={carousels} title={carousel.title || (failed ? 'Untitled carousel' : 'Writing your slides…')} />
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-zinc-50 p-6">
        <ul aria-hidden className="absolute inset-0 flex items-center justify-center gap-10">
          {[0, 1, 2, 3, 4].map((i) => (
            <li key={i} className={`aspect-[4/5] w-56 shrink-0 rounded-2xl bg-zinc-100 ${failed ? '' : 'motion-safe:animate-pulse'}`} />
          ))}
        </ul>
        <div className="relative">
          {failed ? (
            <CarouselFailedCard carousel={carousel} className="max-w-md" />
          ) : (
            <div className={`max-w-md p-6 sm:p-8 ${CARD}`}>
              <div className="flex items-center gap-4">
                <GlendyMark size={56} className="motion-safe:animate-bob" />
                <div className="min-w-0">
                  <h1 className="text-xl font-semibold tracking-tight">{siteConfig.name}'s writing your slides</h1>
                  <p className="mt-0.5 truncate text-sm text-zinc-600">{videoLine}</p>
                </div>
              </div>
              <ol aria-label="Progress" className="mt-6 space-y-3">
                {STEPS.map((label, i) => (
                  <li key={label} aria-current={i === 1 ? 'step' : undefined} className={`flex items-center gap-3 text-sm ${i === 1 ? 'font-semibold' : i < 1 ? 'text-zinc-600' : 'text-zinc-500'}`}>
                    <span aria-hidden className={`flex size-6 items-center justify-center rounded-full text-xs ${i < 1 ? 'bg-emerald-50 text-emerald-800' : i === 1 ? 'bg-brand-600 text-white' : 'bg-zinc-100'}`}>
                      {i < 1 ? '✓' : i === 1 ? '•' : ''}
                    </span>
                    {label}
                  </li>
                ))}
              </ol>
              <p className="mt-6 text-sm text-zinc-600">About a minute. You can leave this page.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
