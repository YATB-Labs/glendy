// Share (docs/design/carousel-editor.md, "Export and download"): the slides in order to pick from, then one export of
// the saved revision at the carousel's own shape, polled until it is ready, and the download of the picked slides.
import { useState } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { Button, buttonClass } from '#/components/ui'
import { EXPORT_SIZE, type CarouselDoc } from '#/lib/carousel-doc'
import type { CarouselSync } from '#/lib/carousel-sync'
import { siteConfig } from '#/lib/site'
import type { ExportView } from '#/server/carousel/exports'
import { Confetti } from './confetti'
import { FAILURE_COPY, renderExport, type Failure } from './share-export'
import { useSource } from './shared'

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

export function ShareSheet({ carouselId, doc, sync, onClose }: { carouselId: string; doc: CarouselDoc; sync: CarouselSync; onClose: () => void }) {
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
    const done = await renderExport(carouselId, sync)
    if (!done.ok) return setStep({ at: 'failed', error: done.error })
    download(downloadUrl(done.export, picked))
    setStep({ at: 'ready', export: done.export })
  }

  return (
    <Dialog labelledBy="share-heading" onClose={onClose}>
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
          <a href={downloadUrl(step.export, picked) ?? undefined} download className={`mt-6 w-full ${buttonClass('primary')}`}>
            {downloadLabel(picked.length)}
          </a>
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
          {step.at === 'failed' && (
            <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
              {siteConfig.name} couldn't export your carousel. {FAILURE_COPY[step.error]} Your slides are unchanged, so try again.
            </p>
          )}
          <p role="status" className="mt-4 text-sm text-zinc-600 empty:hidden">
            {rendering ? `Drawing ${count} at full size. A few seconds each.` : ''}
          </p>
          <Button onClick={() => void run()} disabled={rendering || picked.length === 0} className="mt-6">
            {rendering ? 'Exporting…' : step.at === 'failed' ? 'Try again' : downloadLabel(picked.length)}
          </Button>
        </>
      )}
    </Dialog>
  )
}
