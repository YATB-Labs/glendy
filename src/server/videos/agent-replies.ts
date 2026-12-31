// What an agent writes for guests: a reply, or a new comment, which starts a thread. Each waits, for the team only
// (`unsent`), until someone in the team approves its exact words: in the app, or in their AI chat, where the agent sends it
// after they say yes.
import { and, eq, isNotNull, or, sql, type SQLWrapper } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { z } from 'zod'
import { linkOff } from '#/lib/video-share'
import { MAX_REPLIES_SENT } from '#/lib/videos'
import { db } from '#/server/db/client'
import { videoComment, videoDraft, videoShare } from '#/server/db/schema'
import { body, commentId, ownedComment, threadResult } from './comments'
import { touch } from './files'
import { ownedVideo, videoIdInput, type VideoActor } from './videos'

const NOT_FOUND = { ok: false, error: 'not_found' } as const

/**
 * The newest message of a thread, not counting what waits. Null when nothing else is there. The comment that starts it comes
 * before its replies, also when the team wrote some while it waited, because it is dated when it is sent.
 */
const newestIn = (threadId: SQLWrapper) =>
  sql<string | null>`(SELECT l.id FROM video_comment l WHERE (l.id = ${threadId} OR l.parent_id = ${threadId}) AND NOT l.unsent ORDER BY l.parent_id IS NULL, l.created_at DESC, l.id DESC LIMIT 1)`

export const sendVideoRepliesInput = videoIdInput.extend({
  replies: z
    .array(
      z.object({
        commentId: z.string().min(1).describe('Id of the reply or new comment that waits (unsent true in list_video_comments).'),
        body: body.describe('The exact words the creator approved. They go out, whatever was saved before.'),
        lastCommentId: z
          .string()
          .min(1)
          .nullable()
          .default(null)
          .describe('Id of the newest message in the thread that the creator has seen, not counting what waits: the last reply, or else the comment that starts it. Omit it only for a new comment that nobody has replied to.'),
        resolve: z.boolean().default(false).describe('Also resolves the thread it replies in. Only when the creator asks for it.'),
      }),
    )
    .min(1)
    .max(MAX_REPLIES_SENT)
    .refine((replies) => new Set(replies.map((reply) => reply.commentId)).size === replies.length, 'Each reply once.'),
})

/**
 * Sends what waits: from now on everyone who can open the link reads them, under the approver's name, and guests in
 * the thread get an email a few minutes later. All or none. Safe to repeat: one sent with the same words stays as it is.
 */
