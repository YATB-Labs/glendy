// What auto replies did (docs/design/auto-replies.md, "Activity"): the brand's matched comments of the last 30 days and
// what each one got, newest first. functions.ts is the adapter.
import { and, desc, eq, gte, inArray, isNotNull, lt, ne, or } from 'drizzle-orm'
import { z } from 'zod'
import { REPLY_OUTCOMES, REPLY_RETENTION_MS } from '#/lib/replies'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { replyEvent, replyRule, socialAccount, socialConnection } from '#/server/db/schema'
import type { Actor } from '#/server/social/connect'
import { commentAutoReplyEnabledForUser } from './flag'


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
      dmState: replyEvent.dmState,
      dmFailureCode: replyEvent.dmFailureCode,
      dmMode: replyRule.dmMode,
      tappedAt: replyEvent.tappedAt,
      linkState: replyEvent.linkState,
      linkFailureCode: replyEvent.linkFailureCode,
      waitUntil: replyEvent.waitUntil,
    })
    .from(replyEvent)
    .innerJoin(replyRule, eq(replyRule.id, replyEvent.ruleId))
    .innerJoin(socialConnection, eq(socialConnection.id, replyEvent.connectionId))
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(
      and(
        eq(replyEvent.brandId, brand.id),
        ne(socialConnection.status, 'disconnected'),
        gte(replyEvent.receivedAt, new Date(Date.now() - REPLY_RETENTION_MS)),
        connectionId ? eq(replyEvent.connectionId, connectionId) : undefined,
        outcome(o),
        at && after
          ? or(lt(replyEvent.receivedAt, new Date(Number(at))), and(eq(replyEvent.receivedAt, new Date(Number(at))), lt(replyEvent.id, after)))
          : undefined,
      ),
    )
    .orderBy(desc(replyEvent.receivedAt), desc(replyEvent.id))
    .limit(PAGE + 1)
  const events = rows.slice(0, PAGE)
  const last = events.at(-1)
  return { ok: true as const, events, next: rows.length > PAGE && last ? `${last.receivedAt.getTime()}:${last.id}` : null }
}

export type ReplyActivity = Extract<Awaited<ReturnType<typeof listReplyActivity>>, { ok: true }>
