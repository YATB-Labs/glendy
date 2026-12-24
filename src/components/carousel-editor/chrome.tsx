// The editor's page (docs/design/carousel-editor.md, "Layout"): a rail of tools and Glendy's panel on the left at lg and up, and the
// header: back, the title and its menu, then the edit controls a draft shows. While a draft is written the header
// shows its progress instead.
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, FormError, Picker, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import { shortDay, type Day } from '#/lib/calendar'
import { ASPECTS, type Aspect } from '#/lib/carousel-doc'
import type { SyncState } from '#/lib/carousel-sync'
import type { CarouselView } from '#/server/carousel/carousels'
import { copyCarousel, removeCarousel, setCarouselPlan } from '#/server/carousel/functions'
import { siteConfig } from '#/lib/site'
import { SourceVideo } from './source-video'

/** One item on the editor's rail. With a `panel` it opens that panel beside the rail; without one it runs `onClick`. */
export type RailItem = { id?: string; label: string; icon: ReactNode; title?: string; disabled?: boolean } & (
  | { panel: ReactNode; onClick?: never }
  | { panel?: never; onClick: () => void }
)

type EditorPageProps = {
  /** What Glendy says in its panel. Without it, the rail has no Glendy item. */
  panel?: ReactNode
  mood: 'thinking' | 'happy' | 'idle'
  /** Rail items after Glendy's. */
  tools?: RailItem[]
  /** Below lg, shows the open panel under the page instead of hiding it, as a slide's room does with Glendy's chat. */
  phonePanel?: boolean
  floatingTools?: boolean
  onGlendyClick?: () => void
  /** The open panel's id (its label when it has none), for a page that opens a panel itself, as Replace opens Uploads. */
  open?: string | null
  onOpen?: (id: string | null) => void
  children: ReactNode
}

const RAIL_ITEM =
  'flex w-16 flex-col items-center gap-1 rounded-2xl py-2 text-[11px] font-medium text-zinc-600 transition-colors not-disabled:hover:bg-zinc-100 not-disabled:hover:text-zinc-900 disabled:text-zinc-300 focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'

/**
 * The page around the editor. At lg and up a rail of tools sits beside the app nav, with the open tool's panel next to
 * it, Glendy's first; picking the open tool again closes its panel. Below md the app bar is a top
 * strip, so the editor covers it and keeps its own back link.
 */
