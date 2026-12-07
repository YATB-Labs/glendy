// The editor's page (docs/design/carousel-editor.md, "Layout"): Glendy's panel on the left at lg and up, and the
// header: back, the title and its menu, then the edit controls a draft shows. While a draft is written the header
// shows its progress instead.
import { Link, useNavigate } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { useNavSlot } from '#/components/app-nav'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, FormError, SELECT, buttonClass } from '#/components/ui'
import { ASPECTS, type Aspect } from '#/lib/carousel-doc'
import type { SyncState } from '#/lib/carousel-sync'
import type { CarouselView } from '#/server/carousel/carousels'
import { removeCarousel } from '#/server/carousel/functions'
import { siteConfig } from '#/lib/site'
import { SourceVideo } from './source-video'

type EditorPageProps = {
  /** What Glendy says in its panel. */
  panel: ReactNode
  mood: 'thinking' | 'happy' | 'idle'
  children: ReactNode
}

/**
 * The page around the editor. At lg and up Glendy's panel takes the app nav's place, and Back hands the place back to
 * the nav. Below md the app bar is a top strip, so the editor covers it and keeps its own back link.
 */
export function EditorPage({ panel, mood, children }: EditorPageProps) {
  const { navShown, showNav } = useNavSlot()
  return (
    <div className="flex h-dvh overflow-hidden bg-white max-md:fixed max-md:inset-0 max-md:z-20">
      {!navShown && (
        <aside aria-label={siteConfig.name} className="hidden w-[360px] shrink-0 flex-col border-r border-zinc-100 lg:flex">
          <div className="flex items-center gap-3 border-b border-zinc-100 px-4 py-3">
            <button type="button" onClick={showNav} aria-label="Back to the app menu" className={buttonClass('secondary', 'sm')}>
              <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></svg>
              Back
            </button>
            <GlendyMark size={32} mood={mood} />
            <span className="font-semibold">{siteConfig.name}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{panel}</div>
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  )
}

const SAVE_COPY: Record<SyncState['save'], string> = { saved: 'Saved', saving: 'Saving…', retrying: 'Not saved. Retrying.' }

const ASPECT_NAMES: Record<Aspect, string> = { '4:5': 'Portrait', '1:1': 'Square', '9:16': 'Tall' }

const TITLE = 'h-11 min-w-0 flex-1 rounded-full border border-transparent px-2 text-base font-semibold sm:h-9 sm:px-3'

type TopBarProps = {
  carousel: CarouselView
  title: string
  /** Renames the carousel. Without it the title is shown, not edited. */
  onTitle?: (title: string) => void
  /** Waits for queued edits before the title menu leaves for another carousel. */
  whenSaved?: () => Promise<void>
  /** Opens Save as style. Without it the title menu leaves it out. */
  onSaveAsStyle?: () => void
  /** The edit controls, after the title. */
  children?: ReactNode
}

export function TopBar({ carousel, title, onTitle, whenSaved, onSaveAsStyle, children }: TopBarProps) {
  // Phones: back, title, undo, redo and Export on one row, the slide shape and Script on a second.
  return (
    <header className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-3 py-2 sm:gap-3 sm:px-4 sm:py-3">
      <Link
        to="/carousels/$boardId"
        params={{ boardId: carousel.boardId }}
        aria-label="Back to the board"
        title="Back to the board"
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
        <TitleMenu carousel={carousel} whenSaved={whenSaved} onSaveAsStyle={onSaveAsStyle} />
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

/** The title menu: Save as style, and Delete. */
function TitleMenu({ carousel, whenSaved, onSaveAsStyle }: Pick<TopBarProps, 'carousel' | 'whenSaved' | 'onSaveAsStyle'>) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { boardId } = carousel

  async function remove() {
    setPending(true)
    setError(null)
    // Edits still in flight would land on a deleted carousel, so let them finish first.
    await whenSaved?.()
    const done = await removeCarousel({ data: { carouselId: carousel.id } }).then(
      () => true,
      () => false,
    )
    if (done) await navigate({ to: '/carousels/$boardId', params: { boardId } })
    else setError(`${siteConfig.name} couldn't delete it. Try again.`)
    setPending(false)
  }

  const item = 'flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50 lg:min-h-9'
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
            {confirming ? (
              <div role="group" aria-label="Delete this carousel" className="px-3 py-1">
                <p className="text-sm text-zinc-700">Delete this carousel? Its slides and edits go with it.</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" onClick={remove} disabled={pending} className={buttonClass('danger', 'sm')}>
                    {pending ? 'Deleting…' : 'Yes, delete'}
                  </button>
                  <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={buttonClass('secondary', 'sm')}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                {onSaveAsStyle && (
                  <button type="button" role="menuitem" onClick={() => (setOpen(false), onSaveAsStyle())} className={item}>
                    Save as style…
                  </button>
                )}
                <button type="button" role="menuitem" onClick={() => setConfirming(true)} className={`${item} text-red-700`}>
                  Delete carousel
                </button>
              </>
            )}
            <FormError message={error} />
          </div>
        </>
      )}
    </div>
  )
}
