import { Link } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { FINAL_STATUSES, MEDIA_TYPES, type MediaContentType, type PublishError, type PublishStatus } from '#/lib/publish'
import type { JobView, PublishTarget } from '#/server/publish/jobs'
import type { MediaView } from '#/server/publish/media'
import { completeMediaUpload, getPublishedPost, startMediaUpload } from '#/server/publish/functions'
import type { Platform } from '#/server/social/types'
import { GlendyMark } from './glendy-mark'
import { CARD, FormError } from './ui'
import { clock, plural } from '#/lib/format'
import { siteConfig } from '#/lib/site'

export type SettingsFormProps = {
  brandId: string
  target: PublishTarget
  media: MediaView | null
  /** The platform's settings once every required choice is made, else null. */
  onChange: (settings: unknown | null) => void
}

export const PLATFORM_LABEL: Record<Platform, string> = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' }

export const targetName = (t: Pick<PublishTarget, 'platform' | 'handle' | 'displayName'>) =>
  t.handle && t.platform !== 'facebook' ? `@${t.handle}` : (t.displayName ?? t.handle ?? 'Account')

/** Instagram takes JPEG between 320 and 1440 pixels wide, so every image is redrawn as one in the browser. */
async function toJpeg(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1440 / bitmap.width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
  if (!blob) throw new Error('Could not convert the image')
  return { blob, width: canvas.width, height: canvas.height }
}

function videoMetadata(url: string): Promise<{ durationMs: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.onloadedmetadata = () =>
      resolve({ durationMs: Math.round(video.duration * 1000), width: video.videoWidth, height: video.videoHeight })
    video.onerror = () => reject(new Error('Could not read the video'))
    video.src = url
  })
}

function putPart(url: string, body: Blob, onProgress: (loaded: number) => void) {
  return new Promise<{ partNumber: number; etag: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => {
      const result = JSON.parse(xhr.responseText || '{}')
      if (xhr.status === 200 && result.ok) resolve(result.part)
      else reject(new Error(result.error ?? `HTTP ${xhr.status}`))
    }
    xhr.onerror = () => reject(new Error('network'))
    xhr.send(body)
  })
}

type Upload =
  | { state: 'idle' }
  | { state: 'uploading'; previewUrl: string; kind: MediaView['kind']; fileName: string; sizeBytes: number; progress: number }
  | { state: 'ready'; previewUrl: string; media: MediaView }
  | { state: 'error'; message: string }

/** Uploads a picked file to Glendy in parts, with progress. Nothing reaches a platform until the creator posts. */
export function useMediaUpload(brandId: string) {
  const start = useServerFn(startMediaUpload)
  const complete = useServerFn(completeMediaUpload)
  const [upload, setUploadState] = useState<Upload>({ state: 'idle' })
  const previewRef = useRef<string | null>(null)
  // Each pick gets a number, so an earlier upload that finishes late can't replace the newer file.
  const pickRef = useRef(0)

  useEffect(() => () => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
  }, [])

  async function pick(file: File) {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    const pickId = ++pickRef.current
    const setUpload = (next: Upload) => {
      if (pickId === pickRef.current) setUploadState(next)
    }
    try {
      const isImage = file.type.startsWith('image/')
      if (!isImage && !(MEDIA_TYPES.video.contentTypes as readonly string[]).includes(file.type)) {
        setUpload({ state: 'error', message: 'Pick an MP4 or MOV video, or a photo.' })
        return
      }
      const image = isImage ? await toJpeg(file) : null
      const blob = image?.blob ?? file
      const previewUrl = URL.createObjectURL(blob)
      previewRef.current = previewUrl
      const kind = isImage ? 'image' : 'video'
      const limit = MEDIA_TYPES[kind].maxBytes
      if (blob.size > limit) {
        setUpload({ state: 'error', message: `That file is over ${Math.round(limit / 1024 ** 2)} MB. Try a smaller one.` })
        return
      }
      const fileName = isImage ? file.name.replace(/\.\w+$/, '') + '.jpg' : file.name
      const uploading = { state: 'uploading', previewUrl, kind, fileName, sizeBytes: blob.size } as const
      setUpload({ ...uploading, progress: 0 })
      const meta = image
        ? { durationMs: null, width: image.width, height: image.height }
        : await videoMetadata(previewUrl)
      const opened = await start({
        data: {
          brandId,
          fileName,
          contentType: (image ? 'image/jpeg' : file.type) as MediaContentType,
          sizeBytes: blob.size,
          ...meta,
        },
      })
      if (!opened.ok) throw new Error(opened.error)
      const parts = []
      for (let n = 1; n <= opened.partCount; n++) {
        const offset = (n - 1) * opened.partBytes
        const end = n === opened.partCount ? blob.size : offset + opened.partBytes
        parts.push(
          await putPart(`/api/media/${opened.mediaId}/parts/${n}`, blob.slice(offset, end), (loaded) =>
            setUpload({ ...uploading, progress: (offset + loaded) / blob.size }),
          ),
        )
      }
      const done = await complete({ data: { mediaId: opened.mediaId, parts } })
      if (!done.ok) throw new Error(done.error)
      setUpload({ state: 'ready', previewUrl, media: done.media })
    } catch {
      setUpload({ state: 'error', message: "That upload didn't finish. Check your connection and pick the file again." })
    }
  }

  return { upload, pick }
}

