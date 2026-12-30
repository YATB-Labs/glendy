// Comments on a carousel (src/lib/slide-comments.ts), pinned to a slide or on the board as a whole: a thread each,
// between the creator in the web app and the creator's agent over MCP. Clients choose the ids, so a retried write lands
// once.
import { and, asc, eq, getTableColumns, inArray, notExists, sql } from 'drizzle-orm'
import { z } from 'zod'
import { finalSlots, type CarouselDoc } from '#/lib/carousel-doc'
import { MAX_COMMENT, WHOLE_BOARD, type CommentSpot, type SlideComment, type SlideCommentAttachment, type SlideCommentMessage } from '#/lib/slide-comments'
import { db } from '#/server/db/client'
import { brandAsset, carouselComment, carouselCommentAttachment, carouselCommentMessage, user } from '#/server/db/schema'
import { finishUploads, localFiles, requestUploads } from '#/server/library/files'
import { liveActorOf, missingCarousel, owned, ownedDraft, type Actor, type CarouselMiss } from './carousels'
import { notifyCarousel } from './live-room'

const NOT_FOUND = { ok: false, error: 'not_found' } as const
const COMMENT_NOT_FOUND = { ok: false, error: 'comment_not_found' } as const
const ID_TAKEN = { ok: false, error: 'id_taken' } as const
const NOT_YOURS = { ok: false, error: 'not_yours' } as const

const carouselId = z.string().min(1)
const commentId = z.string().min(1).describe('Comment id from list_slide_comments.')
const messageId = z.string().min(1).describe('Message id from list_slide_comments.')
const text = z.string().trim().min(1).max(MAX_COMMENT)

/** What a new message says. It may be files alone. */
const content = {
  text: z.string().trim().max(MAX_COMMENT).default('').describe('The words. May be left out when there are attachments.'),
  uploadIds: z.array(z.string().min(1)).optional().describe("Uploads of the brand to attach to it: from request_slide_comment_attachments, once each one's uploadCommand has run, or any other from list_uploads."),
}
const says = ({ text, uploadIds }: { text: string; uploadIds?: string[] }) => text !== '' || Boolean(uploadIds?.length)
const SAYS = { message: 'Give text, uploadIds or both.', path: ['text'] }

/** The slides a comment can be pinned to: the carousel's and the board's, but not the loose board itself. */
const slidesOf = (doc: CarouselDoc | null) => (doc ? [...doc.slides, ...(doc.board?.pool ?? [])] : [])

const via = (actor: Actor) => actor.via ?? 'web'

const messageRow = (actor: Actor, at: Date) => {
  const author = liveActorOf(actor, via(actor))
  return { actorVia: via(actor), actorUserId: actor.userId, clientName: author.kind === 'mcp' ? author.clientName : null, createdAt: at, updatedAt: at }
}

type MessageRow = typeof carouselCommentMessage.$inferSelect

const authorOf = (row: MessageRow, name: string): SlideCommentMessage['author'] =>
  row.actorVia === 'web' ? { kind: 'user', name } : row.actorVia === 'mcp' || row.actorVia === 'api' ? { kind: 'mcp', clientName: row.clientName ?? row.actorVia.toUpperCase() } : { kind: 'glendy' }

export const listSlideCommentsInput = z.object({
  carouselId,
  includeResolved: z.boolean().default(false),
  includeDeletedSlides: z.boolean().default(false).describe('Also the comments on slides deleted since, which undo_carousel can bring back.'),
})

