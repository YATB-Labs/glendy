// The Uploads page (docs/design/media-library.md, "The Uploads page"): the editor's panel unfolded into a library, with a
// numbered tray that starts a carousel from the photos picked.
import { useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { Button, CARD, FormError, INPUT, Picker } from '#/components/ui'
import { AssetMenu, AssetTile, PendingTile, useUploads, type UploadSort, type UploadUsed } from '#/components/uploads'
import { UploadDetail } from '#/components/uploads-detail'
import { MAX_SLIDES } from '#/lib/carousel-doc'
import { siteConfig } from '#/lib/site'
import { startScratchCarousel } from '#/server/carousel/functions'
import type { BrandAssetView } from '#/server/library/assets'
import { deleteBrandAssetsFn } from '#/server/library/functions'

const USED_CHIPS: { value: UploadUsed; label: string }[] = [
  { value: 'any', label: 'All' },
  { value: 'used', label: 'In a carousel' },
  { value: 'unused', label: 'Not used yet' },
]
const SORTS: { value: UploadSort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
]
const GRID = 'columns-2 gap-3 sm:columns-3 lg:columns-4 xl:columns-5'
// The grid beside the open sidebar, a column narrower.
const GRID_BESIDE = 'columns-2 gap-3 sm:columns-3 xl:columns-4'
const SKELETON_HEIGHTS = ['h-40', 'h-56', 'h-48', 'h-64', 'h-44', 'h-52', 'h-40', 'h-60', 'h-48', 'h-56']

export function UploadsLibrary({ brands }: { brands: { id: string; name: string }[] }) {
  const [brandId, setBrandId] = useState(brands[0].id)
  const [sort, setSort] = useState<UploadSort>('newest')
  const [used, setUsed] = useState<UploadUsed>('any')
  const [selected, setSelected] = useState<BrandAssetView[]>([])
  const [open, setOpen] = useState<BrandAssetView | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [dragging, setDragging] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const uploads = useUploads({ brandId, sort, used })
  const { shown, pending, searching, query, error } = uploads

  const numberOf = (id: string) => selected.findIndex((a) => a.id === id) + 1
  const full = selected.length >= MAX_SLIDES
  const toggle = (asset: BrandAssetView) => setSelected((s) => (s.some((a) => a.id === asset.id) ? s.filter((a) => a.id !== asset.id) : s.length >= MAX_SLIDES ? s : [...s, asset]))
  const rename = (id: string, name: string) => {
    uploads.patch(id, (a) => ({ ...a, name }))
    setSelected((s) => s.map((a) => (a.id === id ? { ...a, name } : a)))
    setOpen((o) => (o?.id === id ? { ...o, name } : o))
  }
  const forget = (ids: string[]) => {
    for (const id of ids) uploads.patch(id, () => null)
    setSelected((s) => s.filter((a) => !ids.includes(a.id)))
    setOpen((o) => (o && ids.includes(o.id) ? null : o))
  }

  // Files dropped anywhere on the page go up, so there is no drop target to find.
  const onFiles = useEffectEvent((files: File[]) => void uploads.upload(files))
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes('Files'))
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth++
      setDragging(true)
    }
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault()
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      onFiles([...(e.dataTransfer?.files ?? [])])
    }
    addEventListener('dragenter', enter)
    addEventListener('dragover', over)
    addEventListener('dragleave', leave)
    addEventListener('drop', drop)
    return () => {
      removeEventListener('dragenter', enter)
      removeEventListener('dragover', over)
      removeEventListener('dragleave', leave)
      removeEventListener('drop', drop)
    }
  }, [])

  return (
    <main className={`mx-auto px-4 pt-10 ${open ? 'max-w-7xl' : 'max-w-6xl'} ${selected.length ? 'pb-48 sm:pb-36' : 'pb-20'}`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Uploads</h1>
        <input
          ref={picker}
          type="file"
          multiple
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            void uploads.upload([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
        <Button type="button" className="w-auto!" onClick={() => picker.current?.click()}>
          Upload files
        </Button>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => uploads.setQuery(e.target.value)}
          placeholder="Search your uploads"
          aria-label="Search your uploads"
          className={`${INPUT} w-full sm:w-72`}
        />
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {USED_CHIPS.map((chip) => (
            <Button key={chip.value} type="button" size="sm" variant={used === chip.value ? 'primary' : 'secondary'} aria-pressed={used === chip.value} className="w-auto!" onClick={() => setUsed(chip.value)}>
              {chip.label}
            </Button>
          ))}
        </div>
        <div className="flex gap-2 sm:ml-auto">
          {brands.length > 1 && (
            <Picker
              label="Brand"
              hideLabel
              compact
              value={brandId}
              options={brands.map((b) => ({ value: b.id, label: b.name }))}
              onChange={(id) => {
                setBrandId(id)
                setSelected([])
                setOpen(null)
              }}
            />
          )}
          <Picker label="Sort" hideLabel compact value={sort} options={SORTS} onChange={(v) => setSort(v as UploadSort)} disabled={searching} />
        </div>
      </div>

      {shown !== null && error && (
        <div className="mt-4">
          <FormError message={error} />
        </div>
      )}

      <div className="mt-6 lg:flex lg:items-start lg:gap-6">
        <div className="min-w-0 flex-1">
          {shown === null ? (
            error ? (
              <div className="mx-auto max-w-sm py-12 text-center">
                <GlendyMark size={64} mood="error" className="mx-auto" />
                <div className="mt-4">
                  <FormError message={error} />
                </div>
                <Button type="button" variant="secondary" className="mt-4 w-auto!" onClick={uploads.reload}>
                  Try again
                </Button>
              </div>
            ) : (
              <>
                <p role="status" className="sr-only">
                  Loading your uploads
                </p>
                <ul aria-hidden className={open ? GRID_BESIDE : GRID}>
                  {SKELETON_HEIGHTS.map((height, i) => (
                    <li key={i} className={`mb-3 break-inside-avoid rounded-2xl bg-zinc-100 motion-safe:animate-pulse ${height}`} />
                  ))}
                </ul>
              </>
            )
          ) : shown.length === 0 && pending.length === 0 ? (
            <div className="mx-auto max-w-sm py-12 text-center">
              <GlendyMark size={72} className="mx-auto" />
              <p className="mt-4 text-sm text-zinc-700">
                {searching
                  ? `Nothing matches “${query.trim()}”.`
                  : used === 'used'
                    ? 'No upload is in a carousel yet.'
                    : used === 'unused'
                      ? 'Every upload has found a carousel.'
                      : 'Nothing here yet. Drop photos anywhere on this page and they’ll wait here for your next carousel.'}
              </p>
            </div>
          ) : (
            <ul aria-label={searching ? 'Search results' : 'Your uploads'} className={open ? GRID_BESIDE : GRID}>
              {!searching && pending.map((p) => <PendingTile key={p.key} item={p} />)}
              {shown.map((a) => {
                const n = numberOf(a.id)
                return (
                  <AssetTile key={a.id} asset={a} frame={n ? 'ring-4 ring-brand-500' : open?.id === a.id ? 'ring-2 ring-zinc-900' : ''}>
                    <button
                      type="button"
                      aria-label={`Open ${a.name}`}
                      onClick={() => setOpen(a)}
                      className="absolute inset-0 cursor-pointer rounded-2xl hover:bg-black/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500"
                    />
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={n > 0}
                      aria-label={`Select ${a.name}`}
                      disabled={full && n === 0}
                      onClick={() => toggle(a)}
                      className={`absolute top-1.5 left-1.5 flex size-8 cursor-pointer items-center justify-center rounded-full text-sm font-semibold shadow-sm focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-40 ${n ? 'bg-brand-600 text-white' : 'bg-white/90 ring-1 ring-zinc-300 hover:bg-white'}`}
                    >
                      {n || ''}
                    </button>
                    <AssetMenu asset={a} shown onRenamed={(name) => rename(a.id, name)} onDeleted={() => forget([a.id])} />
                  </AssetTile>
                )
              })}
            </ul>
          )}
          {!searching && uploads.next && (
            <div className="mt-2 flex justify-center">
              <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => void uploads.more()}>
                Show more
              </Button>
            </div>
          )}
        </div>
        {open && (
          <UploadDetail
            key={open.id}
            asset={open}
            selectedAs={numberOf(open.id)}
            full={full}
            onToggle={() => toggle(open)}
            onRenamed={(name) => rename(open.id, name)}
            onDeleted={() => forget([open.id])}
            onClose={() => setOpen(null)}
          />
        )}
      </div>

      {selected.length > 0 && <Tray brandId={brandId} selected={selected} full={full} onRemove={toggle} onClear={() => setSelected([])} onDelete={() => setConfirmingDelete(true)} />}
      {confirmingDelete && (
        <ConfirmDelete
          brandId={brandId}
          selected={selected}
          onDeleted={(ids) => {
            forget(ids)
            setConfirmingDelete(false)
          }}
          onClose={() => setConfirmingDelete(false)}
        />
      )}
      {dragging && (
        <div aria-hidden className="pointer-events-none fixed inset-2 z-30 flex items-center justify-center rounded-3xl bg-brand-50/80 outline-2 outline-brand-500 outline-dashed">
          <p className="rounded-full bg-white px-5 py-2 text-sm font-medium text-brand-700 shadow-sm">Drop to upload</p>
        </div>
      )}
    </main>
  )
}

