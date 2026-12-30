// The files of a video: its assets (anything used to make it) and its drafts (finished cuts, v1, v2, …). Both upload the
// way ../publish/media.ts does, as an R2 multipart upload with one Worker request per part, and are served with Range.
import { env } from 'cloudflare:workers'
import { and, asc, eq, inArray, isNull, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { siteConfig } from '#/lib/site'
import { assetKindOf, VIDEO_FILE_TYPES, videoFilePath, videoPosterPath, type VideoFileRef } from '#/lib/videos'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brandMember, video, VIDEO_ASSET_KINDS, videoAsset, videoComment, videoDraft } from '#/server/db/schema'
import { flagEnabledForUser } from '#/server/feature-flags'
import { completeUploadInput, isPosterJpeg, PART_BYTES, partCount, partSize, uploadPartInput, type UploadPartResult } from '#/server/publish/media'
import { r2FileResponse } from '#/server/r2-file'
import { attachment, INERT_FILE } from '#/server/r2-response'
import { signUntil, verifyUntil } from '#/server/signing'
import { ASSET_VIEW, DRAFT_VIEW, mayOpen, ownedVideo, videoIdInput, type VideoActor } from './videos'

const NOT_FOUND = { ok: false, error: 'not_found' } as const
/** R2 takes at most 10,000 parts. */
const MAX_BYTES = PART_BYTES * 10_000

const tableOf = (type: VideoFileRef['type']) => (type === 'asset' ? videoAsset : videoDraft) as typeof videoAsset

/** An asset or a draft with its brand. The columns read here are the same in both tables (videoFile in the schema). */
export async function findFile({ type, fileId }: VideoFileRef) {
  const file = tableOf(type)
  const found = await db
    .select({
      id: file.id,
      videoId: file.videoId,
      brandId: video.brandId,
      fileName: file.fileName,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      durationMs: file.durationMs,
      status: file.status,
      objectKey: file.objectKey,
      uploadId: file.uploadId,
    })
    .from(file)
    .innerJoin(video, eq(video.id, file.videoId))
    .where(eq(file.id, fileId))
    .get()
  return found && { ...found, type }
}
type StoredFile = NonNullable<Awaited<ReturnType<typeof findFile>>>

const mayUse = async (actor: VideoActor, file: StoredFile) =>
  mayOpen(actor, file.videoId) && Boolean(await requireBrand(actor.userId, file.brandId)) && (await flagEnabledForUser('videoEditing', actor.userId))

/** The file, if the actor is in its brand and the feature is on for them. */
export async function ownedFile(actor: VideoActor, ref: VideoFileRef) {
  const file = await findFile(ref)
  return file && (await mayUse(actor, file)) ? file : undefined
}

const fact = (max: number) => z.number().int().positive().max(max).nullable().default(null)
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .default(null)
    .transform((value) => value || null)

const fileInput = videoIdInput.extend({
  fileName: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().positive().max(MAX_BYTES).describe("The file's exact size in bytes."),
  durationMs: fact(Number.MAX_SAFE_INTEGER).describe('Length in milliseconds, if you know it.'),
  width: fact(100_000).describe('Width in pixels, if you know it.'),
  height: fact(100_000).describe('Height in pixels, if you know it.'),
})
const contentType = z
  .string()
  .max(127)
  .regex(/^[\w.+-]+\/[\w.+-]+$/)

/** `kind` follows from the content type when omitted. */
export const startAssetUploadInput = fileInput.extend({
  contentType: contentType.default('application/octet-stream').describe('MIME type, such as video/quicktime or audio/wav.'),
  kind: z.enum(VIDEO_ASSET_KINDS).optional().describe('What the file is to the video. Omit to read it from contentType.'),
  notes: text(2000).describe('A note about the file.'),
})
export const startDraftUploadInput = fileInput.extend({
  contentType: contentType.startsWith('video/').describe('MIME type of the video, such as video/mp4.'),
  title: text(120).describe('A name for this version.'),
  changeNote: text(5000).describe('What changed since the version before.'),
})

/** The object a new file of the video will be, under the brand, so deleting a brand's files stays one prefix delete. */
const keyFor = (owned: { id: string; brandId: string }, type: VideoFileRef['type'], id: string) => `brands/${owned.brandId}/videos/${owned.id}/${type}s/${id}`

