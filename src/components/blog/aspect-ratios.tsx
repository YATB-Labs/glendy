import { useState } from 'react'

// Sizes a 1080px-wide feed photo takes at each ratio Instagram keeps at full resolution (Help Center, Dec 2026).
const RATIOS = [
  { label: '1.91:1', name: 'Landscape', w: 1080, h: 566 },
  { label: '1:1', name: 'Square', w: 1080, h: 1080 },
  { label: '4:5', name: 'Portrait', w: 1080, h: 1350 },
  { label: '3:4', name: 'Tallest', w: 1080, h: 1440 },
] as const

/** The carousel sizes side by side, drawn to scale. Pick one to see its pixels. */
export function AspectRatios({ initial = '4:5' }: { initial?: (typeof RATIOS)[number]['label'] }) {
  const [picked, setPicked] = useState<string>(initial)
  const current = RATIOS.find((r) => r.label === picked) ?? RATIOS[2]
  return (
    <figure className="mt-8 rounded-3xl border border-zinc-200 p-6 sm:p-8">
      <div className="flex h-56 items-end justify-center gap-3 sm:h-72 sm:gap-6" aria-hidden>
        {RATIOS.map((r) => (
          <div
            key={r.label}
            style={{ aspectRatio: `${r.w} / ${r.h}`, height: `${(r.h / 1440) * 100}%` }}
            className={`flex items-center justify-center rounded-xl border-2 text-xs font-semibold transition-colors motion-reduce:transition-none ${r.label === picked ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-zinc-200 bg-zinc-50 text-zinc-400'}`}
          >
            {r.label}
          </div>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap justify-center gap-2" role="group" aria-label="Aspect ratio">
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
        <span className="font-semibold text-zinc-950">{current.name}</span> · {current.w}×{current.h} px
      </figcaption>
    </figure>
  )
}
