// Review notes on a video's drafts: pinned to a moment or about the whole cut, answered in one level of replies, and
// resolved. Each operation takes the actor and refuses as `not_found` while the video-editing flag is off for them.
import { and, asc, eq, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { actorPresentation, type McpClientInfo } from '#/lib/agent-actor'
import { db } from '#/server/db/client'
import { brand, video, videoComment, videoDraft } from '#/server/db/schema'
import { flagEnabledForUser } from '#/server/feature-flags'
import { ownedFile, touch } from './files'
import { mayOpen, ownedVideo, videoIdInput, type VideoActor } from './videos'

const NOT_FOUND = { ok: false, error: 'not_found' } as const
type CommentActor = VideoActor & { client?: McpClientInfo }

const body = z.string().trim().min(1).max(5000)
const requestId = z.uuid().optional().describe('Optional UUID. Send the same one when you retry, so it is not posted twice.')
const commentId = z.string().min(1).describe('Comment id from list_video_comments.')

/** The threads a condition finds, the newest version first, then by moment, with notes on the whole video before them. */
async function threads(where: SQL | undefined) {
  const rows = await db
    .select({
      id: videoComment.id,
      parentId: videoComment.parentId,
      draftId: videoComment.draftId,
      versionNumber: videoDraft.versionNumber,
      timeMs: videoComment.timeMs,
      body: videoComment.body,
      agent: videoComment.agent,
      resolvedAt: videoComment.resolvedAt,
      createdAt: videoComment.createdAt,
    })
    .from(videoComment)
    .innerJoin(videoDraft, eq(videoDraft.id, videoComment.draftId))
    .where(where)
    .orderBy(asc(videoComment.createdAt), asc(videoComment.id))
  return rows
    .filter((row) => row.parentId === null)
    .map(({ parentId: _, ...thread }) => ({
      ...thread,
      replies: rows.filter((row) => row.parentId === thread.id).map(({ id, body, agent, createdAt }) => ({ id, body, agent, createdAt })),
    }))
    .sort((a, b) => (b.versionNumber ?? 0) - (a.versionNumber ?? 0) || (a.timeMs ?? -1) - (b.timeMs ?? -1))
}
export type VideoCommentThread = Awaited<ReturnType<typeof threads>>[number]

async function threadResult(rootId: string) {
  const [thread] = await threads(or(eq(videoComment.id, rootId), eq(videoComment.parentId, rootId)))
  return thread ? ({ ok: true, thread } as const) : NOT_FOUND
}

/** A comment on the actor's video, with the note that starts its thread, if the feature is on for them. */
async function ownedComment(actor: VideoActor, id: string) {
  if (!(await flagEnabledForUser('videoEditing', actor.userId))) return undefined
  const found = await db
    .select({ rootId: sql<string>`coalesce(${videoComment.parentId}, ${videoComment.id})`, draftId: videoComment.draftId, videoId: videoDraft.videoId })
    .from(videoComment)
    .innerJoin(videoDraft, eq(videoDraft.id, videoComment.draftId))
    .innerJoin(video, eq(video.id, videoDraft.videoId))
    .innerJoin(brand, eq(brand.id, video.brandId))
    .where(and(eq(videoComment.id, id), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found && mayOpen(actor, found.videoId) ? found : undefined
}

/** Saves it once per `requestId`, a retry with other words as an edit, and returns its thread. */
async function post(
  actor: CommentActor,
  videoId: string,
  { requestId: id = crypto.randomUUID(), ...row }: { requestId?: string; draftId: string; parentId: string | null; body: string; timeMs?: number | null },
) {
  const agent = actor.via === 'mcp' ? actorPresentation({ kind: 'mcp', clientName: actor.client?.name ?? '' }).label : null
  const [saved] = await db.batch([
    db
      .insert(videoComment)
      .values({ id, ...row, authorUserId: actor.userId, agent, createdAt: new Date() })
      .onConflictDoUpdate({
        target: videoComment.id,
        set: { body: sql`excluded.body`, timeMs: sql`excluded.time_ms` },
        // An id already used for something else is not this comment.
        setWhere: sql`${videoComment.draftId} = excluded.draft_id and ${videoComment.parentId} is excluded.parent_id and ${videoComment.agent} is excluded.agent`,
      })
      .returning({ id: videoComment.id }),
    touch(videoId),
  ])
  return saved.length > 0 ? threadResult(row.parentId ?? id) : NOT_FOUND
}

export const listVideoCommentsInput = videoIdInput.extend({
  draftId: z.string().min(1).optional().describe('Only the notes on this draft. Omit for every version.'),
  status: z.enum(['open', 'resolved', 'all']).default('open'),
})

export async function listVideoComments(actor: VideoActor, { videoId, draftId, status }: z.infer<typeof listVideoCommentsInput>) {
  if (!(await ownedVideo(actor, videoId))) return NOT_FOUND
  const found = await threads(and(eq(videoDraft.videoId, videoId), draftId ? eq(videoDraft.id, draftId) : undefined))
  return { ok: true, comments: found.filter((thread) => status === 'all' || (thread.resolvedAt === null) === (status === 'open')) } as const
}

export const createVideoCommentInput = z.object({
  draftId: z.string().min(1).describe('Draft id from get_video.'),
  body,
  timeMs: z.number().int().nonnegative().nullable().default(null).describe('The moment it is about, in milliseconds from the start. Omit for a note on the whole video.'),
  requestId,
})

/** Starts a thread on a version, whether or not its file is here yet. */
export async function createVideoComment(actor: CommentActor, input: z.infer<typeof createVideoCommentInput>) {
  const draft = await ownedFile(actor, { type: 'draft', fileId: input.draftId })
  const version = draft && (await db.select({ number: videoDraft.versionNumber }).from(videoDraft).where(eq(videoDraft.id, draft.id)).get())
  if (!draft || !version?.number) return NOT_FOUND
  if (input.timeMs !== null && draft.durationMs !== null && input.timeMs > draft.durationMs) return { ok: false, error: 'past_end', durationMs: draft.durationMs } as const
  return post(actor, draft.videoId, { ...input, parentId: null })
}

export const createVideoCommentReplyInput = z.object({ commentId, body, requestId })

/** Adds to the thread `commentId` is in. */
export async function createVideoCommentReply(actor: CommentActor, { commentId, ...input }: z.infer<typeof createVideoCommentReplyInput>) {
  const found = await ownedComment(actor, commentId)
  return found ? post(actor, found.videoId, { ...input, draftId: found.draftId, parentId: found.rootId }) : NOT_FOUND
}

export const setVideoCommentResolvedInput = z.object({ commentId, resolved: z.boolean().describe('true resolves the thread, false opens it again.') })

/** Resolves the thread `commentId` is in, or opens it again. One already resolved keeps its time. */
export async function setVideoCommentResolved(actor: VideoActor, { commentId, resolved }: z.infer<typeof setVideoCommentResolvedInput>) {
  const found = await ownedComment(actor, commentId)
  if (!found) return NOT_FOUND
  await db
    .update(videoComment)
    .set({ resolvedAt: resolved ? sql`coalesce(${videoComment.resolvedAt}, ${Date.now()})` : null })
    .where(eq(videoComment.id, found.rootId))
  return threadResult(found.rootId)
}

export const deleteVideoCommentInput = z.object({ commentId })

/** Removes a comment for good. The note that starts a thread takes its replies with it. */
export async function deleteVideoComment(actor: VideoActor, { commentId }: z.infer<typeof deleteVideoCommentInput>) {
  if (!(await ownedComment(actor, commentId))) return NOT_FOUND
  await db.delete(videoComment).where(eq(videoComment.id, commentId))
  return { ok: true } as const
}
