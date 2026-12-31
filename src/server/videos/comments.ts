// Review notes on a video's drafts: pinned to a moment or about the whole cut, answered in one level of replies, and
// resolved. Each operation takes the actor and refuses as `not_found` while the video-editing flag is off for them.
import { and, asc, eq, isNotNull, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { z } from 'zod'
import { actorPresentation, type McpClientInfo } from '#/lib/agent-actor'
import { memberOf } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, brandAsset, profile, user, video, videoComment, videoCommentAttachment, videoDraft } from '#/server/db/schema'
import { flagEnabledForUser } from '#/server/feature-flags'
import { localFiles, requestUploads, serveUpload } from '#/server/library/files'
import { ownedFile, touch } from './files'
import { mayOpen, ownedVideo, videoIdInput, type VideoActor } from './videos'

const NOT_FOUND = { ok: false, error: 'not_found' } as const
type CommentActor = VideoActor & { client?: McpClientInfo }

export const body = z.string().trim().min(1).max(5000)
export const requestId = z.uuid().optional().describe('Optional UUID. Send the same one when you retry, so it is not posted twice.')
export const commentId = z.string().min(1).describe('Comment id from list_video_comments.')
/** Omitted, it's true. */
const teamOnly = z.boolean().optional()

/** Guests read it, so a name with an email address in it is left out. */
export const authorName = (row: { displayName: string | null; name: string }) => [row.displayName, row.name].find((name) => name && !/\S@\S/.test(name)) ?? null

/** The threads a condition finds, as `readerId` sees them: the newest version first, then by moment, with notes on the whole video before them. */
async function threads(where: SQL | undefined, readerId: string | null) {
  const momentDraft = alias(videoDraft, 'moment_draft')
  const comments = db
    .select({
      id: videoComment.id,
      parentId: videoComment.parentId,
      draftId: videoComment.draftId,
      versionNumber: videoDraft.versionNumber,
      timeMs: videoComment.timeMs,
      momentDraftId: videoComment.momentDraftId,
      momentVersion: momentDraft.versionNumber,
      body: videoComment.body,
      agent: videoComment.agent,
      authorUserId: videoComment.authorUserId,
      displayName: profile.displayName,
      name: user.name,
      fromGuest: videoComment.fromGuest,
      teamOnly: videoComment.teamOnly,
      unsent: videoComment.unsent,
      resolvedAt: videoComment.resolvedAt,
      createdAt: videoComment.createdAt,
    })
    .from(videoComment)
    .innerJoin(videoDraft, eq(videoDraft.id, videoComment.draftId))
    .innerJoin(user, eq(user.id, videoComment.authorUserId))
    .leftJoin(profile, eq(profile.userId, user.id))
    .leftJoin(momentDraft, eq(momentDraft.id, videoComment.momentDraftId))
    .where(where)
    .orderBy(asc(videoComment.createdAt), asc(videoComment.id))
  const attached = db
    .select({
      commentId: videoCommentAttachment.commentId,
      id: brandAsset.id,
      fileName: brandAsset.fileName,
      contentType: brandAsset.contentType,
      sizeBytes: brandAsset.sizeBytes,
      status: brandAsset.status,
    })
    .from(videoCommentAttachment)
    .innerJoin(brandAsset, eq(brandAsset.id, videoCommentAttachment.assetId))
    .innerJoin(videoComment, eq(videoComment.id, videoCommentAttachment.commentId))
    .innerJoin(videoDraft, eq(videoDraft.id, videoComment.draftId))
    .where(where)
    .orderBy(asc(videoCommentAttachment.position))
  // Not db.batch: D1 returns its rows by column name, and the comments have two version numbers.
  const [rows, files] = await Promise.all([comments, attached])
  const attachments = (id: string) =>
    files.filter((file) => file.commentId === id).map(({ commentId: _, status, ...file }) => ({ ...file, status: status === 'ready' ? ('ready' as const) : ('uploading' as const) }))
  const written = (row: (typeof rows)[number]) => ({
    id: row.id,
    body: row.body,
    agent: row.agent,
    author: { name: authorName(row), you: row.authorUserId === readerId, guest: row.fromGuest },
    teamOnly: row.teamOnly,
    unsent: row.unsent,
    createdAt: row.createdAt,
    attachments: attachments(row.id),
  })
  return rows
    .filter((row) => row.parentId === null)
    .map((root) => ({
      ...written(root),
      draftId: root.draftId,
      versionNumber: root.versionNumber,
      timeMs: root.timeMs,
      resolvedAt: root.resolvedAt,
      replies: rows
        .filter((row) => row.parentId === root.id)
        .map((row) => ({
          ...written(row),
          teamOnly: root.teamOnly || row.teamOnly,
          moment: row.momentDraftId && row.momentVersion !== null && row.timeMs !== null ? { draftId: row.momentDraftId, versionNumber: row.momentVersion, timeMs: row.timeMs } : null,
        })),
    }))
    .sort((a, b) => (b.versionNumber ?? 0) - (a.versionNumber ?? 0) || (a.timeMs ?? -1) - (b.timeMs ?? -1))
}
/** The files attached to the threads' comments and replies. */
export const attachmentsOf = (found: VideoCommentThread[]) => found.flatMap((thread) => [...thread.attachments, ...thread.replies.flatMap((reply) => reply.attachments)])
export type VideoCommentThread = Awaited<ReturnType<typeof threads>>[number]
/** A file on a comment, by its id in the brand's Uploads. */
export type VideoCommentFile = VideoCommentThread['attachments'][number]

