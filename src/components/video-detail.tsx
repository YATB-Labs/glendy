// One video project: its finalized drafts in a player with a version switcher, and the files it is made from.
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useId, useRef, useState, type RefObject } from 'react'
import { Dialog } from '#/components/sheet'
import { Button, buttonClass, CARD, FormError, TEXTAREA } from '#/components/ui'
import { uploadAssets, uploadDraft, useVideoUploads } from '#/components/video-upload'
import { CommentForm, VideoComments } from '#/components/video-comments'
import { DeleteDialog, VersionBadge, VideoDialog } from '#/components/videos'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { ago, clock, fileSize } from '#/lib/format'
import { videoFilePath, videoPosterPath, type VideoAssetKind } from '#/lib/videos'
import { deleteAssetFn } from '#/server/videos/functions'
import type { VideoCommentThread } from '#/server/videos/comments'
import type { VideoAssetView, VideoDraftView } from '#/server/videos/videos'

type Video = { id: string; title: string; description: string | null }
/** Set on a file that plays from the reader's own computer and isn't uploaded yet (getVideoReview). */
type OnDisk = { onDisk?: boolean }
type Draft = VideoDraftView & OnDisk
type Version = Draft & { versionNumber: number }
type Asset = VideoAssetView & OnDisk

/** Reloads what the Videos pages show, whichever is open when an upload ends, and leaves the rest of the app alone. */
function useRefresh() {
  const router = useRouter()
  return () => router.invalidate({ filter: (match) => /^\/(_app|review)\/videos/.test(match.routeId) })
}

/** `review` leaves only what a review key may do: watch, download and comment. */
export function VideoDetail({ video, assets, drafts, comments, version, now, review = false }: { video: Video; assets: Asset[]; drafts: Draft[]; comments: VideoCommentThread[]; version?: number; now: number; review?: boolean }) {
  const { t } = useI18n()
  const refresh = useRefresh()
  const [editing, setEditing] = useState(false)
  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-20">
      {!review && (
        <Link to="/videos" className="inline-flex h-11 items-center gap-1.5 rounded-full text-sm font-medium text-zinc-600 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 sm:h-9">
          <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] rtl:-scale-x-100">
            <path d="M10 3 5 8l5 5" />
          </svg>
          {t('videos.back')}
        </Link>
      )}
      <div className="mt-2 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 dir="auto" className="text-2xl font-semibold tracking-tight break-words">
            {video.title}
          </h1>
          {video.description && (
            <p dir="auto" className="mt-1 max-w-2xl text-sm break-words whitespace-pre-wrap text-zinc-600">
              {video.description}
            </p>
          )}
        </div>
        {!review && (
          <button type="button" onClick={() => setEditing(true)} aria-label={t('videos.editVideo')} className={`flex-none ${buttonClass('secondary', 'sm')}`}>
            {t('common.edit')}
          </button>
        )}
      </div>
      <Drafts video={video} drafts={drafts} comments={comments} version={version} now={now} review={review} />
      {!(review && assets.length === 0) && <Assets videoId={video.id} assets={assets} review={review} />}
      {editing && (
        <VideoDialog
          video={video}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            await refresh()
            setEditing(false)
          }}
        />
      )}
    </main>
  )
}

