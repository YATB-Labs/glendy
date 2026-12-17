// One upload, large, on the Uploads page: its picture and facts, which carousels use it, and what to do with it.
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useState } from 'react'
import { ago } from '#/components/carousel'
import { Dialog } from '#/components/sheet'
import { Button, buttonClass, FormError } from '#/components/ui'
import { useAssetActions } from '#/components/uploads'
import type { BrandAssetDetail, BrandAssetView } from '#/server/library/assets'
import { getBrandAssetFn } from '#/server/library/functions'

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

export function UploadDetail({
  asset,
  selectedAs,
  full,
  onToggle,
  onRenamed,
  onDeleted,
  onClose,
}: {
  asset: BrandAssetView
  /** Its place in the tray, or 0 when it isn't there. */
  selectedAs: number
  /** The tray can take no more. */
  full: boolean
  onToggle: () => void
  onRenamed: (name: string) => void
  onDeleted: () => void
  onClose: () => void
}) {
  const titleId = useId()
  const [loaded, setLoaded] = useState<{ id: string; asset: BrandAssetDetail | null } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const actions = useAssetActions(asset, { onRenamed, onDeleted })
  const detail = loaded?.id === asset.id ? loaded.asset : null

  useEffect(() => {
    let live = true
    void getBrandAssetFn({ data: { brandId: asset.brandId, assetId: asset.id } })
      .then((r) => live && setLoaded({ id: asset.id, asset: r.ok ? r.asset : null }))
      .catch(() => live && setLoaded({ id: asset.id, asset: null }))
    return () => {
      live = false
    }
  }, [asset.brandId, asset.id])

  async function remove() {
    setDeleting(true)
    if (!(await actions.remove())) setDeleting(false)
  }

  const description = detail?.description ?? asset.description
  const tags = detail?.tags ?? asset.tags
  return (
    <Dialog labelledBy={titleId} onClose={onClose} wide>
      <h2 id={titleId} className="sr-only">
        {asset.name}
      </h2>
      <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_17rem]">
        <img src={asset.url} alt="" className="mt-8 max-h-[70dvh] w-full rounded-2xl bg-zinc-100 object-contain sm:mt-0" />
        <div className="min-w-0 sm:pt-8">
          <input
            key={asset.name}
            defaultValue={asset.name}
            aria-label="Name"
            maxLength={120}
            onBlur={(e) => void actions.rename(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key !== 'Escape') return
              // The first Escape undoes the edit; the next closes the dialog.
              e.preventDefault()
              e.currentTarget.value = asset.name
              e.currentTarget.blur()
            }}
            className="-mx-2 w-[calc(100%+1rem)] truncate rounded-lg px-2 py-1 text-lg font-semibold tracking-tight hover:bg-zinc-50 focus:bg-white focus:outline-2 focus:outline-brand-500"
          />
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-zinc-600">Size</dt>
            <dd>{size(asset.sizeBytes)}</dd>
            {asset.width && asset.height && (
              <>
                <dt className="text-zinc-600">Dimensions</dt>
                <dd>
                  {asset.width} × {asset.height}
                </dd>
              </>
            )}
            <dt className="text-zinc-600">Type</dt>
            <dd>{asset.contentType.replace('image/', '').toUpperCase()}</dd>
            <dt className="text-zinc-600">Uploaded</dt>
            <dd>{ago(new Date(asset.createdAt))}</dd>
          </dl>
          {description && <p className="mt-4 text-sm text-zinc-700">{description}</p>}
          {tags && tags.length > 0 && (
            <ul aria-label="Tags" className="mt-3 flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <li key={tag} className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs text-zinc-700">
                  {tag}
                </li>
              ))}
            </ul>
          )}
          <h3 className="mt-5 text-sm font-semibold text-zinc-700">Used in</h3>
          {detail === null ? (
            <p className="mt-1 text-sm text-zinc-500">{loaded?.id === asset.id ? 'We couldn’t check. Close this and open it again.' : 'Checking…'}</p>
          ) : detail.carousels.length === 0 ? (
            <p className="mt-1 text-sm text-zinc-600">No carousel yet.</p>
          ) : (
            <ul className="mt-1 space-y-0.5">
              {detail.carousels.map((c) => (
                <li key={c.id}>
                  <Link
                    to="/carousels/$conversionId/$carouselId"
                    params={{ conversionId: c.conversionId, carouselId: c.id }}
                    className="block truncate rounded-lg py-1 text-sm text-brand-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
                  >
                    {c.title || 'Untitled carousel'}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-6 flex flex-col gap-2">
            <Button type="button" onClick={onToggle} disabled={full && selectedAs === 0} variant={selectedAs ? 'secondary' : 'primary'}>
              {selectedAs ? `Remove from tray (${selectedAs})` : 'Add to tray'}
            </Button>
            <a href={asset.url} download={asset.fileName} className={buttonClass('secondary')}>
              Download
            </a>
            {confirming ? (
              <div role="alertdialog" aria-label={`Delete ${asset.name}`} className="rounded-2xl bg-red-50 p-3">
                <p className="text-sm text-red-800">It’s gone for good, from your uploads and from search. Carousels that already use it keep their copy.</p>
                <div className="mt-3 flex gap-2">
                  <Button type="button" variant="danger" size="sm" onClick={() => void remove()} disabled={deleting}>
                    {deleting ? 'Deleting…' : 'Delete for good'}
                  </Button>
                  <Button type="button" variant="secondary" size="sm" onClick={() => setConfirming(false)} disabled={deleting}>
                    Keep it
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="button" variant="dangerSoft" onClick={() => setConfirming(true)}>
                Delete…
              </Button>
            )}
            <FormError message={actions.error} />
          </div>
        </div>
      </div>
    </Dialog>
  )
}
