// The Uploads panel on the editor's rail (docs/design/media-library.md): the brand's images, newest first, uploaded
// from here and found by meaning. While Glendy names and indexes a new upload its tile says so; a search finds it once
// that is done. A click on a photo puts it on a slide, a drag puts it where it is dropped, and Pick a moment takes a
// frame from the video instead (docs/design/carousel-editor.md, "Photo layers").
import { useEffect, useEffectEvent, useRef, useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { ago } from '#/components/carousel'
import { Button, buttonClass, CARD, FormError, INPUT } from '#/components/ui'
import type { BrandAssetView } from '#/server/library/assets'
import { deleteBrandAssetFn, listBrandAssetsFn, renameBrandAssetFn, searchBrandAssetsFn } from '#/server/library/functions'

const ANALYZING = new Set<BrandAssetView['analysis']>(['queued', 'working'])
const POLL_MS = 2500
const SEARCH_DELAY_MS = 300

type Pending = { key: string; name: string; preview: string }

/** The type a dragged tile carries, with its asset as JSON. */
export const ASSET_DRAG = 'application/x-glendy-asset'

/** Files a page hands the panel to upload, such as Replace's Upload new; a new object uploads again. */
export type Incoming = { files: File[] }

type UploadsPanelProps = {
  brandId: string
  /** A click on a photo. */
  onPick?: (asset: BrandAssetView) => void
  /** Pick a moment: a frame from the video. */
  onMoment?: () => void
  /** A click swaps the selected photo instead of adding one. */
  swapping?: boolean
  incoming?: Incoming | null
  onIncomingAccepted?: () => void
  /** Each upload of `incoming` once it is in the library. */
  onUploaded?: (asset: BrandAssetView) => void
}

export function UploadsPanel({ brandId, onPick, onMoment, swapping = false, incoming, onIncomingAccepted, onUploaded }: UploadsPanelProps) {
  const [assets, setAssets] = useState<BrandAssetView[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending[]>([])
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<BrandAssetView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const picker = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let live = true
    void listBrandAssetsFn({ data: { brandId } }).then((r) => {
      if (!live) return
      if (!r.ok) return setError('We couldn’t load your uploads. Reload the page to try again.')
      setAssets(r.assets)
      setNext(r.next)
    })
    return () => {
      live = false
    }
  }, [brandId])

  // While Glendy is still naming an upload, check back until it's done, then show its new name.
  const analyzing = assets?.some((a) => ANALYZING.has(a.analysis)) ?? false
  useEffect(() => {
    if (!analyzing) return
    const timer = setInterval(() => {
      void listBrandAssetsFn({ data: { brandId } }).then((r) => {
        if (!r.ok) return
        const fresh = new Map(r.assets.map((a) => [a.id, a]))
        setAssets((current) => current?.map((a) => fresh.get(a.id) ?? a) ?? null)
      })
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [analyzing, brandId])

  useEffect(() => {
    const q = query.trim()
    if (!q) return
    let live = true
    const timer = setTimeout(() => {
      void searchBrandAssetsFn({ data: { brandId, query: q } }).then((r) => live && setFound(r.ok ? r.assets : []))
    }, SEARCH_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query, brandId])

  async function upload(files: File[], done?: (asset: BrandAssetView) => void) {
    setError(null)
    const images = files.filter((f) => f.type.startsWith('image/'))
    if (images.length < files.length) setError('Only images can go in your uploads for now.')
    await Promise.all(
      images.map(async (file) => {
        const item = { key: crypto.randomUUID(), name: file.name, preview: URL.createObjectURL(file) }
        setPending((p) => [item, ...p])
        const body = new FormData()
        body.set('file', file)
        const response = await fetch(`/api/brands/${brandId}/assets`, { method: 'POST', body }).catch(() => null)
        setPending((p) => p.filter((x) => x.key !== item.key))
        URL.revokeObjectURL(item.preview)
        if (!response?.ok) return setError(`${file.name} didn’t upload. Check your connection and try it again.`)
        const { asset } = (await response.json()) as { asset: BrandAssetView }
        setAssets((current) => [asset, ...(current ?? [])])
        done?.(asset)
      }),
    )
  }

  const handed = useRef<Incoming | null>(null)
  const onHanded = useEffectEvent((files: File[]) => {
    onIncomingAccepted?.()
    void upload(files, onUploaded)
  })
  useEffect(() => {
    if (!incoming || handed.current === incoming) return
    handed.current = incoming
    onHanded(incoming.files)
  }, [incoming])

  // A rename or delete shows in the library and in the search results alike.
  function patch(id: string, change: (a: BrandAssetView) => BrandAssetView | null) {
    const apply = (list: BrandAssetView[] | null) => list?.flatMap((a) => (a.id === id ? (change(a) ?? []) : [a])) ?? null
    setAssets(apply)
    setFound(apply)
  }

  async function more() {
    if (!next) return
    const r = await listBrandAssetsFn({ data: { brandId, cursor: next } })
    if (!r.ok) return
    setAssets((current) => [...(current ?? []), ...r.assets])
    setNext(r.next)
  }

  // An empty search shows the library; a search shows its last results until the next arrive.
  const searching = query.trim() !== ''
  const results = searching ? found : null
  const shown = searching ? found : assets
  return (
    <div
      className={`-m-2 min-h-full rounded-3xl p-2 transition-colors ${dragging ? 'bg-brand-50 outline-2 outline-brand-500 outline-dashed' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        void upload([...e.dataTransfer.files])
      }}
    >
      <input
        ref={picker}
        type="file"
        multiple
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          void upload([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      <Button type="button" onClick={() => picker.current?.click()}>
        Upload files
      </Button>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search your uploads"
        aria-label="Search your uploads"
        className={`mt-3 text-sm ${INPUT}`}
      />
      <div className="mt-3">
        <FormError message={error} />
      </div>
      {onMoment && !searching && (
        <>
          <h3 className="mt-1 mb-2 text-sm font-semibold text-zinc-700">From your video</h3>
          <button
            type="button"
            onClick={onMoment}
            className="flex w-full items-center gap-3 rounded-2xl border border-zinc-200 p-2 text-left transition-colors hover:border-brand-500 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500"
          >
            <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600">
              <svg viewBox="0 0 24 24" className="size-6 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
                <rect x="3" y="6" width="13" height="12" rx="3" />
                <path d="m16 10 5-3v10l-5-3" />
              </svg>
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-zinc-900">Pick a moment</span>
              <span className="block text-xs text-zinc-600">A frame from your video</span>
            </span>
          </button>
          <h3 className="mt-4 mb-2 text-sm font-semibold text-zinc-700">Your photos</h3>
        </>
      )}
      {shown === null ? (
        <p className="py-8 text-center text-sm text-zinc-500">Loading…</p>
      ) : shown.length === 0 && pending.length === 0 ? (
        <p className="py-8 text-center text-sm text-zinc-600">{results ? `Nothing matches “${query.trim()}”.` : 'Drop images here to keep them for any carousel.'}</p>
      ) : (
        <ul aria-label={results ? 'Search results' : 'Your uploads'} className="mt-1 columns-2 gap-2">
          {!searching &&
            pending.map((p) => (
              <li key={p.key} className="mb-3 break-inside-avoid">
                <img src={p.preview} alt="" className="w-full rounded-2xl opacity-60 outline-1 -outline-offset-1 outline-black/5 motion-safe:animate-pulse" />
                <p className="mx-0.5 mt-1.5 truncate text-xs font-medium text-zinc-800">{p.name}</p>
                <p className="mx-0.5 text-[11px] text-zinc-500">Uploading…</p>
              </li>
            ))}
          {shown.map((a) => (
            <li key={a.id} className="group mb-3 break-inside-avoid">
              <div className="relative overflow-hidden rounded-2xl bg-zinc-100 outline-1 -outline-offset-1 outline-black/5">
                <img
                  src={a.thumbnailUrl}
                  alt=""
                  loading="lazy"
                  width={a.width ?? undefined}
                  height={a.height ?? undefined}
                  draggable={false}
                  className={`h-auto w-full ${ANALYZING.has(a.analysis) ? 'opacity-60' : ''}`}
                />
                {onPick && (
                  <button
                    type="button"
                    aria-label={`${swapping ? 'Use' : 'Add'} ${a.name}`}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(ASSET_DRAG, JSON.stringify(a))
                      e.dataTransfer.effectAllowed = 'copy'
                    }}
                    onClick={() => onPick(a)}
                    className="absolute inset-0 cursor-pointer rounded-2xl hover:bg-black/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500"
                  />
                )}
                <AssetMenu asset={a} onRenamed={(name) => patch(a.id, (x) => ({ ...x, name }))} onDeleted={() => patch(a.id, () => null)} />
              </div>
              <p title={a.name} className="mx-0.5 mt-1.5 truncate text-xs font-medium text-zinc-800">
                {ANALYZING.has(a.analysis) ? (
                  <span className="inline-flex h-4 items-center gap-[3px] align-top">
                    <span className="sr-only">Naming photo</span>
                    {[0, 140, 280].map((delay) => (
                      <span key={delay} aria-hidden style={{ animationDelay: `${delay}ms` }} className="size-1 rounded-full bg-brand-500 motion-safe:animate-hop" />
                    ))}
                  </span>
                ) : (
                  a.name
                )}
              </p>
              <p className="mx-0.5 text-[11px] text-zinc-500">{ago(new Date(a.createdAt))}</p>
            </li>
          ))}
        </ul>
      )}
      {!searching && next && (
        <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => void more()}>
          Show more
        </Button>
      )}
    </div>
  )
}

const MENU_WIDTH = 272
const ITEM = 'flex min-h-10 w-full items-center gap-3 rounded-xl px-3 text-left text-sm hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500'

/** A tile's ⋯ menu, like Canva's: the name (edit it to rename), when it was uploaded, Download, and Delete, confirmed in place. */
function AssetMenu({ asset, onRenamed, onDeleted }: { asset: BrandAssetView; onRenamed: (name: string) => void; onDeleted: () => void }) {
  // Where the popover sits, beside the button, in the viewport: the panel scrolls and would clip it.
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const [step, setStep] = useState<'menu' | 'confirm' | 'deleting'>('menu')
  const [error, setError] = useState<string | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const ids = { brandId: asset.brandId, assetId: asset.id }
  const close = () => {
    if (step === 'deleting') return
    setAt(null)
    setStep('menu')
    setError(null)
  }

  function toggle(e: MouseEvent<HTMLButtonElement>) {
    if (at) return close()
    const r = e.currentTarget.getBoundingClientRect()
    const left = Math.max(8, Math.min(r.left, innerWidth - MENU_WIDTH - 8))
    setAt(r.bottom + 280 < innerHeight ? { left, top: r.bottom + 6 } : { left, bottom: innerHeight - r.top + 6 })
  }

  async function rename(value: string) {
    const name = value.trim()
    if (!name || name === asset.name) return
    const before = asset.name
    onRenamed(name)
    const result = await renameBrandAssetFn({ data: { ...ids, name } }).catch(() => null)
    if (result?.ok) return
    onRenamed(before)
    setError('That name didn’t save. Check your connection and try again.')
  }

  async function remove() {
    setStep('deleting')
    const result = await deleteBrandAssetFn({ data: ids }).catch(() => null)
    if (result?.ok || result?.error === 'not_found') return onDeleted()
    setStep('confirm')
    setError('It didn’t delete. Check your connection and try again.')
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
        aria-label={`More for ${asset.name}`}
        aria-expanded={at !== null}
        aria-haspopup="true"
        onClick={toggle}
        className={`absolute top-1.5 right-1.5 flex size-8 items-center justify-center rounded-full bg-white/90 text-zinc-700 shadow-sm transition-opacity hover:bg-white focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-brand-500 ${at ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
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
          <div role="menu" aria-label={asset.name} style={{ ...at, width: MENU_WIDTH }} className={`fixed z-50 p-2 ${CARD}`}>
            <div className="border-b border-zinc-100 px-2 pt-1 pb-3">
              <input
                ref={nameInput}
                key={asset.name}
                defaultValue={asset.name}
                aria-label="Name"
                maxLength={120}
                onBlur={(e) => void rename(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                  if (e.key !== 'Escape') return
                  e.currentTarget.value = asset.name
                  e.currentTarget.blur()
                }}
                className="-mx-1 w-[calc(100%+0.5rem)] truncate rounded-lg px-1 py-0.5 font-semibold tracking-tight hover:bg-zinc-50 focus:bg-white focus:outline-2 focus:outline-brand-500"
              />
              <p className="mt-0.5 text-xs text-zinc-600">Uploaded {ago(new Date(asset.createdAt))}</p>
            </div>
            {step === 'menu' ? (
              <div className="pt-2">
                <button type="button" role="menuitem" autoFocus className={ITEM} onClick={() => nameInput.current?.select()}>
                  <MenuIcon d="M4 16h3l9-9-3-3-9 9v3Z" />
                  Rename
                </button>
                <a role="menuitem" href={asset.url} download={asset.fileName} className={ITEM} onClick={close}>
                  <MenuIcon d="M10 3v10m0 0-4-4m4 4 4-4M4 17h12" />
                  Download
                </a>
                <button type="button" role="menuitem" className={`${ITEM} text-red-700`} onClick={() => setStep('confirm')}>
                  <MenuIcon d="M4 6h12M8 6V4h4v2m-6 0 .7 10h6.6L14 6" />
                  Delete…
                </button>
              </div>
            ) : (
              <div role="alertdialog" aria-label={`Delete ${asset.name}`} className="px-2 pt-3 pb-1">
                <p className="text-sm text-zinc-700">It’s gone for good, from your uploads and from search.</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" autoFocus onClick={() => setStep('menu')} disabled={step === 'deleting'} className={buttonClass('secondary', 'sm')}>
                    Keep it
                  </button>
                  <button type="button" onClick={() => void remove()} disabled={step === 'deleting'} className={buttonClass('danger', 'sm')}>
                    {step === 'deleting' ? 'Deleting…' : 'Delete'}
                  </button>
                </div>
              </div>
            )}
            {error && (
              <div className="px-2 pt-2">
                <FormError message={error} />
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