export async function sendVideoReplies(actor: VideoActor, { videoId, replies }: z.infer<typeof sendVideoRepliesInput>) {
  // An agent has the review key, so it proves nobody's approval.
  if (actor.onlyVideoId !== undefined || !(await ownedVideo(actor, videoId))) return NOT_FOUND
  const share = await db.select({ access: videoShare.access, offAt: videoShare.offAt }).from(videoShare).where(eq(videoShare.videoId, videoId)).get()
  if (!share || share.access === 'team' || linkOff(share)) return { ok: false, error: 'not_shared' } as const

  const momentDraft = alias(videoDraft, 'moment_draft')
  const rows = await db
    .select({
      id: videoComment.id,
      body: videoComment.body,
      unsent: videoComment.unsent,
      draftStatus: videoDraft.status,
      momentStatus: momentDraft.status,
      lastCommentId: newestIn(sql`coalesce(${videoComment.parentId}, ${videoComment.id})`),
    })
    .from(videoComment)
    .innerJoin(videoDraft, eq(videoDraft.id, videoComment.draftId))
    .leftJoin(momentDraft, eq(momentDraft.id, videoComment.momentDraftId))
    .where(
      and(
        eq(videoDraft.videoId, videoId),
        sql`${videoComment.id} IN (SELECT value FROM json_each(${JSON.stringify(replies.map((reply) => reply.commentId))}))`,
        isNotNull(videoComment.agent),
        or(eq(videoComment.unsent, true), eq(videoComment.teamOnly, false)),
      ),
    )
  const saved = new Map(rows.map((row) => [row.id, row]))
  const those = (isSo: (row: (typeof rows)[number], reply: (typeof replies)[number]) => boolean) =>
    replies.filter((reply) => isSo(saved.get(reply.commentId)!, reply)).map((reply) => reply.commentId)
  const missing = replies.filter((reply) => !saved.has(reply.commentId)).map((reply) => reply.commentId)
  if (missing.length > 0) return { ...NOT_FOUND, commentIds: missing }
  const alreadySent = those((row, reply) => !row.unsent && row.body !== reply.body)
  if (alreadySent.length > 0) return { ok: false, error: 'already_sent', commentIds: alreadySent } as const
  const changed = those((row, reply) => row.unsent && row.lastCommentId !== reply.lastCommentId)
  if (changed.length > 0) return { ok: false, error: 'thread_changed', commentIds: changed } as const
  // Guests wouldn't see it yet, or would open the video and find the old cut.
  const early = those((row) => row.unsent && (row.draftStatus !== 'ready' || (row.momentStatus !== null && row.momentStatus !== 'ready')))
  if (early.length > 0) return { ok: false, error: 'version_not_ready', commentIds: early } as const

  const waiting = replies.filter((reply) => saved.get(reply.commentId)!.unsent)
  if (waiting.length > 0) {
    const now = Date.now()
    const approved = sql`json_each(${JSON.stringify(waiting)})`
    // Checked again in the writes, which are one transaction, and all or none: a guest may write, or a teammate send or
    // discard one, in this very moment.
    const ready = sql`${waiting.length} = (SELECT count(*) FROM ${approved} JOIN video_comment w ON w.id = value ->> 'commentId' WHERE w.unsent AND value ->> 'lastCommentId' IS ${newestIn(sql`coalesce(w.parent_id, w.id)`)})`
    const [, , sent] = await db.batch([
      touch(videoId),
      // Before the replies go, while they still pass that check.
      db
        .update(videoComment)
        .set({ resolvedAt: sql`coalesce(${videoComment.resolvedAt}, ${now})` })
        .where(and(sql`${videoComment.id} IN (SELECT r.parent_id FROM ${approved} JOIN video_comment r ON r.id = value ->> 'commentId' WHERE value ->> 'resolve')`, ready)),
      // Dated now, so that each stands last in its thread and the wait before the email starts here.
      db
        .update(videoComment)
        .set({
          body: sql`(SELECT value ->> 'body' FROM ${approved} WHERE value ->> 'commentId' = ${videoComment.id})`,
          createdAt: sql`${now} + (SELECT key FROM ${approved} WHERE value ->> 'commentId' = ${videoComment.id})`,
          teamOnly: false,
          unsent: false,
          authorUserId: actor.userId,
        })
        .where(and(sql`${videoComment.id} IN (SELECT value ->> 'commentId' FROM ${approved})`, ready))
        .returning({ id: videoComment.id }),
    ])
    if (sent.length === 0) return { ok: false, error: 'thread_changed', commentIds: waiting.map((reply) => reply.commentId) } as const
  }
  return { ok: true, commentIds: replies.map((reply) => reply.commentId) } as const
}

export const editVideoReplyInput = z.object({ commentId, body })

/** Other words for a reply or a new comment that waits. */
export async function editVideoReply(actor: VideoActor, input: z.infer<typeof editVideoReplyInput>) {
  const found = await ownedComment(actor, input.commentId)
  if (!found) return NOT_FOUND
  const edited = await db
    .update(videoComment)
    .set({ body: input.body })
    .where(and(eq(videoComment.id, input.commentId), eq(videoComment.unsent, true)))
    .returning({ id: videoComment.id })
  return edited.length > 0 ? threadResult(actor, found.rootId) : ({ ok: false, error: 'not_waiting' } as const)
}