/** The photos picked, in the order they'll be slides, with what to do with them. */
function Tray({ brandId, selected, full, onRemove, onClear, onDelete }: { brandId: string; selected: BrandAssetView[]; full: boolean; onRemove: (asset: BrandAssetView) => void; onClear: () => void; onDelete: () => void }) {
  const navigate = useNavigate()
  const create = useServerFn(startScratchCarousel)
  const [making, setMaking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The same picks retry as one request, so a double submit makes one carousel.
  const request = useRef({ key: '', id: '' })

  async function make() {
    setMaking(true)
    setError(null)
    const uploadIds = selected.map((a) => a.id)
    const key = uploadIds.join()
    if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() }
    const result = await create({ data: { brandId, uploadIds, requestId: request.current.id } }).catch(() => null)
    if (result?.ok) return navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId: result.conversionId, carouselId: result.carousel.id } })
    setMaking(false)
    setError(result?.error === 'upload_not_found' ? 'One of these uploads is gone. Take it out of the tray and try again.' : `${siteConfig.name} couldn’t start your carousel. Try again.`)
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-20 p-3 md:left-60">
      <section aria-label="Selected uploads" className={`relative mx-auto flex max-w-4xl flex-col gap-3 p-3 sm:flex-row sm:items-center ${CARD}`}>
        <ol className="flex min-w-0 flex-1 gap-2 overflow-x-auto py-1 pr-12 pl-1 sm:pr-0">
          {selected.map((a, i) => (
            <li key={a.id} className="shrink-0">
              <button
                type="button"
                aria-label={`Take ${a.name}, number ${i + 1}, out of the tray`}
                onClick={() => onRemove(a)}
                className="relative block size-12 cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
              >
                <img src={a.thumbnailUrl} alt="" className="size-12 rounded-xl object-cover outline-1 -outline-offset-1 outline-black/10" />
                <span aria-hidden className="absolute -top-1.5 -left-1.5 flex size-5 items-center justify-center rounded-full bg-brand-600 text-[11px] font-semibold text-white">
                  {i + 1}
                </span>
              </button>
            </li>
          ))}
        </ol>
        {full && <p className="text-xs text-zinc-600 sm:order-first">That’s a full carousel.</p>}
        <div className="flex items-center gap-2">
          <Button type="button" onClick={() => void make()} disabled={making} className="flex-1 sm:w-auto sm:flex-none">
            {making ? 'Opening board…' : `Make a carousel with ${selected.length}`}
          </Button>
          <Button type="button" variant="secondary" onClick={onDelete} disabled={making} className="w-auto!">
            Delete…
          </Button>
          <button type="button" aria-label="Clear selection" onClick={onClear} className="absolute top-2 right-2 size-11 flex-none cursor-pointer rounded-full text-xl text-zinc-500 transition-colors hover:bg-zinc-100 sm:static sm:size-9">
            ×
          </button>
        </div>
        {error && <FormError message={error} />}
      </section>
    </div>
  )
}

function ConfirmDelete({ brandId, selected, onDeleted, onClose }: { brandId: string; selected: BrandAssetView[]; onDeleted: (ids: string[]) => void; onClose: () => void }) {
  const titleId = useId()
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const count = `${selected.length} ${selected.length === 1 ? 'upload' : 'uploads'}`

  async function remove() {
    setDeleting(true)
    setError(null)
    const result = await deleteBrandAssetsFn({ data: { brandId, assetIds: selected.map((a) => a.id) } }).catch(() => null)
    if (result?.ok) return onDeleted([...result.deleted, ...result.missing])
    setDeleting(false)
    setError('It didn’t delete. Check your connection and try again.')
  }

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 id={titleId} className="pr-8 text-lg font-semibold tracking-tight">
        Delete {count}?
      </h2>
      <p className="mt-2 text-sm text-zinc-700">They’re gone for good, from your uploads and from search. Carousels that already use them keep their copies.</p>
      <div className="mt-4">
        <FormError message={error} />
      </div>
      <Button type="button" variant="danger" className="mt-4" onClick={() => void remove()} disabled={deleting}>
        {deleting ? 'Deleting…' : `Delete ${count}`}
      </Button>
    </Dialog>
  )
}
