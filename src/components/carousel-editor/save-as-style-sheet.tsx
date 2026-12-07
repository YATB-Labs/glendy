// Save as style (docs/design/carousel-boards.md, "Save as style"): the carousel's slides become a style's reference
// images, in a new style the creator names or one of the brand's. The export draws them; the sheet polls it until the
// style holds them, then links to the style.
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { Sheet, SheetHeader } from '#/components/sheet'
import { StyleCover } from '#/components/styles'
import { FormError, INPUT, Picker, buttonClass } from '#/components/ui'
import type { ExportError } from '#/lib/carousel'
import type { CarouselDoc } from '#/lib/carousel-doc'
import type { CarouselSync } from '#/lib/carousel-sync'
import { plural } from '#/lib/format'
import { siteConfig } from '#/lib/site'
import { MAX_IMAGES, MAX_TITLE, STYLE_ERROR_COPY, UNTITLED } from '#/lib/styles'
import type { ExportView } from '#/server/carousel/exports'
import { fetchExport } from '#/server/carousel/functions'
import { fetchStyles, saveCarouselAsStyle } from '#/server/styles/functions'
import type { SaveAsStyleError } from '#/server/styles/save-as-style'
import type { StyleListItem } from '#/server/styles/styles'

const name = siteConfig.name

type Failure = SaveAsStyleError | ExportError | 'unreachable'

const FAILURE_COPY: Record<Failure, string> = {
  not_found: 'The carousel or the style is gone. It may have been deleted.',
  not_draft: "This carousel can't be saved right now.",
  too_many_styles: STYLE_ERROR_COPY.too_many_styles,
  too_long: `Style names are ${MAX_TITLE} characters at most. Shorten it and try again.`,
  render_failed: "A slide didn't finish drawing.",
  unknown: `Something went wrong on ${name}'s side.`,
  unreachable: `${name} couldn't reach the server.`,
}

type Step = { at: 'choose' } | { at: 'drawing' } | { at: 'saving' } | { at: 'done'; styleId: string; title: string; added: number; total: number }

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** What the save did, plainly: every slide, some until the style filled, or none because it was full. */
export function savedLine(added: number, total: number) {
  if (added === 0) return `That style already has ${MAX_IMAGES} images, so nothing was added. Remove one from it to make room.`
  if (added < total) return `Added ${added} of ${total} slides; the style is full.`
  return `Added ${plural(added, 'slide')}.`
}