async function openUpload(actor: VideoActor, type: VideoFileRef['type'], input: { videoId: string; contentType: string; sizeBytes: number }) {
  const owned = await ownedVideo(actor, input.videoId)
  if (!owned) return undefined
  const id = crypto.randomUUID()
  const objectKey = keyFor(owned, type, id)
  const { uploadId } = await env.MEDIA.createMultipartUpload(objectKey, { httpMetadata: { contentType: input.contentType } })
  return {
    row: { id, objectKey, uploadId, status: 'uploading' as const },
    result: { ok: true, fileId: id, partBytes: PART_BYTES, partCount: partCount(input.sizeBytes) } as const,
  }
}

/** Opens an asset's upload. The client sends each part to `uploadVideoPart`, then calls `completeAssetUpload`. */
export async function startAssetUpload(actor: VideoActor, input: z.infer<typeof startAssetUploadInput>) {
  const upload = await openUpload(actor, 'asset', input)
  if (!upload) return NOT_FOUND
  await db.insert(videoAsset).values({ ...input, ...upload.row, kind: input.kind ?? assetKindOf(input.contentType) })
  return upload.result
}

/** Opens a draft's upload. It gets its version number from `completeDraftUpload`. */
export async function startDraftUpload(actor: VideoActor, input: z.infer<typeof startDraftUploadInput>) {
  const upload = await openUpload(actor, 'draft', input)
  if (!upload) return NOT_FOUND
  await db.insert(videoDraft).values({ ...input, ...upload.row })
  return upload.result
}

/** The video's latest version, read inside the statement that takes the next number, so two drafts never share one. */
const latest = (videoId: string, column: 'version_number' | 'id') =>
  sql`(SELECT d.${sql.identifier(column)} FROM video_draft d WHERE d.video_id = ${videoId} AND d.version_number IS NOT NULL ORDER BY d.version_number DESC LIMIT 1)`
const nextVersion = (videoId: string) => sql`coalesce(${latest(videoId, 'version_number')}, 0) + 1`

export const createDraftInput = startDraftUploadInput.extend({
  prompt: text(20_000).describe(
    `The creator's own words that led to this version, copied exactly from your chat. Don't summarize, translate or correct them. Several messages: all of them, in order, with a blank line between. Review comments go in commentIds instead. Leave out prompts copied from ${siteConfig.name}, passwords, keys and other secrets, private content that isn't about the video, and long pasted material, with […] where something is missing. Everyone in the brand's team can read it. Omit it if you don't have their words. Never write it yourself.`,
  ),
  commentIds: z
    .array(z.string().min(1))
    .max(500)
    .default([])
    .describe('The review comments you were told to address in this version: the id of each thread from list_video_comments, not of a reply. The page lists them with the prompt. comment_not_found names the ids that start no thread on this video.'),
  requestId: z.uuid().optional().describe('Optional UUID. Send the same one when you retry, so it makes no second version.'),
})

/** Makes a cut the video's next version before its file is here, so it can be reviewed while the file is on its way. */
export async function createDraft(actor: VideoActor, { requestId: id = crypto.randomUUID(), ...input }: z.infer<typeof createDraftInput>) {
  const owned = await ownedVideo(actor, input.videoId)
  if (!owned) return NOT_FOUND
  if (input.commentIds.length) {
    const found = await db.select({ id: videoComment.id }).from(videoComment).innerJoin(videoDraft, eq(videoDraft.id, videoComment.draftId)).where(and(eq(videoDraft.videoId, owned.id), isNull(videoComment.parentId)))
    const threads = new Set(found.map((comment) => comment.id))
    const commentIds = input.commentIds.filter((commentId) => !threads.has(commentId))
    if (commentIds.length) return { ok: false, error: 'comment_not_found', commentIds } as const
  }
  await db.batch([
    db
      .insert(videoDraft)
      .values({ ...input, id, objectKey: keyFor(owned, 'draft', id), status: 'uploading', versionNumber: nextVersion(owned.id), parentDraftId: latest(owned.id, 'id') })
      .onConflictDoNothing({ target: videoDraft.id }),
    touch(owned.id),
  ])
  const draft = await db.select(DRAFT_VIEW).from(videoDraft).where(and(eq(videoDraft.id, id), eq(videoDraft.videoId, owned.id))).get()
  return draft ? ({ ok: true, draft } as const) : NOT_FOUND
}

export const videoFileInput = z.object({
  type: z.enum(VIDEO_FILE_TYPES).describe('asset for a project file, draft for a finished cut.'),
  fileId: z.string().min(1).describe("The asset's or draft's id from get_video, or the fileId its upload request returned."),
})
export const uploadVideoPartInput = uploadPartInput.omit({ mediaId: true }).extend(videoFileInput.shape)