export async function threadResult(actor: VideoActor, rootId: string) {
  const [thread] = await threads(or(eq(videoComment.id, rootId), eq(videoComment.parentId, rootId)), actor.userId)
  return thread ? ({ ok: true, thread } as const) : NOT_FOUND
}

/**
 * The threads for everyone who can open the video's link, on versions whose file is here, also those the link no longer
 * shows. A moment in a version outside `drafts`, which it shows, is left out. So is every file.
 */
export async function sharedComments(videoId: string, readerId: string | null, drafts: { id: string }[]) {
  const found = await threads(and(eq(videoDraft.videoId, videoId), eq(videoDraft.status, 'ready'), isNotNull(videoDraft.versionNumber), eq(videoComment.teamOnly, false)), readerId)
  const written = ({ id, body, author, createdAt }: Pick<VideoCommentThread, 'id' | 'body' | 'author' | 'createdAt'>) => ({ id, body, author, createdAt })
  return found.map(({ versionNumber, timeMs, resolvedAt, replies, ...root }) => ({
    ...written(root),
    versionNumber: versionNumber!,
    timeMs,
    resolvedAt,
    replies: replies.map(({ moment, ...reply }) => ({
      ...written(reply),
      moment: moment && drafts.some((draft) => draft.id === moment.draftId) ? { versionNumber: moment.versionNumber, timeMs: moment.timeMs } : null,
    })),
  }))
}
export type SharedCommentThread = Awaited<ReturnType<typeof sharedComments>>[number]

/** A comment on the actor's video, with the note that starts its thread, if the feature is on for them. */
export async function ownedComment(actor: VideoActor, id: string) {
  if (!(await flagEnabledForUser('videoEditing', actor.userId))) return undefined
  const root = alias(videoComment, 'root')
  const found = await db
    .select({
      rootId: sql<string>`coalesce(${videoComment.parentId}, ${videoComment.id})`,
      // A reply is for everyone only in a thread that is.
      threadTeamOnly: sql<boolean>`coalesce(${root.teamOnly}, ${videoComment.teamOnly})`.mapWith(Boolean),
      draftId: videoComment.draftId,
      videoId: videoDraft.videoId,
      brandId: video.brandId,
    })
    .from(videoComment)
    .leftJoin(root, eq(root.id, videoComment.parentId))
    .innerJoin(videoDraft, eq(videoDraft.id, videoComment.draftId))
    .innerJoin(video, eq(video.id, videoDraft.videoId))
    .innerJoin(brand, eq(brand.id, video.brandId))
    .where(and(eq(videoComment.id, id), memberOf(actor.userId)))
    .get()
  return found && mayOpen(actor, found.videoId) ? found : undefined
}

type NewComment = Pick<typeof videoComment.$inferInsert, 'id' | 'draftId' | 'parentId' | 'authorUserId' | 'agent' | 'fromGuest' | 'teamOnly' | 'unsent' | 'body' | 'timeMs' | 'momentDraftId'>

/**
 * Saves it once per id: a retry with other words is an edit. The rows are empty when the id is not this comment, also when
 * its author left the team since, or when someone has sent it to guests for an agent.
 */