function Drafts({ video, drafts, comments, version, now, review }: { video: Video; drafts: Draft[]; comments: VideoCommentThread[]; version?: number; now: number; review: boolean }) {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const refresh = useRefresh()
  const heading = useId()
  const player = useRef<HTMLVideoElement>(null)
  const [adding, setAdding] = useState(false)
  const { draft: upload } = useVideoUploads(video.id)
  // One still uploading, or left unfinished, has no version to show.
  const versions = drafts.filter((d): d is Version => d.versionNumber !== null)
  const shown = versions.find((d) => d.versionNumber === version) ?? versions[0]
  function show(ms: number) {
    if (!player.current) return
    player.current.pause()
    player.current.currentTime = ms / 1000
    player.current.scrollIntoView({ block: 'nearest' })
  }
  const add = !review && (
    <button type="button" disabled={upload !== null && !upload.failed} onClick={() => setAdding(true)} className={buttonClass('primary', 'sm')}>
      {t('videos.uploadDraft')}
    </button>
  )

  return (
    <section aria-labelledby={heading} className="mt-8">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3">
        <h2 id={heading} className="text-lg font-semibold tracking-tight">
          {t('videos.drafts')}
        </h2>
        {shown && add}
      </div>
      {upload && (
        <div role="group" aria-label={upload.file.name} className={`mt-3 p-4 ${CARD}`}>
          {upload.failed ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <FormError message={t('videos.uploadFailed', { name: upload.file.name })} />
              <button type="button" onClick={() => void uploadDraft(video.id, upload.file, upload.note, refresh)} className={buttonClass('secondary', 'sm')}>
                {t('common.retry')}
              </button>
            </div>
          ) : (
            <>
              <p className="mb-2 flex justify-between gap-4 text-sm">
                <bdi className="truncate font-medium text-zinc-900">{upload.file.name}</bdi>
                <span className="flex-none text-zinc-500">{percent(locale, upload.progress)}</span>
              </p>
              <Progress name={upload.file.name} value={upload.progress} />
            </>
          )}
        </div>
      )}
      {shown ? (
        <div className="mt-3 grid gap-x-6 gap-y-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="space-y-4">
            <Player key={shown.id} title={video.title} draft={shown} player={player} />
            <CommentForm key={`comment ${shown.id} ${shown.status}`} draft={shown} player={player} onSaved={refresh} />
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">{t('videos.whatChanged')}</h3>
                {shown.changeNote ? (
                  <p dir="auto" className="mt-1 max-w-2xl text-sm break-words whitespace-pre-wrap text-zinc-700">
                    {shown.changeNote}
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-zinc-500">{t('videos.noChangeNote')}</p>
                )}
              </div>
              {shown.status === 'ready' && (
                <a href={`${videoFilePath({ type: 'draft', fileId: shown.id })}?download=1`} download aria-label={t('videos.downloadLabel', { name: shown.fileName })} className={`flex-none ${buttonClass('secondary', 'sm')}`}>
                  {t('videos.download')}
                </a>
              )}
            </div>
          </div>
          <div className="min-w-0 space-y-6">
            <ol aria-label={t('videos.versions')} className="flex max-h-60 flex-col gap-1 overflow-y-auto">
              {versions.map((d) => (
                <li key={d.id}>
                  <Link
                    to="."
                    search={{ v: d === versions[0] ? undefined : d.versionNumber }}
                    replace
                    resetScroll={false}
                    aria-current={d === shown ? 'true' : undefined}
                    activeOptions={{ exact: true, explicitUndefined: true }}
                    className={`flex min-h-14 items-start gap-3 rounded-2xl p-3 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 ${d === shown ? 'bg-zinc-100' : 'hover:bg-zinc-50'}`}
                  >
                    <VersionBadge number={d.versionNumber} />
                    <span className="min-w-0 text-sm">
                      {(d.title ?? d.changeNote) && (
                        <span dir="auto" className="line-clamp-2 break-words text-zinc-900">
                          {d.title ?? d.changeNote}
                        </span>
                      )}
                      <span className="flex flex-wrap gap-x-2 leading-6 text-zinc-500">
                        {d === versions[0] && <span className="font-medium text-brand-700">{t('videos.latest')}</span>}
                        {ago(d.createdAt, locale, now)}
                        {d.status === 'uploading' && <span>{t('videos.notUploaded')}</span>}
                        {d.onDisk && <span>{t('videos.onDisk')}</span>}
                        {d.openComments > 0 && <span>{t('videos.openComments', { count: d.openComments })}</span>}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
            <VideoComments key={shown.id} threads={comments.filter((c) => c.draftId === shown.id)} onShow={shown.status === 'ready' ? show : undefined} now={now} onChange={refresh} />
          </div>
        </div>
      ) : (
        <div className="mt-3 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-12 text-center">
          <p className="mx-auto max-w-sm text-sm text-zinc-600">{t(review ? 'videos.noDrafts' : 'videos.draftsEmpty')}</p>
          {add && <div className="mt-5">{add}</div>}
        </div>
      )}
      {adding && (
        <DraftDialog
          onClose={() => setAdding(false)}
          onSubmit={(file, note) => {
            setAdding(false)
            // To the latest version, where the new one shows when it's done. Only from an older one: going to the page
            // it's on reloads its data, which offline replaces the page with an error screen.
            if (version !== undefined) void navigate({ to: '/videos/$videoId', params: { videoId: video.id }, search: {}, replace: true, resetScroll: false })
            void uploadDraft(video.id, file, note, refresh)
          }}
        />
      )}
    </section>
  )
}

function Player({ title, draft, player }: { title: string; draft: Version; player: RefObject<HTMLVideoElement | null> }) {
  const { t } = useI18n()
  const [broken, setBroken] = useState(false)
  const uploaded = draft.status === 'ready'
  if (broken || !uploaded) return <p className="flex aspect-video items-center justify-center rounded-3xl bg-zinc-100 px-6 text-center text-sm text-zinc-600">{t(uploaded ? 'videos.cantPlay' : 'videos.notUploadedPlayer')}</p>
  return (
    <video
      ref={player}
      dir="ltr"
      controls
      playsInline
      preload="metadata"
      src={videoFilePath({ type: 'draft', fileId: draft.id })}
      poster={draft.hasPoster ? videoPosterPath(draft.id) : undefined}
      aria-label={t('videos.player', { title, number: draft.versionNumber })}
      onError={() => setBroken(true)}
      className="aspect-video w-full rounded-3xl bg-zinc-950 object-contain focus-visible:outline-2 focus-visible:outline-brand-500"
    />
  )
}

const percent = (locale: string, value: number) => new Intl.NumberFormat(locale, { style: 'percent' }).format(value)

function Progress({ name, value }: { name: string; value: number }) {
  const { t } = useI18n()
  return (
    <span role="progressbar" aria-label={t('videos.uploadProgress', { name })} aria-valuenow={Math.round(value * 100)} className="block h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
      <span className="block h-full rounded-full bg-brand-500 motion-safe:transition-[width]" style={{ width: `${value * 100}%` }} />
    </span>
  )
}

function DraftDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (file: File, note: string) => void }) {
  const { t, locale } = useI18n()
  const heading = useId()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  function choose(picked: File | undefined) {
    if (!picked) return
    const problem = !picked.type.startsWith('video/') ? t('videos.notVideo') : picked.size === 0 ? t('videos.emptyFile', { name: picked.name }) : null
    setError(problem)
    setFile(problem ? null : picked)
  }

  return (
    <Dialog labelledBy={heading} onClose={onClose}>
      <h2 id={heading} className="pe-8 text-lg font-semibold tracking-tight">
        {t('videos.uploadDraft')}
      </h2>
      <form
        className="mt-5 space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (file) onSubmit(file, note)
        }}
      >
        <input ref={input} type="file" accept="video/*" hidden aria-label={t('videos.draftFile')} onChange={(e) => choose(e.target.files?.[0])} />
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="flex min-h-20 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-3xl border-2 border-dashed border-zinc-200 px-4 py-3 text-sm transition-colors hover:border-brand-500 focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          {file ? (
            <>
              <bdi className="max-w-full truncate font-medium text-zinc-900">{file.name}</bdi>
              <span className="text-zinc-500">{fileSize(file.size, locale)}</span>
            </>
          ) : (
            <span className="font-medium text-brand-700">{t('videos.chooseVideo')}</span>
          )}
        </button>
        <label className="block text-sm">
          <span className="mb-1.5 block font-medium text-zinc-700">{t('videos.draftNote')}</span>
          <textarea name="changeNote" dir="auto" rows={4} maxLength={5000} value={note} onChange={(e) => setNote(e.target.value)} className={TEXTAREA} />
        </label>
        <FormError message={error} />
        <Button type="submit" disabled={!file}>
          {t('videos.upload')}
        </Button>
      </form>
    </Dialog>
  )
}

