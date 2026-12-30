// Uploads of any type and size: the files on comments. A file is sent in parts, as ../videos/files.ts does, and is a
// library row from the start, `uploading` until its parts are joined: by finishUploads as a slide comment is sent with it,
// or by finishUpload for a file on a video's comment, which is linked first. The server keeps the parts' etags, so the
// browser and an agent's shell send a file the same way. Opening one is here too: for the web app, and for an agent,
// with what is said and shown in a video.
import { env } from 'cloudflare:workers'
import { and, asc, eq, gte, sql } from 'drizzle-orm'
import { z } from 'zod'
import { newId } from '#/lib/carousel-doc'
import { baseName } from '#/lib/format'
import { uploadPartsPath, uploadPath } from '#/lib/uploads'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brandAsset, brandAssetAnalysis, brandAssetStoryboard, brandAssetTranscript, type BRAND_ASSET_KINDS } from '#/server/db/schema'
import { readImageForModel } from '#/server/images'
import { saveEtag, sentParts, signedParts } from '#/server/publish/agent-upload'
import { PART_BYTES, partCount, partSize, uploadPartInput, type UploadPartResult } from '#/server/publish/media'
import { r2FileResponse } from '#/server/r2-file'
import { attachment, INERT_FILE } from '#/server/r2-response'
import { signUntil, verifyUntil } from '#/server/signing'
import { dropParts, partsPrefix } from '#/server/videos/files'
import { displayName, startAnalysis } from './analysis'
import { brandAssetRow, MAX_BRAND_ASSET_BYTES } from './assets'

type Actor = { userId: string }
type Row = typeof brandAsset.$inferSelect

const NOT_FOUND = { ok: false, error: 'not_found' } as const
/** R2 takes at most 10,000 parts. */
const MAX_BYTES = PART_BYTES * 10_000

const file = z.object({
  fileName: z.string().trim().min(1).max(1024),
  contentType: z
    .string()
    .max(127)
    .regex(/^[\w.+-]+\/[\w.+-]+$/)
    .describe("MIME type, such as image/png or video/mp4. application/octet-stream when you can't tell."),
  sizeBytes: z.number().int().positive().max(MAX_BYTES).describe("The file's exact size in bytes."),
})
export const localFiles = z
  .array(file.extend({ fileName: file.shape.fileName.describe('The local path of the file. uploadCommand reads it from there.') }))
  .min(1)
  .max(50)

/** A photo can go on a slide, so it is a picture that a browser and the slide renderer can draw. */
function kindOf(contentType: string, sizeBytes: number): (typeof BRAND_ASSET_KINDS)[number] {
  if (/^image\/(png|jpe?g|webp|gif|avif|hei[cf])$/i.test(contentType) && sizeBytes <= MAX_BRAND_ASSET_BYTES) return 'photo'
  return /^video\//i.test(contentType) ? 'video' : 'file'
}

export const startUploadInput = file.extend({ brandId: z.string().min(1), uploadId: z.string().regex(/^as_[0-9a-f]{12}$/) })

/** Opens a file's upload under the id the client chose. Opening it again is fine. */
export async function startUpload(actor: Actor, input: z.input<typeof startUploadInput>) {
  const { uploadId: id, brandId, contentType, sizeBytes, ...rest } = startUploadInput.parse(input)
  if (!(await requireBrand(actor, brandId))) return NOT_FOUND
  const kind = kindOf(contentType, sizeBytes)
  const row = { ...brandAssetRow(actor, { id, brandId, contentType, sizeBytes, fileName: baseName(rest.fileName).slice(-255) }, 'uploading'), kind }
  const { uploadId } = await env.MEDIA.createMultipartUpload(row.r2Key, { httpMetadata: { contentType } })
  // Already open: R2 drops the spare upload by itself.
  await db.insert(brandAsset).values({ ...row, uploadId }).onConflictDoNothing()
  const saved = await db.select({ brandId: brandAsset.brandId, sizeBytes: brandAsset.sizeBytes }).from(brandAsset).where(eq(brandAsset.id, id)).get()
  if (saved?.brandId !== brandId || saved.sizeBytes !== sizeBytes) return { ok: false, error: 'id_taken' } as const
  return { ok: true, uploadId: id, partBytes: PART_BYTES, partCount: partCount(sizeBytes) } as const
}

