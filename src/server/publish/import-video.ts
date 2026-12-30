// Videos an agent gives by public URL (MCP request_media_upload's videoUrls). A Workflow downloads each into the brand's
// files, because a long download would outlast the tool call. Its instance, whose id is the media id, is the only record
// of how the download went; finalizeVideoUpload reads it, then checks the file as it does an uploaded one.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { and, eq, gt, isNull } from 'drizzle-orm'
import { AGENT_VIDEO_MAX_BYTES, type MEDIA_TYPES } from '#/lib/publish'
import { db } from '#/server/db/client'
import { media } from '#/server/db/schema'
import { ExpectedError } from '#/server/expected-error'
import { captureServerException } from '#/server/posthog'
import { fetchRemote, fileNameFromUrl } from '#/server/remote-file'
import type { Actor } from '#/server/social/connect'
import { mediaKey } from './media'

/** What one download holds in memory. R2 needs at least 5 MiB, and downloads can share a Worker's 128 MB, so wrangler.jsonc limits how many run at once. */
export const DOWNLOAD_PART_BYTES = 8 * 1024 ** 2
/** Each can store 1 GiB, at no cost to whoever asks. */
const MAX_UNFINISHED_PER_HOUR = 20
/** Inside the step's own timeout, so a stalled host ends the download instead of leaving it running beside a retry. */
const DOWNLOAD_MS = 25 * 60_000
const DOWNLOAD_STEP = { retries: { limit: 2, delay: '10 seconds', backoff: 'exponential' }, timeout: '30 minutes' } as const

export type VideoContentType = (typeof MEDIA_TYPES.video.contentTypes)[number]
export type VideoImport = { brandId: string; mediaId: string; url: string }
export type VideoDownload =
  | { ok: true; sizeBytes: number; contentType: VideoContentType }
  | { ok: false; error: 'blocked_url' | 'fetch_failed' | 'too_large' | 'invalid_video' }

// The first box of an MP4 or MOV. ffmpeg reads other formats too, which the platforms refuse.
const MP4_BOXES = ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip']

/** An MP4's or MOV's type from its first 12 bytes, or null for any other file. */
export function sniffVideoType(head: Uint8Array): VideoContentType | null {
  const [box, brand] = [head.slice(4, 8), head.slice(8, 12)].map((bytes) => new TextDecoder().decode(bytes))
  if (!MP4_BOXES.includes(box)) return null
  return box === 'ftyp' && brand !== 'qt  ' ? 'video/mp4' : 'video/quicktime'
}

/**
 * Starts downloading videos, whose URLs the caller has checked with validateRemoteUrl, for a brand the actor owns. False
 * when the brand has too many recent ones that never became ready.
 */
export async function startVideoImports(actor: Actor, brandId: string, urls: string[]): Promise<{ sourceUrl: string; uploadToken: string }[] | false> {
  const unfinished = and(eq(media.brandId, brandId), gt(media.createdAt, new Date(Date.now() - 3600_000)), eq(media.status, 'uploading'), eq(media.kind, 'video'), isNull(media.uploadId))
  if ((await db.$count(media, unfinished)) + urls.length > MAX_UNFINISHED_PER_HOUR) return false
  const imports = urls.map((url) => ({ brandId, mediaId: crypto.randomUUID(), url }))
  // finalizeVideoUpload fills in the size and type, from the download, with the length. With no uploadId, it knows there is one.
  await db.insert(media).values(
    imports.map(({ mediaId, url }) => ({ id: mediaId, brandId, uploadedByUserId: actor.userId, kind: 'video' as const, status: 'uploading' as const, fileName: (fileNameFromUrl(new URL(url)) ?? 'video.mp4').slice(-200), contentType: 'video/mp4', sizeBytes: 0 })),
  )
  await env.VIDEO_IMPORT.createBatch(imports.map((params) => ({ id: params.mediaId, params })))
  return imports.map(({ mediaId, url }) => ({ sourceUrl: url, uploadToken: mediaId }))
}

/** How a download went, waiting for it until `deadline`. */
export async function videoDownload(mediaId: string, deadline: number): Promise<VideoDownload | { ok: false; error: 'in_progress' }> {
  const instance = await env.VIDEO_IMPORT.get(mediaId)
  for (;;) {
    const { status, output } = await instance.status()
    if (status === 'complete') return output as VideoDownload
    if (status === 'errored' || status === 'terminated') return { ok: false, error: 'fetch_failed' }
    if (Date.now() >= deadline) return { ok: false, error: 'in_progress' }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

/** Streams the video into R2, a part at a time. Throws when trying again may help. */
export async function downloadVideo({ brandId, mediaId, url }: VideoImport): Promise<VideoDownload> {
  const fetched = await fetchRemote(url, { accept: 'video/mp4, video/quicktime, */*;q=0.5', timeoutMs: DOWNLOAD_MS })
  if (!fetched.ok) {
    const { error, status = 500 } = fetched
    if (error === 'fetch_failed' && (status >= 500 || status === 429)) throw new ExpectedError(`the host did not send the video: ${fetched.status ?? 'no answer'}`)
    return { ok: false, error }
  }
  const { body, headers } = fetched.response
  if (!body) return { ok: false, error: 'invalid_video' }
  if (Number(headers.get('content-length')) > AGENT_VIDEO_MAX_BYTES) {
    await body.cancel().catch(() => {})
    return { ok: false, error: 'too_large' }
  }

  const reader = body.getReader({ mode: 'byob' })
  /** A whole part, or less at the end of the file, in `buffer`, which each read hands over and gives back. */
  const nextPart = async (buffer: ArrayBuffer) => {
    let filled = 0
    while (filled < DOWNLOAD_PART_BYTES) {
      const { value, done } = await reader.read(new Uint8Array(buffer, filled))
      if (value) buffer = value.buffer
      if (done) break
      filled += value.byteLength
    }
    return new Uint8Array(buffer, 0, filled)
  }
  let upload: R2MultipartUpload | undefined
  let stored = false
  try {
    let part = await nextPart(new ArrayBuffer(DOWNLOAD_PART_BYTES))
    // A web page, such as a share link's, stops here.
    const contentType = sniffVideoType(part)
    if (!contentType) return { ok: false, error: 'invalid_video' }
    upload = await env.MEDIA.createMultipartUpload(mediaKey(brandId, mediaId), { httpMetadata: { contentType } })
    const parts: R2UploadedPart[] = []
    let sizeBytes = 0
    while (part.byteLength) {
      sizeBytes += part.byteLength
      if (sizeBytes > AGENT_VIDEO_MAX_BYTES) return { ok: false, error: 'too_large' }
      parts.push(await upload.uploadPart(parts.length + 1, part))
      if (part.byteLength < DOWNLOAD_PART_BYTES) break
      part = await nextPart(part.buffer)
    }
    await upload.complete(parts)
    stored = true
    return { ok: true, sizeBytes, contentType }
  } finally {
    if (!stored) {
      await reader.cancel().catch(() => {})
      await upload?.abort().catch(() => {})
    }
  }
}

export class VideoImportWorkflow extends WorkflowEntrypoint<Env, VideoImport> {
  async run(event: WorkflowEvent<VideoImport>, step: WorkflowStep): Promise<VideoDownload> {
    try {
      return await step.do('download', DOWNLOAD_STEP, () => downloadVideo(event.payload))
    } catch (error) {
      captureServerException(error, 'workflow', { workflow: event.workflowName })
      console.error('video not downloaded', { mediaId: event.payload.mediaId, error: String(error) })
      return { ok: false, error: 'fetch_failed' }
    }
  }
}