const megabytes = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`

const FILE_INPUT = 'publish-file'

/** A drop zone until a file is picked, then the file's preview, details and upload progress. One file input
 *  backs both, so "Replace" and dropping a new file work the same way. */
export function MediaPicker({ upload, pick }: { upload: Upload; pick: (file: File) => void }) {
  const [dragging, setDragging] = useState(false)
  const input = (
    <input
      id={FILE_INPUT}
      type="file"
      aria-label="Video or photo"
      accept="video/mp4,video/quicktime,image/*"
      className="sr-only"
      onChange={(e) => {
        const file = e.target.files?.[0]
        if (file) pick(file)
        e.target.value = ''
      }}
    />
  )
  const drop = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault()
      setDragging(true)
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      setDragging(false)
      const file = e.dataTransfer.files[0]
      if (file) pick(file)
    },
  }

  if (upload.state !== 'uploading' && upload.state !== 'ready') {
    return (
      <div className="space-y-3">
        <label
          {...drop}
          className={`group flex cursor-pointer flex-col items-center rounded-3xl border-2 border-dashed px-6 py-10 text-center transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-500 ${
            dragging ? 'border-brand-500 bg-brand-50/60' : 'border-zinc-300 hover:border-zinc-400 hover:bg-zinc-50'
          }`}
        >
          {input}
          <GlendyMark size={40} />
          <span className="mt-3 text-sm font-medium text-zinc-900">
            Drop a video or photo, or <span className="text-brand-700">browse</span>
          </span>
          <span className="mt-1 text-xs text-zinc-500">MP4 or MOV up to 1 GB, or a JPEG or PNG photo</span>
        </label>
        {upload.state === 'error' && <FormError message={upload.message} />}
      </div>
    )
  }

  const kind = upload.state === 'ready' ? upload.media.kind : upload.kind
  const details =
    upload.state === 'ready'
      ? [
          upload.media.durationMs && clock(upload.media.durationMs),
          upload.media.width && upload.media.height && `${upload.media.width}×${upload.media.height}`,
          megabytes(upload.media.sizeBytes),
        ]
      : [megabytes(upload.sizeBytes)]
  const progress = upload.state === 'uploading' ? Math.round(upload.progress * 100) : 100
  return (
    <div {...drop} className="space-y-3">
      <div
        className={`flex justify-center overflow-hidden rounded-3xl bg-zinc-100 ${dragging ? 'ring-2 ring-brand-500' : ''}`}
      >
        {kind === 'video' ? (
          <video src={upload.previewUrl} controls playsInline className="max-h-80" aria-label="Preview of your video" />
        ) : (
          <img src={upload.previewUrl} alt="Preview of your photo" className="max-h-80" />
        )}
      </div>
      <div className="flex items-center gap-3 text-sm">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-zinc-900">
            {upload.state === 'ready' ? upload.media.fileName : upload.fileName}
          </p>
          <p className="text-xs text-zinc-500 tabular-nums">
            {upload.state === 'ready' ? details.filter(Boolean).join(' · ') : `Uploading · ${progress}%`}
          </p>
        </div>
        <label className="shrink-0 cursor-pointer rounded-full px-3 py-1.5 font-medium text-brand-700 transition-colors hover:bg-brand-50 has-focus-visible:outline-2 has-focus-visible:outline-brand-500">
          {input}
          Replace
        </label>
      </div>
      {upload.state === 'uploading' && (
        <div role="progressbar" aria-label="Upload progress" aria-valuenow={progress} className="h-1 overflow-hidden rounded-full bg-zinc-100">
          <div className="h-full rounded-full bg-brand-600 transition-[width]" style={{ width: `${progress}%` }} />
        </div>
      )}
    </div>
  )
}

export const STATUS_LABEL: Record<PublishStatus, string> = {
  preparing: 'Exporting carousel',
  queued: 'Queued',
  uploading: 'Sending to the platform',
  processing: 'The platform is processing it',
  published: 'Posted',
  failed: "Didn't post",
  unconfirmed: 'Not confirmed',
}

export const ERROR_MESSAGE: Record<PublishError, string> = {
  not_found: "That account or file isn't available any more. Reload the page and try again.",
  media_not_ready: 'The file is still uploading. Wait for it to finish, then post.',
  unsupported_media: "This account can't take that kind of file.",
  too_many_files: 'This account takes fewer files in one post. Remove some to post here.',
  caption_too_long: "The caption is longer than this account takes. Shorten it and try again.",
  invalid_settings: 'Some settings are missing or not allowed. Check them and try again.',
  cannot_post_now: "TikTok says this account can't post right now. Try again later.",
  account_must_be_private:
    `Until TikTok approves ${siteConfig.name}, it can only post to private accounts. Set the account to private in TikTok, then post again.`,
  privacy_not_allowed: "That audience isn't available for this account any more. Pick who can view it again.",
  interaction_disabled: 'The account turned off one of the interactions you allowed. Check them and post again.',
  video_too_long: 'This video is longer than the account can post. Trim it and try again.',
  photo_too_large: 'TikTok takes photos up to 1080p. Pick a smaller one.',
  video_too_short: 'Reels need to be at least 3 seconds long.',
  file_too_large: 'Instagram takes Reels up to 300 MB. Pick a smaller file.',
  bad_aspect_ratio: 'Instagram takes photos between 4:5 (portrait) and 1.91:1 (landscape). Crop it and try again.',
  missing_scope: `${siteConfig.name} needs permission to post for this account. Reconnect it and allow posting.`,
  needs_reauth: `This account needs reconnecting before ${siteConfig.name} can post for it.`,
  rate_limited: 'The platform says too many posts went out recently. Wait a bit and try again.',
  platform_unavailable: "The platform isn't responding right now. Try again in a minute.",
  platform_rejected: 'The platform turned this post down.',
  timed_out: 'The platform took too long to confirm the post.',
  render_failed: "The slides didn't finish drawing, so nothing was posted. Try again.",
  job_conflict: 'This post got mixed up with another one. Reload the page and post again.',
  unknown: 'Something went wrong while posting. Check the account before trying again.',
}

export const BLOCKED: Record<NonNullable<PublishTarget['blocked']>, string> = {
  needs_reauth: 'Reconnect to post',
  missing_scope: 'Reconnect and allow posting',
  unsupported: 'Posting coming soon',
}

/** Where Reconnect goes: the platform's consent for the features that include posting, or Posts when glendy can't ask
 *  for exactly that selection, where the person picks under Accounts. */
export const reconnectHref = (target: Pick<PublishTarget, 'platform' | 'connectionId' | 'reconnectFeatures'>, brandId: string) =>
  target.reconnectFeatures
    ? `/api/auth/${target.platform}?${new URLSearchParams([
        ['brand', brandId],
        ['return', 'app'],
        ['connection', target.connectionId],
        ...target.reconnectFeatures.map((f) => ['feature', f]),
      ])}`
    : '/posts'

/** What an unconfirmed post says beside its error: the platform may have posted it. */
export const UNCONFIRMED_NOTE = 'It may have posted anyway. Check the account before you post it again.'

export const isLive = (status: PublishStatus) => !FINAL_STATUSES.has(status)

/** Polls every job that isn't final until each one is. */
export function useJobs(initial: JobView[]) {
  const fetchJob = useServerFn(getPublishedPost)
  const [jobs, setJobs] = useState(initial)
  const live = jobs.filter((j) => isLive(j.status)).map((j) => j.id).join()
  useEffect(() => {
    if (!live) return
    const timer = setInterval(async () => {
      const results = await Promise.all(live.split(',').map((jobId) => fetchJob({ data: { jobId } }).catch(() => null)))
      const fresh = new Map(results.flatMap((r) => (r?.ok ? [[r.job.id, r.job] as const] : [])))
      setJobs((now) => now.map((j) => fresh.get(j.id) ?? j))
    }, 3000)
    return () => clearInterval(timer)
  }, [live, fetchJob])
  return [jobs, setJobs] as const
}

/** Polls a job until it reaches a final status. */
export function useJob(initial: JobView | null) {
  const [jobs, setJobs] = useJobs(initial ? [initial] : [])
  return [jobs[0] ?? null, (job: JobView | null) => setJobs(job ? [job] : [])] as const
}

export const STATUS_TONE: Record<PublishStatus, string> = {
  preparing: 'text-zinc-600',
  queued: 'text-zinc-600',
  uploading: 'text-brand-700',
  processing: 'text-brand-700',
  published: 'text-emerald-700',
  failed: 'text-red-700',
  unconfirmed: 'text-amber-700',
}

function StatusLabel({ status }: { status: PublishStatus }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ${STATUS_TONE[status]}`}>
      <span className={`size-1.5 rounded-full bg-current ${isLive(status) ? 'motion-safe:animate-pulse' : ''}`} />
      {STATUS_LABEL[status]}
    </span>
  )
}

