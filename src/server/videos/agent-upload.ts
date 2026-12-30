// Files an agent uploads to a video (MCP request_video_asset_upload, request_video_draft_upload, request_video_file_upload,
// finalize_video_upload).
// They take the browser's path through ./files.ts, with the differences ../publish/agent-upload.ts has: a signed URL
// stands in for the session, and the server keeps the part etags and reads a draft itself.
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { baseName } from '#/lib/format'
import { AGENT_VIDEO_MAX_BYTES } from '#/lib/publish'
import { videoFilePath, type VideoFileRef } from '#/lib/videos'
import { db } from '#/server/db/client'
import { videoAsset, videoDraft } from '#/server/db/schema'
import { captureServerException } from '#/server/posthog'
import { readVideo, saveEtag, sentParts, signedParts, toJpeg } from '#/server/publish/agent-upload'
import { PART_BYTES, partCount } from '#/server/publish/media'
import { verifyUntil } from '#/server/signing'
import type { Actor } from '#/server/social/connect'
import {
  clearFile,
  completeAssetUpload,
  completeDraftUpload,
  createDraft,
  createDraftInput,
  dropParts,
  findFile,
  joinParts,
  openedFile,
  ownedFile,
  partsPrefix,
  saveDraftPoster,
  featureOn,
  startAssetUpload,
  startAssetUploadInput,
  startDraftUploadInput,
  storePart,
  videoFileInput,
  type uploadVideoPartInput,
} from './files'

const PART_PURPOSE = 'glendy video file part put v1'
/** Names the object too, which is new for another file in the same place: a command still sending the old one stops there. */
const signedText = (file: { type: VideoFileRef['type']; id: string; objectKey: string }) => `${file.type}/${file.id}/${file.objectKey}`
/** The media container downloads a whole video to its own disk, which holds a published one's size. */
const MAX_READ_BYTES = AGENT_VIDEO_MAX_BYTES

const localPath = z.string().trim().min(1).max(1024).describe('The local path of the file, or its name. uploadCommand uses it as the path to upload.')

export const requestAssetUploadInput = startAssetUploadInput.extend({ fileName: localPath })
export const requestDraftUploadInput = createDraftInput.extend({ fileName: localPath })
export const requestFileUploadInput = videoFileInput.extend({ fileName: localPath, sizeBytes: startDraftUploadInput.shape.sizeBytes })

const storedName = (path: string) => baseName(path).slice(-255)
const allParts = (sizeBytes: number) => Array.from({ length: partCount(sizeBytes) }, (_, i) => i + 1)

/**
 * Signs the URL that takes the parts of an unfinished file, with the numbers of those not here yet: the first time, or to
 * go on with an upload that stopped. A file of another size, such as a cut exported again, starts over.
 */
export async function requestFileUpload(actor: Actor, { fileName: path, sizeBytes, ...ref }: z.infer<typeof requestFileUploadInput>) {
  let file = await ownedFile(actor, ref)
  if (!file) return { ok: false, error: 'not_found' } as const
  if (file.status === 'ready') return { ok: false, error: 'already_uploaded' } as const
  if (file.sizeBytes !== sizeBytes) file = await clearFile(file, { sizeBytes, fileName: storedName(path) })
  // Joined, and not finalized yet: nothing is left to send.
  const joined = file && !file.uploadId && (await env.MEDIA.head(file.objectKey))
  if (file && !joined) file = await openedFile(file)
  // Another request finished it, or put another file here, in the meantime.
  if (!file || (!joined && !file.uploadId) || file.sizeBytes !== sizeBytes) return { ok: false, error: 'not_found' } as const
  const { missingParts } = joined ? { missingParts: [] } : await sentParts(partsPrefix(file), partCount(sizeBytes))
  const opened = { ok: true, ...ref, partBytes: PART_BYTES, partCount: partCount(sizeBytes), missingParts } as const
  return { ...opened, ...(await signedParts(PART_PURPOSE, signedText(file), `${videoFilePath(ref)}/parts/`, path, opened, Date.now(), missingParts)) }
}