/** The carousel's comments with their threads, oldest first. A comment on the board as a whole has no slideId. `slideNumber` is also null for a slide that is not in the Final Carousel. */
export async function listSlideComments(
  actor: Actor,
  input: z.input<typeof listSlideCommentsInput>,
): Promise<{ ok: true; comments: (SlideComment & { slideNumber: number | null })[] } | CarouselMiss> {
  const row = await owned(actor, input.carouselId)
  if (!row) return missingCarousel(actor, input.carouselId)
  const carouselId = row.id
  const [comments, messages, files] = await db.batch([
    db.select().from(carouselComment).where(eq(carouselComment.carouselId, carouselId)).orderBy(asc(carouselComment.createdAt), sql`${carouselComment}.rowid`),
    db
      .select({ ...getTableColumns(carouselCommentMessage), userName: user.name })
      .from(carouselCommentMessage)
      .innerJoin(carouselComment, eq(carouselComment.id, carouselCommentMessage.commentId))
      .innerJoin(user, eq(user.id, carouselCommentMessage.actorUserId))
      .where(eq(carouselComment.carouselId, carouselId))
      .orderBy(asc(carouselCommentMessage.createdAt), sql`${carouselCommentMessage}.rowid`),
    db
      .select({
        messageId: carouselCommentAttachment.messageId,
        uploadId: brandAsset.id,
        fileName: brandAsset.fileName,
        contentType: brandAsset.contentType,
        sizeBytes: brandAsset.sizeBytes,
      })
      .from(carouselCommentAttachment)
      .innerJoin(brandAsset, eq(brandAsset.id, carouselCommentAttachment.assetId))
      .innerJoin(carouselCommentMessage, eq(carouselCommentMessage.id, carouselCommentAttachment.messageId))
      .innerJoin(carouselComment, eq(carouselComment.id, carouselCommentMessage.commentId))
      .where(eq(carouselComment.carouselId, carouselId))
      .orderBy(asc(carouselCommentAttachment.position)),
  ])
  const attached = new Map<string, SlideCommentAttachment[]>()
  for (const { messageId, ...file } of files) attached.set(messageId, [...(attached.get(messageId) ?? []), file])
  const threads = new Map<string, typeof messages>()
  for (const m of messages) threads.set(m.commentId, [...(threads.get(m.commentId) ?? []), m])
  const slides = new Set(slidesOf(row.doc).map((s) => s.id))
  const slots = row.doc ? finalSlots(row.doc) : []
  const counts = new Map<string | null, number>()
  const views = comments.map(({ id, slideId, x, y, layerId, resolvedAt, createdAt }) => {
    const number = (counts.get(slideId) ?? 0) + 1
    counts.set(slideId, number)
    const slot = slideId === null ? -1 : slots.indexOf(slideId)
    // The table's CHECK keeps a slide and its point together.
    const spot: CommentSpot = slideId === null || x === null || y === null ? WHOLE_BOARD : { slideId, x, y, layerId }
    return {
      id,
      ...spot,
      slideNumber: slot < 0 ? null : slot + 1,
      number,
      resolvedAt,
      createdAt,
      messages: (threads.get(id) ?? []).map((m) => ({ id: m.id, text: m.body, author: authorOf(m, m.userName), createdAt: m.createdAt, attachments: attached.get(m.id) ?? [] })),
    }
  })
  return {
    ok: true,
    comments: views.filter((c) => (input.includeResolved || !c.resolvedAt) && (input.includeDeletedSlides || c.slideId === null || slides.has(c.slideId))),
  }
}

export const addSlideCommentInput = z
  .object({
    carouselId,
    commentId: z.uuid().describe('A new UUID for the comment. Send the same one when you retry, so no second comment is made.'),
    slideId: z.string().min(1).nullish().describe('The slide or board frame to pin it to, with x and y. Leave all three out to comment on the board as a whole.'),
    x: z.number().min(0).max(1).nullish().describe("Where it points, as a fraction of the slide's width."),
    y: z.number().min(0).max(1).nullish().describe("Where it points, as a fraction of the slide's height."),
    layerId: z.string().min(1).nullish().describe('The layer of that slide it is about, if any.'),
    ...content,
  })
  .refine(({ slideId, x, y, layerId }) => (slideId == null ? (x ?? y ?? layerId) == null : x != null && y != null), {
    message: 'Give slideId, x and y to pin the comment to a slide, or none of them, and no layerId, to comment on the board as a whole.',
  })
  .refine(says, SAYS)