/** Stores one part. Sending a part again replaces it, so a retried request is safe. */
export async function uploadVideoPart(actor: VideoActor, input: z.infer<typeof uploadVideoPartInput>, body: ReadableStream): Promise<UploadPartResult> {
  const file = await ownedFile(actor, input)
  return file ? storePart(file, input, body) : NOT_FOUND
}

/** Stores one part of a file the caller has checked: that the actor may use it, or that its URL is signed. */
export async function storePart(file: StoredFile, { partNumber, contentLength }: z.infer<typeof uploadVideoPartInput>, body: ReadableStream): Promise<UploadPartResult> {
  if (!file.uploadId) return NOT_FOUND
  if (partNumber > partCount(file.sizeBytes) || contentLength !== partSize(file.sizeBytes, partNumber)) return { ok: false, error: 'bad_part' }
  try {
    const { etag } = await env.MEDIA.resumeMultipartUpload(file.objectKey, file.uploadId).uploadPart(partNumber, body)
    return { ok: true, part: { partNumber, etag } }
  } catch (error) {
    if (!isGone(error)) throw error
    await forgetUpload(file)
    return { ok: false, error: 'upload_expired' }
  }
}

/** Where the etags of a file's parts are kept while an agent sends them. Beside the file: staging/ is emptied every day. */
export const partsPrefix = (file: { objectKey: string }) => `${file.objectKey}.parts/`

/** Deletes the etags. */
export async function dropParts(file: { objectKey: string; sizeBytes: number }) {
  const keys = Array.from({ length: partCount(file.sizeBytes) }, (_, i) => `${partsPrefix(file)}${i + 1}`)
  // R2 deletes at most 1,000 keys a call.
  for (let i = 0; i < keys.length; i += 1000) await env.MEDIA.delete(keys.slice(i, i + 1000))
}

/** R2's NoSuchUpload, as it drops an unfinished upload after 7 days, and InvalidPart, for a part it has no longer. */
const isGone = (error: unknown) => /\(1002[45]\)/.test(String(error))

/** Leaves a file as if none of it was sent. The etags go first: with an upload still on the row, stopping here is repaired by the next call. */
export async function forgetUpload(file: StoredFile) {
  await dropParts(file)
  const table = tableOf(file.type)
  if (file.uploadId) await db.update(table).set({ uploadId: null }).where(and(eq(table.id, file.id), eq(table.uploadId, file.uploadId)))
}

/** Makes room for another file in this one's place. Under a new key: the ffmpeg container keeps its copy of a video by key. */
export async function clearFile(file: StoredFile, next: { fileName?: string; sizeBytes?: number } = {}) {
  const table = tableOf(file.type)
  const fresh = { ...next, objectKey: file.objectKey.replace(/[^/]+$/, crypto.randomUUID()), uploadId: null, durationMs: null, width: null, height: null }
  // Only the file it was asked about: by now another request may have put the right one here.
  const [cleared] = await db.update(table).set(fresh).where(and(eq(table.id, file.id), eq(table.objectKey, file.objectKey), eq(table.status, 'uploading'))).returning({ id: table.id })
  if (cleared) {
    await env.MEDIA.delete(file.objectKey)
    await dropParts(file)
  }
  return findFile({ type: file.type, fileId: file.id })
}

/** The unfinished file with an upload open for it, a new one when it has none. */
export async function openedFile(file: StoredFile) {
  if (file.uploadId) return file
  const table = tableOf(file.type)
  const { uploadId } = await env.MEDIA.createMultipartUpload(file.objectKey, { httpMetadata: { contentType: file.contentType } })
  await db.update(table).set({ uploadId }).where(and(eq(table.id, file.id), isNull(table.uploadId), eq(table.status, 'uploading')))
  // Another request may have opened one first. R2 drops the spare by itself.
  return findFile({ type: file.type, fileId: file.id })
}

export const completeVideoUploadInput = completeUploadInput.omit({ mediaId: true }).extend({ fileId: z.string().min(1) })
type CompleteInput = z.infer<typeof completeVideoUploadInput>

/** Joins the parts in R2. True as well when an earlier call joined them and stopped before it saved the row, and false for a file never sent. */
export async function joinParts(file: StoredFile, sent: CompleteInput['parts']) {
  if (!file.uploadId) return file.status === 'ready' || (await env.MEDIA.head(file.objectKey)) !== null
  const parts = [...sent].sort((a, b) => a.partNumber - b.partNumber)
  if (parts.length !== partCount(file.sizeBytes) || parts.some((p, i) => p.partNumber !== i + 1)) return false
  try {
    await env.MEDIA.resumeMultipartUpload(file.objectKey, file.uploadId).complete(parts)
    return true
  } catch (error) {
    if (await env.MEDIA.head(file.objectKey)) return true
    if (isGone(error)) await forgetUpload(file)
    console.error('video file parts did not join', { fileId: file.id, error: String(error) })
    return false
  }
}