const KIND = {
  raw_footage: 'videos.kindRawFootage',
  audio: 'videos.kindAudio',
  image: 'videos.kindImage',
  document: 'videos.kindDocument',
  other: 'videos.kindOther',
} as const satisfies Record<VideoAssetKind, PlainKey>

function Assets({ videoId, assets, review }: { videoId: string; assets: Asset[]; review: boolean }) {
  const { t } = useI18n()
  const refresh = useRefresh()
  const heading = useId()
  const input = useRef<HTMLInputElement>(null)
  const { assets: progress, sending, problems } = useVideoUploads(videoId)
  const [deleting, setDeleting] = useState<Asset | null>(null)

  return (
    <section aria-labelledby={heading} className="mt-12">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3">
        <h2 id={heading} className="text-lg font-semibold tracking-tight">
          {t('videos.assets')}
        </h2>
        {!review && (
          <>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              aria-label={t('videos.uploadFiles')}
              onChange={(e) => {
                const files = [...(e.target.files ?? [])]
                // The same file can be chosen again after it failed.
                e.target.value = ''
                if (files.length) void uploadAssets(videoId, files, refresh)
              }}
            />
            <button type="button" disabled={sending} onClick={() => input.current?.click()} className={buttonClass('secondary', 'sm')}>
              {t(sending ? 'videos.uploading' : 'videos.uploadFiles')}
            </button>
          </>
        )}
      </div>
      {problems.length > 0 && (
        <div className="mt-3 space-y-2">
          {problems.map(({ name, reason }, i) => (
            <FormError key={i} message={t(reason === 'empty' ? 'videos.emptyFile' : 'videos.uploadFailed', { name })} />
          ))}
        </div>
      )}
      {assets.length === 0 ? (
        <p className="mt-3 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-10 text-center text-sm text-zinc-600">{t('videos.assetsEmpty')}</p>
      ) : (
        <ul aria-labelledby={heading} className={`mt-3 divide-y divide-zinc-100 ${CARD}`}>
          {assets.map((asset) => (
            <AssetRow key={asset.id} asset={asset} progress={progress[asset.id]} onDelete={review ? undefined : () => setDeleting(asset)} />
          ))}
        </ul>
      )}
      {deleting && (
        <DeleteDialog
          title={t('videos.deleteTitle', { name: deleting.fileName })}
          warning={t('videos.deleteWarning')}
          confirm={t('videos.deleteConfirm')}
          onDelete={() => deleteAssetFn({ data: { assetId: deleting.id } })}
          onClose={() => setDeleting(null)}
          onDeleted={async () => {
            await refresh()
            setDeleting(null)
          }}
        />
      )}
    </section>
  )
}

