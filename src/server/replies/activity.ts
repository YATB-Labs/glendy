// What auto replies did (docs/design/auto-replies.md, "Activity"): the brand's matched comments of the last 30 days and
// what each one got, newest first. functions.ts is the adapter.
import { and, desc, eq, gte, inArray, isNotNull, lt, ne, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { REPLY_OUTCOMES, REPLY_RETENTION_MS, type ReplyFailure } from '#/lib/replies'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { replyEvent, replyLane, replyRule, socialAccount, socialConnection } from '#/server/db/schema'
import type { Actor } from '#/server/social/connect'
import { commentAutoReplyEnabledForUser } from './flag'
import { CHANNELS, laneKey } from './limits'

export const listReplyActivityInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
  connectionId: z.string().min(1).optional(),
  outcome: z.enum(REPLY_OUTCOMES).optional(),
  /** The last page's `next`. */
  cursor: z
    .string()
    .regex(/^\d{1,15}:[\w-]+$/)
    .optional(),
})
const PAGE = 50

/** An outcome matches when any send reached it. A link waiting for its tap is neither sent nor waiting to send. */
const outcome = (o: (typeof REPLY_OUTCOMES)[number] | undefined) =>
  o === undefined
    ? undefined
    : o === 'sent_as_text'
      ? eq(replyEvent.linkFailureCode, 'sent_as_text')
      : o === 'waiting'
        ? or(
            inArray(replyEvent.replyState, ['none', 'calling']),
            inArray(replyEvent.dmState, ['none', 'calling']),
            eq(replyEvent.linkState, 'calling'),
            and(eq(replyEvent.linkState, 'none'), isNotNull(replyEvent.tappedAt)),
          )
        : or(eq(replyEvent.replyState, o), eq(replyEvent.dmState, o), eq(replyEvent.linkState, o))

export async function listReplyActivity(actor: Actor, input: z.input<typeof listReplyActivityInput>) {
  if (!(await commentAutoReplyEnabledForUser(actor.userId))) return { ok: false as const, error: 'not_found' as const }
  const { brandId, connectionId, outcome: o, cursor } = listReplyActivityInput.parse(input)
  const brand = await ownedBrand(actor.userId, brandId)
  if (!brand) return { ok: false as const, error: 'not_found' as const }
  const [at, after] = cursor?.split(':') ?? []
  const now = Date.now()
  const rows = await db
    .select({
      id: replyEvent.id,
      connectionId: replyEvent.connectionId,
      handle: socialAccount.handle,
      ruleId: replyEvent.ruleId,
      target: replyRule.target,
      commenterUsername: replyEvent.commenterUsername,
      commentText: replyEvent.commentText,
      receivedAt: replyEvent.receivedAt,
      replyState: replyEvent.replyState,
      failureCode: replyEvent.failureCode,
      hasReply: sql<number>`${replyEvent.replyCommentId} IS NOT NULL`.mapWith(Boolean),
      dmState: replyEvent.dmState,
      dmFailureCode: replyEvent.dmFailureCode,
      dmMode: replyRule.dmMode,
      tappedAt: replyEvent.tappedAt,
      linkState: replyEvent.linkState,
      linkFailureCode: replyEvent.linkFailureCode,
      replyAside: replyEvent.replyWaitUntil,
      dmAside: replyEvent.dmWaitUntil,
      linkAside: replyEvent.linkWaitUntil,
      igId: socialAccount.platformAccountId,
    })
    .from(replyEvent)
    .innerJoin(replyRule, eq(replyRule.id, replyEvent.ruleId))
    .innerJoin(socialConnection, eq(socialConnection.id, replyEvent.connectionId))
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(
      and(
        eq(replyEvent.brandId, brand.id),
        ne(socialConnection.status, 'disconnected'),
        gte(replyEvent.receivedAt, new Date(now - REPLY_RETENTION_MS)),
        connectionId ? eq(replyEvent.connectionId, connectionId) : undefined,
        outcome(o),
        at && after
          ? or(lt(replyEvent.receivedAt, new Date(Number(at))), and(eq(replyEvent.receivedAt, new Date(Number(at))), lt(replyEvent.id, after)))
          : undefined,
      ),
    )
    .orderBy(desc(replyEvent.receivedAt), desc(replyEvent.id))
    .limit(PAGE + 1)
  const page = rows.slice(0, PAGE)
  const keys = [...new Set(page.map((e) => e.igId))].flatMap((igId) => CHANNELS.map((c) => laneKey(c, igId)))
  const lanes = new Map((await db.select().from(replyLane).where(sql`${replyLane.key} IN (SELECT value FROM json_each(${JSON.stringify(keys)}))`)).map((l) => [l.key, l.retryAt]))
  const events = page.map(({ igId, replyAside, dmAside, linkAside, ...e }) => {
    /** When a waiting send may go out at the earliest. Null once its lane is open: the queue is sending. */
    const waits = (channel: (typeof CHANNELS)[number], state: string | null, code: ReplyFailure | null, aside: Date | null) => {
      if (state !== 'none' || (code !== 'waiting_limit' && code !== 'waiting_provider_limit')) return null
      const at = Math.max(lanes.get(laneKey(channel, igId))?.getTime() ?? 0, aside?.getTime() ?? 0)
      return at > now ? new Date(at) : null
    }
    return {
      ...e,
      replyWaitUntil: waits('reply', e.replyState, e.failureCode, replyAside),
      dmWaitUntil: waits('dm', e.dmState, e.dmFailureCode, dmAside),
      linkWaitUntil: waits('link', e.linkState, e.linkFailureCode, linkAside),
    }
  })
  const last = events.at(-1)
  return { ok: true as const, events, next: rows.length > PAGE && last ? `${last.receivedAt.getTime()}:${last.id}` : null }
}

export type ReplyActivity = Extract<Awaited<ReturnType<typeof listReplyActivity>>, { ok: true }>