export function EditorPage({ panel, mood, tools = [], phonePanel = false, floatingTools = false, onGlendyClick, open: controlled, onOpen, children }: EditorPageProps) {
  const { t } = useI18n()
  const [uncontrolled, setUncontrolled] = useState<string | null>(floatingTools || panel == null ? null : siteConfig.name)
  const open = controlled === undefined ? uncontrolled : controlled
  const setOpen = onOpen ?? setUncontrolled
  const mark = { label: siteConfig.name, icon: <GlendyMark size={28} mood={mood} /> }
  const glendy: RailItem[] = floatingTools
    ? [{ ...mark, onClick: () => { setOpen(null); onGlendyClick?.() } }]
    : panel == null ? [] : [{ ...mark, panel }]
  const items: RailItem[] = [...glendy, ...tools]
  const current = items.find((item) => item.onClick === undefined && (item.id ?? item.label) === open)
  const railRef = useRef<HTMLElement>(null)
  const flyoutRef = useRef<HTMLElement>(null)
  const flyout = floatingTools ? current?.label : undefined
  const close = useEffectEvent(() => setOpen(null))
  useEffect(() => {
    if (!flyout) return
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return
      if (!railRef.current?.contains(event.target) && !flyoutRef.current?.contains(event.target)) close()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      close()
      railRef.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [flyout])
  const pick = (item: RailItem) => {
    if (item.onClick) return item.onClick()
    setOpen(item === current ? null : (item.id ?? item.label))
  }
  return (
    <div className={`relative flex h-dvh overflow-hidden bg-white max-md:fixed max-md:inset-0 max-md:z-20 ${phonePanel ? 'max-lg:flex-col-reverse' : ''}`}>
      <nav ref={railRef} aria-label={t('editor.tools')} className={`${floatingTools ? 'flex w-14 sm:w-20' : 'hidden w-20 lg:flex'} shrink-0 flex-col items-center gap-1 border-e border-zinc-100 py-3`}>
        {floatingTools && (
          <Link to="/carousels" aria-label={t('editor.backToCarousels')} className={`${RAIL_ITEM} mb-2 max-w-full md:hidden`}>
            <svg aria-hidden viewBox="0 0 24 24" className="size-5 rtl:-scale-x-100 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></svg>
          </Link>
        )}
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            disabled={item.disabled}
            title={item.title}
            aria-pressed={item.onClick || floatingTools ? undefined : item === current}
            aria-expanded={floatingTools && !item.onClick ? item === current : undefined}
            onClick={() => pick(item)}
            className={`${RAIL_ITEM} max-w-full`}
          >
            <span aria-hidden className="flex size-7 items-center justify-center">{item.icon}</span>
            {item.label}
          </button>
        ))}
      </nav>
      {current && floatingTools && (
        <section ref={flyoutRef} onPointerDown={(event) => event.stopPropagation()} aria-label={current.label} className={`absolute top-3 start-[3.75rem] z-30 flex max-h-[calc(100%-1.5rem)] w-80 max-w-[calc(100%-4.25rem)] flex-col sm:start-[5.25rem] motion-safe:animate-flyout-in ${CARD}`}>
          <h2 className="px-4 pt-4 pb-2 font-semibold">{current.label}</h2>
          <div className="min-h-0 overflow-y-auto px-4 pb-4">{current.panel}</div>
        </section>
      )}
      {current && !floatingTools && (
        <aside
          aria-label={current.label}
          className={`shrink-0 flex-col border-zinc-100 lg:flex lg:w-[320px] lg:border-e ${phonePanel ? 'flex max-lg:max-h-[45dvh] max-lg:border-t' : 'hidden'}`}
        >
          <h2 className="px-4 pt-4 pb-2 font-semibold">{current.label}</h2>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">{current.panel}</div>
        </aside>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
    </div>
  )
}

const SAVE_COPY = { saved: 'editor.saveSaved', saving: 'common.saving', retrying: 'editor.saveRetrying' } as const satisfies Record<SyncState['save'], PlainKey>

const ASPECT_NAMES = { '4:5': 'editor.aspectPortrait', '1:1': 'editor.aspectSquare', '9:16': 'editor.aspectTall', '16:9': 'editor.aspectLandscape' } as const satisfies Record<Aspect, PlainKey>

const TITLE = 'h-11 min-w-0 flex-1 rounded-full border border-transparent px-2 text-base font-semibold sm:h-9 sm:px-3'

type TopBarProps = {
  carousel: CarouselView
  title: string
  aspect?: Aspect
  hidePhoneBack?: boolean
  /** Renames the carousel. Without it the title is shown, not edited. */
  onTitle?: (title: string) => void
  /** Called when the creator focuses the title input, so the editor can capture the base revision. */
  onTitleFocus?: () => void
  /** Waits for queued edits before the title menu leaves for another carousel. */
  whenSaved?: () => Promise<void>
  /** The edit controls, after the title. */
  children?: ReactNode
}

