// glendy's own send caps per Instagram account and hour (docs/design/auto-replies.md, "Limits"), counted in D1 before
// each send, and how long to back off when Instagram itself says too many.
import { lt, sql } from 'drizzle-orm'
import { REPLY_HOURLY_LIMITS } from '#/lib/replies'
import { db } from '#/server/db/client'
import { replyRate } from '#/server/db/schema'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/**
 * Takes one send from the account's hourly cap, or says when the next window opens. One statement: the count only goes
 * up while it is under the cap, so concurrent sends can't pass it. A send that then fails still counts, which keeps the
 * cap conservative.
 */
export async function takeReplySlot(kind: keyof typeof REPLY_HOURLY_LIMITS, igId: string, now: number) {
  const windowStart = Math.floor(now / HOUR) * HOUR
  const [taken] = await db
    .insert(replyRate)
    .values({ key: `${kind}:${igId}`, windowStart: new Date(windowStart), count: 1 })
    .onConflictDoUpdate({
      target: [replyRate.key, replyRate.windowStart],
      set: { count: sql`${replyRate.count} + 1` },
      setWhere: lt(replyRate.count, REPLY_HOURLY_LIMITS[kind]),
    })
    .returning({ count: replyRate.count })
  return taken ? ({ ok: true } as const) : ({ ok: false, retryAt: windowStart + HOUR } as const)
}

/** How many times a send waits out Instagram's rate limit: about a day, past Meta's rolling 24-hour limits. */
export const MAX_PROVIDER_RETRIES = 100

/** When to try again after Instagram's own rate limit (4, 17, 32, 613): 2, 4, 8, then 15 minutes at most. Only those
 *  answers back off; they are refusals, so nothing was sent and trying again can't send twice. */
export const providerRetryAt = (now: number, attempt: number) => now + MINUTE * Math.min(15, 2 ** Math.min(attempt + 1, 4))

/** Drops windows that ended more than an hour ago. */
export const pruneReplyRates = (now: number) => db.delete(replyRate).where(lt(replyRate.windowStart, new Date(now - 2 * HOUR)))
