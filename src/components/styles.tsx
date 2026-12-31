import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { z } from 'zod'
import { ago } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { Dots, InspirationCarousels, slideUrl } from '#/components/inspiration-carousels'
import { MadeCarousels } from '#/components/made-carousels'
import { Button, CARD, TEXTAREA, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import { rowStep } from '#/lib/direction'
import { createStyleSession, type StyleSession, type StyleTransport, type Tile } from '#/lib/style-session'
import { IMAGE_TYPES, MAX_IMAGES, MAX_INSTRUCTIONS, MAX_STYLES, MAX_TITLE, STYLE_ERRORS, STYLE_ERROR_KEY, fileRefusalCopy, styleName } from '#/lib/styles'
import { addStarters, fetchStyle, removeImage, removeStyle, reorderImages, saveStyle, startStyle } from '#/server/styles/functions'
import type { StarterOffer } from '#/server/styles/starters'
import type { StyleFanTile, StyleListItem, StyleView } from '#/server/styles/styles'

export const styleImageUrl = (styleId: string, imageId: string) => `/api/styles/${styleId}/images/${imageId}`

function Plus() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round]">
      <path d="M8 3v10M3 8h10" />
    </svg>
  )
}

function X() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 fill-none stroke-current stroke-2 [stroke-linecap:round]">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  )
}

const TILT = [
  '-rotate-6 -translate-x-1/3 motion-safe:group-hover:-rotate-12 motion-safe:group-hover:-translate-x-1/2',
  'z-10',
  'rotate-6 translate-x-1/3 motion-safe:group-hover:rotate-12 motion-safe:group-hover:translate-x-1/2',
]

const tileUrl = (styleId: string, tile: StyleFanTile) =>
  tile.kind === 'image' ? styleImageUrl(styleId, tile.id) : tile.kind === 'made' ? `/api/exports/${tile.id}/images/${tile.ordinal}` : slideUrl(styleId, tile.id)

/** A style's first image as a small straight thumbnail, for lists too tight for the fan. */
export function StyleCover({ styleId, tile, className = 'w-6' }: { styleId: string; tile: StyleFanTile; className?: string }) {
  return <img src={tileUrl(styleId, tile)} alt="" loading="lazy" className={`aspect-[4/5] rounded-md bg-zinc-100 object-cover ${className}`} />
}

function Fan({ srcs }: { srcs: string[] }) {
  if (srcs.length === 0) {
    return (
      <div className="flex aspect-[4/5] w-20 items-center justify-center rounded-xl border-2 border-dashed border-zinc-200 sm:w-24">
        <GlendyMark size={36} tone="muted" animated={false} />
      </div>
    )
  }
  return (
    <div dir="ltr" className="relative aspect-[4/5] w-20 sm:w-24">
      {srcs.map((src, i) => (
        <img
          key={src}
          src={src}
          alt=""
          loading="lazy"
          className={`absolute inset-0 size-full origin-bottom rounded-xl object-cover shadow-md ring-1 ring-black/5 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${srcs.length === 1 ? 'z-10' : TILT[srcs.length === 2 ? i * 2 : i]}`}
        />
      ))}
    </div>
  )
}


function summary(i18n: I18n, style: StyleListItem) {
  const { t } = i18n
  if (style.isEmpty) return t('styles.cardEmpty')
  const parts = [
    style.imageCount && t('carousels.slideCount', { count: style.imageCount }),
    style.carouselCount && t('carousels.carouselCount', { count: style.carouselCount }),
  ].filter(Boolean)
  const untouched = new Date(style.updatedAt).getTime() === new Date(style.createdAt).getTime()
  return `${parts.join(' · ') || t('styles.cardInstructionsOnly')} · ${style.starter && untouched ? t('styles.cardStarter') : t('styles.cardEdited', { when: ago(i18n, new Date(style.updatedAt)) })}`
}

