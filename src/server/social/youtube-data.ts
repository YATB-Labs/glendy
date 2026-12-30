// YouTube's rules for data read through its API (https://developers.google.com/youtube/terms/developer-policies): delete
// a channel's data within 7 days of the disconnect, and never keep what hasn't been refreshed for 30 days, which covers
// a video its owner deleted and access taken away at Google. Google's app verification adds one: no access through an AI
// agent or MCP server.
import { env } from 'cloudflare:workers'
import { and, eq, inArray, lt, ne, notExists, or, sql } from 'drizzle-orm'
import type { ActorVia } from '#/server/carousel/carousels'
import { deleteAll } from '#/server/carousel/keys'
import { db } from '#/server/db/client'
import { post, socialAccount, socialConnection } from '#/server/db/schema'
import type { SocialAccountId } from './types'

/** A day short of the 30, because the job runs once a day. */
const MAX_AGE_MS = 29 * 86_400_000
/** The most keys one R2 delete takes. */
const BATCH = 1000

const disconnected = () =>
  notExists(
    db
      .select({ one: sql`1` })
      .from(socialConnection)
      .where(and(eq(socialConnection.socialAccountId, socialAccount.id), ne(socialConnection.status, 'disconnected'))),
  )

/** SQL: the account is one this actor's client may read or sync. An agent never gets a YouTube one. */
export const openToClient = (actor: { via?: ActorVia }) => (actor.via === 'mcp' ? ne(socialAccount.platform, 'youtube') : undefined)

/** Deletes the channels that match, with their videos, counts, connections, covers and pictures. The files go first: if
 *  that fails the row is still there for the next try. */
async function deleteChannels(where: ReturnType<typeof and>) {
  const channels = await db.select({ id: socialAccount.id }).from(socialAccount).where(and(eq(socialAccount.platform, 'youtube'), where))
  for (const { id } of channels) {
    await deleteAll(`accounts/${id}/`)
    await db.delete(socialAccount).where(and(eq(socialAccount.id, id), where))
  }
}

/** After a disconnect: the channel's data, unless another brand is still connected to it. */
export const forgetChannel = (accountId: SocialAccountId) => deleteChannels(and(eq(socialAccount.id, accountId), disconnected()))

/** After a sync: the files it stored for a channel deleted while it ran, which no row leads to any more. */
export async function sweepDeletedChannel(accountId: SocialAccountId) {
  if (!(await db.select({ id: socialAccount.id }).from(socialAccount).where(eq(socialAccount.id, accountId)).get())) await deleteAll(`accounts/${accountId}/`)
}

/** Daily: what a disconnect failed to delete, and the channels and videos no sync has refreshed for 30 days. */
export async function pruneYoutubeData(now = new Date()) {
  const cutoff = new Date(now.getTime() - MAX_AGE_MS)
  await deleteChannels(or(disconnected(), lt(socialAccount.updatedAt, cutoff)))
  const stale = and(eq(post.platform, 'youtube'), lt(post.updatedAt, cutoff))
  for (;;) {
    const posts = await db.select({ id: post.id, coverKey: post.coverKey }).from(post).where(stale).limit(BATCH)
    if (!posts.length) return
    const covers = posts.flatMap((p) => p.coverKey ?? [])
    if (covers.length) await env.MEDIA.delete(covers)
    const ids = sql`(SELECT value FROM json_each(${JSON.stringify(posts.map((p) => p.id))}))`
    await db.delete(post).where(and(stale, inArray(post.id, ids)))
  }
}
