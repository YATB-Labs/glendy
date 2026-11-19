// The source video, floating over the canvas as a reference while the creator edits. It plays on its own and never
// changes a slide; picking a slide's moment stays with the frame timeline.
import { useState } from 'react'
import { useSource } from './shared'

export function SourcePlayer({ compact }: { compact: boolean }) {
  const { videoUrl } = useSource()
  // Open on desktop and a pill on phones until the creator picks; the layout is only known after the first render.
  const [chosen, setOpen] = useState<boolean | null>(null)
  const open = chosen ?? !compact
  if (!videoUrl) return null
  const place = compact ? 'bottom-3 left-3' : 'top-20 left-4'
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`absolute z-10 ${place} flex h-10 items-center gap-2 rounded-full border border-zinc-100 bg-white pr-4 pl-3 text-sm font-medium text-zinc-700 shadow-soft hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500`}
      >
        <span aria-hidden className="text-brand-600">
          ▶
        </span>
        Your video
      </button>
    )
  }
  return (
    <section aria-label="Your video" className={`absolute z-10 ${place} w-44 rounded-3xl border border-zinc-100 bg-white p-2 shadow-soft`}>
      <div className="flex items-center justify-between pb-1.5 pl-2">
        <h2 className="text-xs font-semibold text-zinc-700">Your video</h2>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Hide your video"
          className="flex size-7 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          –
        </button>
      </div>
      <video src={videoUrl} controls playsInline preload="metadata" className="max-h-[42vh] w-full rounded-2xl bg-zinc-900" />
    </section>
  )
}