function PostLink({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-sm font-medium text-brand-700 hover:underline">
      View the post
    </a>
  )
}

/** A published Instagram post's way to auto replies, with the account and the post picked. */
function ReplyLink({ to }: { to: NonNullable<JobView['replyTo']> }) {
  return (
    <Link
      to="/replies/new"
      search={{ connection: to.connectionId, media: to.mediaId }}
      className="text-sm font-medium text-brand-700 hover:underline"
    >
      Reply to comments
    </Link>
  )
}

/** What happened to the post just made: its status as it moves, what went wrong, and the link once it's up. */
export function JobStatus({ job, processingNote }: { job: JobView; processingNote?: string }) {
  return (
    <div role="status" aria-live="polite" className={`space-y-1 p-5 text-sm ${CARD}`}>
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium text-zinc-900">
          {job.status === 'published' ? `Posted to ${PLATFORM_LABEL[job.platform]}` : PLATFORM_LABEL[job.platform]}
        </span>
        <StatusLabel status={job.status} />
      </div>
      {isLive(job.status) && processingNote && <p className="text-zinc-600">{processingNote}</p>}
      {job.errorCode && <p className="text-zinc-700">{ERROR_MESSAGE[job.errorCode]}</p>}
      {job.status === 'unconfirmed' && <p className="text-zinc-700">{UNCONFIRMED_NOTE}</p>}
      {job.permalink && <PostLink href={job.permalink} />}
      {job.replyTo && (
        <p>
          <ReplyLink to={job.replyTo} />
        </p>
      )}
    </div>
  )
}