export function TopBar({ carousel, title, aspect, hidePhoneBack, onTitle, onTitleFocus, whenSaved, children }: TopBarProps) {
  const { t } = useI18n()
  const [draftTitle, setDraftTitle] = useState<string | null>(null)
  // Phones: back, title, undo, redo and Share on one row, the slide shape and Script on a second.
  return (
    <header className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-3 py-2 sm:gap-3 sm:px-4 sm:py-3">
      <Link
        to="/carousels"
        aria-label={t('editor.backToCarousels')}
        title={t('editor.backToCarousels')}
        className={`flex size-11 items-center justify-center rounded-full text-zinc-700 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9 ${hidePhoneBack ? 'max-md:hidden' : ''}`}
      >
        <svg aria-hidden viewBox="0 0 24 24" className="size-5 rtl:-scale-x-100 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></svg>
      </Link>
      <div className="flex min-w-0 flex-1 items-center sm:max-w-80 sm:basis-56">
        {onTitle ? (
          <input
            aria-label={t('editor.titleLabel')}
            value={draftTitle ?? title}
            maxLength={120}
            onFocus={() => {
              setDraftTitle(title)
              onTitleFocus?.()
            }}
            onChange={(e) => setDraftTitle(e.currentTarget.value)}
            onBlur={(e) => {
              const next = e.currentTarget.value.trim() || title
              setDraftTitle(null)
              onTitle(next)
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className={`${TITLE} hover:border-zinc-200 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none`}
          />
        ) : (
          <p className={`${TITLE} truncate leading-11 sm:leading-9`}>{title}</p>
        )}
        <TitleMenu carousel={carousel} title={title} aspect={aspect} whenSaved={whenSaved} />
      </div>
      {carousel.plannedDay && <PlannedFor carouselId={carousel.id} day={carousel.plannedDay} />}
      {children}
    </header>
  )
}

/** The day the carousel is planned for, linked to the calendar, with a way to take it off. */
function PlannedFor({ carouselId, day }: { carouselId: string; day: Day }) {
  const { t, locale } = useI18n()
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  async function remove() {
    setPending(true)
    const result = await setCarouselPlan({ data: { carouselId, day: null } }).catch(() => null)
    setFailed(!result?.ok)
    if (result?.ok) await router.invalidate()
    setPending(false)
  }
  return (
    <div className="flex flex-none items-center gap-2 max-sm:order-last">
      <span className="flex items-center rounded-full bg-brand-50 ps-3 text-xs font-medium text-brand-700">
        <Link to="/calendar" search={{ date: day }} className="py-1 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
          {t('publishing.calendarPlannedFor', { date: shortDay(locale, day) })}
        </Link>
        <button
          type="button"
          aria-label={t('editor.planRemove')}
          title={t('editor.planRemove')}
          disabled={pending}
          onClick={() => void remove()}
          className="flex size-7 cursor-pointer items-center justify-center rounded-full hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50 max-sm:size-11"
        >
          <svg aria-hidden viewBox="0 0 16 16" className="size-3 fill-none stroke-current stroke-2 [stroke-linecap:round]"><path d="m4 4 8 8M12 4l-8 8" /></svg>
        </button>
      </span>
      {failed && <FormError message={t('editor.planRemoveFailed')} />}
    </div>
  )
}

type EditControlsProps = {
  save: SyncState['save']
  /** An undo or redo is waiting for the server. */
  busy: boolean
  aspect: Aspect
  onAspect: (aspect: Aspect) => void
  onUndo: () => void
  onRedo: () => void
  onShare: () => void
}

/** A draft's header controls: save state, undo and redo, the original post, the slide shape and Share. */
export function EditControls({ save, busy, aspect, onAspect, onUndo, onRedo, onShare }: EditControlsProps) {
  const { t } = useI18n()
  return (
    <>
      {/* As wide as "Saving…", so a save never rewraps the header and moves the board. */}
      <span role="status" className="hidden min-w-14 text-xs whitespace-nowrap text-zinc-500 sm:block">
        {t(SAVE_COPY[save])}
      </span>
      <button type="button" aria-label={t('editor.undo')} onClick={onUndo} disabled={busy} className={`${buttonClass('secondary', 'sm')} size-11 px-0! sm:ms-auto sm:size-9`} title={t('editor.undoHint')}>
        <svg aria-hidden viewBox="0 0 24 24" className="size-4 rtl:-scale-x-100 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
      </button>
      <button type="button" aria-label={t('editor.redo')} onClick={onRedo} disabled={busy} className={`${buttonClass('secondary', 'sm')} size-11 px-0! sm:size-9`} title={t('editor.redoHint')}>
        <svg aria-hidden viewBox="0 0 24 24" className="size-4 rtl:-scale-x-100 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg>
      </button>
      <div className="flex items-center justify-between gap-2 max-sm:order-last max-sm:w-full">
        <SourceVideo />
        <Picker
          label={t('editor.aspectLabel')}
          hideLabel
          compact
          value={aspect}
          options={ASPECTS.map((a) => ({ value: a, label: `${a} ${t(ASPECT_NAMES[a])}` }))}
          onChange={(value) => onAspect(value as Aspect)}
        />
        <span role="status" className="text-xs text-zinc-500 sm:hidden">
          {t(SAVE_COPY[save])}
        </span>
      </div>
      <button type="button" onClick={onShare} className={buttonClass('primary', 'sm')}>
        {t('editor.share')}
      </button>
    </>
  )
}

function copyTitle(t: I18n['t'], base: string, aspect?: Aspect) {
  const suffix = aspect ? ` (${aspect})` : t('editor.copySuffix')
  const trimmed = base.trim()
  return `${trimmed.slice(0, 120 - suffix.length).trimEnd() || t('editor.untitled')}${suffix}`
}

/** The title menu: Duplicate, Copy as another aspect ratio, and Delete. */
function TitleMenu({ carousel, title, aspect, whenSaved }: Pick<TopBarProps, 'carousel' | 'title' | 'aspect' | 'whenSaved'>) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { conversionId } = carousel
  const canCopy = carousel.status === 'draft' && aspect !== undefined

  async function duplicate(targetAspect?: Aspect) {
    setPending(true)
    setError(null)
    try {
      await whenSaved?.()
      const result = await copyCarousel({
        data: {
          carouselId: carousel.id,
          aspect: targetAspect,
          title: copyTitle(t, title, targetAspect),
          requestId: crypto.randomUUID(),
        },
      }).catch(() => null)
      if (result?.ok) {
        setOpen(false)
        await navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId: result.carousel.conversionId, carouselId: result.carousel.id } })
      } else {
        setError(t('editor.errorCopy'))
      }
    } finally {
      setPending(false)
    }
  }

  async function remove() {
    setPending(true)
    setError(null)
    // Edits still in flight would land on a deleted carousel, so let them finish first.
    await whenSaved?.()
    const done = await removeCarousel({ data: { carouselId: carousel.id } }).then(
      () => true,
      () => false,
    )
    if (done) await navigate({ to: '/carousels/$conversionId', params: { conversionId } })
    else setError(t('editor.errorDelete'))
    setPending(false)
  }

  const item = 'flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-start text-sm hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50 lg:min-h-9'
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
        aria-label={t('editor.menuLabel')}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => (setOpen((v) => !v), setConfirming(false), setError(null))}
        className="flex size-11 items-center justify-center rounded-full text-zinc-600 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9"
      >
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" aria-label={t('editor.carousel')} className={`absolute top-full start-0 z-40 mt-2 w-72 p-2 ${CARD}`}>
            {confirming ? (
              <div role="group" aria-label={t('editor.deleteCarouselGroup')} className="px-3 py-1">
                <p className="text-sm text-zinc-700">{t('editor.deleteCarouselConfirm')}</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" onClick={remove} disabled={pending} className={buttonClass('danger', 'sm')}>
                    {pending ? t('editor.deleting') : t('editor.confirmDelete')}
                  </button>
                  <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={buttonClass('secondary', 'sm')}>
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                {canCopy && (
                  <>
                    <button type="button" role="menuitem" onClick={() => void duplicate()} disabled={pending} className={`${item} text-zinc-900`}>
                      {t('editor.duplicate')}
                    </button>
                    {ASPECTS.filter((a) => a !== aspect).map((target) => (
                      <button
                        key={target}
                        type="button"
                        role="menuitem"
                        onClick={() => void duplicate(target)}
                        disabled={pending}
                        className={`${item} text-zinc-900`}
                      >
                        {t('editor.copyAs', { aspect: target, name: t(ASPECT_NAMES[target]) })}
                      </button>
                    ))}
                    <div role="separator" className="my-1 border-t border-zinc-100" />
                  </>
                )}
                <button type="button" role="menuitem" onClick={() => setConfirming(true)} disabled={pending} className={`${item} text-red-700`}>
                  {t('editor.deleteCarousel')}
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
