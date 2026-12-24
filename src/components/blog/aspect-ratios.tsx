import { useState } from 'react'
import { useI18n } from '#/i18n/react'

// Sizes a 1080px-wide feed photo takes at each ratio Instagram keeps at full resolution (Help Center, Dec 2026).
const RATIOS = [
  { label: '1.91:1', name: 'blogPage.ratioLandscape', w: 1080, h: 566 },
  { label: '1:1', name: 'blogPage.ratioSquare', w: 1080, h: 1080 },
  { label: '4:5', name: 'blogPage.ratioPortrait', w: 1080, h: 1350 },
  { label: '3:4', name: 'blogPage.ratioTallest', w: 1080, h: 1440 },
] as const

/** The carousel sizes side by side, drawn to scale. Pick one to see its pixels. */
export function AspectRatios({ initial = '4:5' }: { initial?: (typeof RATIOS)[number]['label'] }) {
  const { t } = useI18n()
  const [picked, setPicked] = useState<string>(initial)
  const current = RATIOS.find((r) => r.label === picked) ?? RATIOS[2]
  return (
    <figure dir="ltr" className="mt-8 rounded-3xl border border-zinc-200 p-6 sm:p-8">
      {/* Every ratio is 1080 wide, so equal columns at each ratio draw the four to scale. */}
      <div className="mx-auto grid max-w-md grid-cols-4 items-end gap-3 sm:gap-5" aria-hidden>
        {RATIOS.map((r) => (
          <div
            key={r.label}
            style={{ aspectRatio: `${r.w} / ${r.h}` }}
            className={`flex items-center justify-center rounded-xl border-2 text-xs font-semibold transition-colors motion-reduce:transition-none ${r.label === picked ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-zinc-200 bg-zinc-50 text-zinc-400'}`}
          >
            {r.label}
          </div>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap justify-center gap-2" role="group" aria-label={t('blogPage.ratio')}>
        {RATIOS.map((r) => (
          <button
            key={r.label}
            type="button"
            aria-pressed={r.label === picked}
            onClick={() => setPicked(r.label)}
            className={`h-9 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${r.label === picked ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-200 text-zinc-600 hover:border-zinc-400 hover:text-zinc-950'}`}
          >
            {r.label}
          </button>
        ))}
      </div>
      <figcaption className="mt-4 text-center text-base text-zinc-600" aria-live="polite">
        <bdi className="font-semibold text-zinc-950">{t(current.name)}</bdi> · {current.w}×{current.h} {'px'}
      </figcaption>
    </figure>
  )
}