const ICON_BUTTON =
  'grid size-11 flex-none cursor-pointer place-items-center rounded-full text-zinc-600 transition-colors hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 aria-expanded:bg-brand-50 aria-expanded:text-brand-700 sm:size-9'
const GLYPH = 'size-[18px] fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]'

function AssetRow({ asset, progress, onDelete }: { asset: Asset; progress?: number; onDelete?: () => void }) {
  const { t, locale } = useI18n()
  const panel = useId()
  const [open, setOpen] = useState(false)
  const src = videoFilePath({ type: 'asset', fileId: asset.id })
  const ready = asset.status === 'ready'
  const media = /^(video|image|audio)\//.exec(asset.contentType)?.[1]
  const name = asset.fileName
  const status = ready
    ? t(asset.onDisk ? 'videos.onDisk' : 'videos.ready')
    : progress === undefined
      ? t('videos.unfinished')
      : t('videos.uploadPercent', { percent: percent(locale, progress) })

  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1 pe-2">
          <p className="truncate text-sm font-medium text-zinc-900" title={name}>
            <bdi>{name}</bdi>
          </p>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-zinc-500">
            <span>{t(KIND[asset.kind])}</span>
            <span>{fileSize(asset.sizeBytes, locale)}</span>
            {asset.durationMs !== null && <span>{clock(asset.durationMs)}</span>}
            <span className={ready ? 'text-green-700' : 'text-brand-700'}>{status}</span>
          </p>
        </div>
        {ready && media && (
          <button type="button" aria-expanded={open} aria-controls={panel} aria-label={t('videos.previewLabel', { name })} title={t('common.preview')} onClick={() => setOpen(!open)} className={ICON_BUTTON}>
            <svg aria-hidden viewBox="0 0 24 24" className={GLYPH}>
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>
        )}
        {ready && (
          <a href={`${src}?download=1`} download aria-label={t('videos.downloadLabel', { name })} title={t('videos.download')} className={ICON_BUTTON}>
            <svg aria-hidden viewBox="0 0 24 24" className={GLYPH}>
              <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14" />
            </svg>
          </a>
        )}
        {onDelete && (ready || progress === undefined) && (
          <button type="button" aria-label={t('videos.deleteLabel', { name })} title={t('common.delete')} onClick={onDelete} className={`${ICON_BUTTON} hover:text-red-700`}>
            <svg aria-hidden viewBox="0 0 24 24" className={GLYPH}>
              <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
            </svg>
          </button>
        )}
      </div>
      {!ready && progress !== undefined && (
        <div className="mt-2">
          <Progress name={name} value={progress} />
        </div>
      )}
      {open && (
        <div id={panel} className="mt-3 flex justify-center overflow-hidden rounded-2xl bg-zinc-100">
          {media === 'image' && <img src={src} alt={name} className="max-h-96 max-w-full object-contain" />}
          {media === 'video' && <video dir="ltr" controls playsInline preload="metadata" src={src} aria-label={name} className="max-h-96 w-full bg-zinc-950" />}
          {media === 'audio' && <audio dir="ltr" controls preload="metadata" src={src} aria-label={name} className="m-3 w-full" />}
        </div>
      )}
    </li>
  )
}