/** Pins a comment to a slide, or puts it on the board as a whole. A retry with the same `commentId` changes nothing, even with other words. */
export async function addSlideComment(actor: Actor, input: z.input<typeof addSlideCommentInput>) {
  const { carouselId: given, commentId, slideId, x, y, layerId, text, uploadIds = [] } = addSlideCommentInput.parse(input)
  const draft = await ownedDraft(actor, given)
  if (!draft.ok) return draft
  const carouselId = draft.row.id
  const slide = slidesOf(draft.row.doc).find((s) => s.id === slideId)
  if (slideId != null && !slide) return { ok: false, error: 'slide_not_found' } as const
  if (await messageIdsTaken([{ messageId: commentId, commentId }])) return ID_TAKEN
  const uploaded = await finishUploads(draft.row.brandId, uploadIds)
  if (!uploaded.ok) return uploaded
  const at = new Date()
  await db.batch([
    db
      .insert(carouselComment)
      .values({ id: commentId, carouselId, slideId, x, y, layerId: slide?.layers.some((l) => l.id === layerId) ? layerId : null, createdAt: at, updatedAt: at })
      .onConflictDoNothing(),
    db.insert(carouselCommentMessage).values({ id: commentId, commentId, body: text, ...messageRow(actor, at) }).onConflictDoNothing(),
    ...attach(carouselId, commentId, uploadIds),
  ])
  if (!(await commentsIn(carouselId, [commentId])).length) return ID_TAKEN
  await notifyCarousel(carouselId, { type: 'comments' })
  return { ok: true, commentId } as const
}

/** Puts uploads on a message, in the batch that saves it. A message id of another carousel gets none. */
const attach = (carouselId: string, messageId: string, uploadIds: string[] = []) =>
  uploadIds.length
    ? [
        db
          .insert(carouselCommentAttachment)
          .select(
            sql`SELECT m.id, f.value, f.key
              FROM ${carouselCommentMessage} m JOIN ${carouselComment} c ON c.id = m.comment_id, json_each(${JSON.stringify([...new Set(uploadIds)])}) f
              WHERE m.id = ${messageId} AND c.carousel_id = ${carouselId}`,
          )
          .onConflictDoNothing(),
      ]
    : []

export const requestCommentAttachmentsInput = z.object({ carouselId, files: localFiles })

/** Opens an upload to the brand's library for each of an agent's local files, to attach once they are sent. */
export async function requestCommentAttachments(actor: Actor, input: z.input<typeof requestCommentAttachmentsInput>) {
  const row = await owned(actor, input.carouselId)
  return row ? requestUploads(actor, row.brandId, input.files) : missingCarousel(actor, input.carouselId)
}

const commentsIn = (carouselId: string, ids: string[]) =>
  db.select({ id: carouselComment.id }).from(carouselComment).where(and(eq(carouselComment.carouselId, carouselId), inArray(carouselComment.id, ids)))

/** Whether an id names two of these messages, or one in another thread. An insert skips a taken id without a word. */
async function messageIdsTaken(messages: { messageId: string; commentId: string }[]) {
  const ids = new Map(messages.map((m) => [m.messageId, m.commentId]))
  const saved = await db
    .select({ id: carouselCommentMessage.id, commentId: carouselCommentMessage.commentId })
    .from(carouselCommentMessage)
    .where(inArray(carouselCommentMessage.id, [...ids.keys()]))
  return ids.size < messages.length || saved.some((m) => m.commentId !== ids.get(m.id))
}

export const replyToSlideCommentsInput = z.object({
  carouselId,
  replies: z
    .array(
      z
        .object({
          commentId,
          messageId: z.uuid().describe('A new UUID for the reply. Send the same one when you retry, so no second reply is made.'),
          ...content,
        })
        .refine(says, SAYS),
    )
    .min(1)
    .max(20),
})

/** Adds one message to each comment's thread, or none when a comment is not on this carousel or an id is taken. Resolved threads stay resolved. */
export async function replyToSlideComments(actor: Actor, input: z.input<typeof replyToSlideCommentsInput>) {
  const { carouselId: given, replies } = replyToSlideCommentsInput.parse(input)
  const row = await owned(actor, given)
  if (!row) return missingCarousel(actor, given)
  const carouselId = row.id
  const wanted = [...new Set(replies.map((r) => r.commentId))]
  const found = new Set((await commentsIn(carouselId, wanted)).map((c) => c.id))
  const missing = wanted.filter((id) => !found.has(id))
  if (missing.length) return { ...COMMENT_NOT_FOUND, commentIds: missing }
  // A comment's first message has the comment's own id.
  if (replies.some((r) => r.messageId === r.commentId) || (await messageIdsTaken(replies))) return ID_TAKEN
  const uploaded = await finishUploads(row.brandId, replies.flatMap((r) => r.uploadIds ?? []))
  if (!uploaded.ok) return uploaded
  const author = messageRow(actor, new Date())
  // One insert each: together they can pass D1's 100 parameters.
  const [first, ...rest] = replies.map((r) => db.insert(carouselCommentMessage).values({ id: r.messageId, commentId: r.commentId, body: r.text, ...author }).onConflictDoNothing())
  await db.batch([first, ...rest, ...replies.flatMap((r) => attach(carouselId, r.messageId, r.uploadIds))])
  await notifyCarousel(carouselId, { type: 'comments' })
  return { ok: true, messageIds: replies.map((r) => r.messageId) } as const
}