const when = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** One line of Recent posts, which keeps its own status current until it finishes. */
export function RecentJob({ job: initial }: { job: JobView }) {
  const [job] = useJob(initial)
  const j = job ?? initial
  const account = j.accountName ? (j.platform === 'facebook' ? j.accountName : `@${j.accountName}`) : null
  return (
    <li className="flex items-start gap-4 py-3.5 text-sm">
      <div className="min-w-0 flex-1">
        <p className="truncate">
          <span className="font-medium text-zinc-900">{account ?? PLATFORM_LABEL[j.platform]}</span>
          <span className="text-zinc-500">
            {account && ` · ${PLATFORM_LABEL[j.platform]}`} · {when.format(new Date(j.createdAt))}
          </span>
        </p>
        <p className="mt-0.5 truncate text-zinc-600">
          {j.mediaCount > 1 ? `Carousel · ${plural(j.mediaCount, 'slide')}` : j.mediaKind === 'video' ? 'Video' : 'Photo'}
          {j.caption ? ` · ${j.caption}` : ''}
        </p>
        {j.errorCode && <p className="mt-1 text-xs text-zinc-600">{ERROR_MESSAGE[j.errorCode]}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <StatusLabel status={j.status} />
        {j.permalink && <PostLink href={j.permalink} />}
        {j.replyTo && <ReplyLink to={j.replyTo} />}
      </div>
    </li>
  )
}
