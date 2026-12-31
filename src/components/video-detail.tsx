// One video project: a version of the cut in the player, with its comments, the project's files and the versions as tabs in a
// panel beside it. In the wide view the player takes the full width and the panel goes underneath.
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useCallback, useId, useRef, useState, type ComponentProps } from 'react'
import { WhenConnected } from '#/components/agent-handoff'
import { FileThumb, FileViewer, type ViewerFile } from '#/components/file-viewer'
import { VIEWER_BUTTON } from '#/components/full-screen-viewer'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { Button, buttonClass, CARD, FormError, TEXTAREA } from '#/components/ui'
import { uploadAssets, uploadDraft, useVideoUploads, type VideoUploads } from '#/components/video-upload'
import { AddressedComments, AddressWithAi, CommentForm, useShowMoment, VideoComments, type MomentIn } from '#/components/video-comments'
import { VideoPlayer } from '#/components/video-player'
import { ShareVideo } from '#/components/video-share'
import { Thumbnails } from '#/components/video-thumbnails'
import { DeleteDialog, VersionBadge, VideoDialog } from '#/components/videos'
import { RepliesReady, RepliesToast, ReviewReplies, useWaitingReplies, waitingIn, type Waiting } from '#/components/waiting-replies'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { editVideoPrompt } from '#/lib/agent-handoff'
import { rowStep } from '#/lib/direction'
import { fileKind } from '#/lib/file-kind'
import { ago, clock, fileSize } from '#/lib/format'
import { MAX_REPLIES_SENT, videoFilePath, videoPosterPath, type VideoAssetKind } from '#/lib/videos'
import { deleteAssetFn } from '#/server/videos/functions'
import type { VideoCommentThread } from '#/server/videos/comments'
import type { VideoAssetView, VideoDraftView, VideoThumbnails } from '#/server/videos/videos'

type Video = { id: string; brandId: string; title: string; description: string | null }
/** Set on a file that plays from the reader's own computer and isn't uploaded yet (getVideoReview). */
type OnDisk = { onDisk?: boolean }
type Draft = VideoDraftView & OnDisk
type Version = Draft & { versionNumber: number }
type Asset = VideoAssetView & OnDisk

/**
 * Reloads what the Videos pages show, whichever is open when an upload ends, and leaves the rest of the app alone. With
 * `sync` it waits until the new data shows. Otherwise what was just saved shows its old words for a moment.
 */
function useRefresh() {
  const router = useRouter()
  return useCallback((sync = false) => router.invalidate({ sync, filter: (match) => /^\/(_app|review)\/videos/.test(match.routeId) }), [router])
}

type Props = { video: Video; assets: Asset[]; drafts: Draft[]; comments: VideoCommentThread[]; thumbnails?: VideoThumbnails[]; version?: number; tab?: Tab; now: number; review?: boolean; shared: boolean; requestCount?: number; sharing?: ComponentProps<typeof ShareVideo>['opened'] }
type Tab = 'comments' | 'files' | 'versions' | 'thumbnails'
const TAB = { comments: 'videos.comments', files: 'videos.assets', versions: 'videos.versions', thumbnails: 'videos.thumbnails' } as const satisfies Record<Tab, PlainKey>
/** The page's column. In the wide view the player leaves it for the full width. */
const COLUMN = 'mx-auto w-full max-w-7xl px-4'