/** Adds an asset to the video, and signs the URL its parts go to. */
export async function requestAssetUpload(actor: Actor, input: z.infer<typeof requestAssetUploadInput>) {
  const { fileName, sizeBytes } = input
  const opened = await startAssetUpload(actor, { ...input, fileName: storedName(fileName) })
  return opened.ok ? requestFileUpload(actor, { type: 'asset', fileId: opened.fileId, fileName, sizeBytes }) : opened
}

/** Makes a cut the video's next version, and signs the URL its parts go to. */
export async function requestDraftUpload(actor: Actor, input: z.infer<typeof requestDraftUploadInput>) {
  const { fileName, sizeBytes } = input
  const made = await createDraft(actor, { ...input, fileName: storedName(fileName) })
  if (!made.ok) return made
  const upload = await requestFileUpload(actor, { type: 'draft', fileId: made.draft.id, fileName, sizeBytes })
  return upload.ok ? { ...upload, versionNumber: made.draft.versionNumber } : upload
}

/** Stores one part PUT to a signed part URL, for the file's owner. */
export async function receiveVideoFilePart(input: z.infer<typeof uploadVideoPartInput>, url: string, body: ReadableStream, now = Date.now()) {
  const query = new URL(url).searchParams
  const file = await findFile(input)
  if (!file || !(await verifyUntil(PART_PURPOSE, signedText(file), query.get('expires') ?? '', query.get('sig') ?? '', now))) return { ok: false, error: 'forbidden' } as const
  if (!(await featureOn(file))) return { ok: false, error: 'not_found' } as const
  const stored = await storePart(file, input, body)
  if (stored.ok) await saveEtag(partsPrefix(file), stored.part)
  return stored
}

/**
 * Joins the parts sent to a signed URL, reads a draft's length, size and poster from the file, and completes the upload.
 * Safe to repeat at any point: a joined file is not joined again, and a finished one is returned as it is.
 */
export async function finalizeVideoFileUpload(actor: Actor, ref: z.infer<typeof videoFileInput>) {
  const file = await ownedFile(actor, ref)
  if (!file) return { ok: false, error: 'not_found' } as const
  const notUploaded = (missingParts: number[]) => ({ ok: false, error: 'not_uploaded', missingParts }) as const
  if (file.uploadId) {
    const { parts, missingParts } = await sentParts(partsPrefix(file), partCount(file.sizeBytes))
    if (missingParts.length) return notUploaded(missingParts)
    // Not open any more: R2 did not have those parts, so all of them go again.
    if (!(await joinParts(file, parts))) return (await findFile(ref))?.uploadId ? ({ ok: false, error: 'bad_part' } as const) : notUploaded(allParts(file.sizeBytes))
    const table = ref.type === 'asset' ? videoAsset : videoDraft
    await db.update(table).set({ uploadId: null }).where(and(eq(table.id, file.id), eq(table.uploadId, file.uploadId)))
    await dropParts(file)
  } else if (file.status === 'uploading' && !(await env.MEDIA.head(file.objectKey))) return notUploaded(allParts(file.sizeBytes))
  if (ref.type === 'asset') return completeAssetUpload(actor, { fileId: file.id, parts: [] })
  if (file.status === 'uploading' && file.sizeBytes <= MAX_READ_BYTES) {
    let facts: Awaited<ReturnType<typeof readVideo>>
    try {
      facts = await readVideo(file.objectKey)
    } catch (error) {
      console.error('draft not read', { fileId: file.id, error: String(error) })
      captureServerException(error, 'mcp_tool')
      return { ok: false, error: 'processing_failed' } as const
    }
    if (!facts) {
      await clearFile(file)
      return { ok: false, error: 'invalid_video' } as const
    }
    const { poster, ...size } = facts
    // The list shows a play tile without a poster.
    await toJpeg(poster, 480).then((jpeg) => saveDraftPoster(actor, file.id, jpeg)).catch((error: unknown) => console.warn('draft poster not saved', { fileId: file.id, error: String(error) }))
    await db.update(videoDraft).set(size).where(and(eq(videoDraft.id, file.id), eq(videoDraft.objectKey, file.objectKey)))
  }
  return completeDraftUpload(actor, { fileId: file.id, parts: [] })
}
