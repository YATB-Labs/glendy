// What a team is told about its videos. When and to whom is in src/server/notifications/.
import { and, asc, eq, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { clock } from '#/lib/format'
import { db } from '#/server/db/client'
import { profile, user, video, videoComment, videoDraft } from '#/server/db/schema'
import type { Told } from '#/server/notifications/tell'
import { waitingRequests } from './access-requests'
import { authorName } from './comments'

type About = { subjectId: string; itemIds: string[] }

/** The Share window, which also has the switches of these emails. */
const sharePath = (videoId: string) => `/videos/${videoId}?share=1`

/** What guests wrote on a video, with their words as they are now. */
export async function tellGuestComments({ subjectId: videoId, itemIds }: About): Promise<Told | null> {
  const root = alias(videoComment, 'root')
  const rows = await db
    .select({
      title: video.title,
      body: videoComment.body,
      // A reply is about the moment of its thread.
      timeMs: sql<number | null>`coalesce(${root.timeMs}, ${videoComment.timeMs})`,
      version: videoDraft.versionNumber,
      displayName: profile.displayName,
      name: user.name,
    })
    .from(videoComment)
    .innerJoin(videoDraft, eq(videoDraft.id, videoComment.draftId))
    .innerJoin(video, eq(video.id, videoDraft.videoId))
    .innerJoin(user, eq(user.id, videoComment.authorUserId))
    .leftJoin(profile, eq(profile.userId, user.id))
    .leftJoin(root, eq(root.id, videoComment.parentId))
    .where(and(eq(video.id, videoId), sql`${videoComment.id} IN (SELECT value FROM json_each(${JSON.stringify(itemIds)}))`))
    .orderBy(asc(videoComment.createdAt), asc(videoComment.id))
  if (rows.length === 0) return null
  const entries = rows.map((row) => ({
    who: authorName(row) ?? 'A guest',
    where: `version ${row.version}${row.timeMs === null ? '' : ` at ${clock(row.timeMs)}`}`,
    words: row.body,
  }))
  const [{ title, version }] = rows
  return {
    headline: rows.length === 1 ? `${entries[0].who} commented on “${title}”` : `${rows.length} new comments on “${title}”`,
    entries,
    action: 'Open the video',
    path: `/videos/${videoId}${rows.every((row) => row.version === version) ? `?v=${version}` : ''}`,
    settingsPath: sharePath(videoId),
  }
}

/** Who asks to see a video, and still waits for an answer. */
export async function tellAccessRequests({ subjectId: videoId, itemIds }: About): Promise<Told | null> {
  const [requests, about] = await Promise.all([waitingRequests(videoId, itemIds), db.select({ title: video.title }).from(video).where(eq(video.id, videoId)).get()])
  if (requests.length === 0 || !about) return null
  const [{ name }] = requests
  const one = requests.length === 1
  return {
    headline: `${one ? `${name} asks` : `${requests.length} people ask`} to see “${about.title}”`,
    entries: requests.map((request) => ({ who: request.name, address: request.email, words: request.message })),
    action: one ? 'Review request' : 'Review requests',
    path: sharePath(videoId),
    settingsPath: sharePath(videoId),
    note: one ? `We checked that this address is theirs. If you don't know ${name}, you can ignore this email.` : "We checked that these addresses are theirs. If you don't know them, you can ignore this email.",
  }
}