const PART_PURPOSE = 'glendy upload part put v1'

/** Opens an upload for each of an agent's local files, and signs the URL its parts go to. */
export async function requestUploads(actor: Actor, brandId: string, files: z.input<typeof localFiles>) {
  const uploads = []
  for (const wanted of localFiles.parse(files)) {
    const opened = await startUpload(actor, { ...wanted, brandId, uploadId: newId('as') })
    if (!opened.ok) return opened
    const { uploadId } = opened
    uploads.push({ uploadId, fileName: baseName(wanted.fileName), ...(await signedParts(PART_PURPOSE, uploadId, `${uploadPartsPath(uploadId)}/parts/`, wanted.fileName, opened)) })
  }
  return { ok: true, uploads } as const
}

/** Signs the URL of an unfinished upload again, for the parts that aren't here yet. */
export async function resumeUpload(actor: Actor, { uploadId, fileName, sizeBytes }: { uploadId: string; fileName: string; sizeBytes: number }) {
  const found = await findUpload(uploadId)
  if (!found || !(await requireBrand(actor, found.brandId))) return NOT_FOUND
  if (found.status === 'ready') return { ok: false, error: 'already_uploaded' } as const
  if (!found.uploadId) return NOT_FOUND
  if (found.sizeBytes !== sizeBytes) return { ok: false, error: 'other_size', sizeBytes: found.sizeBytes } as const
  const opened = { partBytes: PART_BYTES, partCount: partCount(sizeBytes) }
  const { missingParts } = await sentParts(partsPrefix(stored(found)), opened.partCount)
  return { ok: true, uploadId, missingParts, ...(await signedParts(PART_PURPOSE, uploadId, `${uploadPartsPath(uploadId)}/parts/`, fileName, opened, Date.now(), missingParts)) } as const
}

/** Puts one upload in the library once all its bytes are here, or names the parts that aren't. */
export async function finishUpload(actor: Actor, uploadId: string) {
  const found = await findUpload(uploadId)
  if (!found || !(await requireBrand(actor, found.brandId))) return NOT_FOUND
  if (await finish(found)) return { ok: true, uploadId } as const
  const { missingParts } = await sentParts(partsPrefix(stored(found)), partCount(found.sizeBytes))
  return missingParts.length ? ({ ok: false, error: 'not_uploaded', missingParts } as const) : ({ ok: false, error: 'bad_part' } as const)
}

const findUpload = (id: string) =>
  db
    .select()
    .from(brandAsset)
    .where(eq(brandAsset.id, id))
    .get()

const signedIn = (purpose: string, id: string, url: string, now?: number) => {
  const query = new URL(url).searchParams
  return verifyUntil(purpose, id, query.get('expires') ?? '', query.get('sig') ?? '', now)
}

const stored = ({ r2Key, sizeBytes }: Pick<Row, 'r2Key' | 'sizeBytes'>) => ({ objectKey: r2Key, sizeBytes })

export const uploadPartOfInput = uploadPartInput.omit({ mediaId: true }).extend({ uploadId: z.string().min(1) })

/** Stores one part, for the file's owner or a signed URL. Sending a part again replaces it. */
export async function receiveUploadPart(actor: Actor | null, input: z.infer<typeof uploadPartOfInput>, url: string, body: ReadableStream, now?: number): Promise<UploadPartResult> {
  const { uploadId, partNumber, contentLength } = input
  const found = await findUpload(uploadId)
  if (!found?.uploadId || !((await signedIn(PART_PURPOSE, uploadId, url, now)) || (actor && (await requireBrand(actor, found.brandId))))) return NOT_FOUND
  if (partNumber > partCount(found.sizeBytes) || contentLength !== partSize(found.sizeBytes, partNumber)) return { ok: false, error: 'bad_part' }
  const { etag } = await env.MEDIA.resumeMultipartUpload(found.r2Key, found.uploadId).uploadPart(partNumber, body)
  await saveEtag(partsPrefix(stored(found)), { partNumber, etag })
  return { ok: true, part: { partNumber, etag } }
}