export function SaveAsStyleSheet({ carouselId, brandId, doc, sync, onClose }: { carouselId: string; brandId: string; doc: CarouselDoc; sync: CarouselSync; onClose: () => void }) {
  const [kind, setKind] = useState<'new' | 'existing'>('new')
  // One id while the sheet is open, so Try again saves into the same new style.
  const [newId] = useState(() => crypto.randomUUID())
  const [title, setTitle] = useState(doc.title.slice(0, MAX_TITLE))
  const [styles, setStyles] = useState<StyleListItem[] | null>(null)
  const [picked, setPicked] = useState('')
  const [step, setStep] = useState<Step>({ at: 'choose' })
  const [error, setError] = useState<Failure | null>(null)

  useEffect(() => {
    let live = true
    void fetchStyles({ data: { brandId } }).then(
      (r) => live && setStyles(r.ok ? r.styles : []),
      () => live && setStyles([]),
    )
    return () => {
      live = false
    }
  }, [brandId])

  const target = kind === 'new' ? ({ kind, styleId: newId, title } as const) : ({ kind, styleId: picked } as const)
  const targetTitle = kind === 'new' ? title.trim() || UNTITLED : (styles?.find((s) => s.id === picked)?.title ?? '')
  const busy = step.at === 'drawing' || step.at === 'saving'
  // A closed sheet stops polling and never saves again behind a newer one.
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  async function save() {
    setError(null)
    setStep({ at: 'drawing' })
    const fail = (failure: Failure) => (setError(failure), setStep({ at: 'choose' }))
    try {
      // The export draws what the server has, so the last edit goes first.
      await sync.whenSaved()
      const input = { carouselId, revision: sync.getState().revision, target }
      const started = await saveCarouselAsStyle({ data: input })
      if (!started.ok) return fail(started.error)
      let current: ExportView = started.export
      while (current.status === 'rendering') {
        await wait(1000)
        if (!open.current) return
        const polled = await fetchExport({ data: { exportId: current.id } })
        if (!polled.ok) return fail(polled.error)
        current = polled.export
      }
      if (current.status === 'failed') return fail(current.errorCode ?? 'unknown')
      let added = current.style?.id === target.styleId ? current.style.added : null
      if (added == null) {
        // Drawn, and no copy recorded for this style: saving again copies it now, or reads the copy the Workflow made.
        if (!open.current) return
        setStep({ at: 'saving' })
        const again = await saveCarouselAsStyle({ data: input })
        if (!again.ok) return fail(again.error)
        current = again.export
        added = again.added
      }
      if (added == null) return fail('unknown')
      setStep({ at: 'done', styleId: target.styleId, title: targetTitle, added, total: current.images.length })
    } catch {
      fail('unreachable')
    }
  }

  const count = plural(doc.slides.length, 'slide')
  const closeButton = (
    <button type="button" onClick={onClose} className={buttonClass('secondary')}>
      Keep editing
    </button>
  )
  return (
    <Sheet open onClose={onClose} labelledBy="save-as-style-heading">
      <SheetHeader id="save-as-style-heading" eyebrow="Carousel Styles" title="Save as style" onClose={onClose} />
      {step.at === 'done' ? (
        <div className="flex flex-col items-center px-6 pt-6 pb-8 text-center">
          <GlendyMark size={72} mood={step.added ? 'happy' : 'idle'} />
          <h3 className="mt-4 text-xl font-semibold tracking-tight">{step.added ? `Saved to “${step.title}”` : `“${step.title}” is full`}</h3>
          <p role="status" className="mt-1 text-sm text-zinc-600">
            {savedLine(step.added, step.total)}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link to="/styles/$styleId" params={{ styleId: step.styleId }} className={buttonClass('primary')}>
              Open the style
            </Link>
            {closeButton}
          </div>
        </div>
      ) : (
        <div className="space-y-5 px-6 pt-2 pb-8">
          <p className="text-sm text-zinc-600">
            {name} draws your {count} at full size and keeps them as a style's reference images, so new carousels can follow their look. A style holds up to {MAX_IMAGES}.
          </p>
          <fieldset disabled={busy} className="space-y-4">
            <legend className="sr-only">Where to save</legend>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="radio" name="save-as-style-target" checked={kind === 'new'} onChange={() => setKind('new')} className="size-4 accent-brand-600" />
              New style
            </label>
            {kind === 'new' && (
              <label className="block pl-6 text-sm">
                <span className="mb-1.5 block font-medium text-zinc-700">Style name</span>
                <input value={title} onChange={(e) => setTitle(e.currentTarget.value)} maxLength={MAX_TITLE} placeholder={UNTITLED} className={INPUT} />
              </label>
            )}
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="radio"
                name="save-as-style-target"
                checked={kind === 'existing'}
                onChange={() => setKind('existing')}
                disabled={styles?.length === 0}
                className="size-4 accent-brand-600"
              />
              Add to an existing style
            </label>
            {kind === 'existing' && (
              <div className="pl-6">
                <Picker
                  label="Style"
                  value={picked}
                  onChange={setPicked}
                  placeholder={styles ? 'Pick a style' : 'Loading your styles…'}
                  disabled={busy}
                  options={(styles ?? []).map((s) => ({
                    value: s.id,
                    label: s.title,
                    detail: s.imageCount >= MAX_IMAGES ? `Full, ${MAX_IMAGES} of ${MAX_IMAGES} images` : `${s.imageCount} of ${MAX_IMAGES} images`,
                    disabled: s.imageCount >= MAX_IMAGES,
                    icon: s.fan[0] ? <StyleCover styleId={s.id} tile={s.fan[0]} /> : undefined,
                  }))}
                />
              </div>
            )}
          </fieldset>
          {error && <FormError message={`${name} couldn't save your slides. ${FAILURE_COPY[error]}`} />}
          <p role="status" className="text-sm text-zinc-600 empty:hidden">
            {step.at === 'drawing' ? `Drawing ${count} at full size. A few seconds each.` : step.at === 'saving' ? `Adding them to “${targetTitle}”…` : ''}
          </p>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => void save()} disabled={busy || (kind === 'existing' && !picked)} className={buttonClass('primary')}>
              {busy ? 'Saving…' : error ? 'Try again' : 'Save as style'}
            </button>
            {closeButton}
          </div>
        </div>
      )}
    </Sheet>
  )
}
