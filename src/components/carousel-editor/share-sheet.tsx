// Share (docs/design/carousel-editor.md, "Export and download"): the slides in order to pick from, their size, then one
// export of the saved revision, polled until it is ready, and the download of the picked slides.
import { useEffect, useState, type CSSProperties } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, Picker, buttonClass } from '#/components/ui'
import type { ExportError } from '#/lib/carousel'
import { ASPECTS, EXPORT_SIZE, type Aspect, type CarouselDoc } from '#/lib/carousel-doc'
import type { CarouselSync } from '#/lib/carousel-sync'
import type { ExportView } from '#/server/carousel/exports'
import { fetchExport, startExport } from '#/server/carousel/functions'
import { ASPECT_NAMES } from './chrome'
import { useSource } from './shared'
import { siteConfig } from '#/lib/site'

type Failure = ExportError | 'not_found' | 'not_draft' | 'unreachable'

const FAILURE_COPY: Record<Failure, string> = {
  render_failed: "A slide didn't finish drawing.",
  unknown: `Something went wrong on ${siteConfig.name}'s side.`,
  not_found: 'This carousel is gone. It may have been deleted.',
  not_draft: "This carousel can't be exported right now.",
  unreachable: `${siteConfig.name} couldn't reach the server.`,
}

type Step = { at: 'start' } | { at: 'rendering' } | { at: 'ready'; export: ExportView } | { at: 'failed'; error: Failure }

/** Where the picked slides (0-based, sorted) download from: the whole zip, a zip of some, or one JPEG. */
function downloadUrl(done: ExportView, slides: number[]) {
  const image = slides.length === 1 ? done.images.find((i) => i.ordinal === slides[0]) : undefined
  if (image) return `${image.url}?download=1`
  return slides.length === done.images.length ? done.zipUrl : `${done.zipUrl}?slides=${slides.join(',')}`
}

/** Starts a download, which the export routes send as an attachment, so the editor stays put. */
function download(url: string | null) {
  if (!url) return
  const link = document.createElement('a')
  link.href = url
  link.download = ''
  link.click()
}

const downloadLabel = (n: number) => (n === 0 ? 'Pick a slide' : n === 1 ? 'Download slide' : `Download ${n} slides (.zip)`)

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function ShareSheet({
  carouselId,
  doc,
  sync,
  onAspect,
  onClose,
}: {
  carouselId: string
  doc: CarouselDoc
  sync: CarouselSync
  onAspect: (aspect: Aspect) => void
  onClose: () => void
}) {
  const { conversionId } = useSource()
  const [step, setStep] = useState<Step>({ at: 'start' })
  const total = doc.slides.length
  const [picked, setPicked] = useState(() => doc.slides.map((_, i) => i))
  const [width, height] = EXPORT_SIZE[doc.aspect]
  const count = `${total} ${total === 1 ? 'slide' : 'slides'}`
  const rendering = step.at === 'rendering'
  const toggle = (i: number) => setPicked((now) => (now.includes(i) ? now.filter((n) => n !== i) : [...now, i].sort((a, b) => a - b)))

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
      download(downloadUrl(current, picked))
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
      <div role="dialog" aria-modal="true" aria-labelledby="share-heading" className={`relative w-full max-w-lg p-6 max-sm:rounded-b-none sm:p-8 ${CARD}`}>
        {step.at === 'ready' ? (
          <div className="flex flex-col items-center text-center">
            {step.export.first && <Confetti />}
            <GlendyMark size={72} mood="happy" />
            <h2 id="share-heading" className="mt-4 text-xl font-semibold tracking-tight">
              {step.export.first ? 'Your first carousel is ready' : 'Your carousel is ready'}
            </h2>
            <p className="mt-1 text-sm text-zinc-600">
              {picked.length === 1 ? `1 slide as a ${width} × ${height} JPEG.` : `${picked.length} slides as ${width} × ${height} JPEGs in one zip.`} The download has started.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <a href={downloadUrl(step.export, picked) ?? undefined} download className={buttonClass('primary')}>
                {downloadLabel(picked.length)}
              </a>
              {closeButton}
            </div>
          </div>
        ) : (
          <>
            <h2 id="share-heading" className="text-xl font-semibold tracking-tight">
              Share
            </h2>
            <div className="mt-4 flex items-center justify-end gap-3 text-sm text-zinc-600">
              <span aria-live="polite" className="tabular-nums">
                {picked.length} of {total}
              </span>
              <button type="button" disabled={rendering} onClick={() => setPicked(picked.length === total ? [] : doc.slides.map((_, i) => i))} className={buttonClass('secondary', 'sm')}>
                {picked.length === total ? 'Select none' : 'Select all'}
              </button>
            </div>
            <ol aria-label="Slides in order" className="mt-3 flex gap-3 overflow-x-auto p-1 pb-2">
              {doc.slides.map((s, i) => {
                const on = picked.includes(i)
                return (
                  <li key={s.id} className="shrink-0">
                    <button
                      type="button"
                      aria-pressed={on}
                      aria-label={`Slide ${i + 1}`}
                      disabled={rendering}
                      onClick={() => toggle(i)}
                      className="relative block cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-default"
                    >
                      <div className={`overflow-hidden rounded-xl ring-2 motion-safe:transition ${on ? 'ring-brand-500' : 'opacity-40 ring-transparent'}`}>
                        <CarouselSlide slide={s} aspect={doc.aspect} width={88} photoSrc={(id) => photoUrl(conversionId, id)} />
                      </div>
                      <span aria-hidden className={`absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full ${on ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-zinc-300'}`}>
                        {on && (
                          <svg viewBox="0 0 16 16" className="size-3 fill-none stroke-current stroke-[2.5] [stroke-linecap:round] [stroke-linejoin:round]">
                            <path d="m3.5 8.5 3 3 6-7" />
                          </svg>
                        )}
                      </span>
                      <span className="mt-1 block text-center text-xs text-zinc-500 tabular-nums">{String(i + 1).padStart(2, '0')}.jpg</span>
                    </button>
                  </li>
                )
              })}
            </ol>
            <div className="mt-3 flex items-end gap-3">
              <Picker
                label="Size"
                compact
                disabled={rendering}
                value={doc.aspect}
                options={ASPECTS.map((a) => ({ value: a, label: `${a} ${ASPECT_NAMES[a]}`, detail: EXPORT_SIZE[a].join(' × ') }))}
                onChange={(value) => onAspect(value as Aspect)}
              />
              <span className="pb-3 text-xs text-zinc-500 tabular-nums sm:pb-2.5">
                {width} × {height} JPEG
              </span>
            </div>
            {step.at === 'failed' && (
              <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
                {siteConfig.name} couldn't export your carousel. {FAILURE_COPY[step.error]} Your slides are unchanged, so try again.
              </p>
            )}
            <p role="status" className="mt-4 text-sm text-zinc-600 empty:hidden">
              {rendering ? `Drawing ${count} at full size. A few seconds each.` : ''}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button type="button" onClick={() => void run()} disabled={rendering || picked.length === 0} className={buttonClass('primary')}>
                {rendering ? 'Exporting…' : step.at === 'failed' ? 'Try again' : downloadLabel(picked.length)}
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