/** Joins a file's parts and puts it in the library. False while a part is missing. Safe to repeat, also after a try that stopped halfway. */
async function finish(found: Row) {
  if (found.status === 'ready') return true
  if (!found.uploadId) return false
  const { parts, missingParts } = await sentParts(partsPrefix(stored(found)), partCount(found.sizeBytes))
  if (!missingParts.length)
    await env.MEDIA.resumeMultipartUpload(found.r2Key, found.uploadId)
      .complete(parts)
      .catch((error: unknown) => console.warn('upload parts did not join', { id: found.id, error: String(error) }))
  if (!(await env.MEDIA.head(found.r2Key))) return false
  // createdAt becomes the moment it joins the library, so Uploads lists it first.
  const [ready] = await db.update(brandAsset).set({ status: 'ready', uploadId: null, createdAt: new Date() }).where(eq(brandAsset.id, found.id)).returning({ id: brandAsset.id })
  if (!ready) return false
  await Promise.all([dropParts(stored(found)), startAnalysis(found.id)])
  return true
}

/**
 * Puts the brand's uploads in its library once all their bytes are here, or names the ones that can't be.
 * shortcut: about 8 calls a file, and a Worker makes 1,000 a request. Past some 120 new files on one message the send
 * fails, and sending again goes on from there; join each file as it arrives if creators do that.
 */
export async function finishUploads(brandId: string, uploadIds: string[]) {
  if (!uploadIds.length) return { ok: true } as const
  const rows = await db
    .select()
    .from(brandAsset)
    .where(and(eq(brandAsset.brandId, brandId), sql`${brandAsset.id} IN (SELECT value FROM json_each(${JSON.stringify(uploadIds)}))`))
  const found = new Set(rows.map((row) => row.id))
  const unknown = [...new Set(uploadIds)].filter((id) => !found.has(id))
  if (unknown.length) return { ok: false, error: 'upload_not_found', uploadIds: unknown } as const
  const here = await Promise.all(rows.map(finish))
  const missing = rows.filter((_, i) => !here[i]).map((row) => row.id)
  return missing.length ? ({ ok: false, error: 'not_uploaded', uploadIds: missing } as const) : ({ ok: true } as const)
}

const URL_PURPOSE = 'glendy upload url v1'
const URL_TTL_S = 60 * 60
/** The most storyboard images one openUpload answers with. Each is 16 seconds of the video. */
const MAX_SHEETS = 4

export const openUploadInput = z.object({
  uploadId: z.string().min(1).describe("Upload id, from list_uploads or a comment's attachments."),
  fromSheet: z.number().int().min(0).default(0).describe(`For a video: the first storyboard image to show, from 0. One call shows up to ${MAX_SHEETS}.`),
})

/** A URL that serves an upload to whoever has it, for an hour. */
export async function signedUploadUrl(brandId: string, id: string) {
  const { expires, sig } = await signUntil(URL_PURPOSE, id, URL_TTL_S)
  return { url: `${new URL(uploadPath(brandId, id), env.BETTER_AUTH_URL)}?${new URLSearchParams({ expires: String(expires), sig })}`, expiresAt: new Date(expires * 1000) }
}

