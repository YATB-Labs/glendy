// What the Uploads panel on the editor's rail and the Uploads page share (docs/design/media-library.md): the brand's
// images, videos and other files, uploaded and found by meaning, and each one's tile and ⋯ menu.
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ago } from '#/components/carousel'
import { FileThumb, type ViewerFile } from '#/components/file-viewer'
import { buttonClass, CARD, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { isRtl } from '#/lib/direction'
import { fileKind } from '#/lib/file-kind'
import { clock, fileSize } from '#/lib/format'
import type { BrandAssetView } from '#/server/library/assets'
import { deleteBrandAssetFn, listBrandAssetsFn, renameBrandAssetFn, searchBrandAssetsFn } from '#/server/library/functions'

export const ANALYZING = new Set<BrandAssetView['analysis']>(['queued', 'working'])
const POLL_MS = 2500
const SEARCH_DELAY_MS = 300

export type UploadSort = 'newest' | 'oldest'
export type UploadUsed = 'any' | 'used' | 'unused'
type Pending = { key: string; name: string; preview: string }

type Library = { key: string; assets: BrandAssetView[]; next: string | null }

/**
 * A brand's uploads as a list that stays current: the first page and Show more, a check back while Glendy names a new
 * upload, a debounced search by meaning, uploads with a preview while they go up, and a rename or delete patched into
 * the library and the search results alike.
 */
export function useUploads({ brandId, sort = 'newest', used = 'any', kind }: { brandId: string; sort?: UploadSort; used?: UploadUsed; kind?: BrandAssetView['kind'] }) {
  const { t } = useI18n()
  const key = `${brandId}|${sort}|${used}|${kind ?? ''}`
  // The library of the filters in `key`; one of another key is stale and reads as not loaded.
  const [library, setLibrary] = useState<Library | null>(null)
  const [reloads, setReloads] = useState(0)
  const [pending, setPending] = useState<Pending[]>([])
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<BrandAssetView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const current = library?.key === key ? library : null

  useEffect(() => {
    let live = true
    void listBrandAssetsFn({ data: { brandId, sort, used, kind } })
      .then((r) => {
        if (!live) return
        if (!r.ok) return setError(t('uploads.loadFailed'))
        setLibrary({ key, assets: r.assets, next: r.next })
      })
      .catch(() => live && setError(t('uploads.loadFailed')))
    return () => {
      live = false
    }
  }, [brandId, sort, used, kind, key, reloads, t])

  // While Glendy is still naming an upload, check back until it's done, then show its new name.
  const analyzing = current?.assets.some((a) => ANALYZING.has(a.analysis)) ?? false
  useEffect(() => {
    if (!analyzing) return
    const timer = setInterval(() => {
      void listBrandAssetsFn({ data: { brandId, sort, used, kind } }).then((r) => {
        if (!r.ok) return
        const fresh = new Map(r.assets.map((a) => [a.id, a]))
        setLibrary((l) => (l?.key === key ? { ...l, assets: l.assets.map((a) => fresh.get(a.id) ?? a) } : l))
      })
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [analyzing, brandId, sort, used, kind, key])

  useEffect(() => {
    const q = query.trim()
    if (!q) return
    let live = true
    const timer = setTimeout(() => {
      void searchBrandAssetsFn({ data: { brandId, query: q, used, kind } }).then((r) => live && setFound(r.ok ? r.assets : []))
    }, SEARCH_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query, brandId, used, kind])

  async function upload(files: File[], done?: (asset: BrandAssetView) => void) {
    setError(null)
    const images = files.filter((f) => f.type.startsWith('image/'))
    if (images.length < files.length) setError(t('uploads.imagesOnly'))
    await Promise.all(
      images.map(async (file) => {
        const item = { key: crypto.randomUUID(), name: file.name, preview: URL.createObjectURL(file) }
        setPending((p) => [item, ...p])
        const body = new FormData()
        body.set('file', file)
        const response = await fetch(`/api/brands/${brandId}/assets`, { method: 'POST', body }).catch(() => null)
        setPending((p) => p.filter((x) => x.key !== item.key))
        URL.revokeObjectURL(item.preview)
        if (!response?.ok) return setError(t('uploads.uploadFailed', { name: file.name }))
        const { asset } = (await response.json()) as { asset: BrandAssetView }
        // A new upload is the newest and has no carousel: it joins the list when the filters would show it, and an
        // oldest-first list only once its last page is in.
        setLibrary((l) => {
          if (l?.key !== key || used === 'used') return l
          if (sort === 'newest') return { ...l, assets: [asset, ...l.assets] }
          return l.next === null ? { ...l, assets: [...l.assets, asset] } : l
        })
        done?.(asset)
      }),
    )
  }

  function patch(id: string, change: (a: BrandAssetView) => BrandAssetView | null) {
    const apply = <T extends BrandAssetView[] | null>(list: T) => (list?.flatMap((a) => (a.id === id ? (change(a) ?? []) : [a])) ?? null) as T
    setLibrary((l) => (l ? { ...l, assets: apply(l.assets) } : l))
    setFound(apply)
  }

  async function more() {
    if (!current?.next) return
    const r = await listBrandAssetsFn({ data: { brandId, sort, used, kind, cursor: current.next } })
    if (!r.ok) return
    setLibrary((l) => (l?.key === key ? { key, assets: [...l.assets, ...r.assets], next: r.next } : l))
  }

  // An empty search shows the library; a search shows its last results until the next arrive.
  const searching = query.trim() !== ''
  return {
    /** What to show: the search results, or the library. Null until loaded. */
    shown: searching ? found : (current?.assets ?? null),
    /** The cursor of the library's next page, which a search has none of. */
    next: searching ? null : (current?.next ?? null),
    searching,
    query,
    setQuery,
    pending,
    error,
    setError,
    upload,
    patch,
    more,
    reload: () => {
      setError(null)
      setReloads((n) => n + 1)
    },
  }
}

/** The one-line "when" under a tile. */
function useUploadedAgo(asset: BrandAssetView) {
  return ago(useI18n(), new Date(asset.createdAt))
}

/** A file on its way up: its own preview, dimmed. */
export function PendingTile({ item }: { item: Pending }) {
  const { t } = useI18n()
  return (
    <li className="mb-3 break-inside-avoid">
      <img src={item.preview} alt="" className="w-full rounded-2xl opacity-60 outline-1 -outline-offset-1 outline-black/5 motion-safe:animate-pulse" />
      <p className="mx-0.5 mt-1.5 truncate text-xs font-medium text-zinc-800">{item.name}</p>
      <p className="mx-0.5 text-[11px] text-zinc-500">{t('uploads.uploading')}</p>
    </li>
  )
}

/** An upload as the full-screen viewer shows it. */
export const viewerFile = (asset: BrandAssetView, locale: string): ViewerFile => ({
  id: asset.id,
  name: asset.name,
  kind: fileKind(asset.fileName, asset.contentType),
  sizeBytes: asset.sizeBytes,
  src: asset.url,
  poster: (asset.kind === 'video' && asset.thumbnailUrl) || undefined,
  download: `${asset.url}?download=1`,
  saveAs: asset.fileName,
  detail: fileSize(asset.sizeBytes, locale),
})

/** A video or another file with no small copy, in a box of its own: a frame of it, or an icon with its type. */
export function UploadThumb({ asset }: { asset: BrandAssetView }) {
  const { locale } = useI18n()
  return <FileThumb file={{ ...viewerFile(asset, locale), name: asset.fileName }} />
}

/** Marks a video among pictures, with its length once it is known. */
export function VideoBadge({ asset }: { asset: BrandAssetView }) {
  if (asset.kind !== 'video') return null
  return (
    <span aria-hidden className="pointer-events-none absolute start-1.5 bottom-1.5 flex h-6 items-center gap-1 rounded-full bg-zinc-900/75 px-2 text-[11px] font-semibold text-white tabular-nums">
      <svg viewBox="0 0 10 10" className="size-2.5 fill-current">
        <path d="M2 1v8l7-4Z" />
      </svg>
      {asset.durationMs !== null && clock(asset.durationMs)}
    </span>
  )
}

/** Glendy is still looking for its name. A video is named early, and its transcript takes longer. */
const isNaming = (asset: BrandAssetView) => ANALYZING.has(asset.analysis) && !asset.description

/**
 * An upload's tile: its small copy, name and age. `children` sit over the picture (a button to pick it, the ⋯ menu),
 * and `frame` styles the picture's box.
 */
export function AssetTile({ asset, frame = '', children }: { asset: BrandAssetView; frame?: string; children?: ReactNode }) {
  const { t } = useI18n()
  const uploaded = useUploadedAgo(asset)
  return (
    <li className="group mb-3 break-inside-avoid">
      <div className={`relative overflow-hidden rounded-2xl bg-zinc-100 outline-1 -outline-offset-1 outline-black/5 ${frame}`}>
        {asset.thumbnailUrl ? (
          <img
            src={asset.thumbnailUrl}
            alt=""
            loading="lazy"
            width={asset.width ?? undefined}
            height={asset.height ?? undefined}
            draggable={false}
            className={`h-auto w-full ${isNaming(asset) ? 'opacity-60' : ''}`}
          />
        ) : (
          <div className="aspect-[4/3]">
            <UploadThumb asset={asset} />
          </div>
        )}
        <VideoBadge asset={asset} />
        {children}
      </div>
      <p title={asset.name} className="mx-0.5 mt-1.5 truncate text-xs font-medium text-zinc-800">
        {isNaming(asset) ? (
          <span className="inline-flex h-4 items-center gap-[3px] align-top">
            <span className="sr-only">{t('uploads.namingUpload')}</span>
            {[0, 140, 280].map((delay) => (
              <span key={delay} aria-hidden style={{ animationDelay: `${delay}ms` }} className="size-1 rounded-full bg-brand-500 motion-safe:animate-hop" />
            ))}
          </span>
        ) : (
          asset.name
        )}
      </p>
      <p className="mx-0.5 text-[11px] text-zinc-500">{uploaded}</p>
    </li>
  )
}

/** Rename and delete an upload on the server, with the error to show when either doesn't go through. */
export function useAssetActions(asset: BrandAssetView, { onRenamed, onDeleted }: { onRenamed: (name: string) => void; onDeleted: () => void }) {
  const { t } = useI18n()
  const [error, setError] = useState<string | null>(null)
  const ids = { brandId: asset.brandId, assetId: asset.id }

  async function rename(value: string) {
    const name = value.trim()
    if (!name || name === asset.name) return
    const before = asset.name
    onRenamed(name)
    const result = await renameBrandAssetFn({ data: { ...ids, name } }).catch(() => null)
    if (result?.ok) return
    onRenamed(before)
    setError(t('uploads.renameFailed'))
  }

  /** Whether it is gone: a delete that finds it already gone is one too. */
  async function remove() {
    const result = await deleteBrandAssetFn({ data: ids }).catch(() => null)
    if (result?.ok || result?.error === 'not_found') {
      onDeleted()
      return true
    }
    setError(t('uploads.deleteFailed'))
    return false
  }

  return { error, setError, rename, remove }
}

const MENU_WIDTH = 272
// Room for the menu at its tallest, with an error showing.
const MENU_HEIGHT = 360
const ITEM = 'flex min-h-10 w-full items-center gap-3 rounded-xl px-3 text-start text-sm hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500'

/**
 * A tile's ⋯ menu, like Canva's: the name (edit it to rename), when it was uploaded, Copy name, Copy ID, Download,
 * and Delete, confirmed in place. It hides until its tile is hovered, unless `shown` or on a touch screen, which can't hover.
 */
export function AssetMenu({ asset, shown = false, onRenamed, onDeleted }: { asset: BrandAssetView; shown?: boolean; onRenamed: (name: string) => void; onDeleted: () => void }) {
  const { t } = useI18n()
  const uploaded = useUploadedAgo(asset)
  // Where the popover sits, beside the button, in the viewport: the panel scrolls and would clip it.
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null)
  const [step, setStep] = useState<'menu' | 'confirm' | 'deleting'>('menu')
  // The text last copied, so a rename turns Copied back into Copy name.
  const [copied, setCopied] = useState<string | null>(null)
  const actions = useAssetActions(asset, { onRenamed, onDeleted })
  const nameInput = useRef<HTMLInputElement>(null)
  const close = () => {
    if (step === 'deleting') return
    setAt(null)
    setStep('menu')
    setCopied(null)
    actions.setError(null)
  }

  function toggle(e: MouseEvent<HTMLButtonElement>) {
    if (at) return close()
    const r = e.currentTarget.getBoundingClientRect()
    const left = Math.max(8, Math.min(isRtl(e.currentTarget) ? r.right - MENU_WIDTH : r.left, innerWidth - MENU_WIDTH - 8))
    const below = innerHeight - r.bottom
    setAt(below > MENU_HEIGHT || below > r.top ? { left, top: r.bottom + 6, maxHeight: below - 14 } : { left, bottom: innerHeight - r.top + 6, maxHeight: r.top - 14 })
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(text)
      actions.setError(null)
    } catch {
      setCopied(null)
      actions.setError(t('uploads.copyFailed'))
    }
  }

  async function remove() {
    setStep('deleting')
    if (!(await actions.remove())) setStep('confirm')
  }

  // Escape closes the menu wherever focus is, after Enter has left the name field too.
  const open = at !== null
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      // In the name field, Escape first undoes the edit; the next one closes the menu.
      if (e.key !== 'Escape' || e.target === nameInput.current) return
      e.stopPropagation()
      close()
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  })

  return (
    <div>
      <button
        type="button"
        aria-label={t('uploads.menuMore', { name: asset.name })}
        aria-expanded={at !== null}
        aria-haspopup="true"
        onClick={toggle}
        className={`absolute top-1.5 end-1.5 flex size-8 items-center justify-center rounded-full bg-white/90 text-zinc-700 shadow-sm transition-opacity hover:bg-white focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-brand-500 ${at || shown ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100'}`}
      >
        <svg viewBox="0 0 20 20" className="size-4" fill="currentColor" aria-hidden>
          <circle cx="4" cy="10" r="1.75" />
          <circle cx="10" cy="10" r="1.75" />
          <circle cx="16" cy="10" r="1.75" />
        </svg>
      </button>
      {/* On the body, so the panel's scroll and the canvas beside it can't clip or cover it. */}
      {at &&
        createPortal(
          <>
            <div aria-hidden className="fixed inset-0 z-40" onClick={close} />
            <div role="menu" aria-label={asset.name} style={{ ...at, width: MENU_WIDTH }} className={`fixed z-50 overflow-y-auto p-2 ${CARD}`}>
              <div className="border-b border-zinc-100 px-2 pt-1 pb-3">
                <input
                  ref={nameInput}
                  key={asset.name}
                  defaultValue={asset.name}
                  aria-label={t('uploads.menuName')}
                  maxLength={120}
                  onBlur={(e) => void actions.rename(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                    if (e.key !== 'Escape') return
                    e.currentTarget.value = asset.name
                    e.currentTarget.blur()
                  }}
                  className="-mx-1 w-[calc(100%+0.5rem)] truncate rounded-lg px-1 py-0.5 font-semibold tracking-tight hover:bg-zinc-50 focus:bg-white focus:outline-2 focus:outline-brand-500"
                />
                <p className="mt-0.5 text-xs text-zinc-600">{t('uploads.menuUploaded', { when: uploaded })}</p>
              </div>
              {step === 'menu' ? (
                <div className="pt-2">
                  <button type="button" role="menuitem" autoFocus className={ITEM} onClick={() => nameInput.current?.select()}>
                    <MenuIcon d="M4 16h3l9-9-3-3-9 9v3Z" />
                    {t('uploads.menuRename')}
                  </button>
                  {([['uploads.menuCopyName', asset.name], ['uploads.menuCopyId', asset.id]] as const).map(([label, text]) => (
                    <button key={label} type="button" role="menuitem" className={ITEM} onClick={() => void copy(text)}>
                      <MenuIcon d={copied === text ? 'm4 10 4 4 8-8' : 'M8 8h9v9H8zM5 12H3V3h9v2'} />
                      {t(copied === text ? 'common.copied' : label)}
                    </button>
                  ))}
                  <span role="status" className="sr-only">
                    {copied && t('uploads.menuCopied', { text: copied })}
                  </span>
                  <a role="menuitem" href={asset.url} download={asset.fileName} className={ITEM} onClick={close}>
                    <MenuIcon d="M10 3v10m0 0-4-4m4 4 4-4M4 17h12" />
                    {t('uploads.menuDownload')}
                  </a>
                  <button type="button" role="menuitem" className={`${ITEM} text-red-700`} onClick={() => setStep('confirm')}>
                    <MenuIcon d="M4 6h12M8 6V4h4v2m-6 0 .7 10h6.6L14 6" />
                    {t('uploads.menuDelete')}
                  </button>
                </div>
              ) : (
                <div role="alertdialog" aria-label={t('uploads.menuDeleteLabel', { name: asset.name })} className="px-2 pt-3 pb-1">
                  <p className="text-sm text-zinc-700">{t('uploads.deleteWarning')}</p>
                  <div className="mt-3 flex gap-2">
                    <button type="button" autoFocus onClick={() => setStep('menu')} disabled={step === 'deleting'} className={buttonClass('secondary', 'sm')}>
                      {t('uploads.keep')}
                    </button>
                    <button type="button" onClick={() => void remove()} disabled={step === 'deleting'} className={buttonClass('danger', 'sm')}>
                      {step === 'deleting' ? t('uploads.deleting') : t('common.delete')}
                    </button>
                  </div>
                </div>
              )}
              {actions.error && (
                <div className="px-2 pt-2">
                  <FormError message={actions.error} />
                </div>
              )}
            </div>
          </>,
          document.body,
        )}
    </div>
  )
}

const MenuIcon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 20 20" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)
