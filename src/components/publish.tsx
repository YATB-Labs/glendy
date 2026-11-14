import { useServerFn } from '@tanstack/react-start'
import { useEffect, useRef, useState } from 'react'
import { MEDIA_TYPES, type MediaContentType, type PublishError, type PublishStatus } from '#/lib/publish'
import type { JobView, PublishTarget } from '#/server/publish/jobs'
import type { MediaView } from '#/server/publish/media'
import { completeMediaUpload, getPublishedPost, startMediaUpload } from '#/server/publish/functions'
import type { Platform } from '#/server/social/types'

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
  | { state: 'uploading'; previewUrl: string; kind: MediaView['kind']; progress: number }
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
      setUpload({ state: 'uploading', previewUrl, kind, progress: 0 })
      const meta = image
        ? { durationMs: null, width: image.width, height: image.height }
        : await videoMetadata(previewUrl)
      const opened = await start({
        data: {
          brandId,
          fileName: isImage ? file.name.replace(/\.\w+$/, '') + '.jpg' : file.name,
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
            setUpload({ state: 'uploading', previewUrl, kind, progress: (offset + loaded) / blob.size }),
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

export function MediaPreview({ upload }: { upload: Upload }) {
  if (upload.state !== 'uploading' && upload.state !== 'ready') return null
  const kind = upload.state === 'ready' ? upload.media.kind : upload.kind
  return (
    <figure className="overflow-hidden rounded-xl border border-zinc-200 bg-zinc-950">
      {kind === 'video' ? (
        <video src={upload.previewUrl} controls playsInline className="mx-auto max-h-96" aria-label="Preview of your video" />
      ) : (
        <img src={upload.previewUrl} alt="Preview of your photo" className="mx-auto max-h-96" />
      )}
      {upload.state === 'uploading' && (
        <div className="bg-white p-3">
          <div
            role="progressbar"
            aria-label="Upload progress"
            aria-valuenow={Math.round(upload.progress * 100)}
            className="h-2 overflow-hidden rounded-full bg-zinc-100"
          >
            <div className="h-full bg-brand-600 transition-[width]" style={{ width: `${upload.progress * 100}%` }} />
          </div>
          <p className="mt-2 text-xs text-zinc-600">Uploading to Glendy… {Math.round(upload.progress * 100)}%</p>
        </div>
      )}
    </figure>
  )
}

const STATUS_LABEL: Record<PublishStatus, string> = {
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
  invalid_settings: 'Some settings are missing or not allowed. Check them and try again.',
  cannot_post_now: "TikTok says this account can't post right now. Try again later.",
  account_must_be_private:
    "Until TikTok approves Glendy, it can only post to private accounts. Set the account to private in TikTok, then post again.",
  privacy_not_allowed: "That audience isn't available for this account any more. Pick who can view it again.",
  interaction_disabled: 'The account turned off one of the interactions you allowed. Check them and post again.',
  video_too_long: 'This video is longer than the account can post.',
  video_too_short: 'Instagram needs Reels to be at least 3 seconds long.',
  file_too_large: 'Instagram takes Reels up to 300 MB. Pick a smaller file.',
  bad_aspect_ratio: 'Instagram takes photos between 4:5 (portrait) and 1.91:1 (landscape). Crop it and try again.',
  missing_scope: 'Glendy needs permission to post for this account. Reconnect it and allow posting.',
  needs_reauth: 'This account needs reconnecting before Glendy can post for it.',
  rate_limited: 'The platform says too many posts went out recently. Wait a bit and try again.',
  platform_unavailable: "The platform isn't responding right now. Try again in a minute.",
  platform_rejected: 'The platform turned this post down.',
  timed_out: 'The platform took too long to confirm the post.',
  unknown: 'Something went wrong while posting. Check the account before trying again.',
}

/** Polls a job until it reaches a final status. */
export function useJob(initial: JobView | null) {
  const fetchJob = useServerFn(getPublishedPost)
  const [job, setJob] = useState(initial)
  const id = job?.id
  const final = !job || job.status === 'published' || job.status === 'failed' || job.status === 'unconfirmed'
  useEffect(() => {
    if (!id || final) return
    const timer = setInterval(async () => {
      const result = await fetchJob({ data: { jobId: id } }).catch(() => null)
      if (result?.ok) setJob(result.job)
    }, 3000)
    return () => clearInterval(timer)
  }, [id, final, fetchJob])
  return [job, setJob] as const
}

export function JobStatus({ job, processingNote }: { job: JobView; processingNote?: string }) {
  const tone =
    job.status === 'published'
      ? 'bg-emerald-50 text-emerald-800'
      : job.status === 'failed'
        ? 'bg-red-50 text-red-700'
        : job.status === 'unconfirmed'
          ? 'bg-amber-50 text-amber-800'
          : 'bg-zinc-100 text-zinc-700'
  const live = job.status !== 'published' && job.status !== 'failed' && job.status !== 'unconfirmed'
  return (
    <div role="status" aria-live="polite" className={`rounded-lg px-3 py-2 text-sm ${tone}`}>
      <p className="font-medium">
        {PLATFORM_LABEL[job.platform]} · {STATUS_LABEL[job.status]}
        {live && <span className="motion-safe:animate-pulse">…</span>}
      </p>
      {live && processingNote && <p className="mt-1">{processingNote}</p>}
      {job.errorCode && <p className="mt-1">{ERROR_MESSAGE[job.errorCode]}</p>}
      {job.status === 'unconfirmed' && (
        <p className="mt-1">It may have posted anyway. Check the account before you post it again.</p>
      )}
      {job.permalink && (
        <a href={job.permalink} target="_blank" rel="noreferrer" className="mt-1 inline-block font-medium underline">
          View the post
        </a>
      )}
    </div>
  )
}

/** A job that keeps its own status current until it finishes. */
export function LiveJob({ job }: { job: JobView }) {
  const [live] = useJob(job)
  return <JobStatus job={live ?? job} />
}
