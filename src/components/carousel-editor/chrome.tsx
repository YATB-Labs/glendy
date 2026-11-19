// The editor's header (docs/design/carousel-editor.md, "Layout"): back, the title and its menu, then the edit controls
// a draft shows. The shell while a draft is written shows the header alone.
import { Link, useNavigate } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { useStartCarousel } from '#/components/carousel'
import { CARD, FormError, SELECT, buttonClass } from '#/components/ui'
import { ASPECTS, type Aspect } from '#/lib/carousel-doc'
import type { SyncState } from '#/lib/carousel-sync'
import type { CarouselView } from '#/server/carousel/carousels'
import { copyCarousel, removeCarousel } from '#/server/carousel/functions'
import { siteConfig } from '#/lib/site'
import { SourceVideo } from './source-video'

/** Below md the app bar is a top strip, so the editor covers it and keeps its own back link. */
export const SHELL = 'flex h-dvh flex-col overflow-hidden bg-white max-md:fixed max-md:inset-0 max-md:z-20'

const SAVE_COPY: Record<SyncState['save'], string> = { saved: 'Saved', saving: 'Saving…', retrying: 'Not saved. Retrying.' }

const ASPECT_NAMES: Record<Aspect, string> = { '4:5': 'Portrait', '1:1': 'Square', '9:16': 'Tall' }

const TITLE = 'h-11 min-w-0 flex-1 rounded-full border border-transparent px-2 text-base font-semibold sm:h-9 sm:px-3'

type TopBarProps = {
  carousel: CarouselView
  /** The conversion's carousels, newest first, for the title menu. */
  carousels: CarouselView[]
  title: string
  /** Renames the carousel. Without it the title is shown, not edited. */
  onTitle?: (title: string) => void
  /** Waits for queued edits before the title menu leaves for another carousel. */
  whenSaved?: () => Promise<void>
  /** The edit controls, after the title. */
  children?: ReactNode
}

