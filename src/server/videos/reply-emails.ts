// The emails that tell guests what the team answered them. The five-minute cron sends them, a few minutes after the reply,
// so that a creator who answers ten comments sends one email, and a reply deleted right away sends none.
import { env } from 'cloudflare:workers'
import { and, asc, eq, exists, gt, isNull, lte, ne, notExists, or, sql } from 'drizzle-orm'
import { alias, type SQLiteColumn } from 'drizzle-orm/sqlite-core'
import { z } from 'zod'
import { clock } from '#/lib/format'
import { watchPath } from '#/lib/video-share'
import { db } from '#/server/db/client'
import { user, video, videoComment, videoDraft, videoReplyEmail, videoReplyEmailStop, videoShare, videoSharePerson } from '#/server/db/schema'
import { sendRepliesEmail } from '#/server/email'
import { signUntil, verifyUntil } from '#/server/signing'
import { openSharedVideo, type SharedVideo } from './share'

const MINUTE = 60_000
const DAY_MS = 24 * 60 * MINUTE
/** How long the first of a guest's replies waits for others. */
const WAIT_MS = 5 * MINUTE
/** The most emails one run sends. Each takes about 10 queries, and D1 allows a Worker 1,000 a run. The others go with the next. */
const MAX_A_RUN = 50
const STOP_PURPOSE = 'video-reply-emails-stop'
const YEAR_S = 365 * 86_400

/** Replies of the last day for everyone, written by the team themselves, and the guests in their threads who haven't been told. */
async function untold(now: number) {
  const root = alias(videoComment, 'root')
  const theirs = alias(videoComment, 'theirs')
  const later = alias(videoComment, 'later')
  const laterDraft = alias(videoDraft, 'later_draft')
  const told = db.select({ one: sql`1` }).from(videoReplyEmail).where(and(eq(videoReplyEmail.commentId, videoComment.id), eq(videoReplyEmail.userId, user.id)))
  const stopped = db.select({ one: sql`1` }).from(videoReplyEmailStop).where(and(eq(videoReplyEmailStop.videoId, videoShare.videoId), eq(videoReplyEmailStop.userId, user.id)))
  // The email holds the link. Someone the team replaced it for must not get the new one from us. What was being saved
  // through the old link as it was replaced comes a moment later, so the first minute doesn't count.
  const added = db.select({ one: sql`1` }).from(videoSharePerson).where(and(eq(videoSharePerson.videoId, videoShare.videoId), eq(videoSharePerson.email, sql`lower(${user.email})`)))
  const wroteSince = db
    .select({ one: sql`1` })
    .from(later)
    .innerJoin(laterDraft, eq(laterDraft.id, later.draftId))
    .where(and(eq(laterDraft.videoId, videoShare.videoId), eq(later.authorUserId, user.id), eq(later.fromGuest, true), sql`${later.createdAt} > ${videoShare.replacedAt} + ${MINUTE}`))
  return db
    .selectDistinct({ replyId: videoComment.id, repliedAt: videoComment.createdAt, videoId: videoShare.videoId, token: videoShare.token, userId: user.id, email: user.email })
    .from(videoComment)
    .innerJoin(root, and(eq(root.id, videoComment.parentId), eq(root.teamOnly, false)))
    .innerJoin(
      theirs,
      and(
        or(eq(theirs.id, root.id), eq(theirs.parentId, root.id)),
        eq(theirs.fromGuest, true),
        eq(theirs.teamOnly, false),
        lte(theirs.createdAt, videoComment.createdAt),
        ne(theirs.authorUserId, videoComment.authorUserId),
      ),
    )
    .innerJoin(user, and(eq(user.id, theirs.authorUserId), eq(user.emailVerified, true)))
    .innerJoin(videoDraft, eq(videoDraft.id, videoComment.draftId))
    .innerJoin(videoShare, eq(videoShare.videoId, videoDraft.videoId))
    .where(
      and(
        gt(videoComment.createdAt, new Date(now - DAY_MS)),
        eq(videoComment.teamOnly, false),
        eq(videoComment.fromGuest, false),
        isNull(videoComment.agent),
        // Those who can't open the link must not take the places of those who can.
        or(eq(videoShare.access, 'link'), and(eq(videoShare.access, 'invited'), exists(added))),
        or(isNull(videoShare.offAt), gt(videoShare.offAt, new Date(now))),
        notExists(told),
        notExists(stopped),
        or(isNull(videoShare.replacedAt), exists(added), exists(wroteSince)),
      ),
    )
    .orderBy(asc(videoComment.createdAt), asc(videoComment.id))
}
type Untold = Awaited<ReturnType<typeof untold>>[number]