/** The message with its whole thread, if it is on the actor's carousel. */
async function threadOf(actor: Actor, given: string, messageId: string) {
  const row = await owned(actor, given)
  if (!row) return null
  const own = db.select({ commentId: carouselCommentMessage.commentId }).from(carouselCommentMessage).where(eq(carouselCommentMessage.id, messageId))
  const thread = await db
    .select(getTableColumns(carouselCommentMessage))
    .from(carouselCommentMessage)
    .innerJoin(carouselComment, eq(carouselComment.id, carouselCommentMessage.commentId))
    .where(and(eq(carouselComment.carouselId, row.id), inArray(carouselCommentMessage.commentId, own)))
  return { carouselId: row.id, thread }
}

export const editSlideCommentInput = z.object({ carouselId, messageId, text })

/** Changes the words of a message. The creator edits what they wrote, and an agent what an agent wrote. */
export async function editSlideComment(actor: Actor, input: z.input<typeof editSlideCommentInput>) {
  const { carouselId, messageId, text } = editSlideCommentInput.parse(input)
  const found = await threadOf(actor, carouselId, messageId)
  if (!found) return NOT_FOUND
  const message = found.thread.find((m) => m.id === messageId)
  if (!message) return COMMENT_NOT_FOUND
  if (message.actorVia !== via(actor)) return NOT_YOURS
  await db.update(carouselCommentMessage).set({ body: text, updatedAt: new Date() }).where(eq(carouselCommentMessage.id, messageId))
  await notifyCarousel(found.carouselId, { type: 'comments' })
  return { ok: true } as const
}

export const deleteSlideCommentInput = z.object({ carouselId, messageId })

/**
 * Deletes a message, or the whole thread when it is the first one. Its files stay in Uploads. Each side deletes only its
 * own words, and an agent never a thread the creator replied in. Deleting it again is fine.
 */
export async function deleteSlideComment(actor: Actor, input: z.input<typeof deleteSlideCommentInput>) {
  const { carouselId, messageId } = input
  const found = await threadOf(actor, carouselId, messageId)
  if (!found) return NOT_FOUND
  const message = found.thread.find((m) => m.id === messageId)
  if (!message) return { ok: true } as const
  if (message.actorVia !== via(actor)) return NOT_YOURS
  if (message.id === message.commentId) {
    // Checked in the delete itself, or a reply the creator sends meanwhile would go with the thread.
    const creators = db
      .select({ id: carouselCommentMessage.id })
      .from(carouselCommentMessage)
      .where(and(eq(carouselCommentMessage.commentId, messageId), eq(carouselCommentMessage.actorVia, 'web')))
    const deleted = await db
      .delete(carouselComment)
      .where(and(eq(carouselComment.id, messageId), via(actor) === 'web' ? undefined : notExists(creators)))
      .returning({ id: carouselComment.id })
    if (!deleted.length && via(actor) !== 'web') return NOT_YOURS
  } else await db.delete(carouselCommentMessage).where(eq(carouselCommentMessage.id, messageId))
  await notifyCarousel(found.carouselId, { type: 'comments' })
  return { ok: true } as const
}

export const resolveSlideCommentInput = z.object({ carouselId, commentId, resolved: z.boolean().describe('true resolves the comment, and false reopens it.') })

/** Resolves a comment, which takes it off the slide, or reopens it. */
export async function resolveSlideComment(actor: Actor, { carouselId, commentId, resolved }: z.infer<typeof resolveSlideCommentInput>) {
  const row = await owned(actor, carouselId)
  if (!row) return missingCarousel(actor, carouselId)
  const now = new Date()
  const [updated] = await db
    .update(carouselComment)
    .set({ resolvedAt: resolved ? now : null, updatedAt: now })
    .where(and(eq(carouselComment.id, commentId), eq(carouselComment.carouselId, row.id)))
    .returning({ id: carouselComment.id })
  if (!updated) return COMMENT_NOT_FOUND
  await notifyCarousel(row.id, { type: 'comments' })
  return { ok: true } as const
}
