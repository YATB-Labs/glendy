// The files on a carousel's comments, of any type and number. A file is uploaded first, in parts, as ../videos/files.ts
// does, and belongs to no message until one is sent with its id. The server keeps the parts' etags, so the browser and
// an agent's shell send a file the same way, and sending the message is what joins the parts.
import { env } from 'cloudflare:workers'
import { and, eq, getTableColumns, inArray, isNull, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { baseName } from '#/lib/format'
import { attachmentPath } from '#/lib/slide-comments'
import { db } from '#/server/db/client'
import { brand, carousel, carouselComment as comment, carouselCommentAttachment as attachment, carouselCommentMessage as message } from '#/server/db/schema'
import { readImageForModel } from '#/server/images'
import { saveEtag, sentParts, signedParts } from '#/server/publish/agent-upload'
import { PART_BYTES, partCount, partSize, uploadPartInput, type UploadPartResult } from '#/server/publish/media'
import { r2FileResponse } from '#/server/r2-file'
import { attachment as downloadAs, INERT_FILE } from '#/server/r2-response'
import { signUntil, verifyUntil } from '#/server/signing'
import { dropParts, partsPrefix } from '#/server/videos/files'
import { owned, type Actor } from './carousels'
import { carouselPrefix } from './keys'

const NOT_FOUND = { ok: false, error: 'not_found' } as const
/** R2 takes at most 10,000 parts. */
const MAX_BYTES = PART_BYTES * 10_000

type Stored = Pick<typeof attachment.$inferSelect, 'id' | 'objectKey' | 'sizeBytes' | 'uploadId'>

const carouselId = z.string().min(1)
const file = z.object({
  fileName: z.string().trim().min(1).max(1024),
  contentType: z
    .string()
    .max(127)
    .regex(/^[\w.+-]+\/[\w.+-]+$/)
    .default('application/octet-stream')
    .describe('MIME type, such as image/png or video/mp4.'),
  sizeBytes: z.number().int().positive().max(MAX_BYTES).describe("The file's exact size in bytes."),
})

export const startAttachmentInput = file.extend({ carouselId, attachmentId: z.uuid() })

/** Opens a file's upload under the id the client chose. Opening it again is fine. */
export async function startAttachment(actor: Actor, input: z.input<typeof startAttachmentInput>) {
  const { attachmentId: id, carouselId, fileName, contentType, sizeBytes } = startAttachmentInput.parse(input)
  const row = await owned(actor, carouselId)
  if (!row) return NOT_FOUND
  const objectKey = `${carouselPrefix(row.brandId, carouselId)}comments/${id}`
  const { uploadId } = await env.MEDIA.createMultipartUpload(objectKey, { httpMetadata: { contentType } })
  // Already open: R2 drops the spare upload by itself.
  await db.insert(attachment).values({ id, carouselId, fileName: baseName(fileName).slice(-255), contentType, sizeBytes, objectKey, uploadId }).onConflictDoNothing()
  const saved = await db.select({ carouselId: attachment.carouselId, sizeBytes: attachment.sizeBytes }).from(attachment).where(eq(attachment.id, id)).get()
  if (saved?.carouselId !== carouselId || saved.sizeBytes !== sizeBytes) return { ok: false, error: 'id_taken' } as const
  return { ok: true, attachmentId: id, partBytes: PART_BYTES, partCount: partCount(sizeBytes) } as const
}

const PART_PURPOSE = 'glendy comment attachment part put v1'

export const requestAttachmentsInput = z.object({
  carouselId,
  files: z
    .array(file.extend({ fileName: file.shape.fileName.describe('The local path of the file. uploadCommand reads it from there.') }))
    .min(1)
    .max(50),
})

/** Opens an upload for each of an agent's local files, and signs the URL its parts go to. */
export async function requestAttachments(actor: Actor, input: z.input<typeof requestAttachmentsInput>) {
  const { carouselId, files } = requestAttachmentsInput.parse(input)
  const attachments = []
  for (const wanted of files) {
    const opened = await startAttachment(actor, { ...wanted, carouselId, attachmentId: crypto.randomUUID() })
    if (!opened.ok) return opened
    const { attachmentId } = opened
    attachments.push({ attachmentId, fileName: baseName(wanted.fileName), ...(await signedParts(PART_PURPOSE, attachmentId, `${attachmentPath(attachmentId)}/parts/`, wanted.fileName, opened)) })
  }
  return { ok: true, attachments } as const
}

async function findFile(id: string) {
  return db
    .select({ ...getTableColumns(attachment), ownerUserId: brand.ownerUserId })
    .from(attachment)
    .innerJoin(carousel, eq(carousel.id, attachment.carouselId))
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(eq(attachment.id, id))
    .get()
}

const signedIn = (purpose: string, id: string, url: string, now?: number) => {
  const query = new URL(url).searchParams
  return verifyUntil(purpose, id, query.get('expires') ?? '', query.get('sig') ?? '', now)
}

export const attachmentPartInput = uploadPartInput.omit({ mediaId: true }).extend({ attachmentId: z.string().min(1) })

/** Stores one part, for the file's owner or a signed URL. Sending a part again replaces it. */
export async function receiveAttachmentPart(actor: Actor | null, input: z.infer<typeof attachmentPartInput>, url: string, body: ReadableStream, now?: number): Promise<UploadPartResult> {
  const { attachmentId, partNumber, contentLength } = input
  const found = await findFile(attachmentId)
  if (!found?.uploadId || !(found.ownerUserId === actor?.userId || (await signedIn(PART_PURPOSE, attachmentId, url, now)))) return NOT_FOUND
  if (partNumber > partCount(found.sizeBytes) || contentLength !== partSize(found.sizeBytes, partNumber)) return { ok: false, error: 'bad_part' }
  const { etag } = await env.MEDIA.resumeMultipartUpload(found.objectKey, found.uploadId).uploadPart(partNumber, body)
  await saveEtag(partsPrefix(found), { partNumber, etag })
  return { ok: true, part: { partNumber, etag } }
}

/** Whether the whole file is here, its parts joined. Safe to repeat, also after a try that stopped halfway. */
async function join(found: Stored) {
  if (!found.uploadId) return true
  const { parts, missingParts } = await sentParts(partsPrefix(found), partCount(found.sizeBytes))
  if (!missingParts.length)
    await env.MEDIA.resumeMultipartUpload(found.objectKey, found.uploadId)
      .complete(parts)
      .catch((error: unknown) => console.warn('comment attachment parts did not join', { id: found.id, error: String(error) }))
  if (!(await env.MEDIA.head(found.objectKey))) return false
  await db.update(attachment).set({ uploadId: null }).where(eq(attachment.id, found.id))
  await dropParts(found)
  return true
}

const among = (ids: string[]) => sql`${attachment.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`

/** Joins the files that messages are to be sent with, or names the ones that can't go on them. */
export async function prepareAttachments(carouselId: string, messages: { messageId: string; attachmentIds?: string[] }[]) {
  const wanted = new Map<string, string>()
  const refused = new Set<string>()
  for (const { messageId, attachmentIds = [] } of messages) {
    for (const id of attachmentIds) {
      if ((wanted.get(id) ?? messageId) !== messageId) refused.add(id)
      wanted.set(id, messageId)
    }
  }
  if (!wanted.size) return { ok: true } as const
  const rows = await db.select().from(attachment).where(and(eq(attachment.carouselId, carouselId), among([...wanted.keys()])))
  const found = new Map(rows.map((row) => [row.id, row]))
  for (const [id, messageId] of wanted) if (!found.has(id) || (found.get(id)!.messageId ?? messageId) !== messageId) refused.add(id)
  if (refused.size) return { ok: false, error: 'attachment_not_found', attachmentIds: [...refused] } as const
  const here = await Promise.all(rows.map(join))
  const missing = rows.filter((_, i) => !here[i]).map((row) => row.id)
  return missing.length ? ({ ok: false, error: 'attachment_not_uploaded', attachmentIds: missing } as const) : ({ ok: true } as const)
}

/** Puts prepared files on their message, in the batch that saves it. A message id of another carousel gets none. */
export const attachTo = (messageId: string, attachmentIds: string[]) =>
  db
    .update(attachment)
    .set({ messageId })
    .where(
      and(
        among(attachmentIds),
        isNull(attachment.messageId),
        inArray(attachment.carouselId, db.select({ id: comment.carouselId }).from(comment).innerJoin(message, eq(message.commentId, comment.id)).where(eq(message.id, messageId))),
      ),
    )

export const filesOf = (messageIds: string[]) =>
  db.select().from(attachment).where(sql`${attachment.messageId} IN (SELECT value FROM json_each(${JSON.stringify(messageIds)}))`)

/** Deletes the files' objects. Their rows are gone, or go with the message. */
export async function removeObjects(files: Stored[]) {
  for (const found of files) {
    // R2 drops an unfinished upload by itself after 7 days, so a failed abort can wait for that.
    if (found.uploadId) await env.MEDIA.resumeMultipartUpload(found.objectKey, found.uploadId).abort().catch(() => {})
    await env.MEDIA.delete(found.objectKey)
    if (found.uploadId) await dropParts(found)
  }
}

const KEEP_UNSENT_MS = 7 * 86_400_000

/** Removes files whose message was never sent (called from the scheduled Worker cron). */
export async function pruneCommentAttachments(now = new Date()) {
  const stale = db
    .select({ id: attachment.id })
    .from(attachment)
    .where(and(isNull(attachment.messageId), lt(attachment.createdAt, new Date(now.getTime() - KEEP_UNSENT_MS))))
    .limit(90)
  // The rows first, so that a message sent meanwhile never has a file that is gone.
  await removeObjects(await db.delete(attachment).where(inArray(attachment.id, stale)).returning())
}

const URL_PURPOSE = 'glendy comment attachment url v1'
const URL_TTL_S = 60 * 60

export const getAttachmentInput = z.object({ carouselId, attachmentId: z.string().min(1).describe('Attachment id from list_slide_comments.') })

/** An attachment for an agent: a URL that serves it for an hour, and a picture also as an image it can look at. */
export async function getAttachment(actor: Actor, { carouselId, attachmentId }: z.infer<typeof getAttachmentInput>) {
  const found = await findFile(attachmentId)
  if (found?.ownerUserId !== actor.userId || found.carouselId !== carouselId || found.uploadId) return { ok: false, error: 'attachment_not_found' } as const
  const { id, fileName, contentType, sizeBytes, objectKey } = found
  const [{ expires, sig }, picture] = await Promise.all([signUntil(URL_PURPOSE, id, URL_TTL_S), contentType.startsWith('image/') ? readImageForModel({ key: objectKey, contentType }) : null])
  const url = `${new URL(attachmentPath(id), env.BETTER_AUTH_URL)}?${new URLSearchParams({ expires: String(expires), sig })}`
  return { ok: true, attachment: { id, fileName, contentType, sizeBytes }, url, expiresAt: new Date(expires * 1000), image: picture?.ok ? picture.image : null } as const
}

/** Serves a file to its owner or to a signed URL, with Range so a player can seek. `?download=1` sends it under its file name. */
export async function serveAttachment(actor: Actor | null, id: string, request: Request, now?: number) {
  const signed = await signedIn(URL_PURPOSE, id, request.url, now)
  const found = await findFile(id)
  if (!found || found.uploadId || !(signed || found.ownerUserId === actor?.userId)) return new Response('Not found', { status: 404 })
  const headers = new Headers({
    ...INERT_FILE,
    // A file never changes. A signed URL ends, so nothing may keep a copy.
    'cache-control': signed ? 'private, no-store' : 'private, max-age=31536000, immutable',
    ...(new URL(request.url).searchParams.get('download') === '1' ? { 'content-disposition': downloadAs(found.fileName) } : {}),
  })
  return (await r2FileResponse(env.MEDIA, found.objectKey, request.headers.get('range'), headers)) ?? new Response('Not found', { status: 404 })
}