function NewStyleLink({ count }: { count: number }) {
  const { t } = useI18n()
  if (count >= MAX_STYLES) {
    return (
      <div className="flex flex-col items-end gap-1">
        <button type="button" disabled className={buttonClass()}>
          <Plus />
          {t('styles.newStyle')}
        </button>
        <p className="text-xs text-zinc-500">{t(STYLE_ERROR_KEY.too_many_styles)}</p>
      </div>
    )
  }
  return (
    <Link to="/styles/new" className={buttonClass()}>
      <Plus />
      {t('styles.newStyle')}
    </Link>
  )
}

export function StyleLibrary({ brandId, styles, starters }: { brandId: string; styles: StyleListItem[]; starters: StarterOffer[] }) {
  const i18n = useI18n()
  const { t } = i18n
  const router = useRouter()
  // Styles just added from a starter: outlined, and the first scrolled into view, since they land at the top.
  const [fresh, setFresh] = useState<string[]>([])
  return (
    <main className="mx-auto max-w-5xl px-4 pt-10 pb-20">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('common.navSavedStyles')}</h1>
          <p className="mt-1 text-sm text-zinc-600">{t('styles.libraryAbout')}</p>
        </div>
        {styles.length > 0 && <NewStyleLink count={styles.length} />}
      </div>
      {styles.length === 0 ? (
        <div className="mt-10 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-12 text-center">
          <GlendyMark size={72} mood="happy" className="mx-auto" />
          <h2 className="mt-4 text-lg font-semibold tracking-tight">{t('styles.libraryEmptyTitle')}</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-600">
            {t('styles.libraryEmptyAbout')}
            {starters.length > 0 && t('styles.libraryEmptyStarters')}
          </p>
          <div className="mt-6">
            <NewStyleLink count={0} />
          </div>
        </div>
      ) : (
        <ul className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {styles.map((style) => (
            <li key={style.id} className="relative">
              <Link
                to="/styles/$styleId"
                params={{ styleId: style.id }}
                ref={(el) => {
                  if (el && style.id === fresh[0]) el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
                }}
                className={`group flex h-full flex-col p-4 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 ${CARD} ${fresh.includes(style.id) ? 'ring-2 ring-brand-500' : ''}`}
              >
                <div className="flex h-36 items-center justify-center rounded-2xl bg-zinc-50 group-hover:bg-white">
                  <Fan srcs={style.fan.map((tile) => tileUrl(style.id, tile))} />
                </div>
                <span className="mt-4 truncate font-medium text-zinc-900">{styleName(style.title, t)}</span>
                <span suppressHydrationWarning className="mt-0.5 truncate text-sm text-zinc-500">
                  {fresh.includes(style.id) ? t('styles.libraryJustAdded') : summary(i18n, style)}
                </span>
                {style.instructions && <span dir="auto" className="mt-2 line-clamp-2 text-sm text-zinc-600">{style.instructions}</span>}
              </Link>
              <StyleCardMenu style={style} onDeleted={() => router.invalidate()} />
            </li>
          ))}
        </ul>
      )}
      {starters.length > 0 && (
        <StarterShelf
          brandId={brandId}
          starters={starters}
          room={MAX_STYLES - styles.length}
          onAdded={async (styleIds) => {
            await router.invalidate()
            // Outline a single new style; after Add all the whole library is new, and five outlines say nothing.
            setFresh(styleIds.length === 1 ? styleIds : [])
          }}
        />
      )}
    </main>
  )
}

