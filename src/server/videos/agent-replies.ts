// The answers an agent writes for guests. Each waits, for the team only (`unsent`), until someone in the team approves its
// exact words: in the app, or in their AI chat, where the agent sends it after they say yes.
import { and, eq, isNotNull, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { z } from 'zod'
import { linkOff } from '#/lib/video-share'
import { db } from '#/server/db/client'
import { videoComment, videoDraft, videoShare } from '#/server/db/schema'
import { body, commentId, ownedComment, threadResult } from './comments'
import { touch } from './files'
import { ownedVideo, videoIdInput, type VideoActor } from './videos'

const NOT_FOUND = { ok: false, error: 'not_found' } as const

export const sendVideoRepliesInput = videoIdInput.extend({
  replies: z
    .array(
      z.object({
        commentId: z.string().min(1).describe('Id of the reply that waits (unsent true in list_video_comments).'),
        body: body.describe('The exact words the creator approved. They go out, whatever was saved before.'),
        lastCommentId: z.string().min(1).describe('Id of the newest message in the thread that the creator has seen, not counting replies that wait: the last reply, or else the comment that starts it.'),
      }),
    )
    .min(1)
    .max(50)
    .refine((replies) => new Set(replies.map((reply) => reply.commentId)).size === replies.length, 'Each reply once.'),
  resolve: z.boolean().default(false).describe('Also resolves their threads. Only when the creator asks for it.'),
})

/**
 * Sends replies that wait: from now on everyone who can open the link reads them, under the approver's name, and guests in
 * the thread get an email a few minutes later. All or none. Safe to repeat: one sent with the same words stays as it is.
 */
export async function sendVideoReplies(actor: VideoActor, { videoId, replies, resolve }: z.infer<typeof sendVideoRepliesInput>) {
  // An agent has the review key, so it proves nobody's approval.
  if (actor.onlyVideoId !== undefined || !(await ownedVideo(actor, videoId))) return NOT_FOUND
  const share = await db.select({ access: videoShare.access, offAt: videoShare.offAt }).from(videoShare).where(eq(videoShare.videoId, videoId)).get()
  if (!share || share.access === 'team' || linkOff(share)) return { ok: false, error: 'not_shared' } as const

  const momentDraft = alias(videoDraft, 'moment_draft')
  const rows = await db
    .select({
      id: videoComment.id,
      threadId: sql<string>`${videoComment.parentId}`,
      body: videoComment.body,
      unsent: videoComment.unsent,
      momentStatus: momentDraft.status,
      lastCommentId: sql<string>`(SELECT l.id FROM video_comment l WHERE (l.id = ${videoComment.parentId} OR l.parent_id = ${videoComment.parentId}) AND NOT l.unsent ORDER BY l.created_at DESC, l.id DESC LIMIT 1)`,
    })
    .from(videoComment)
    .innerJoin(videoDraft, eq(videoDraft.id, videoComment.draftId))
    .leftJoin(momentDraft, eq(momentDraft.id, videoComment.momentDraftId))
    .where(
      and(
        eq(videoDraft.videoId, videoId),
        sql`${videoComment.id} IN (SELECT value FROM json_each(${JSON.stringify(replies.map((reply) => reply.commentId))}))`,
        isNotNull(videoComment.agent),
        isNotNull(videoComment.parentId),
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
  // Its guests would open the video and find the old cut.
  const early = those((row) => row.unsent && row.momentStatus !== null && row.momentStatus !== 'ready')
  if (early.length > 0) return { ok: false, error: 'version_not_ready', commentIds: early } as const

  const waiting = replies.filter((reply) => saved.get(reply.commentId)!.unsent)
  const now = Date.now()
  // Dated now, so that it stands last in its thread and the wait before the email starts here.
  const [, ...sent] = await db.batch([
    touch(videoId),
    ...waiting.map((reply, i) =>
      db
        .update(videoComment)
        .set({ body: reply.body, teamOnly: false, unsent: false, authorUserId: actor.userId, createdAt: new Date(now + i) })
        .where(and(eq(videoComment.id, reply.commentId), eq(videoComment.unsent, true)))
        .returning({ id: videoComment.id }),
    ),
  ])
  // Someone else sent or deleted it in this very moment.
  const lost = waiting.filter((_, i) => sent[i].length === 0).map((reply) => reply.commentId)
  if (resolve && waiting.length > lost.length) {
    const threadIds = waiting.filter((reply) => !lost.includes(reply.commentId)).map((reply) => saved.get(reply.commentId)!.threadId)
    await db
      .update(videoComment)
      .set({ resolvedAt: sql`coalesce(${videoComment.resolvedAt}, ${now})` })
      .where(sql`${videoComment.id} IN (SELECT value FROM json_each(${JSON.stringify(threadIds)}))`)
  }
  return lost.length > 0 ? ({ ok: false, error: 'already_sent', commentIds: lost } as const) : ({ ok: true, commentIds: replies.map((reply) => reply.commentId) } as const)
}

export const editVideoReplyInput = z.object({ commentId, body })

/** Other words for a reply that waits. */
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