export function TopBar({ carousel, carousels, title, onTitle, whenSaved, children }: TopBarProps) {
  // Phones: back, title, undo, redo and Export on one row, the slide shape and Script on a second.
  return (
    <header className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-3 py-2 sm:gap-3 sm:px-4 sm:py-3">
      <Link
        to="/carousels"
        aria-label="Back to Video to carousel"
        title="Back to Video to carousel"
        className="flex size-11 items-center justify-center rounded-full text-zinc-700 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9"
      >
        <svg aria-hidden viewBox="0 0 24 24" className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></svg>
      </Link>
      <div className="flex min-w-0 flex-1 items-center sm:max-w-80 sm:flex-none">
        {onTitle ? (
          <input
            aria-label="Carousel title"
            defaultValue={title}
            key={title}
            maxLength={120}
            onBlur={(e) => onTitle(e.currentTarget.value.trim() || title)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className={`${TITLE} hover:border-zinc-200 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none`}
          />
        ) : (
          <p className={`${TITLE} truncate leading-11 sm:leading-9`}>{title}</p>
        )}
        <TitleMenu carousel={carousel} carousels={carousels} whenSaved={whenSaved} />
      </div>
      {children}
    </header>
  )
}

type EditControlsProps = {
  save: SyncState['save']
  /** An undo, redo or capture is waiting for the server. */
  busy: boolean
  aspect: Aspect
  onAspect: (aspect: Aspect) => void
  onUndo: () => void
  onRedo: () => void
  onExport: () => void
}

/** A draft's header controls: save state, undo and redo, the original post, the slide shape and Export. */
export function EditControls({ save, busy, aspect, onAspect, onUndo, onRedo, onExport }: EditControlsProps) {
  return (
    <>
      <span role="status" className="hidden text-xs whitespace-nowrap text-zinc-500 sm:inline">
        {SAVE_COPY[save]}
      </span>
      <button type="button" aria-label="Undo" onClick={onUndo} disabled={busy} className={`${buttonClass('secondary', 'sm')} size-11 px-0! sm:ml-auto sm:size-9`} title="Undo (⌘Z)">
        <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
      </button>
      <button type="button" aria-label="Redo" onClick={onRedo} disabled={busy} className={`${buttonClass('secondary', 'sm')} size-11 px-0! sm:size-9`} title="Redo (⇧⌘Z)">
        <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg>
      </button>
      <div className="flex items-center justify-between gap-2 max-sm:order-last max-sm:w-full">
        <SourceVideo />
        <select aria-label="Slide shape" value={aspect} onChange={(e) => onAspect(e.currentTarget.value as Aspect)} className={`${SELECT} w-auto text-sm font-medium sm:h-9`}>
          {ASPECTS.map((a) => (
            <option key={a} value={a}>
              {a} {ASPECT_NAMES[a]}
            </option>
          ))}
        </select>
        <span role="status" className="text-xs text-zinc-500 sm:hidden">
          {SAVE_COPY[save]}
        </span>
      </div>
      <button type="button" onClick={onExport} className={buttonClass('primary', 'sm')}>
        Export
      </button>
    </>
  )
}

/** The title menu: the conversion's other carousels, a new version, a copy, the source video and Delete. */
function TitleMenu({ carousel, carousels, whenSaved }: Pick<TopBarProps, 'carousel' | 'carousels' | 'whenSaved'>) {
  const navigate = useNavigate()
  const version = useStartCarousel()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState<'duplicate' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { conversionId } = carousel
  const busy = pending !== null || version.pending

  async function run(kind: NonNullable<typeof pending>, action: () => Promise<boolean>) {
    setPending(kind)
    setError(null)
    // A copy starts from what the server has, so send the edits first.
    await whenSaved?.()
    const done = await action().catch(() => false)
    if (!done) setError(`${siteConfig.name} couldn't do that. Try again.`)
    setPending(null)
  }
  const duplicate = () =>
    run('duplicate', async () => {
      const result = await copyCarousel({ data: { carouselId: carousel.id } })
      if (result.ok) await navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId, carouselId: result.carousel.id } })
      return result.ok
    })
  const remove = () =>
    run('delete', async () => {
      await removeCarousel({ data: { carouselId: carousel.id } })
      await navigate({ to: '/carousels/$conversionId', params: { conversionId } })
      return true
    })

  const item = 'flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50 lg:min-h-9'
  const others = carousels.filter((c) => c.id !== carousel.id)
  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        setOpen(false)
      }}
    >
      <button
        type="button"
        aria-label="Carousel menu"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => (setOpen((v) => !v), setConfirming(false))}
        className="flex size-11 items-center justify-center rounded-full text-zinc-600 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9"
      >
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" aria-label="Carousel" className={`absolute top-full left-0 z-40 mt-2 w-72 p-2 ${CARD}`}>
            {others.length > 0 && (
              <>
                <p className="px-3 pt-1 pb-1.5 text-xs font-semibold tracking-wide text-zinc-500 uppercase">Other versions</p>
                <ul>
                  {others.map((c) => (
                    <li key={c.id}>
                      <Link role="menuitem" to="/carousels/$conversionId/$carouselId" params={{ conversionId, carouselId: c.id }} onClick={() => setOpen(false)} className={item}>
                        <span className="min-w-0 flex-1 truncate">{c.title || (c.status === 'generating' ? 'Writing…' : 'Untitled carousel')}</span>
                        <span className="shrink-0 text-xs text-zinc-500">{c.status === 'draft' ? `${c.revision} edits` : c.status === 'generating' ? 'Writing' : "Couldn't write"}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <hr className="my-2 border-zinc-100" />
              </>
            )}
            <button type="button" role="menuitem" onClick={() => void version.start({ conversionId }, whenSaved)} disabled={busy} className={item}>
              {version.pending ? 'Starting…' : 'Write another version'}
            </button>
            <button type="button" role="menuitem" onClick={duplicate} disabled={busy || carousel.status !== 'draft'} className={item}>
              {pending === 'duplicate' ? 'Duplicating…' : 'Duplicate'}
            </button>
            <Link role="menuitem" to="/carousels/$conversionId" params={{ conversionId }} search={{ source: true }} className={item}>
              Source video
            </Link>
            <hr className="my-2 border-zinc-100" />
            {confirming ? (
              <div role="group" aria-label="Delete this carousel" className="px-3 py-1">
                <p className="text-sm text-zinc-700">Delete this carousel? Its slides and edits go with it.</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" onClick={remove} disabled={busy} className={buttonClass('danger', 'sm')}>
                    {pending === 'delete' ? 'Deleting…' : 'Yes, delete'}
                  </button>
                  <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={buttonClass('secondary', 'sm')}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" role="menuitem" onClick={() => setConfirming(true)} className={`${item} text-red-700`}>
                Delete carousel
              </button>
            )}
            <FormError message={error ?? version.error} />
          </div>
        </>
      )}
    </div>
  )
}