export const touch = (videoId: string) => db.update(video).set({ updatedAt: new Date() }).where(eq(video.id, videoId))
const READY = { status: 'ready', uploadId: null } as const

/** Finishes an asset's upload. Completing one that is already complete returns it again. */
export async function completeAssetUpload(actor: VideoActor, { fileId, parts }: CompleteInput) {
  const file = await ownedFile(actor, { type: 'asset', fileId })
  if (!file) return NOT_FOUND
  if (!(await joinParts(file, parts))) return { ok: false, error: 'bad_part' } as const
  if (file.status === 'uploading') await db.batch([db.update(videoAsset).set(READY).where(and(eq(videoAsset.id, fileId), eq(videoAsset.objectKey, file.objectKey))), touch(file.videoId)])
  const asset = await db.select(ASSET_VIEW).from(videoAsset).where(eq(videoAsset.id, fileId)).get()
  return asset ? ({ ok: true, asset } as const) : NOT_FOUND
}

/** Finishes a draft's upload and makes it the video's next version, unless it is one already. Completing it again returns it, version unchanged. */
export async function completeDraftUpload(actor: VideoActor, { fileId, parts }: CompleteInput) {
  const file = await ownedFile(actor, { type: 'draft', fileId })
  if (!file) return NOT_FOUND
  if (!(await joinParts(file, parts))) return { ok: false, error: 'bad_part' } as const
  if (file.status === 'uploading') {
    await db.batch([
      db
        .update(videoDraft)
        .set({
          ...READY,
          versionNumber: sql`coalesce(${videoDraft.versionNumber}, ${nextVersion(file.videoId)})`,
          parentDraftId: sql`CASE WHEN ${videoDraft.versionNumber} IS NULL THEN ${latest(file.videoId, 'id')} ELSE ${videoDraft.parentDraftId} END`,
        })
        .where(and(eq(videoDraft.id, fileId), eq(videoDraft.objectKey, file.objectKey), eq(videoDraft.status, 'uploading'))),
      touch(file.videoId),
    ])
  }
  const draft = await db.select(DRAFT_VIEW).from(videoDraft).where(eq(videoDraft.id, fileId)).get()
  return draft ? ({ ok: true, draft } as const) : NOT_FOUND
}

export const deleteAssetInput = z.object({ assetId: z.string().min(1).describe('Asset id from get_video or list_video_assets.') })

/** Removes an asset for good: its file, or its unfinished upload, then its row. */
export async function deleteAsset(actor: VideoActor, { assetId }: z.infer<typeof deleteAssetInput>) {
  const file = await ownedFile(actor, { type: 'asset', fileId: assetId })
  if (!file) return NOT_FOUND
  // R2 drops an unfinished upload by itself after 7 days, so a failed abort is not worth keeping the row for.
  if (file.uploadId) await env.MEDIA.resumeMultipartUpload(file.objectKey, file.uploadId).abort().catch(() => {})
  await env.MEDIA.delete(file.objectKey)
  await dropParts(file)
  await db.batch([db.delete(videoAsset).where(eq(videoAsset.id, assetId)), touch(file.videoId)])
  return { ok: true } as const
}

