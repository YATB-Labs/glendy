// One upload in the sidebar beside the Uploads grid: its picture and facts, which carousels use it, and what to do with
// it. It docks on the right on wide screens and rises from the bottom on phones; the grid stays usable beside it. The
// page keys it by upload, so opening another starts fresh.
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useState } from 'react'
import { ago } from '#/components/carousel'
import { FileViewer, type ViewerFile } from '#/components/file-viewer'
import { Button, buttonClass, FormError } from '#/components/ui'
import { ANALYZING, UploadThumb, useAssetActions, VideoBadge, viewerFile } from '#/components/uploads'
import { useI18n } from '#/i18n/react'
import { clock, fileSize } from '#/lib/format'
import type { BrandAssetDetail, BrandAssetView } from '#/server/library/assets'
import { getBrandAssetFn } from '#/server/library/functions'

/** How much of the video one storyboard image shows: 16 frames, a second apart. */
const SHEET_MS = 16_000

export function UploadDetail({
  asset,
  selectedAs,
  onToggle,
  onRenamed,
  onDeleted,
  onClose,
}: {
  asset: BrandAssetView
  /** Its place in the tray, or 0 when it isn't there. */
  selectedAs: number
  onToggle: () => void
  onRenamed: (name: string) => void
  onDeleted: () => void
  onClose: () => void
}) {
  const i18n = useI18n()
  const { t, locale } = i18n
  const titleId = useId()
  // Undefined while loading, null when it couldn't load.
  const [detail, setDetail] = useState<BrandAssetDetail | null | undefined>(undefined)
  const [enlarged, setEnlarged] = useState(false)
  /** The storyboard image that is open. */
  const [sheet, setSheet] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const actions = useAssetActions(asset, { onRenamed, onDeleted })

  useEffect(() => {
    let live = true
    void getBrandAssetFn({ data: { brandId: asset.brandId, assetId: asset.id } })
      .then((r) => live && setDetail(r.ok ? r.asset : null))
      .catch(() => live && setDetail(null))
    return () => {
      live = false
    }
    // Read again once the analysis ends, for a video's transcript and storyboard.
  }, [asset.brandId, asset.id, asset.analysis])

  // Escape closes the sidebar, unless it is undoing an edit to the name or a modal on top takes it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]') && onClose()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [onClose])

  async function remove() {
    setDeleting(true)
    if (!(await actions.remove())) setDeleting(false)
  }

  const description = detail?.description ?? asset.description
  const tags = detail?.tags ?? asset.tags
  const isPhoto = asset.kind === 'photo'
  const processing = asset.kind === 'video' && ANALYZING.has(asset.analysis)
  const sheets: ViewerFile[] = (detail?.storyboard ?? []).map((src, i) => {
    const name = t('uploads.detailStoryboardImage', { time: clock(i * SHEET_MS) })
    return { id: src, name, kind: 'image', sizeBytes: 0, src, download: src, saveAs: `${asset.name} ${i + 1}.jpg` }
  })
  return (
    <aside
      aria-labelledby={titleId}
      className="fixed inset-x-0 bottom-0 z-30 max-h-[85dvh] overflow-y-auto rounded-t-3xl bg-white p-5 shadow-xl ring-1 ring-black/5 lg:sticky lg:top-6 lg:z-auto lg:max-h-[calc(100dvh-3rem)] lg:w-80 lg:flex-none lg:self-start lg:rounded-3xl lg:shadow-none xl:w-96"
    >
      <h2 id={titleId} className="sr-only">
        {asset.name}
      </h2>
      <div className="flex items-start gap-2">
        <input
          key={asset.name}
          defaultValue={asset.name}
          aria-label={t('uploads.menuName')}
          maxLength={120}
          onBlur={(e) => void actions.rename(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key !== 'Escape') return
            // The first Escape undoes the edit; the next closes the sidebar.
            e.preventDefault()
            e.currentTarget.value = asset.name
            e.currentTarget.blur()
          }}
          className="-ms-2 min-w-0 flex-1 truncate rounded-lg px-2 py-1 text-lg font-semibold tracking-tight hover:bg-zinc-50 focus:bg-white focus:outline-2 focus:outline-brand-500"
        />
        <button type="button" aria-label={t('common.close')} onClick={onClose} className="size-11 flex-none cursor-pointer rounded-full text-xl text-zinc-500 transition-colors hover:bg-zinc-100 sm:size-9">
          ×
        </button>
      </div>
      <button type="button" aria-label={t('media.open', { name: asset.name })} onClick={() => setEnlarged(true)} className="relative mt-3 block w-full cursor-zoom-in overflow-hidden rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
        {isPhoto || asset.thumbnailUrl ? (
          <img src={(!isPhoto && asset.thumbnailUrl) || asset.url} alt="" className="max-h-[40dvh] w-full rounded-2xl bg-zinc-100 object-contain" />
        ) : (
          <span className="block aspect-[4/3]">
            <UploadThumb asset={asset} />
          </span>
        )}
        <VideoBadge asset={asset} />
      </button>
      {enlarged && (
        <FileViewer
          files={[viewerFile(asset, locale)]}
          id={asset.id}
          onGo={() => {}}
          onClose={() => setEnlarged(false)}
        />
      )}
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-zinc-600">{t('uploads.detailSize')}</dt>
        <dd>{fileSize(asset.sizeBytes, locale)}</dd>
        {asset.width && asset.height && (
          <>
            <dt className="text-zinc-600">{t('uploads.detailDimensions')}</dt>
            <dd>
              {asset.width} × {asset.height}
            </dd>
          </>
        )}
        {asset.durationMs !== null && (
          <>
            <dt className="text-zinc-600">{t('uploads.detailLength')}</dt>
            <dd>{clock(asset.durationMs)}</dd>
          </>
        )}
        <dt className="text-zinc-600">{t('uploads.detailType')}</dt>
        <dd>{((!isPhoto && /\.(\w{1,6})$/.exec(asset.fileName)?.[1]) || asset.contentType.replace(/^.*\//, '')).toUpperCase()}</dd>
        <dt className="text-zinc-600">{t('uploads.detailUploaded')}</dt>
        <dd>{ago(i18n, new Date(asset.createdAt))}</dd>
      </dl>
      {description && <p dir="auto" className="mt-4 text-sm text-zinc-700">{description}</p>}
      {tags && tags.length > 0 && (
        <ul aria-label={t('uploads.detailTags')} className="mt-3 flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li key={tag} className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs text-zinc-700">
              {tag}
            </li>
          ))}
        </ul>
      )}
      {processing && <p className="mt-5 text-sm text-zinc-600">{t('uploads.detailProcessing')}</p>}
      {detail?.transcript && (
        <>
          <h3 className="mt-5 text-sm font-semibold text-zinc-700">{t('uploads.detailTranscript')}</h3>
          {detail.transcript.length === 0 ? (
            <p className="mt-1 text-sm text-zinc-600">{t('uploads.detailNoSpeech')}</p>
          ) : (
            <ol tabIndex={0} aria-label={t('uploads.detailTranscript')} className="mt-1 max-h-56 space-y-1 overflow-y-auto rounded-lg text-sm text-zinc-700 focus-visible:outline-2 focus-visible:outline-brand-500">
              {detail.transcript.map((line) => (
                <li key={line.startMs} className="flex gap-3">
                  <span className="w-9 flex-none text-end text-zinc-500 tabular-nums">{clock(line.startMs)}</span>
                  <p dir="auto" className="min-w-0 flex-1">
                    {line.text}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      {sheets.length > 0 && (
        <>
          <h3 className="mt-5 text-sm font-semibold text-zinc-700">{t('uploads.detailStoryboard')}</h3>
          <ul className="mt-2 grid max-h-72 grid-cols-3 gap-2 overflow-y-auto">
            {sheets.map((s) => (
              <li key={s.id}>
                <button type="button" aria-label={s.name} onClick={() => setSheet(s.id)} className="block w-full cursor-zoom-in overflow-hidden rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
                  <img src={s.src} alt="" loading="lazy" className="w-full bg-zinc-100" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {sheet && <FileViewer files={sheets} id={sheet} onGo={setSheet} onClose={() => setSheet(null)} />}
      {isPhoto && <UsedIn detail={detail} />}
      <div className="mt-6 flex flex-col gap-2">
        <Button type="button" onClick={onToggle} variant={selectedAs ? 'secondary' : 'primary'}>
          {selectedAs ? t('uploads.detailTrayRemove', { number: selectedAs }) : t('uploads.detailTrayAdd')}
        </Button>
        <a href={`${asset.url}?download=1`} download={asset.fileName} className={buttonClass('secondary')}>
          {t('uploads.menuDownload')}
        </a>
        {confirming ? (
          <div role="alertdialog" aria-label={t('uploads.menuDeleteLabel', { name: asset.name })} className="rounded-2xl bg-red-50 p-3">
            <p className="text-sm text-red-800">{t(isPhoto ? 'uploads.deleteUsedWarning' : 'uploads.deleteWarning')}</p>
            <div className="mt-3 flex gap-2">
              <Button type="button" variant="danger" size="sm" onClick={() => void remove()} disabled={deleting}>
                {deleting ? t('uploads.deleting') : t('uploads.detailDeleteForGood')}
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => setConfirming(false)} disabled={deleting}>
                {t('uploads.keep')}
              </Button>
            </div>
          </div>
        ) : (
          <Button type="button" variant="dangerSoft" onClick={() => setConfirming(true)}>
            {t('uploads.menuDelete')}
          </Button>
        )}
        <FormError message={actions.error} />
      </div>
    </aside>
  )
}

/** The carousels with the photo on a slide. */
function UsedIn({ detail }: { detail: BrandAssetDetail | null | undefined }) {
  const { t } = useI18n()
  return (
    <>
      <h3 className="mt-5 text-sm font-semibold text-zinc-700">{t('uploads.detailUsedIn')}</h3>
      {!detail ? (
        <p className="mt-1 text-sm text-zinc-500">{t(detail === null ? 'uploads.detailCheckFailed' : 'uploads.detailChecking')}</p>
      ) : detail.carousels.length === 0 ? (
        <p className="mt-1 text-sm text-zinc-600">{t('uploads.detailUnused')}</p>
      ) : (
        <ul className="mt-1 space-y-0.5">
          {detail.carousels.map((c) => (
            <li key={c.id}>
              <Link
                to="/carousels/$conversionId/$carouselId"
                params={{ conversionId: c.conversionId, carouselId: c.id }}
                className="block truncate rounded-lg py-1 text-sm text-brand-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
              >
                {c.title || t('uploads.detailUntitled')}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