/** `review` leaves only what a review key may do: watch, download and comment. */
export function VideoDetail({ video, assets, drafts, comments, thumbnails = [], version, tab: initialTab = 'comments', now, review = false, shared, requestCount = 0, sharing }: Props) {
  const { t } = useI18n()
  const refresh = useRefresh()
  const navigate = useNavigate()
  const heading = useId()
  const player = useRef<HTMLVideoElement>(null)
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [prompting, setPrompting] = useState(false)
  const [wide, setWide] = useState(false)
  const [picked, setPicked] = useState<Tab>(initialTab)
  const { draft: upload } = useVideoUploads(video.id)
  const replies = useWaitingReplies(video.id, comments, () => refresh(true))
  /** The comments in the window: all that wait, or the one being edited. */
  const [reviewing, setReviewing] = useState<Waiting[]>([])
  // One still uploading, or left unfinished, has no version to show.
  const versions = drafts.filter((d): d is Version => d.versionNumber !== null)
  const shown = versions.find((d) => d.versionNumber === version) ?? versions[0]
  const threads = comments.filter((c) => c.draftId === shown?.id)
  const open = threads.filter((thread) => !thread.resolvedAt)
  const earlier = comments.filter((c) => shown && !c.resolvedAt && (c.versionNumber ?? 0) < shown.versionNumber)
  const waiting = review || !shared ? [] : comments.flatMap(waitingIn).filter(({ reply }) => !replies.isLeaving(reply.id))
  // As they are now. What a teammate or a guest writes meanwhile must not go into a window that was already read.
  const openReview = (some: Waiting[]) => setReviewing(some.map((one) => ({ ...one, reply: { ...one.reply, body: replies.wordsOf(one.reply) } })))
  const files = !(review && assets.length === 0)
  const tabs = [...(shown ? (['comments'] as const) : []), ...(files ? (['files'] as const) : []), ...(shown ? (['versions'] as const) : []), ...(review ? [] : (['thumbnails'] as const))]
  const tab = tabs.includes(picked) ? picked : tabs[0]
  const counts = { comments: open.length, files: assets.length, versions: versions.length, thumbnails: thumbnails.reduce((sum, board) => sum + board.slides.length, 0) }

  const show = useShowMoment(player, shown?.versionNumber, (number) => void navigate({ to: '.', search: { v: number === versions[0]?.versionNumber ? undefined : number }, replace: true, resetScroll: false }))
  const add = (variant: 'primary' | 'secondary') => !review && (
    <button type="button" disabled={upload !== null && !upload.failed} onClick={() => setAdding(true)} className={buttonClass(variant, 'sm')}>
      {t('videos.uploadDraft')}
    </button>
  )

  return (
    <main className="pt-8 pb-20">
      <div className={COLUMN}>
        {!review && (
          <Link to="/videos" className="inline-flex h-11 items-center gap-1.5 rounded-full text-sm font-medium text-zinc-600 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 sm:h-9">
            <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] rtl:-scale-x-100">
              <path d="M10 3 5 8l5 5" />
            </svg>
            {t('videos.back')}
          </Link>
        )}
        <div className="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="min-w-0">
            <div className="flex items-start gap-1">
              <h1 id={heading} dir="auto" className="min-w-0 text-2xl font-semibold tracking-tight break-words">
                {video.title}
              </h1>
              {!review && (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  aria-label={t('videos.rename')}
                  title={t('videos.rename')}
                  className="-my-1.5 grid size-11 flex-none cursor-pointer place-items-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 sm:-my-0.5 sm:size-9"
                >
                  <svg aria-hidden viewBox="0 0 24 24" className="size-[18px] fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
                    <path d="M4 20h4L19 9l-4-4L4 16ZM13 7l4 4" />
                  </svg>
                </button>
              )}
            </div>
            {video.description && (
              <p dir="auto" className="mt-1 max-w-2xl text-sm break-words whitespace-pre-wrap text-zinc-600">
                {video.description}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {shown && <VersionBadge number={shown.versionNumber} />}
            {!review && (
              <button type="button" onClick={() => setPrompting(true)} className={buttonClass('secondary', 'sm')}>
                <GlendyMark size={20} animated={false} />
                {t('videos.editWithAi')}
              </button>
            )}
            {shown && add('secondary')}
            {!review && (
              <ShareVideo
                video={video}
                ready={shown !== undefined}
                shared={shared}
                requestCount={requestCount}
                opened={sharing}
                onRefresh={refresh}
                onClose={() => sharing !== undefined && void navigate({ to: '.', search: { v: version }, replace: true, resetScroll: false })}
              />
            )}
          </div>
        </div>
        {upload && <Upload videoId={video.id} upload={upload} />}
      </div>
      {/* The same elements in both views, so that changing it doesn't stop the video. */}
      <section aria-labelledby={heading} className={`mt-5 ${wide ? '' : `grid gap-x-6 gap-y-5 ${COLUMN} ${tab ? 'lg:grid-cols-[minmax(0,1fr)_22rem]' : ''}`}`}>
        <div className="min-w-0">
          {shown ? (
            <>
              {shown.status === 'ready' ? (
                <VideoPlayer
                  key={shown.id}
                  player={player}
                  src={videoFilePath({ type: 'draft', fileId: shown.id })}
                  poster={shown.hasPoster ? videoPosterPath(shown.id) : undefined}
                  label={t('videos.player', { title: video.title, number: shown.versionNumber })}
                  durationMs={shown.durationMs}
                  marks={open.flatMap(({ id, timeMs, body }) => (timeMs === null ? [] : { id, timeMs, label: body }))}
                  onMark={({ timeMs }) => {
                    show({ versionNumber: shown.versionNumber, timeMs })
                    setPicked('comments')
                  }}
                  wide={wide}
                  onWide={() => setWide(!wide)}
                  download={{ href: `${videoFilePath({ type: 'draft', fileId: shown.id })}?download=1`, label: t('videos.downloadLabel', { name: shown.fileName }) }}
                  className={wide ? 'aspect-video max-h-[calc(100dvh-11rem)] w-full' : 'aspect-video rounded-3xl'}
                />
              ) : (
                <p className={`flex aspect-video items-center justify-center bg-zinc-100 px-6 text-center text-sm text-zinc-600 ${wide ? 'max-h-[calc(100dvh-11rem)] w-full' : 'rounded-3xl'}`}>{t('videos.notUploadedPlayer')}</p>
              )}
              <Note draft={shown} comments={comments} onShow={show} className={wide ? `mt-4 ${COLUMN}` : 'mt-4'} />
            </>
          ) : (
            <div className="flex aspect-video flex-col items-center justify-center gap-5 rounded-3xl border-2 border-dashed border-zinc-200 px-6 text-center">
              <p className="max-w-sm text-sm text-zinc-600">{t(review ? 'videos.noDrafts' : 'videos.draftsEmpty')}</p>
              {add('primary')}
            </div>
          )}
        </div>
        {tab && (
          <div className={`@container min-w-0 ${wide ? `mt-6 ${COLUMN}` : 'lg:sticky lg:top-6 lg:flex lg:max-h-[calc(100dvh-3rem)] lg:flex-col lg:self-start'}`}>
            <Tabs tabs={tabs} tab={tab} counts={counts} onTab={setPicked} />
            {/* Room for the focus rings, which scrolling would cut off. */}
            <div {...(tabs.length > 1 && { role: 'tabpanel', id: 'video-panel', 'aria-labelledby': `video-tab-${tab}` })} className={wide ? 'pt-4' : 'pt-4 lg:-mx-1 lg:min-h-0 lg:overflow-y-auto lg:px-1 lg:pb-1'}>
              {/* Kept while another tab shows: a comment being written or sent goes on. */}
              {shown && (
                <div hidden={tab !== 'comments'} className="space-y-3">
                  <RepliesReady count={waiting.length} onReview={() => openReview(waiting.slice(0, MAX_REPLIES_SENT))} />
                  <CommentForm key={`${shown.id} ${shown.status}`} draft={shown} player={player} shared={shared} onSaved={refresh} />
                  <AddressWithAi videoId={video.id} threads={comments} review={review} />
                  <VideoComments key={shown.id} threads={threads} earlier={earlier} shown={shown} shared={shared} replies={review ? null : replies} onEdit={(id) => openReview(waiting.filter(({ reply }) => reply.id === id))} onShow={show} onOpenFile={() => player.current?.pause()} now={now} onChange={refresh} />
                </div>
              )}
              {tab === 'files' && (
                <Assets
                  videoId={video.id}
                  assets={assets}
                  review={review}
                  onOpen={() => {
                    player.current?.pause()
                    // A first draft that arrives now doesn't take the file away.
                    setPicked('files')
                  }}
                />
              )}
              {tab === 'versions' && <Versions versions={versions} shown={shown} now={now} />}
              {tab === 'thumbnails' && <Thumbnails video={video} boards={thumbnails} onChange={refresh} />}
            </div>
          </div>
        )}
      </section>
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
      {shown && reviewing.length > 0 && <ReviewReplies waiting={reviewing} replies={replies} shown={shown} onClose={() => setReviewing([])} />}
      <RepliesToast replies={replies} />
      {prompting && <EditWithAiDialog video={video} onClose={() => setPrompting(false)} />}
    </main>
  )
}

/** A WAI-ARIA tab list: the arrow keys move between them. One alone, before the first draft, is only named. */
function Tabs({ tabs, tab, counts, onTab }: { tabs: Tab[]; tab: Tab; counts: Record<Tab, number>; onTab: (tab: Tab) => void }) {
  const { t, locale } = useI18n()
  if (tabs.length === 1) return <p className="text-lg font-semibold tracking-tight">{t(TAB[tab])}</p>
  return (
    <div role="tablist" className="flex w-full max-w-md flex-none gap-1 overflow-x-auto rounded-full bg-zinc-100 p-1 [scrollbar-width:none]">
      {tabs.map((id, at) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`video-tab-${id}`}
          aria-selected={tab === id}
          aria-controls="video-panel"
          tabIndex={tab === id ? 0 : -1}
          onClick={() => onTab(id)}
          onKeyDown={(e) => {
            const by = rowStep(e.key, e.currentTarget)
            if (!by) return
            const other = tabs[(at + by + tabs.length) % tabs.length]
            onTab(other)
            document.getElementById(`video-tab-${other}`)?.focus()
          }}
          className="h-11 flex-[1_0_auto] cursor-pointer rounded-full px-2 text-[13px] font-medium whitespace-nowrap text-zinc-600 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 aria-selected:bg-white aria-selected:text-zinc-900 aria-selected:shadow-sm sm:h-9"
        >
          {t(TAB[id])}
          {counts[id] > 0 && (
            <>
              {' '}
              <span className="ms-0.5 font-normal text-zinc-500 tabular-nums">{counts[id].toLocaleString(locale)}</span>
            </>
          )}
        </button>
      ))}
    </div>
  )
}

