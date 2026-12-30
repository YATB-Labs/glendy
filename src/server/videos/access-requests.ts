// Who asked to see a video that isn't shared with them. The operations are in ./share.ts.
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { profile, user, videoAccessRequest } from '#/server/db/schema'
import { personName } from '#/server/team/members'

/** A request that nobody answered. Joining the team deletes it (acceptInvite). */
export const waiting = (videoId: string) => and(eq(videoAccessRequest.videoId, videoId), isNull(videoAccessRequest.declinedAt))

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

/** One request of one person. Someone who is let in and taken out again can make another. */
export const requestKey = (userId: string, madeAt: number) => `${userId}:${madeAt}`

/** `of`: only those with these keys. */
export async function waitingRequests(videoId: string, of?: string[]): Promise<AccessRequest[]> {
  const rows = await db
    .select({ email: sql<string>`lower(${user.email})`, name: user.name, displayName: profile.displayName, message: videoAccessRequest.message, requestedAt: videoAccessRequest.createdAt })
    .from(videoAccessRequest)
    .innerJoin(user, eq(user.id, videoAccessRequest.userId))
    .leftJoin(profile, eq(profile.userId, user.id))
    .where(and(waiting(videoId), of && sql`${videoAccessRequest.userId} || ':' || ${videoAccessRequest.createdAt} IN (SELECT value FROM json_each(${JSON.stringify(of)}))`))
    .orderBy(asc(videoAccessRequest.createdAt))
  return rows.map((row) => ({ email: row.email, name: personName(row), message: row.message, requestedAt: row.requestedAt }))
}
