import { createFileRoute, notFound } from '@tanstack/react-router'
import { useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, buttonClass } from '#/components/ui'
import { MOODS, type Mood } from '#/lib/mascot'

// A dev-only playground for GlendyMark: every mood, the morph between them, sizes, and the trace over the source art.
export const Route = createFileRoute('/dev/mascot')({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound()
  },
  component: MascotPlayground,
})

const SIZES = [16, 24, 32, 48]

function MascotPlayground() {
  const [mood, setMood] = useState<Mood>('idle')
  const [animated, setAnimated] = useState(true)
  return (
    <main className="mx-auto max-w-5xl space-y-10 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Mascot playground</h1>
        <p className="mt-1 text-sm text-zinc-600">
          <code>GlendyMark</code> drawn from <code>src/lib/mascot.ts</code>. Dev only.
        </p>
      </div>

      <section className={`p-6 sm:p-8 ${CARD}`}>
        <h2 className="text-lg font-semibold tracking-tight">Switch moods</h2>
        <p className="mt-1 text-sm text-zinc-600">Each change blends from wherever the mascot is.</p>
        <div className="mt-6 flex flex-col items-center gap-6 sm:flex-row sm:items-start">
          <GlendyMark size={220} mood={mood} animated={animated} alt={`Glendy, ${mood}`} />
          <div className="flex flex-wrap gap-2">
            {MOODS.map((m) => (
              <button key={m} type="button" onClick={() => setMood(m)} aria-pressed={m === mood} className={buttonClass(m === mood ? 'primary' : 'secondary', 'sm')}>
                {m}
              </button>
            ))}
            <button type="button" onClick={() => setAnimated(!animated)} className={buttonClass('secondary', 'sm')}>
              {animated ? 'Hold still' : 'Animate'}
            </button>
          </div>
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold tracking-tight">Every mood</h2>
        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {MOODS.map((m) => (
            <div key={m} data-testid={`mood-${m}`} className={`flex flex-col items-center p-5 ${CARD}`}>
              <GlendyMark size={120} mood={m} />
              <p className="mt-2 text-sm font-medium">{m}</p>
              <div className="mt-3 flex items-end gap-2">
                {SIZES.map((s) => (
                  <GlendyMark key={s} size={s} mood={m} />
                ))}
              </div>
              <div className="mt-3 flex items-center gap-2 text-xs text-zinc-500">
                <GlendyMark size={40} mood={m} animated={false} />
                still
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold tracking-tight">Trace</h2>
        <p className="mt-1 text-sm text-zinc-600">The source art, the code, and the code at half opacity over the art.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <figure className={`p-4 ${CARD}`}>
            <img src="/brand/glendy-1024.png" alt="The source mascot art" className="w-full" />
            <figcaption className="mt-2 text-center text-xs text-zinc-500">public/brand/glendy-1024.png</figcaption>
          </figure>
          <figure className={`p-4 ${CARD}`}>
            <GlendyMark size={400} animated={false} className="h-auto w-full" />
            <figcaption className="mt-2 text-center text-xs text-zinc-500">GlendyMark</figcaption>
          </figure>
          <figure className={`p-4 ${CARD}`}>
            <div className="relative">
              <img src="/brand/glendy-1024.png" alt="" className="w-full" />
              <GlendyMark size={400} animated={false} className="absolute inset-0 h-auto w-full opacity-50" />
            </div>
            <figcaption className="mt-2 text-center text-xs text-zinc-500">overlay</figcaption>
          </figure>
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold tracking-tight">Tones</h2>
        <div className="mt-4 flex gap-6">
          <GlendyMark size={72} tone="brand" />
          <GlendyMark size={72} tone="muted" />
        </div>
      </section>
    </main>
  )
}