/** The new draft on its way up, or the one that failed. */
function Upload({ videoId, upload }: { videoId: string; upload: NonNullable<VideoUploads['draft']> }) {
  const { t, locale } = useI18n()
  const refresh = useRefresh()
  const { file, note, progress, failed } = upload
  return (
    <div role="group" aria-label={file.name} className={`mt-5 p-4 ${CARD}`}>
      {failed ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FormError message={t('videos.uploadFailed', { name: file.name })} />
          <button type="button" onClick={() => void uploadDraft(videoId, file, note, refresh)} className={buttonClass('secondary', 'sm')}>
            {t('common.retry')}
          </button>
        </div>
      ) : (
        <>
          <p className="mb-2 flex justify-between gap-4 text-sm">
            <bdi className="truncate font-medium text-zinc-900">{file.name}</bdi>
            <span className="flex-none text-zinc-500">{percent(locale, progress)}</span>
          </p>
          <Progress name={file.name} value={progress} />
        </>
      )}
    </div>
  )
}

/** What the creator asked for in the version in the player, in the chat and in comments. Without either, its change note. */
function Note({ draft, comments, onShow, className }: { draft: Version; comments: VideoCommentThread[]; onShow: (at: MomentIn) => void; className: string }) {
  const { t } = useI18n()
  const heading = useId()
  const addressed = comments.filter((comment) => draft.commentIds.includes(comment.id))
  const asked = draft.prompt !== null || addressed.length > 0
  const words = asked ? draft.prompt : draft.changeNote
  return (
    <div className={className}>
      <h2 id={heading} className="text-sm font-semibold">
        {t(asked ? 'videos.editPrompt' : 'videos.whatChanged')}
      </h2>
      {words && (
        // Long words scroll. By keyboard too, which needs the focus.
        <p key={draft.id} dir="auto" role="region" aria-labelledby={heading} tabIndex={0} className="mt-1 max-h-64 max-w-2xl overflow-y-auto text-sm break-words whitespace-pre-wrap text-zinc-700 focus-visible:outline-2 focus-visible:outline-brand-500">
          {words}
        </p>
      )}
      {addressed.length > 0 && <AddressedComments key={`${draft.id} comments`} comments={addressed} shown={draft} onShow={onShow} />}
      {!asked && !words && <p className="mt-1 text-sm text-zinc-500">{t('videos.noChangeNote')}</p>}
    </div>
  )
}