export const saveComment = (row: NewComment) =>
  db
    .insert(videoComment)
    .values({ ...row, createdAt: new Date() })
    .onConflictDoUpdate({
      target: videoComment.id,
      set: { body: sql`excluded.body`, teamOnly: sql`excluded.team_only`, unsent: sql`excluded.unsent`, timeMs: sql`excluded.time_ms`, momentDraftId: sql`excluded.moment_draft_id` },
      setWhere: sql`${videoComment.draftId} = excluded.draft_id and ${videoComment.parentId} is excluded.parent_id and ${videoComment.authorUserId} = excluded.author_user_id and ${videoComment.agent} is excluded.agent and ${videoComment.fromGuest} = excluded.from_guest and (${videoComment.agent} is null or ${videoComment.teamOnly})`,
    })
    .returning({ id: videoComment.id })

/**
 * Saves what someone in the team wrote, and returns its id and its thread. What an agent or the holder of a review key
 * writes stays with the team: nobody in it has read that yet. `forGuests`: it is to go to them once someone has.
 */
async function post(
  actor: CommentActor,
  videoId: string,
  { requestId: id = crypto.randomUUID(), forGuests = false, ...input }: { requestId?: string; forGuests?: boolean; draftId: string; parentId: string | null; body: string; teamOnly?: boolean; timeMs?: number | null; momentDraftId?: string },
) {
  const row = { ...input, teamOnly: actor.via === 'mcp' || actor.onlyVideoId !== undefined || (input.teamOnly ?? true), unsent: forGuests && actor.via === 'mcp' }
  const agent = actor.via === 'mcp' ? actorPresentation({ kind: 'mcp', clientName: actor.client?.name ?? '' }).label : null
  const [saved] = await db.batch([saveComment({ id, ...row, authorUserId: actor.userId, agent }), touch(videoId)])
  if (saved.length === 0) return NOT_FOUND
  const result = await threadResult(actor, row.parentId ?? id)
  return result.ok ? { ...result, commentId: id } : result
}

/** The draft, if it is a version of a video of the actor's, whether or not its file is here yet. */
async function ownedVersion(actor: VideoActor, draftId: string) {
  const draft = await ownedFile(actor, { type: 'draft', fileId: draftId })
  const version = draft && (await db.select({ number: videoDraft.versionNumber }).from(videoDraft).where(eq(videoDraft.id, draft.id)).get())
  return version?.number ? draft : undefined
}
export const pastEnd = (draft: { durationMs: number | null }, timeMs: number | null) =>
  timeMs !== null && draft.durationMs !== null && timeMs > draft.durationMs ? ({ ok: false, error: 'past_end', durationMs: draft.durationMs } as const) : undefined

export const listVideoCommentsInput = videoIdInput.extend({
  draftId: z.string().min(1).optional().describe('Only the notes on this draft. Omit for every version.'),
  status: z.enum(['open', 'resolved', 'all']).default('open'),
})

export async function listVideoComments(actor: VideoActor, { videoId, draftId, status }: z.infer<typeof listVideoCommentsInput>) {
  if (!(await ownedVideo(actor, videoId))) return NOT_FOUND
  const found = await threads(and(eq(videoDraft.videoId, videoId), draftId ? eq(videoDraft.id, draftId) : undefined), actor.userId)
  return { ok: true, comments: found.filter((thread) => status === 'all' || (thread.resolvedAt === null) === (status === 'open')) } as const
}

export const createVideoCommentInput = z.object({
  draftId: z.string().min(1).describe('Draft id from get_video.'),
  body,
  timeMs: z.number().int().nonnegative().nullable().default(null).describe('The moment it is about, in milliseconds from the start. Omit for a note on the whole video.'),
  teamOnly,
  forGuests: z
    .boolean()
    .optional()
    .describe('true: a comment for the people outside the team. It waits, for the team only, until the creator approves it. false or omitted: only the team ever sees it.'),
  requestId,
})

/** Starts a thread on a version, whether or not its file is here yet. */
export async function createVideoComment(actor: CommentActor, input: z.infer<typeof createVideoCommentInput>) {
  const draft = await ownedVersion(actor, input.draftId)
  if (!draft) return NOT_FOUND
  return pastEnd(draft, input.timeMs) ?? post(actor, draft.videoId, { ...input, parentId: null })
}