/** A library card's ⋯ menu: Edit, and Delete with its confirmation in the same popover. Sits over the card's link. */
function StyleCardMenu({ style, onDeleted }: { style: StyleListItem; onDeleted: () => Promise<void> }) {
  const { t } = useI18n()
  const [step, setStep] = useState<'closed' | 'menu' | 'confirm' | 'deleting'>('closed')
  const close = () => setStep((s) => (s === 'deleting' ? s : 'closed'))
  const item = 'flex min-h-11 w-full items-center rounded-xl px-3 text-start text-sm hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-9'
  const focus = (el: HTMLElement | null) => el?.focus()
  async function remove() {
    setStep('deleting')
    try {
      await removeStyle({ data: { styleId: style.id } })
      await onDeleted()
    } catch {
      setStep('confirm')
    }
  }
  return (
    <div
      className="absolute top-6 end-6 z-10"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || step === 'closed') return
        e.stopPropagation()
        close()
      }}
    >
      <button
        type="button"
        aria-label={t('styles.moreFor', { name: styleName(style.title, t) })}
        aria-expanded={step !== 'closed'}
        aria-haspopup="true"
        onClick={() => setStep((s) => (s === 'closed' ? 'menu' : 'closed'))}
        className="flex size-11 items-center justify-center rounded-full bg-white/90 text-zinc-600 shadow-sm hover:bg-white hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9"
      >
        <Dots />
      </button>
      {step !== 'closed' && (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={close} />
          {step === 'menu' ? (
            <div role="menu" aria-label={styleName(style.title, t)} className={`absolute top-full end-0 z-40 mt-1 w-56 p-2 ${CARD}`}>
              <Link role="menuitem" ref={focus} to="/styles/$styleId" params={{ styleId: style.id }} className={item}>
                {t('styles.menuEdit')}
              </Link>
              <button type="button" role="menuitem" onClick={() => setStep('confirm')} className={`${item} text-red-700`}>
                {t('styles.menuDelete')}
              </button>
            </div>
          ) : (
            <div role="alertdialog" aria-labelledby={`delete-${style.id}`} aria-describedby={`delete-detail-${style.id}`} className={`absolute top-full end-0 z-40 mt-1 w-72 p-4 ${CARD}`}>
              <p id={`delete-${style.id}`} className="font-semibold tracking-tight">
                {t('styles.deleteTitle', { title: styleName(style.title, t) })}
              </p>
              <p id={`delete-detail-${style.id}`} className="mt-1 text-sm text-zinc-600">
                {style.starter ? t('styles.deleteStarter') : t('styles.deleteDetail', { count: style.imageCount })}
              </p>
              <div className="mt-3 flex gap-2">
                <button type="button" ref={focus} onClick={close} disabled={step === 'deleting'} className={buttonClass('secondary', 'sm')}>
                  {t('styles.deleteKeep')}
                </button>
                <button type="button" onClick={remove} disabled={step === 'deleting'} className={buttonClass('danger', 'sm')}>
                  {step === 'deleting' ? t('styles.deletePending') : t('styles.deleteConfirm')}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function StarterShelf({ brandId, starters, room, onAdded }: { brandId: string; starters: StarterOffer[]; room: number; onAdded: (styleIds: string[]) => Promise<void> }) {
  const { t } = useI18n()
  // Which starter is being added ('all' for every one), and the copy of a refusal.
  const [adding, setAdding] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  async function add(slugs?: string[]) {
    setAdding(slugs?.[0] ?? 'all')
    setProblem(null)
    const result = await addStarters({ data: { brandId, slugs } }).catch(() => null)
    if (result?.ok) await onAdded(result.styleIds)
    else setProblem(t(result ? STYLE_ERROR_KEY[result.error] : 'styles.starterAddFailed'))
    setAdding(null)
  }
  return (
    <section aria-labelledby="starters-heading" className="mt-14">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="starters-heading" className="text-lg font-semibold tracking-tight">
            {t('styles.starterHeading')}
          </h2>
          <p className="mt-1 text-sm text-zinc-600">{t('styles.starterSubtitle')}</p>
        </div>
        {starters.length > 1 && room >= starters.length && (
          <button type="button" onClick={() => add()} disabled={adding !== null} className={buttonClass('secondary', 'sm')}>
            {adding === 'all' ? t('styles.starterAdding') : t('styles.starterAddAll', { count: starters.length })}
          </button>
        )}
      </div>
      {problem && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {problem}
        </p>
      )}
      <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {starters.map((starter) => (
          <li key={starter.slug}>
            <button
              type="button"
              onClick={() => add([starter.slug])}
              disabled={adding !== null || room < 1}
              aria-label={t('styles.starterAdd', { title: starter.title })}
              className="group flex h-full w-full flex-col items-center overflow-hidden rounded-3xl border border-dashed border-zinc-200 p-3 text-center transition-colors hover:border-brand-500 hover:bg-brand-50/40 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <div className="flex h-32 w-full items-center justify-center rounded-2xl bg-zinc-50 group-hover:bg-white">
                <Fan srcs={starter.covers} />
              </div>
              <span className="mt-3 line-clamp-2 text-sm font-medium text-zinc-900">{starter.title}</span>
              <span className="mt-0.5 text-xs text-zinc-500">{t('carousels.slideCount', { count: starter.slideCount })}</span>
              <span className="mt-3 inline-flex items-center gap-1 rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-700 transition-colors group-hover:bg-brand-600 group-hover:text-white">
                {adding === starter.slug || adding === 'all' ? (
                  t('styles.starterAdding')
                ) : (
                  <>
                    <Plus />
                    {t('common.add')}
                  </>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

const UploadResponse = z.union([
  z.object({ ok: z.literal(true), image: z.object({ width: z.number(), height: z.number() }) }),
  z.object({ error: z.enum(STYLE_ERRORS) }),
])

const transport: Omit<StyleTransport<File>, 'create'> = {
  save: (fields) => saveStyle({ data: fields }),
  // XHR rather than fetch: only XHR reports upload progress.
  upload: ({ styleId, imageId, file, signal }, onProgress) =>
    new Promise((resolve) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', styleImageUrl(styleId, imageId))
      xhr.responseType = 'json'
      xhr.setRequestHeader('content-type', file.type)
      xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name))
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
      xhr.onload = () => {
        const body = UploadResponse.safeParse(xhr.response)
        if (!body.success) resolve({ ok: false, error: 'network' })
        else resolve('error' in body.data ? { ok: false, error: body.data.error } : body.data)
      }
      xhr.onerror = xhr.onabort = () => resolve({ ok: false, error: 'network' })
      signal.addEventListener('abort', () => xhr.abort())
      xhr.send(file)
    }),
  remove: (target) => removeImage({ data: target }),
  reorder: (target) => reorderImages({ data: target }),
  load: (styleId) => fetchStyle({ data: { styleId } }),
}

const sessions = new Map<string, StyleSession<File>>()
const handoffs = new Map<string, { field: string; start: number | null; end: number | null } | null>()
const isTextField = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement

function useStyleSession(brandId: string | undefined, id: string, initial: StyleView | null, onCreated?: (styleId: string) => void) {
  const [session] = useState(
    () =>
      sessions.get(id) ??
      createStyleSession(id, initial, { ...transport, create: (fields) => startStyle({ data: { brandId, ...fields } }) }, {
        preview: (file) => URL.createObjectURL(file),
        imageUrl: styleImageUrl,
        onCreated: (styleId) => {
          // The page moves to /styles/$styleId and remounts the editor; keep the caret where it was.
          if (!onCreated) return
          handoffs.set(styleId, null)
          onCreated(styleId)
        },
      }),
  )
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState)
  useEffect(() => {
    const keep = () => session.getState().created && sessions.set(id, session)
    keep()
    const unsubscribe = session.subscribe(keep)
    const warn = (e: BeforeUnloadEvent) => session.unsaved() && e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => {
      unsubscribe()
      window.removeEventListener('beforeunload', warn)
      if (!session.unsaved()) sessions.delete(id)
    }
  }, [id, session])
  return [session, state] as const
}

const SAVE_COPY = {
  pristine: 'styles.savePristine',
  saving: 'common.saving',
  saved: 'styles.saveSaved',
  retrying: 'styles.saveRetrying',
} as const satisfies Record<string, PlainKey>

/** The session's problems by their error code. */
const PROBLEM_KEY = { deleted: STYLE_ERROR_KEY.not_found, too_many_styles: STYLE_ERROR_KEY.too_many_styles, too_long: STYLE_ERROR_KEY.too_long }

const imageFiles = (list: FileList | null | undefined) => [...(list ?? [])]

/**
 * The style's page, or with `onUse` the same editor inside another flow's dialog: no back link or Delete, and a
 * "Use this style" button that calls `onUse` once everything is saved.
 */
export function StyleEditor({
  brandId,
  id,
  initial,
  onCreated,
  onUse,
}: {
  brandId: string | undefined
  id: string
  initial: StyleView | null
  onCreated?: (styleId: string) => void
  onUse?: () => void
}) {
  const { t, locale } = useI18n()
  const [session, state] = useStyleSession(brandId, id, initial, onCreated)
  const [using, setUsing] = useState(false)
  useEffect(() => {
    if (using && state.save === 'saved') onUse?.()
  }, [using, state.save, onUse])
  const navigate = useNavigate()

  useLayoutEffect(() => {
    const focus = handoffs.get(id)
    handoffs.delete(id)
    const field = focus ? document.getElementById(focus.field) : null
    if (focus && isTextField(field)) {
      field.focus()
      field.setSelectionRange(focus.start, focus.end)
    }
    return () => {
      if (!handoffs.has(id)) return
      const el = document.activeElement
      handoffs.set(id, isTextField(el) && el.id ? { field: el.id, start: el.selectionStart, end: el.selectionEnd } : null)
    }
  }, [id])
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [dragFiles, setDragFiles] = useState<number | null>(null)

  useEffect(() => {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDragFiles(e.dataTransfer?.items.length ?? 0)
    }
    const leave = (e: DragEvent) => !e.relatedTarget && setDragFiles(null)
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDragFiles(null)
      session.addFiles(imageFiles(e.dataTransfer?.files))
    }
    const paste = (e: ClipboardEvent) => {
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return
      const files = imageFiles(e.clipboardData?.files)
      if (files.length === 0) return
      e.preventDefault()
      session.addFiles(files)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    document.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
      document.removeEventListener('paste', paste)
    }
  }, [session])

  if (state.problem === 'deleted') {
    return (
      <main className="mx-auto max-w-5xl px-4 pt-8 pb-20">
        <StyleGone />
      </main>
    )
  }

  const full = state.tiles.length >= MAX_IMAGES
  const shownTitle = state.title.trim() || t('styles.untitled')
  async function confirmDelete() {
    setDeleting(true)
    session.dispose()
    sessions.delete(id)
    await removeStyle({ data: { styleId: id } })
    await navigate({ to: '/styles' })
  }

  const Root = onUse ? 'div' : 'main'
  return (
    <Root className={onUse ? 'flex-1 px-6 pb-6' : 'mx-auto max-w-5xl px-4 pt-8 pb-20'}>
      {!onUse && (
        <Link to="/styles" className="text-sm font-medium text-brand-700 hover:underline">
          <span aria-hidden className="inline-block rtl:-scale-x-100">←</span> {t('common.navSavedStyles')}
        </Link>
      )}

      {confirming && (
        <div role="alertdialog" aria-labelledby="delete-title" aria-describedby="delete-detail" className={`mt-4 border-red-100 p-5 sm:p-6 ${CARD}`}>
          <div className="flex items-start gap-4">
            <GlendyMark size={48} mood="error" className="hidden sm:block" />
            <div className="min-w-0 flex-1">
              <h2 id="delete-title" className="text-lg font-semibold tracking-tight">
                {t('styles.deleteTitle', { title: shownTitle })}
              </h2>
              <p id="delete-detail" className="mt-1 text-sm text-zinc-600">
                {initial?.starter ? t('styles.editorDeleteStarter') : t('styles.editorDeleteDetail', { count: state.tiles.length })}
              </p>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <button type="button" onClick={() => setConfirming(false)} disabled={deleting} className={buttonClass('secondary', 'sm')}>
                  {t('styles.deleteKeep')}
                </button>
                <button type="button" onClick={confirmDelete} disabled={deleting} className={buttonClass('danger', 'sm')}>
                  {deleting ? t('styles.deletePending') : t('styles.deleteConfirm')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
          <label htmlFor="style-title" className="sr-only">
            {t('styles.editorName')}
          </label>
          <input
            id="style-title"
            value={state.title}
            onChange={(e) => session.setTitle(e.target.value)}
            onBlur={session.flush}
            maxLength={MAX_TITLE}
            placeholder={t('styles.editorNamePlaceholder')}
            autoComplete="off"
            className="-mx-3 w-full rounded-2xl border border-transparent px-3 py-1 text-2xl font-semibold tracking-tight placeholder:text-zinc-300 hover:border-zinc-200 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none"
          />
          {state.problem ? (
            <p role="alert" className="mt-1 text-sm text-red-700">
              {t(PROBLEM_KEY[state.problem])}
            </p>
          ) : (
            <p aria-live="polite" data-save={state.save} className="mt-1 text-sm text-zinc-500">
              {t(SAVE_COPY[state.save])}
            </p>
          )}
        </div>
        {state.created && !confirming && !onUse && (
          <button type="button" onClick={() => setConfirming(true)} className={buttonClass('secondary', 'sm')}>
            {t('common.delete')}
          </button>
        )}
      </div>

      <InspirationCarousels styleId={id} initial={initial?.inspirationCarousels ?? []} ensureCreated={session.ensureCreated} />
      <MadeCarousels styleId={id} brandId={brandId} initial={initial?.madeCarousels ?? []} ensureCreated={session.ensureCreated} />

      <section aria-labelledby="slides-heading" className="mt-10">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="slides-heading" className="text-lg font-semibold tracking-tight">
            {t('styles.editorImages')}
          </h2>
          <span className={`text-sm ${full ? 'font-medium text-brand-700' : 'text-zinc-500'}`}>
            {t('styles.editorCount', { count: state.tiles.length, max: MAX_IMAGES })}
          </span>
        </div>
        <p className="mt-1 text-sm text-zinc-600">{t('styles.editorImagesHint')}</p>

        {state.tiles.length === 0 ? (
          <DropZone big dragging={dragFiles !== null} onFiles={session.addFiles} />
        ) : (
          <TileGrid session={session} tiles={state.tiles} dragging={dragFiles !== null && !full} onFiles={session.addFiles} />
        )}

        {dragFiles !== null && state.tiles.length > 0 && !full && (
          <p className="mt-3 text-center text-sm font-medium text-brand-700">
            {t('styles.editorLetGo', { count: dragFiles })}
          </p>
        )}
        {state.refused && (
          <div role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
            {state.refused.files.length > 0 && (
              <>
                <p className="font-medium">
                  {t('styles.editorRefused', { count: state.refused.files.length })}
                </p>
                <ul className="mt-1 list-disc space-y-0.5 ps-5">
                  {state.refused.files.map((file) => fileRefusalCopy(t, file, file.error)).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </>
            )}
            {state.refused.overflow > 0 && (
              <p className={state.refused.files.length ? 'mt-2' : ''}>
                {t('styles.editorOverflow', { count: state.refused.overflow, max: MAX_IMAGES })}
              </p>
            )}
          </div>
        )}
        {full && (
          <p className="mt-4 flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-700">
            <GlendyMark size={28} mood="happy" />
            {t(STYLE_ERROR_KEY.too_many_images)}
          </p>
        )}
      </section>

      <section aria-labelledby="instructions-heading" className="mt-10">
        <h2 id="instructions-heading" className="text-lg font-semibold tracking-tight">
          <label htmlFor="instructions">{t('styles.editorInstructions')}</label>
        </h2>
        <p className="mt-1 text-sm text-zinc-600">
          {t('styles.editorInstructionsHint')}
        </p>
        <textarea
          id="instructions"
          value={state.instructions}
          onChange={(e) => session.setInstructions(e.target.value)}
          onBlur={session.flush}
          rows={10}
          maxLength={MAX_INSTRUCTIONS}
          placeholder={t('styles.editorInstructionsPlaceholder')}
          className={`mt-4 resize-y text-sm leading-relaxed ${TEXTAREA}`}
        />
        {state.instructions.length > MAX_INSTRUCTIONS * 0.9 && (
          <p className="mt-1.5 text-end text-xs text-zinc-500">
            {state.instructions.length.toLocaleString(locale)} / {MAX_INSTRUCTIONS.toLocaleString(locale)}
          </p>
        )}
      </section>
      {onUse && (
        <div className="sticky bottom-0 -mx-6 mt-6 -mb-6 border-t border-zinc-100 bg-white px-6 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <Button
            type="button"
            disabled={!state.created || using}
            onClick={() => {
              session.flush()
              setUsing(true)
            }}
          >
            {using ? t('common.saving') : t(state.created ? 'styles.editorUse' : 'styles.editorUseEmpty')}
          </Button>
        </div>
      )}
    </Root>
  )
}

export function StyleGone() {
  const { t } = useI18n()
  return (
    <div className="mt-10 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-12 text-center">
      <GlendyMark size={64} mood="error" className="mx-auto" />
      <h1 className="mt-4 text-lg font-semibold tracking-tight">{t(STYLE_ERROR_KEY.not_found)}</h1>
      <Link to="/styles" className={`mt-6 ${buttonClass('secondary')}`}>
        {t('styles.goneBack')}
      </Link>
    </div>
  )
}

function DropZone({ big = false, dragging, onFiles }: { big?: boolean; dragging: boolean; onFiles: (files: File[]) => void }) {
  const { t, rich } = useI18n()
  return (
    <label
      className={`flex cursor-pointer flex-col items-center justify-center rounded-3xl border-2 border-dashed text-center transition-colors focus-within:outline-2 focus-within:outline-brand-500 ${
        dragging ? 'border-brand-500 bg-brand-50/60' : 'border-zinc-300 hover:border-zinc-400 hover:bg-zinc-50'
      } ${big ? 'mt-4 px-6 py-12' : 'aspect-[4/5] h-full p-2'}`}
    >
      <input
        type="file"
        multiple
        accept={IMAGE_TYPES.join(',')}
        aria-label={t(big ? 'styles.dropChoose' : 'styles.dropAddSlides')}
        className="sr-only"
        onChange={(e) => {
          onFiles(imageFiles(e.target.files))
          e.target.value = ''
        }}
      />
      {big ? (
        <>
          <GlendyMark size={56} mood={dragging ? 'happy' : 'idle'} />
          <p className="mt-3 font-medium text-zinc-900">{t(dragging ? 'styles.dropLetGo' : 'styles.dropTitle')}</p>
          <p className="mt-1 text-sm text-zinc-600">
            {rich('styles.dropBody', { pick: (words) => <span className="font-medium text-brand-700">{words}</span> })}
          </p>
        </>
      ) : (
        <>
          <span className="flex size-9 items-center justify-center rounded-full bg-zinc-100 text-zinc-600">
            <Plus />
          </span>
          <span className="mt-2 text-xs font-medium text-zinc-600">{t('styles.dropAddSlides')}</span>
        </>
      )}
    </label>
  )
}

type Drag = { id: string; pointerId: number; x: number; y: number; active: boolean; hold?: ReturnType<typeof setTimeout> }

function TileGrid({ session, tiles, dragging, onFiles }: { session: StyleSession<File>; tiles: Tile[]; dragging: boolean; onFiles: (files: File[]) => void }) {
  const { t } = useI18n()
  const [lifted, setLifted] = useState<string | null>(null)
  const drag = useRef<Drag | null>(null)
  const elements = useRef(new Map<string, HTMLLIElement>())
  const grid = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const el = grid.current
    const blockScrollWhileDragging = (e: TouchEvent) => drag.current?.active && e.preventDefault()
    el?.addEventListener('touchmove', blockScrollWhileDragging, { passive: false })
    return () => el?.removeEventListener('touchmove', blockScrollWhileDragging)
  }, [])

  function start(e: ReactPointerEvent, id: string) {
    if (e.button !== 0 || (e.target instanceof Element && e.target.closest('button'))) return
    const d: Drag = { id, pointerId: e.pointerId, x: e.clientX, y: e.clientY, active: false }
    if (e.pointerType === 'touch') {
      d.hold = setTimeout(() => {
        d.active = true
        setLifted(id)
      }, 250)
    }
    drag.current = d
  }

  function move(e: ReactPointerEvent<HTMLUListElement>) {
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId) return
    if (!d.active) {
      const far = Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6
      if (far && e.pointerType === 'touch') return end()
      if (!far) return
      d.active = true
      setLifted(d.id)
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    e.preventDefault()
    for (const [id, el] of elements.current) {
      const r = el.getBoundingClientRect()
      if (id !== d.id && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        const all = session.getState().tiles
        session.move(
          all.findIndex((t) => t.id === d.id),
          all.findIndex((t) => t.id === id),
        )
        return
      }
    }
  }

  function end() {
    const d = drag.current
    drag.current = null
    clearTimeout(d?.hold)
    if (d?.active) {
      setLifted(null)
      session.commitOrder()
    }
  }

  function moveWithKeys(e: ReactKeyboardEvent, index: number, id: string) {
    const by = { ArrowUp: -1, ArrowDown: 1 }[e.key] ?? rowStep(e.key, e.currentTarget)
    if (e.target !== e.currentTarget || !by || index + by < 0 || index + by >= tiles.length) return
    e.preventDefault()
    session.move(index, index + by)
    session.commitOrder()
    requestAnimationFrame(() => elements.current.get(id)?.focus())
  }

  return (
    <ul
      ref={grid}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      className={`mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6 ${dragging ? 'rounded-3xl bg-brand-50/60 p-3 ring-2 ring-brand-500' : ''}`}
    >
      {tiles.map((tile, index) => (
        <li
          key={tile.id}
          ref={(el) => {
            if (el) elements.current.set(tile.id, el)
            else elements.current.delete(tile.id)
          }}
          onPointerDown={(e) => start(e, tile.id)}
          tabIndex={0}
          aria-label={t('styles.tileLabel', { index: index + 1, count: tiles.length })}
          onKeyDown={(e) => moveWithKeys(e, index, tile.id)}
          data-tile={tile.id}
          className={`group relative cursor-grab touch-manipulation select-none rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${lifted === tile.id ? 'z-10 cursor-grabbing motion-safe:scale-105 motion-safe:rotate-2 shadow-xl' : ''} transition-transform motion-reduce:transition-none`}
        >
          <div className={`overflow-hidden rounded-2xl ring-1 ring-black/5 ${lifted === tile.id ? 'ring-3 ring-brand-500' : ''}`}>
            <img
              src={tile.src}
              alt={t('styles.tileAlt', { index: index + 1 })}
              draggable={false}
              className={`aspect-[4/5] w-full object-cover ${tile.status === 'ready' ? '' : 'opacity-50'}`}
            />
          </div>
          {index === 0 && tile.status === 'ready' && (
            <span className="absolute bottom-1.5 start-1.5 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-zinc-800">{t('styles.tileCover')}</span>
          )}
          {tile.status === 'ready' && tile.width !== null && tile.height !== null && Math.min(tile.width, tile.height) < 320 && (
            <span className="absolute inset-x-1.5 top-1.5 me-8 rounded-xl bg-white/90 px-2 py-1 text-[11px] leading-tight text-zinc-700">
              {t('styles.tileTiny')}
            </span>
          )}
          {(tile.status === 'uploading' || tile.status === 'queued') && (
            <div className="absolute inset-x-2 bottom-2" role="progressbar" aria-label={t('styles.tileUploading', { index: index + 1 })} aria-valuenow={Math.round(tile.progress * 100)}>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/80">
                <div className="h-full rounded-full bg-brand-500 transition-[width]" style={{ width: `${tile.progress * 100}%` }} />
              </div>
            </div>
          )}
          {tile.status === 'failed' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 rounded-2xl bg-white/80 p-2 text-center">
              <p className="text-xs font-medium text-red-700">{t('styles.tileFailed')}</p>
              <button type="button" onClick={() => session.retry(tile.id)} className={buttonClass('secondary', 'sm')}>
                {t('styles.tileRetry')}
              </button>
            </div>
          )}
          <button
            type="button"
            aria-label={t('styles.tileRemove', { index: index + 1 })}
            onClick={() => session.remove(tile.id)}
            className="absolute top-0 end-0 flex size-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-brand-500 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100 [@media(hover:none)]:opacity-100"
          >
            <span className="flex size-7 items-center justify-center rounded-full bg-white/90 text-zinc-700 shadow-sm hover:bg-white">
              <X />
            </span>
          </button>
        </li>
      ))}
      {tiles.length < MAX_IMAGES && (
        <li>
          <DropZone dragging={dragging} onFiles={onFiles} />
        </li>
      )}
    </ul>
  )
}