function Versions({ versions, shown, now }: { versions: Version[]; shown: Version; now: number }) {
  const { t, locale } = useI18n()
  return (
    <ol aria-label={t('videos.versions')} className="flex flex-col gap-1">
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

/** The prompt that brings a new AI chat up to speed on this video. */
function EditWithAiDialog({ video, onClose }: { video: Video; onClose: () => void }) {
  const { t } = useI18n()
  const heading = useId()
  const [copied, setCopied] = useState<boolean | null>(null)
  const prompt = editVideoPrompt(video)

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <Dialog labelledBy={heading} onClose={onClose}>
      <h2 id={heading} className="pe-10 text-lg font-semibold tracking-tight">
        {t('videos.editWithAi')}
      </h2>
      <div className="mt-5 space-y-4">
        <WhenConnected>
          <p className="text-sm font-medium">{t('mcp.pagePastePrompt')}</p>
          <pre lang="en" dir="ltr" tabIndex={0} className="max-h-64 overflow-y-auto rounded-2xl bg-zinc-50 p-4 font-mono text-xs/5 break-words whitespace-pre-wrap text-zinc-900 ring-1 ring-zinc-900/5 focus-visible:outline-2 focus-visible:outline-brand-500">
            {prompt}
          </pre>
          <FormError message={copied === false ? t('videos.editCopyFailed') : null} />
          <span role="status" className="sr-only">
            {copied && t('common.copied')}
          </span>
          <Button type="button" onClick={() => void copy()}>
            {t(copied ? 'common.copied' : 'mcp.handoffCopyPrompt')}
          </Button>
        </WhenConnected>
      </div>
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

function Assets({ videoId, assets, review, onOpen }: { videoId: string; assets: Asset[]; review: boolean; onOpen: () => void }) {
  const { t, locale } = useI18n()
  const refresh = useRefresh()
  const heading = useId()
  const input = useRef<HTMLInputElement>(null)
  const { assets: progress, sending, problems } = useVideoUploads(videoId)
  const [opened, setOpened] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Asset | null>(null)
  const ready = assets
    .filter((asset) => asset.status === 'ready')
    .map((asset): ViewerFile => {
      const src = videoFilePath({ type: 'asset', fileId: asset.id })
      return { id: asset.id, name: asset.fileName, kind: fileKind(asset.fileName, asset.contentType), sizeBytes: asset.sizeBytes, src, download: `${src}?download=1`, detail: `${t(KIND[asset.kind])} · ${fileSize(asset.sizeBytes, locale)}` }
    })
  function open(id: string) {
    onOpen()
    setOpened(id)
  }
  function remove(id: string) {
    onOpen()
    setDeleting(assets.find((asset) => asset.id === id) ?? null)
  }

  return (
    <section aria-labelledby={heading}>
      <h2 id={heading} className="sr-only">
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
      {problems.length > 0 && (
        <div className="mt-3 space-y-2">
          {problems.map(({ name, reason }, i) => (
            <FormError key={i} message={t(reason === 'empty' ? 'videos.emptyFile' : 'videos.uploadFailed', { name })} />
          ))}
        </div>
      )}
      {assets.length === 0 ? (
        <p className="mt-4 text-sm text-zinc-600">{t('videos.assetsEmpty')}</p>
      ) : (
        <ul aria-labelledby={heading} className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4 @xl:grid-cols-3 @3xl:grid-cols-4">
          {assets.map((asset) => {
            const file = ready.find((f) => f.id === asset.id)
            return file ? (
              <li key={asset.id}>
                <button type="button" aria-label={t('media.open', { name: file.name })} title={file.name} onClick={() => open(file.id)} className="group block w-full cursor-pointer rounded-2xl text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                  <span className="relative block aspect-video overflow-hidden rounded-2xl transition-opacity group-hover:opacity-85">
                    <FileThumb file={file} />
                    {asset.durationMs !== null && <span className="absolute end-1.5 bottom-1.5 rounded-md bg-black/75 px-1.5 text-xs leading-5 font-medium text-white tabular-nums">{clock(asset.durationMs)}</span>}
                  </span>
                  <Facts name={file.name} detail={file.detail!} status={asset.onDisk ? t('videos.onDisk') : undefined} />
                </button>
              </li>
            ) : (
              <Unfinished key={asset.id} asset={asset} progress={progress[asset.id]} onDelete={review ? undefined : () => remove(asset.id)} />
            )
          })}
        </ul>
      )}
      {opened && (
        <FileViewer
          files={ready}
          id={opened}
          onGo={setOpened}
          onClose={() => setOpened(null)}
          actions={
            !review && (
              <button
                type="button"
                aria-label={t('common.delete')}
                title={t('common.delete')}
                onClick={(e) => {
                  // Closed first, so that the focus goes back to the file in the list, and there again after Cancel.
                  e.currentTarget.closest('dialog')?.close()
                  remove(opened)
                }}
                className={VIEWER_BUTTON}
              >
                <Trash />
              </button>
            )
          }
        />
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

function Facts({ name, detail, status }: { name: string; detail: string; status?: string }) {
  return (
    <span className="mt-1.5 block min-w-0 text-sm">
      <bdi className="block truncate font-medium text-zinc-900">{name}</bdi>
      <span className="block truncate text-zinc-500">{detail}</span>
      {status && <span className="block truncate text-brand-700">{status}</span>}
    </span>
  )
}

/** A file on its way up, or one whose upload stopped. */
function Unfinished({ asset, progress, onDelete }: { asset: Asset; progress?: number; onDelete?: () => void }) {
  const { t, locale } = useI18n()
  const name = asset.fileName
  return (
    <li>
      <div className="relative flex aspect-video flex-col justify-end rounded-2xl bg-zinc-100 p-3">
        {progress !== undefined && <Progress name={name} value={progress} />}
        {onDelete && progress === undefined && (
          <button type="button" aria-label={t('videos.deleteLabel', { name })} title={t('common.delete')} onClick={onDelete} className="absolute inset-0 m-auto grid size-11 cursor-pointer place-items-center rounded-full bg-white text-zinc-600 shadow-sm transition-colors hover:text-red-700 focus-visible:outline-2 focus-visible:outline-brand-500">
            <Trash />
          </button>
        )}
      </div>
      <Facts name={name} detail={`${t(KIND[asset.kind])} · ${fileSize(asset.sizeBytes, locale)}`} status={progress === undefined ? t('videos.unfinished') : t('videos.uploadPercent', { percent: percent(locale, progress) })} />
    </li>
  )
}

function Trash() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-[18px] fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
    </svg>
  )
}