export const createVideoCommentReplyInput = z.object({
  commentId,
  body,
  moment: z
    .object({ draftId: z.string().min(1).describe('Draft id of the version it is in.'), timeMs: z.number().int().nonnegative().describe('Milliseconds from the start of that version.') })
    .optional()
    .describe('Where the change shows, most often in the new version. The creator opens it there with one click.'),
  teamOnly,
  forGuests: z
    .boolean()
    .optional()
    .describe('true: an answer for the people outside the team in this thread. It waits, for the team only, until the creator approves it. false or omitted: only the team ever sees it.'),
  requestId,
})

/** Adds to the thread `commentId` is in. */
export async function createVideoCommentReply(actor: CommentActor, { commentId, moment, ...input }: z.infer<typeof createVideoCommentReplyInput>) {
  const found = await ownedComment(actor, commentId)
  if (!found) return NOT_FOUND
  if (input.forGuests && found.threadTeamOnly) return { ok: false, error: 'team_only_thread' } as const
  if (moment) {
    const draft = await ownedVersion(actor, moment.draftId)
    if (draft?.videoId !== found.videoId) return NOT_FOUND
    const refused = pastEnd(draft, moment.timeMs)
    if (refused) return refused
  }
  return post(actor, found.videoId, { ...input, teamOnly: found.threadTeamOnly || input.teamOnly, draftId: found.draftId, parentId: found.rootId, timeMs: moment?.timeMs, momentDraftId: moment?.draftId })
}

export const requestVideoCommentAttachmentsInput = z.object({ commentId, files: localFiles })

/** Attaches local files to a comment at once, after those it has, and opens an upload to the brand's Uploads for each. */
export async function requestVideoCommentAttachments(actor: VideoActor, { commentId, files }: z.infer<typeof requestVideoCommentAttachmentsInput>) {
  const found = await ownedComment(actor, commentId)
  if (!found) return NOT_FOUND
  const opened = await requestUploads(actor, found.brandId, files)
  if (!opened.ok) return opened
  await db.insert(videoCommentAttachment).select(
    sql`SELECT c.id, f.value, f.key + (SELECT coalesce(max(a.position) + 1, 0) FROM ${videoCommentAttachment} a WHERE a.comment_id = c.id)
      FROM ${videoComment} c, json_each(${JSON.stringify(opened.uploads.map((upload) => upload.uploadId))}) f WHERE c.id = ${commentId}`,
  )
  return opened
}

/** Serves an upload that is on a comment of a video the actor may open. A review key opens no other upload. */
export async function serveCommentFile(actor: VideoActor | null, uploadId: string, request: Request) {
  const on =
    actor &&
    (await db
      .select({ brandId: video.brandId })
      .from(videoCommentAttachment)
      .innerJoin(videoComment, eq(videoComment.id, videoCommentAttachment.commentId))
      .innerJoin(videoDraft, eq(videoDraft.id, videoComment.draftId))
      .innerJoin(video, eq(video.id, videoDraft.videoId))
      .innerJoin(brand, eq(brand.id, video.brandId))
      .where(and(eq(videoCommentAttachment.assetId, uploadId), memberOf(actor.userId), actor.onlyVideoId ? eq(video.id, actor.onlyVideoId) : undefined))
      .get())
  if (!on || !(await flagEnabledForUser('videoEditing', actor.userId))) return new Response('Not found', { status: 404 })
  return serveUpload(actor, { brandId: on.brandId, assetId: uploadId }, request)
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
  return threadResult(actor, found.rootId)
}

export const deleteVideoCommentInput = z.object({
  commentId,
  onlyUnsent: z.boolean().optional().describe("Deletes it only if it still waits to be sent. Otherwise it answers not_waiting."),
})

/** Removes a comment for good. Its files stay in Uploads. The note that starts a thread takes its replies with it. */
export async function deleteVideoComment(actor: VideoActor, { commentId, onlyUnsent }: z.infer<typeof deleteVideoCommentInput>) {
  if (!(await ownedComment(actor, commentId))) return NOT_FOUND
  const deleted = await db.delete(videoComment).where(and(eq(videoComment.id, commentId), onlyUnsent ? eq(videoComment.unsent, true) : undefined)).returning({ id: videoComment.id })
  return onlyUnsent && deleted.length === 0 ? ({ ok: false, error: 'not_waiting' } as const) : ({ ok: true } as const)
}
