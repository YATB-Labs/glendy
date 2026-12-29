// Who asked to see a video that isn't shared with them. The operations are in ./share.ts.
import { and, asc, eq, isNull, notExists, sql } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { brandMember, profile, user, video, videoAccessRequest } from '#/server/db/schema'
import { personName } from '#/server/team/members'

/** A request that nobody answered. Someone who has joined the team since needs no answer. */
export const waiting = (videoId: string) =>
  and(
    eq(videoAccessRequest.videoId, videoId),
    isNull(videoAccessRequest.declinedAt),
    notExists(
      db
        .select({ one: sql`1` })
        .from(brandMember)
        .innerJoin(video, eq(video.brandId, brandMember.brandId))
        .where(and(eq(video.id, videoId), eq(brandMember.userId, videoAccessRequest.userId))),
    ),
  )

/** The requests of the people with these addresses, in lower case, also the declined ones. */
export const requestsOf = (videoId: string, emails: string[]) =>
  and(
    eq(videoAccessRequest.videoId, videoId),
    sql`${videoAccessRequest.userId} IN (SELECT ${user.id} FROM ${user} WHERE lower(${user.email}) IN (SELECT value FROM json_each(${JSON.stringify(emails)})))`,
  )

/** Which of these people asked for access, whatever the answer was. */
export async function askersAmong(videoId: string, emails: string[]) {
  const rows = await db.select({ email: sql<string>`lower(${user.email})` }).from(videoAccessRequest).innerJoin(user, eq(user.id, videoAccessRequest.userId)).where(requestsOf(videoId, emails))
  return rows.map((row) => row.email)
}

export type AccessRequest = { email: string; name: string; message: string | null; requestedAt: Date }

export async function waitingRequests(videoId: string): Promise<AccessRequest[]> {
  const rows = await db
    .select({ email: sql<string>`lower(${user.email})`, name: user.name, displayName: profile.displayName, message: videoAccessRequest.message, requestedAt: videoAccessRequest.createdAt })
    .from(videoAccessRequest)
    .innerJoin(user, eq(user.id, videoAccessRequest.userId))
    .leftJoin(profile, eq(profile.userId, user.id))
    .where(waiting(videoId))
    .orderBy(asc(videoAccessRequest.createdAt))
  return rows.map((row) => ({ email: row.email, name: personName(row), message: row.message, requestedAt: row.requestedAt }))
}
