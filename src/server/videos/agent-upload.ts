// Files an agent uploads to a video (MCP request_video_asset_upload, request_video_draft_upload, finalize_video_upload).
// They take the browser's path through ./files.ts, with the differences ../publish/agent-upload.ts has: a signed URL
// stands in for the session, and the server keeps the part etags and reads a draft itself.
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { baseName } from '#/lib/format'
import { MEDIA_TYPES } from '#/lib/publish'
import { videoFilePath, type VideoFileRef } from '#/lib/videos'
import { db } from '#/server/db/client'
import { videoAsset, videoDraft } from '#/server/db/schema'
import { captureServerException } from '#/server/posthog'
import { etagPrefix, readVideo, saveEtag, sentParts, signedParts, toJpeg } from '#/server/publish/agent-upload'
import { partCount } from '#/server/publish/media'
import { verifyUntil } from '#/server/signing'
import type { Actor } from '#/server/social/connect'
import {
  completeAssetUpload,
  completeDraftUpload,
  findFile,
  joinParts,
  ownedFile,
  saveDraftPoster,
  startAssetUpload,
  startAssetUploadInput,
  startDraftUpload,
  startDraftUploadInput,
  uploadVideoPart,
  type uploadVideoPartInput,
  type videoFileInput,
} from './files'

const PART_PURPOSE = 'glendy video file part put v1'
const signedText = ({ type, fileId }: VideoFileRef) => `${type}/${fileId}`
/** The media container downloads a whole video to its own disk, which holds a published one's size. */
const MAX_READ_BYTES = MEDIA_TYPES.video.maxBytes

const localPath = z.string().trim().min(1).max(1024).describe('The local path of the file, or its name. uploadCommand uses it as the path to upload.')

export const requestAssetUploadInput = startAssetUploadInput.extend({ fileName: localPath })
export const requestDraftUploadInput = startDraftUploadInput.extend({ fileName: localPath })

async function signed<T extends { fileId: string; partBytes: number; partCount: number }>(type: VideoFileRef['type'], path: string, opened: T) {
  const ref = { type, fileId: opened.fileId }
  return { ...opened, type, ...(await signedParts(PART_PURPOSE, signedText(ref), `${videoFilePath(ref)}/parts/`, path, opened)) }
}
const storedName = (path: string) => baseName(path).slice(-255)

/** Opens an asset's upload and signs the URL its parts go to. */
export async function requestAssetUpload(actor: Actor, input: z.infer<typeof requestAssetUploadInput>) {
  const opened = await startAssetUpload(actor, { ...input, fileName: storedName(input.fileName) })
  return opened.ok ? signed('asset', input.fileName, opened) : opened
}

/** Opens a draft's upload and signs the URL its parts go to. */
export async function requestDraftUpload(actor: Actor, input: z.infer<typeof requestDraftUploadInput>) {
  const opened = await startDraftUpload(actor, { ...input, fileName: storedName(input.fileName) })
  return opened.ok ? signed('draft', input.fileName, opened) : opened
}

/** Stores one part PUT to a signed part URL, for the file's owner. */
export async function receiveVideoFilePart(input: z.infer<typeof uploadVideoPartInput>, url: string, body: ReadableStream, now = Date.now()) {
  const query = new URL(url).searchParams
  if (!(await verifyUntil(PART_PURPOSE, signedText(input), query.get('expires') ?? '', query.get('sig') ?? '', now))) return { ok: false, error: 'forbidden' } as const
  const file = await findFile(input)
  if (!file) return { ok: false, error: 'not_found' } as const
  const stored = await uploadVideoPart({ userId: file.ownerUserId }, input, body)
  // The bucket's lifecycle rule on staging/ removes the etags after a day.
  if (stored.ok) await saveEtag(etagPrefix(file.brandId, file.id), stored.part)
  return stored
}

/**
 * Joins the parts sent to a signed URL, reads a draft's length, size and poster from the file, and completes the upload.
 * Safe to repeat at any point: a joined file is not joined again, and a finished one is returned as it is. A draft can't
 * be deleted, so one that isn't read as a video never becomes a version.
 */
export async function finalizeVideoFileUpload(actor: Actor, ref: z.infer<typeof videoFileInput>) {
  const file = await ownedFile(actor, ref)
  if (!file) return { ok: false, error: 'not_found' } as const
  if (file.uploadId) {
    const { parts, missingParts } = await sentParts(etagPrefix(file.brandId, file.id), partCount(file.sizeBytes))
    if (missingParts.length) return { ok: false, error: 'not_uploaded', missingParts } as const
    if (!(await joinParts(file, parts))) return { ok: false, error: 'bad_part' } as const
    const joined = { uploadId: null }
    await (ref.type === 'asset' ? db.update(videoAsset).set(joined).where(eq(videoAsset.id, file.id)) : db.update(videoDraft).set(joined).where(eq(videoDraft.id, file.id)))
  }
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
    if (!facts) return { ok: false, error: 'invalid_video' } as const
    const { poster, ...size } = facts
    // The list shows a play tile without a poster.
    await toJpeg(poster, 480).then((jpeg) => saveDraftPoster(actor, file.id, jpeg)).catch((error: unknown) => console.warn('draft poster not saved', { fileId: file.id, error: String(error) }))
    await db.update(videoDraft).set(size).where(eq(videoDraft.id, file.id))
  }
  return completeDraftUpload(actor, { fileId: file.id, parts: [] })
}