/** Emails each guest once about the replies they haven't been told of. What can't go out now is tried again for a day. */
export async function emailReplies(now = Date.now()) {
  const guests = new Map<string, Untold[]>()
  for (const row of await untold(now)) guests.set(`${row.videoId}/${row.userId}`, [...(guests.get(`${row.videoId}/${row.userId}`) ?? []), row])
  const due = [...guests.values()].filter(([first]) => first.repliedAt.getTime() <= now - WAIT_MS).slice(0, MAX_A_RUN)
  // Side by side, so that a slow or failed one holds up nobody else.
  await Promise.all(due.map((rows) => emailGuest(rows).catch((error) => console.error('Reply email failed', { error: String(error) }))))
}

/** `rows` are of one guest and one video. */
async function emailGuest(rows: Untold[]) {
  const [{ videoId, userId, email, token }] = rows
  // What the page shows them at this moment is all that the email can tell.
  const opened = await openSharedVideo({ userId }, { link: token })
  if (!opened.ok || opened.video.team) return
  const { title, brandName, role, drafts, comments } = opened.video
  const visible = comments.flatMap((thread) => {
    const inThread = [thread, ...thread.replies]
    return thread.replies
      .filter((reply) => rows.some((row) => row.replyId === reply.id))
      .flatMap((reply) => {
        const mine = inThread.filter(({ author, createdAt }) => author.you && author.guest && createdAt <= reply.createdAt).at(-1)
        return mine ? [{ thread, reply, toYou: mine.body }] : []
      })
  })
  if (visible.length === 0) return
  // Taken before it goes out, so that two runs at once can't both send it.
  const taken = await db
    .insert(videoReplyEmail)
    .select(
      db
        .select({ commentId: videoComment.id, userId: sql<string>`${userId}`.as('user_id'), createdAt: sql<Date>`${Date.now()}`.as('created_at') })
        .from(videoComment)
        .where(oneOf(videoComment.id, visible)),
    )
    .onConflictDoNothing()
    .returning({ commentId: videoReplyEmail.commentId })
  const found = visible.filter(({ reply }) => taken.some((row) => row.commentId === reply.id)).sort((a, b) => a.reply.createdAt.getTime() - b.reply.createdAt.getTime())
  if (found.length === 0) return
  const { expires, sig } = await signUntil(STOP_PURPOSE, `${videoId}.${userId}`, YEAR_S)
  try {
    await sendRepliesEmail(email, {
      title,
      replies: found.map(({ reply, toYou }) => ({ name: reply.author.name ?? `Someone at ${brandName}`, body: reply.body, toYou })),
      ...(found.length === 1 ? opensAt(token, drafts, found[0]) : opensAt(token, drafts)),
      mayAnswer: role === 'comment',
      stopUrl: absolute(`/watch/stop?${new URLSearchParams({ video: videoId, user: userId, expires: String(expires), sig })}`),
    })
  } catch (error) {
    await db.delete(videoReplyEmail).where(and(eq(videoReplyEmail.userId, userId), oneOf(videoReplyEmail.commentId, found)))
    throw error
  }
}

/** One parameter however many there are, because D1 takes 100. */
const oneOf = (id: SQLiteColumn, found: { reply: { id: string } }[]) => sql`${id} IN (SELECT value FROM json_each(${JSON.stringify(found.map(({ reply }) => reply.id))}))`
const absolute = (path: string) => new URL(path, env.BETTER_AUTH_URL).toString()

/** The button: the moment where the reply's change shows, or else the one its thread is about, if the link shows that version. */
function opensAt(token: string, drafts: SharedVideo['drafts'], found?: { thread: SharedVideo['comments'][number]; reply: SharedVideo['comments'][number]['replies'][number] }) {
  const at = found && [found.reply.moment, found.thread].find((place) => place && drafts.some((draft) => draft.versionNumber === place.versionNumber))
  if (!at || at.timeMs === null) return { action: 'Watch the video', url: absolute(watchPath(token)) }
  const seconds = Math.floor(at.timeMs / 1000)
  return { action: `Watch version ${at.versionNumber} from ${clock(seconds * 1000)}`, url: absolute(`${watchPath(token)}&v=${at.versionNumber}&t=${seconds}`) }
}

export const stopReplyEmailsInput = z.object({ video: z.string().max(100), user: z.string().max(100), expires: z.number(), sig: z.string().max(100) })

/** No more of these emails for the person whose email held this, about this video. Safe to repeat. */
export async function stopReplyEmails({ video: videoId, user: userId, expires, sig }: z.infer<typeof stopReplyEmailsInput>) {
  if (!(await verifyUntil(STOP_PURPOSE, `${videoId}.${userId}`, expires, sig))) return { ok: false, error: 'invalid_link' } as const
  // Nothing to stop once either is gone.
  await db
    .insert(videoReplyEmailStop)
    .select(db.select({ videoId: video.id, userId: user.id, createdAt: sql<Date>`${Date.now()}`.as('created_at') }).from(video).innerJoin(user, eq(user.id, userId)).where(eq(video.id, videoId)))
    .onConflictDoNothing()
  return { ok: true } as const
}
