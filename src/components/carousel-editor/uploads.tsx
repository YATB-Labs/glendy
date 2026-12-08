// The Uploads panel on the editor's rail (docs/design/media-library.md): the brand's images, newest first, uploaded
// from here and found by meaning. While Glendy names and indexes a new upload its tile says so; a search finds it once
// that is done.
import { useEffect, useRef, useState } from 'react'
import { Button, FormError, INPUT } from '#/components/ui'
import type { BrandAssetView } from '#/server/library/assets'
import { listBrandAssetsFn, searchBrandAssetsFn } from '#/server/library/functions'

const ANALYZING = new Set<BrandAssetView['analysis']>(['queued', 'working'])
const POLL_MS = 2500
const SEARCH_DELAY_MS = 300

type Pending = { key: string; name: string; preview: string }

export function UploadsPanel({ brandId }: { brandId: string }) {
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

  async function upload(files: File[]) {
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
      }),
    )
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
      {shown === null ? (
        <p className="py-8 text-center text-sm text-zinc-500">Loading…</p>
      ) : shown.length === 0 && pending.length === 0 ? (
        <p className="py-8 text-center text-sm text-zinc-600">{results ? `Nothing matches “${query.trim()}”.` : 'Drop images here to keep them for any carousel.'}</p>
      ) : (
        <ul aria-label={results ? 'Search results' : 'Your uploads'} className="mt-1 columns-2 gap-2">
          {!searching &&
            pending.map((p) => (
              <li key={p.key} className="mb-2 break-inside-avoid overflow-hidden rounded-2xl">
                <img src={p.preview} alt="" className="w-full opacity-60 motion-safe:animate-pulse" />
                <span className="sr-only">Uploading {p.name}</span>
              </li>
            ))}
          {shown.map((a) => (
            <li key={a.id} title={a.name} className="group relative mb-2 break-inside-avoid overflow-hidden rounded-2xl bg-zinc-100">
              <img
                src={a.thumbnailUrl}
                alt={a.name}
                loading="lazy"
                width={a.width ?? undefined}
                height={a.height ?? undefined}
                className="h-auto w-full"
              />
              <span
                className={`absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-2 pt-6 pb-1.5 text-xs font-medium text-white transition-opacity ${
                  ANALYZING.has(a.analysis) ? '' : 'opacity-0 group-hover:opacity-100'
                }`}
              >
                {ANALYZING.has(a.analysis) ? <span className="motion-safe:animate-pulse">Glendy’s naming this…</span> : a.name}
              </span>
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
