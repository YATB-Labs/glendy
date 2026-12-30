// What people outside the team write on a video, through its link: comments and replies that everyone who can open the
// link sees. Each operation asks again whether the link lets this viewer comment, and needs their verified email.
import { env } from 'cloudflare:workers'
import { and, eq, exists, gt, isNotNull, notExists, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { z } from 'zod'
import { db } from '#/server/db/client'
import { videoComment, videoDraft } from '#/server/db/schema'
import { sha256Hex } from '#/server/mcp/oauth'
import { recordEvent } from '#/server/notifications/record'
import { body, commentId, pastEnd, requestId, saveComment, sharedComments } from './comments'
import { touch } from './files'
import { namedViewer, sharedVideo, shareLinkInput, viewerName, type Viewer } from './share'

const NOT_FOUND = { ok: false, error: 'not_found' } as const

/** Who writes, on which video. A member of the team may too, and isn't a guest. */
async function commenter(viewer: Viewer, { link, name }: { link: string; name?: string }) {
  const found = await sharedVideo(viewer, link)
  if (!found.ok) return { ok: false, error: found.error } as const
  if (found.role !== 'comment') return { ok: false, error: 'view_only' } as const
  const person = await namedViewer(viewer, name)
  return person.ok ? ({ ok: true, videoId: found.id, brandId: found.brandId, userId: person.userId, fromGuest: found.as === 'guest' } as const) : person
}
type Commenter = Extract<Awaited<ReturnType<typeof commenter>>, { ok: true }>

/** The thread the link shows that a comment is in, and the comment. */
async function shownComment({ videoId, userId }: Commenter, id: string) {
  const found = (await sharedComments(videoId, userId, [])).flatMap((root) => [root, ...root.replies].map((comment) => ({ root, comment })))
  return found.find(({ comment }) => comment.id === id)
}

/** The same for each try. Not one a guest picks: used again on another video, it would bring an answer meant for this one there. */
const idOf = ({ videoId, userId }: Commenter, requestId: string = crypto.randomUUID()) => sha256Hex(`${videoId}/${userId}/${requestId}`)

/** The viewer's own comment. A guest who was in the team can't change what they wrote as a part of it. */
const own = ({ userId, fromGuest }: Commenter, id: string) => and(eq(videoComment.id, id), eq(videoComment.authorUserId, userId), fromGuest ? eq(videoComment.fromGuest, true) : undefined)

/**
 * Tells the team that a guest wrote this. Not of what someone in the team writes on this page, or of one from before today
 * that is sent again: its event may be cleaned up already.
 */
const tellTeam = ({ videoId, brandId }: Commenter, id: string) =>
  recordEvent('video_guest_comment', { brandId, subjectId: videoId, itemId: id, key: id }, exists(db.select({ one: sql`1` }).from(videoComment).where(and(eq(videoComment.id, id), eq(videoComment.fromGuest, true), gt(videoComment.createdAt, new Date(Date.now() - 24 * 60 * 60_000))))))

/** Whether this many new comments at once are too many. Sending one again never is. */
async function tooFast(userId: string, id: string) {
  const again = await db.select({ id: videoComment.id }).from(videoComment).where(and(eq(videoComment.id, id), eq(videoComment.authorUserId, userId))).get()
  return !again && !(await env.AUTH_LIMITER.limit({ key: `${userId}:video-comment` })).success
}

const writing = shareLinkInput.extend({
  body,
  /** Needed from someone who has no name yet. */
  name: viewerName,
  requestId,
})

export const postSharedCommentInput = writing.extend({ draftId: z.string().min(1), timeMs: z.number().int().nonnegative().nullable().default(null) })

/** Starts a thread on a version. Also on one the link has stopped showing: a newer cut may arrive while they write. */
export async function postSharedComment(viewer: Viewer, { draftId, timeMs, ...input }: z.infer<typeof postSharedCommentInput>) {
  const who = await commenter(viewer, input)
  if (!who.ok) return who
  const { videoId, userId, fromGuest } = who
  const draft = await db
    .select({ durationMs: videoDraft.durationMs })
    .from(videoDraft)
    .where(and(eq(videoDraft.id, draftId), eq(videoDraft.videoId, videoId), eq(videoDraft.status, 'ready'), isNotNull(videoDraft.versionNumber)))
    .get()
  if (!draft) return NOT_FOUND
  const refused = pastEnd(draft, timeMs)
  if (refused) return refused
  const id = await idOf(who, input.requestId)
  if (await tooFast(userId, id)) return { ok: false, error: 'too_fast' } as const
  const [saved] = await db.batch([saveComment({ id, draftId, parentId: null, authorUserId: userId, fromGuest, teamOnly: false, body: input.body, timeMs }), touch(videoId), tellTeam(who, id)])
  return saved.length > 0 ? ({ ok: true, commentId: id } as const) : NOT_FOUND
}

export const replyToSharedCommentInput = writing.extend({ commentId })

/** Adds to the thread `commentId` is in. A guest's answer opens a resolved one again, or the team would not see it. */
export async function replyToSharedComment(viewer: Viewer, input: z.infer<typeof replyToSharedCommentInput>) {
  const who = await commenter(viewer, input)
  if (!who.ok) return who
  const { videoId, userId, fromGuest } = who
  const rootId = (await shownComment(who, input.commentId))?.root.id
  const root = rootId && (await db.select({ draftId: videoComment.draftId }).from(videoComment).where(eq(videoComment.id, rootId)).get())
  if (!root) return NOT_FOUND
  const id = await idOf(who, input.requestId)
  if (await tooFast(userId, id)) return { ok: false, error: 'too_fast' } as const
  const reply = alias(videoComment, 'reply')
  // By when it was first saved, so that sending it again doesn't undo what the team resolved since.
  const saidAt = db.select({ at: reply.createdAt }).from(reply).where(and(eq(reply.id, id), eq(reply.parentId, rootId), eq(reply.authorUserId, userId), eq(reply.fromGuest, true)))
  const [saved] = await db.batch([
    saveComment({ id, draftId: root.draftId, parentId: rootId, authorUserId: userId, fromGuest, teamOnly: false, body: input.body }),
    db.update(videoComment).set({ resolvedAt: null }).where(and(eq(videoComment.id, rootId), sql`${videoComment.resolvedAt} <= (${saidAt})`)),
    touch(videoId),
    tellTeam(who, id),
  ])
  return saved.length > 0 ? ({ ok: true, commentId: id } as const) : NOT_FOUND
}

export const editSharedCommentInput = shareLinkInput.extend({ commentId, body })

/** Changes the words of the viewer's own comment. */
export async function editSharedComment(viewer: Viewer, input: z.infer<typeof editSharedCommentInput>) {
  const who = await commenter(viewer, input)
  if (!who.ok) return who
  if (!(await shownComment(who, input.commentId))) return NOT_FOUND
  const edited = await db.update(videoComment).set({ body: input.body }).where(own(who, input.commentId)).returning({ id: videoComment.id })
  return edited.length > 0 ? ({ ok: true, commentId: input.commentId } as const) : NOT_FOUND
}

export const deleteSharedCommentInput = shareLinkInput.extend({ commentId })

/** Removes the viewer's own comment for good. Not once anyone answered it, because the answers would go with it: `cannot_delete`, also when the viewer can't see the answer. */
export async function deleteSharedComment(viewer: Viewer, input: z.infer<typeof deleteSharedCommentInput>) {
  const who = await commenter(viewer, input)
  if (!who.ok) return who
  if (!(await shownComment(who, input.commentId))) return NOT_FOUND
  const reply = alias(videoComment, 'reply')
  const answered = db.select({ id: reply.id }).from(reply).where(eq(reply.parentId, videoComment.id))
  const deleted = await db.delete(videoComment).where(and(own(who, input.commentId), notExists(answered))).returning({ id: videoComment.id })
  if (deleted.length > 0) return { ok: true } as const
  const left = await db.select({ id: videoComment.id }).from(videoComment).where(own(who, input.commentId)).get()
  return left ? ({ ok: false, error: 'cannot_delete' } as const) : NOT_FOUND
}
