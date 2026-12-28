// The Uploads panel on the editor's rail (docs/design/media-library.md): the brand's images, newest first, uploaded
// from here and found by meaning. While Glendy names and indexes a new upload its tile says so; a search finds it once
// that is done. A click on a photo puts it on a slide, a drag puts it where it is dropped, and Pick a moment takes a
// frame from the video instead. A click on a video or another file, which can't go on a slide, opens it (docs/design/carousel-editor.md, "Photo layers").
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { FileViewer } from '#/components/file-viewer'
import { AssetMenu, AssetTile, PendingTile, useUploads, viewerFile } from '#/components/uploads'
import { Button, FormError, INPUT } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { BrandAssetView } from '#/server/library/assets'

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
  const { t, locale } = useI18n()
  const { shown, next, searching, query, setQuery, pending, error, upload, patch, more } = useUploads({ brandId, kind: swapping ? 'photo' : undefined })
  const [dragging, setDragging] = useState(false)
  const [opened, setOpened] = useState<BrandAssetView | null>(null)
  const picker = useRef<HTMLInputElement>(null)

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

  const results = searching ? shown : null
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
        {t('editorPanels.uploadsUpload')}
      </Button>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('editorPanels.uploadsSearch')}
        aria-label={t('editorPanels.uploadsSearch')}
        className={`mt-3 text-sm ${INPUT}`}
      />
      <div className="mt-3">
        <FormError message={error} />
      </div>
      {onMoment && !searching && (
        <>
          <h3 className="mt-1 mb-2 text-sm font-semibold text-zinc-700">{t('editorPanels.uploadsFromVideo')}</h3>
          <button
            type="button"
            onClick={onMoment}
            className="flex w-full items-center gap-3 rounded-2xl border border-zinc-200 p-2 text-start transition-colors hover:border-brand-500 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500"
          >
            <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600">
              <svg viewBox="0 0 24 24" className="size-6 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
                <rect x="3" y="6" width="13" height="12" rx="3" />
                <path d="m16 10 5-3v10l-5-3" />
              </svg>
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-zinc-900">{t('editorPanels.uploadsPickMoment')}</span>
              <span className="block text-xs text-zinc-600">{t('editorPanels.uploadsFrame')}</span>
            </span>
          </button>
          <h3 className="mt-4 mb-2 text-sm font-semibold text-zinc-700">{t('uploads.pageYourUploads')}</h3>
        </>
      )}
      {shown === null ? (
        <p className="py-8 text-center text-sm text-zinc-500">{t('common.loading')}</p>
      ) : shown.length === 0 && pending.length === 0 ? (
        <p className="py-8 text-center text-sm text-zinc-600">{results ? t('editorPanels.nothingMatches', { query: query.trim() }) : t('editorPanels.uploadsDrop')}</p>
      ) : (
        <ul aria-label={t(results ? 'editorPanels.uploadsResults' : 'editorPanels.uploadsList')} className="mt-1 columns-2 gap-2">
          {!searching && pending.map((p) => <PendingTile key={p.key} item={p} />)}
          {shown.map((a) => (
            <AssetTile key={a.id} asset={a}>
              {(onPick || a.kind !== 'photo') && (
                <button
                  type="button"
                  aria-label={t(a.kind !== 'photo' ? 'media.open' : swapping ? 'editorPanels.uploadsUse' : 'editorPanels.uploadsAdd', { name: a.name })}
                  draggable={a.kind === 'photo'}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(ASSET_DRAG, JSON.stringify(a))
                    e.dataTransfer.effectAllowed = 'copy'
                  }}
                  onClick={() => (a.kind === 'photo' ? onPick?.(a) : setOpened(a))}
                  className="absolute inset-0 cursor-pointer rounded-2xl hover:bg-black/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500"
                />
              )}
              <AssetMenu asset={a} onRenamed={(name) => patch(a.id, (x) => ({ ...x, name }))} onDeleted={() => patch(a.id, () => null)} />
            </AssetTile>
          ))}
        </ul>
      )}
      {opened && <FileViewer files={[viewerFile(opened, locale)]} id={opened.id} onGo={() => {}} onClose={() => setOpened(null)} />}
      {!searching && next && (
        <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => void more()}>
          {t('editorPanels.uploadsMore')}
        </Button>
      )}
    </div>
  )
}
