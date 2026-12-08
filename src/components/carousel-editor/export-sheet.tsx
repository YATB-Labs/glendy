// Export and download (docs/design/carousel-editor.md, "Export and download"): the slides in order and their size,
// then one export of the saved revision, polled until its zip is ready, and the download.
import { useEffect, useState, type CSSProperties } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, buttonClass } from '#/components/ui'
import type { ExportError } from '#/lib/carousel'
import { EXPORT_SIZE, type Aspect, type CarouselDoc } from '#/lib/carousel-doc'
import type { CarouselSync } from '#/lib/carousel-sync'
import type { ExportView } from '#/server/carousel/exports'
import { fetchExport, startExport } from '#/server/carousel/functions'
import { useSource } from './shared'
import { siteConfig } from '#/lib/site'

const BEST_FOR: Record<Aspect, string> = {
  '4:5': 'best for Instagram and Facebook',
  '1:1': 'best for square grids and Facebook',
  '9:16': 'best for TikTok photo posts and Stories',
}

type Failure = ExportError | 'not_found' | 'not_draft' | 'unreachable'

const FAILURE_COPY: Record<Failure, string> = {
  render_failed: "A slide didn't finish drawing.",
  unknown: `Something went wrong on ${siteConfig.name}'s side.`,
  not_found: 'This carousel is gone. It may have been deleted.',
  not_draft: "This carousel can't be exported right now.",
  unreachable: `${siteConfig.name} couldn't reach the server.`,
}

type Step = { at: 'start' } | { at: 'rendering' } | { at: 'ready'; export: ExportView } | { at: 'failed'; error: Failure }

/** Starts the zip's download, which the export route sends as an attachment, so the editor stays put. */
function download(url: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = ''
  link.click()
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function ExportSheet({ carouselId, doc, sync, onClose }: { carouselId: string; doc: CarouselDoc; sync: CarouselSync; onClose: () => void }) {
  const { conversionId, brandId } = useSource()
  const [step, setStep] = useState<Step>({ at: 'start' })
  const [width, height] = EXPORT_SIZE[doc.aspect]
  const count = `${doc.slides.length} ${doc.slides.length === 1 ? 'slide' : 'slides'}`

  async function run() {
    setStep({ at: 'rendering' })
    try {
      // The export renders what the server has, so the last edit goes first.
      await sync.whenSaved()
      const started = await startExport({ data: { carouselId, revision: sync.getState().revision } })
      if (!started.ok) return setStep({ at: 'failed', error: started.error })
      let current = started.export
      while (current.status === 'rendering') {
        await wait(1000)
        const polled = await fetchExport({ data: { exportId: current.id } })
        if (!polled.ok) return setStep({ at: 'failed', error: polled.error })
        current = polled.export
      }
      if (current.status === 'failed' || !current.zipUrl) return setStep({ at: 'failed', error: current.errorCode ?? 'unknown' })
      download(current.zipUrl)
      setStep({ at: 'ready', export: current })
    } catch {
      setStep({ at: 'failed', error: 'unreachable' })
    }
  }

  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [onClose])

  const closeButton = (
    <button type="button" onClick={onClose} className={buttonClass('secondary')}>
      Keep editing
    </button>
  )
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-zinc-900/30 sm:items-center sm:p-6" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="export-heading" className={`relative w-full max-w-lg p-6 max-sm:rounded-b-none sm:p-8 ${CARD}`}>
        {step.at === 'ready' ? (
          <div className="flex flex-col items-center text-center">
            {step.export.first && <Confetti />}
            <GlendyMark size={72} mood="happy" />
            <h2 id="export-heading" className="mt-4 text-xl font-semibold tracking-tight">
              {step.export.first ? 'Your first carousel is ready' : 'Your carousel is ready'}
            </h2>
            <p className="mt-1 text-sm text-zinc-600">
              {count} as {width} × {height} JPEGs in one zip. The download has started.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <a href={step.export.zipUrl ?? undefined} download className={buttonClass('primary')}>
                Download .zip
              </a>
              {closeButton}
            </div>
          </div>
        ) : (
          <>
            <h2 id="export-heading" className="text-xl font-semibold tracking-tight">
              Export
            </h2>
            <p className="mt-1 text-sm text-zinc-600">
              {doc.aspect} · {width} × {height} JPEG · {BEST_FOR[doc.aspect]}
            </p>
            <ol aria-label="Slides in order" className="mt-5 flex gap-3 overflow-x-auto pb-2">
              {doc.slides.map((s, i) => (
                <li key={s.id} className="shrink-0">
                  <div className="overflow-hidden rounded-xl">
                    <CarouselSlide slide={s} aspect={doc.aspect} width={88} photoSrc={(id) => photoUrl(conversionId, id, brandId)} />
                  </div>
                  <span className="mt-1 block text-center text-xs text-zinc-500 tabular-nums">{String(i + 1).padStart(2, '0')}.jpg</span>
                </li>
              ))}
            </ol>
            {step.at === 'failed' && (
              <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
                {siteConfig.name} couldn't export your carousel. {FAILURE_COPY[step.error]} Your slides are unchanged, so try again.
              </p>
            )}
            <p role="status" className="mt-4 text-sm text-zinc-600 empty:hidden">
              {step.at === 'rendering' ? `Drawing ${count} at full size. A few seconds each.` : ''}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button type="button" onClick={() => void run()} disabled={step.at === 'rendering'} className={buttonClass('primary')}>
                {step.at === 'rendering' ? 'Exporting…' : step.at === 'failed' ? 'Try again' : 'Export and download'}
              </button>
              {closeButton}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// Brand colors and neutrals only, as classes, so the palette stays in styles.css.
const CONFETTI = ['bg-brand-500', 'bg-brand-100', 'bg-amber-300', 'bg-pink-400', 'bg-emerald-400', 'bg-brand-600']

/** A one-time burst from behind the mascot, for the brand's first export. Hidden when motion is reduced. */
function Confetti() {
  return (
    <div aria-hidden className="pointer-events-none absolute top-16 left-1/2 hidden motion-safe:block">
      {Array.from({ length: 18 }, (_, i) => {
        const angle = Math.PI * (0.1 + (0.8 * i) / 17)
        const reach = 110 + (i % 3) * 40
        const style = { '--to-x': `${Math.cos(angle) * reach * -1}px`, '--to-y': `${Math.sin(angle) * -reach + 90}px`, '--spin': `${(i % 2 ? 1 : -1) * (180 + i * 25)}deg` } as CSSProperties
        return <span key={i} className={`absolute size-2 animate-confetti rounded-[2px] ${CONFETTI[i % CONFETTI.length]}`} style={style} />
      })}
    </div>
  )
}