/** Saves a draft's poster, a small JPEG of one frame. Saving it again replaces it. */
export async function saveDraftPoster(actor: VideoActor, draftId: string, jpeg: ArrayBuffer) {
  const file = await ownedFile(actor, { type: 'draft', fileId: draftId })
  if (!file) return NOT_FOUND
  if (!isPosterJpeg(jpeg)) return { ok: false, error: 'bad_poster' } as const
  const posterKey = `${file.objectKey}.poster.jpg`
  await env.MEDIA.put(posterKey, jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
  await db.update(videoDraft).set({ posterKey }).where(eq(videoDraft.id, draftId))
  return { ok: true } as const
}

const URL_PURPOSE = 'glendy video file url v1'
const URL_TTL_S = 60 * 60
const signedText = ({ type, fileId }: VideoFileRef) => `${type}/${fileId}`

/** A URL that serves the file to anyone holding it, for an hour, and one for a draft's poster. For a client without the owner's session. */
export async function getVideoFileUrl(actor: VideoActor, ref: z.infer<typeof videoFileInput>) {
  const file = await ownedFile(actor, ref)
  if (!file) return NOT_FOUND
  if (file.status !== 'ready') return { ok: false, error: 'not_uploaded' } as const
  const { expires, sig } = await signUntil(URL_PURPOSE, signedText(ref), URL_TTL_S)
  const signed = (path: string) => `${new URL(path, env.BETTER_AUTH_URL)}?${new URLSearchParams({ expires: String(expires), sig })}`
  return { ok: true, url: signed(videoFilePath(ref)), posterUrl: ref.type === 'draft' ? signed(videoPosterPath(ref.fileId)) : null, expiresAt: new Date(expires * 1000) } as const
}

/** Whether the feature is still on for anyone in the file's brand. A signed URL names no user, and must stop working when it is turned off. */
export async function featureOn({ brandId }: { brandId: string }) {
  const members = await db.select({ userId: brandMember.userId }).from(brandMember).where(eq(brandMember.brandId, brandId)).orderBy(asc(brandMember.createdAt))
  for (const { userId } of members) if (await flagEnabledForUser('videoEditing', userId)) return true
  return false
}

/** The file and whether the URL is signed, if it is signed or the actor may use the file. */
async function servedFile(actor: VideoActor | null, ref: VideoFileRef, request: Request, now?: number) {
  const query = new URL(request.url).searchParams
  const signed = await verifyUntil(URL_PURPOSE, signedText(ref), query.get('expires') ?? '', query.get('sig') ?? '', now)
  const file = await findFile(ref)
  if (!file || !(signed ? await featureOn(file) : actor && (await mayUse(actor, file)))) return undefined
  return { ...file, signed }
}

export const notFound = () => new Response('Not found', { status: 404 })

/** The bytes of a file the caller has checked, with Range so a player can seek. `?download=1` sends it under its file name. */
export async function fileResponse(file: { status: string; objectKey: string; fileName: string }, request: Request, cacheControl: string) {
  if (file.status !== 'ready') return notFound()
  const headers = new Headers({
    ...INERT_FILE,
    'cache-control': cacheControl,
    ...(isDownload(request) ? { 'content-disposition': attachment(file.fileName) } : {}),
  })
  return (await r2FileResponse(env.MEDIA, file.objectKey, request.headers.get('range'), headers)) ?? notFound()
}
export const isDownload = (request: Request) => new URL(request.url).searchParams.get('download') === '1'

/** The poster of a draft the caller has checked. */
export async function posterResponse({ objectKey }: { objectKey: string }, cacheControl: string) {
  return (await r2FileResponse(env.MEDIA, `${objectKey}.poster.jpg`, null, new Headers({ ...INERT_FILE, 'cache-control': cacheControl }))) ?? notFound()
}

/** For a file reached by a link that can end: nothing may keep a copy. */
export const NO_COPY = 'private, no-store'

/** Serves a file to its owner or to a signed URL. */
export async function serveVideoFile(actor: VideoActor | null, ref: VideoFileRef, request: Request, now?: number) {
  const file = await servedFile(actor, ref, request, now)
  // A file never changes.
  return file ? fileResponse(file, request, file.signed ? NO_COPY : 'private, max-age=31536000, immutable') : notFound()
}

/** Serves a draft's poster to its owner or to a signed URL. */
export async function serveDraftPoster(actor: VideoActor | null, draftId: string, request: Request) {
  const file = await servedFile(actor, { type: 'draft', fileId: draftId }, request)
  return file ? posterResponse(file, file.signed ? NO_COPY : 'private, max-age=3600') : notFound()
}

// R2 drops an unfinished multipart upload after 7 days. A draft that is a version stays: it has a place in the history, and
// comments, and its file can be sent again.
const KEEP_UNFINISHED_MS = 7 * 86_400_000

/** Removes files whose upload never finished (called from the scheduled Worker cron). */
export async function pruneVideoFiles(now = new Date()) {
  for (const [type, only] of [['asset', undefined], ['draft', isNull(videoDraft.versionNumber)]] as const) {
    const table = tableOf(type)
    const stale = await db
      .select({ id: table.id, objectKey: table.objectKey, sizeBytes: table.sizeBytes })
      .from(table)
      .where(and(eq(table.status, 'uploading'), lt(table.createdAt, new Date(now.getTime() - KEEP_UNFINISHED_MS)), only))
      .limit(90)
    if (!stale.length) continue
    // A completion that stopped after joining the parts left the file. Files go first, so a failed delete is tried again.
    await env.MEDIA.delete(stale.flatMap((row) => [row.objectKey, `${row.objectKey}.poster.jpg`]))
    for (const row of stale) await dropParts(row)
    await db.delete(table).where(inArray(table.id, stale.map((row) => row.id)))
  }
}
