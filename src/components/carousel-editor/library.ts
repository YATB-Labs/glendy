// The brand's media library as the editor holds it: the pictures a creator keeps for slides, loaded a page at a time,
// with uploads shown at once, and removal that Undo takes back. Reads and removal go through the library operations
// (src/server/library); a file's bytes go to the upload route.
import { useEffect, useRef, useState } from 'react'
import { plural } from '#/lib/format'
import type { BrandAssetView } from '#/server/library/assets'
import { listBrandAssetsFn, removeBrandAssetFn, restoreBrandAssetFn } from '#/server/library/functions'

export type { BrandAssetView }
/** A picture on its way up: shown as a tile from the file itself. */
export type Upload = { id: string; name: string; previewUrl: string }

const PAGE = 48
const TOAST_MS = 8000

/** Newest first, as the server lists them. */
const newest = (a: BrandAssetView, b: BrandAssetView) => +new Date(b.createdAt) - +new Date(a.createdAt) || (a.id < b.id ? 1 : -1)
const merge = (list: BrandAssetView[], more: BrandAssetView[]) => {
  const ids = new Set(more.map((a) => a.id))
  return [...more, ...list.filter((a) => !ids.has(a.id))].sort(newest)
}

/** The picture's own size, read in the browser so the library knows it. Null for a type the browser can't draw. */
const naturalSize = (url: string) =>
  new Promise<{ width: number; height: number } | null>((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img.naturalWidth ? { width: img.naturalWidth, height: img.naturalHeight } : null)
    img.onerror = () => resolve(null)
    img.src = url
  })

const problemOf = (name: string, code: string | undefined) => (code === 'unsupported_type' ? `${name} isn't a picture.` : `${name} didn't upload. Try again.`)

export function useBrandLibrary(brandId: string) {
  const [assets, setAssets] = useState<BrandAssetView[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [uploads, setUploads] = useState<Upload[]>([])
  // Removed here, so a slide still showing one can say so even before a page of the list proves it.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  const [toast, setToast] = useState<BrandAssetView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const loading = useRef(false)

  useEffect(() => {
    let current = true
    listBrandAssetsFn({ data: { brandId, limit: PAGE } }).then(
      (result) => {
        if (!current) return
        if (result.ok) {
          setAssets((list) => merge(list, result.assets))
          setNext(result.next)
        }
        setLoaded(true)
      },
      () => current && setLoaded(true),
    )
    return () => {
      current = false
    }
  }, [brandId])

  useEffect(() => {
    if (!error) return
    const timer = setTimeout(() => setError(null), 6000)
    return () => clearTimeout(timer)
  }, [error])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  async function more() {
    if (!next || loading.current) return
    loading.current = true
    setLoadingMore(true)
    try {
      const result = await listBrandAssetsFn({ data: { brandId, cursor: next, limit: PAGE } })
      if (result.ok) {
        setAssets((list) => merge(list, result.assets))
        setNext(result.next)
      }
    } catch {
      setError("Couldn't load more photos. Try again.")
    }
    loading.current = false
    setLoadingMore(false)
  }

  /** Uploads each file, resolving to its asset in the same order, or null for one that didn't make it. */
  async function upload(files: File[]): Promise<(BrandAssetView | null)[]> {
    if (files.length === 0) return []
    const batch = files.map((file) => ({ file, tile: { id: `up_${crypto.randomUUID()}`, name: file.name, previewUrl: URL.createObjectURL(file) } }))
    setUploads((list) => [...batch.map((b) => b.tile), ...list])
    setStatus(`Uploading ${plural(files.length, 'photo')}…`)
    setError(null)
    const results = await Promise.all(
      batch.map(async ({ file, tile }) => {
        try {
          const size = await naturalSize(tile.previewUrl)
          const form = new FormData()
          form.set('file', file)
          if (size) {
            form.set('width', String(size.width))
            form.set('height', String(size.height))
          }
          const res = await fetch(`/api/brands/${brandId}/assets`, { method: 'POST', body: form })
          const body = (await res.json().catch(() => null)) as { asset?: BrandAssetView; error?: string } | null
          if (res.ok && body?.asset) return { ...body.asset, createdAt: new Date(body.asset.createdAt) }
          setError(problemOf(file.name, body?.error))
        } catch {
          setError(problemOf(file.name, undefined))
        }
        return null
      }),
    )
    const added = results.filter((a) => a !== null)
    setAssets((list) => merge(list, added))
    setUploads((list) => list.filter((u) => !batch.some((b) => b.tile.id === u.id)))
    for (const { tile } of batch) URL.revokeObjectURL(tile.previewUrl)
    setStatus(added.length ? `Added ${plural(added.length, 'photo')} to your library.` : '')
    return results
  }

  async function remove(asset: BrandAssetView) {
    setAssets((list) => list.filter((a) => a.id !== asset.id))
    setRemoved((ids) => new Set(ids).add(asset.id))
    setToast(asset)
    setStatus('Removed from your library.')
    const result = await removeBrandAssetFn({ data: { brandId, assetId: asset.id } }).catch(() => null)
    if (!result?.ok) {
      setAssets((list) => merge(list, [asset]))
      setRemoved((ids) => new Set([...ids].filter((id) => id !== asset.id)))
      setToast(null)
      setError("Couldn't remove that photo. Try again.")
    }
  }

  async function restore(asset: BrandAssetView) {
    setToast(null)
    setAssets((list) => merge(list, [asset]))
    setRemoved((ids) => new Set([...ids].filter((id) => id !== asset.id)))
    const result = await restoreBrandAssetFn({ data: { brandId, assetId: asset.id } }).catch(() => null)
    if (!result?.ok) {
      setAssets((list) => list.filter((a) => a.id !== asset.id))
      setRemoved((ids) => new Set(ids).add(asset.id))
      setError("Couldn't bring that photo back. Try again.")
    }
  }

  return {
    assets,
    uploads,
    loaded,
    loadingMore,
    hasMore: next !== null,
    more,
    upload,
    remove,
    restore,
    toast,
    dismissToast: () => setToast(null),
    error,
    dismissError: () => setError(null),
    status,
    /** True when a slide's library picture has left the library: removed here, or missing from a list that is all loaded. */
    isRemoved: (assetId: string) => removed.has(assetId) || (loaded && next === null && !assets.some((a) => a.id === assetId)),
  }
}

export type BrandLibrary = ReturnType<typeof useBrandLibrary>