/** An upload of any type for an agent: a URL that serves it for an hour, a picture as an image, and a video's transcript and storyboard. */
export async function openUpload(actor: Actor, input: z.input<typeof openUploadInput>) {
  const { uploadId, fromSheet } = openUploadInput.parse(input)
  const found = await findUpload(uploadId)
  if (!found || !(await requireBrand(actor, found.brandId))) return NOT_FOUND
  if (found.status !== 'ready') return { ok: false, error: 'not_ready' } as const
  const { id, brandId, kind, fileName, contentType, sizeBytes, width, height, durationMs, thumbnailR2Key, r2Key } = found
  const isVideo = kind === 'video'
  const [link, analysis, transcript, sheetCount, sheets] = await Promise.all([
    signedUploadUrl(brandId, id),
    db.select({ status: brandAssetAnalysis.status, description: brandAssetAnalysis.description }).from(brandAssetAnalysis).where(eq(brandAssetAnalysis.assetId, id)).get(),
    isVideo ? db.select({ language: brandAssetTranscript.language, hasSpeech: brandAssetTranscript.hasSpeech, segments: brandAssetTranscript.segments }).from(brandAssetTranscript).where(eq(brandAssetTranscript.assetId, id)).get() : undefined,
    isVideo ? db.$count(brandAssetStoryboard, eq(brandAssetStoryboard.assetId, id)) : 0,
    isVideo
      ? db
          .select({ sheet: brandAssetStoryboard.sheet, r2Key: brandAssetStoryboard.r2Key, startMs: brandAssetStoryboard.startMs, frameCount: brandAssetStoryboard.frameCount })
          .from(brandAssetStoryboard)
          .where(and(eq(brandAssetStoryboard.assetId, id), gte(brandAssetStoryboard.sheet, fromSheet)))
          .orderBy(asc(brandAssetStoryboard.sheet))
          .limit(MAX_SHEETS)
      : [],
  ])
  const pictures = sheets.length
    ? sheets.map((sheet) => ({ key: sheet.r2Key, contentType: 'image/jpeg' }))
    : thumbnailR2Key && !sheetCount
      ? [{ key: thumbnailR2Key, contentType: 'image/webp' }]
      : contentType.startsWith('image/')
        ? [{ key: r2Key, contentType }]
        : []
  const read = await Promise.all(pictures.map(readImageForModel))
  return {
    ok: true,
    upload: {
      uploadId: id,
      kind,
      name: displayName(found.name, fileName),
      fileName,
      contentType,
      sizeBytes,
      width,
      height,
      description: analysis?.description ?? null,
      ...(isVideo && {
        durationMs,
        // Still being transcribed and drawn, so asking again finds more.
        processing: analysis?.status === 'queued' || analysis?.status === 'working',
        transcript: transcript ? { language: transcript.language, hasSpeech: transcript.hasSpeech, lines: transcript.segments.map(({ startMs, endMs, text }) => ({ startMs, endMs, text })) } : null,
        storyboard: { sheetCount, shown: sheets.map(({ sheet, startMs, frameCount }) => ({ sheet, startMs, frameCount })) },
      }),
    },
    ...link,
    images: read.flatMap((picture) => (picture.ok ? [picture.image] : [])),
  } as const
}

/**
 * Serves an upload to its owner or to a signed URL, with Range so a player can seek: the file, its small copy with
 * `?size=small`, or an image of its storyboard with `?sheet=0`. `?download=1` sends the file under its own name.
 */
export async function serveUpload(actor: Actor | null, { brandId, assetId }: { brandId: string; assetId: string }, request: Request, now?: number) {
  const notFound = () => new Response('Not found', { status: 404 })
  const query = new URL(request.url).searchParams
  const [signed, found] = await Promise.all([signedIn(URL_PURPOSE, assetId, request.url, now), findUpload(assetId)])
  if (found?.brandId !== brandId || found.status !== 'ready' || !(signed || (actor && (await requireBrand(actor, brandId))))) return notFound()
  const sheet = query.get('sheet')
  const small = query.get('size') === 'small' && found.thumbnailR2Key
  const key =
    sheet !== null
      ? (await db.select({ key: brandAssetStoryboard.r2Key }).from(brandAssetStoryboard).where(and(eq(brandAssetStoryboard.assetId, assetId), eq(brandAssetStoryboard.sheet, Number(sheet)))).get())?.key
      : small || found.r2Key
  if (!key) return notFound()
  const headers = new Headers({
    ...INERT_FILE,
    'content-type': sheet !== null ? 'image/jpeg' : small ? 'image/webp' : found.contentType,
    // An upload never changes. A signed URL ends, so nothing may keep a copy.
    'cache-control': signed ? 'private, no-store' : 'private, max-age=31536000, immutable',
    ...(query.get('download') === '1' ? { 'content-disposition': attachment(found.fileName) } : {}),
  })
  return (await r2FileResponse(env.MEDIA, key, request.headers.get('range'), headers)) ?? notFound()
}
