// Free-tier weekly MCP tool call quota (100 calls per ISO Monday-to-Monday UTC week).
// Self-hosted builds (BILLING_ENABLED=false) bypass the quota completely.
// PR 4 extends `isMcpQuotaExempt` to exempt active BYOM subscribers.
import { and, eq, lt, sql } from 'drizzle-orm'
import { FREE_WEEKLY_MCP_LIMIT } from '#/lib/billing'
import { byomEnabled } from '#/server/billing/flags'
import { hasActiveByomSubscription } from '#/server/billing/subscription'
import { db } from '#/server/db/client'
import { mcpWeeklyUsage } from '#/server/db/schema'

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS

/** ISO week window (Monday 00:00:00.000 UTC to next Monday 00:00:00.000 UTC). */
export function mcpWeekWindow(now = new Date()): { startMs: number; resetsAt: string } {
  const midnightUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const daysSinceMonday = (now.getUTCDay() + 6) % 7
  const startMs = midnightUtc - daysSinceMonday * DAY_MS
  return { startMs, resetsAt: new Date(startMs + WEEK_MS).toISOString() }
}

/**
 * Whether `userId` bypasses the legacy free-tier 100/week MCP call limit.
 * Bypassed unless legacy BYOM mode is enabled, and for active BYOM subscribers.
 */
export async function isMcpQuotaExempt(userId: string): Promise<boolean> {
  if (!byomEnabled()) return true
  return hasActiveByomSubscription(userId)
}

export const MCP_QUOTA_EXCEEDED_MESSAGE = "Sorry, you've run out of external agent calls. Please subscribe."

export type McpQuotaExceeded = {
  ok: false
  error: 'mcp_quota_exceeded'
  message: string
  limit: number
  used: number
  resetsAt: string
}

/**
 * Atomically consumes one weekly MCP tool call for `actor.userId`.
 * Uses a single conditional SQLite upsert (`WHERE call_count < limit RETURNING call_count`) so
 * concurrent calls at count 99 can admit at most one.
 */
export async function consumeMcpCall(
  actor: { userId: string },
  now = new Date(),
): Promise<{ ok: true; used: number | null; limit: number | null } | McpQuotaExceeded> {
  if (await isMcpQuotaExempt(actor.userId)) return { ok: true, used: null, limit: null }
  const { startMs, resetsAt } = mcpWeekWindow(now)
  const rows = await db
    .insert(mcpWeeklyUsage)
    .values({ userId: actor.userId, weekStartMs: startMs, callCount: 1, updatedAt: now })
    .onConflictDoUpdate({
      target: [mcpWeeklyUsage.userId, mcpWeeklyUsage.weekStartMs],
      set: { callCount: sql`${mcpWeeklyUsage.callCount} + 1`, updatedAt: now },
      setWhere: lt(mcpWeeklyUsage.callCount, FREE_WEEKLY_MCP_LIMIT),
    })
    .returning({ callCount: mcpWeeklyUsage.callCount })

  if (rows.length > 0) {
    return { ok: true, used: rows[0].callCount, limit: FREE_WEEKLY_MCP_LIMIT }
  }
  return {
    ok: false,
    error: 'mcp_quota_exceeded',
    message: MCP_QUOTA_EXCEEDED_MESSAGE,
    limit: FREE_WEEKLY_MCP_LIMIT,
    used: FREE_WEEKLY_MCP_LIMIT,
    resetsAt,
  }
}

export type McpUsageView =
  | { unlimited: true }
  | { unlimited: false; used: number; limit: number; resetsAt: string }

/** Weekly MCP usage for `/mcp` UI and headless callers. Returns null unless legacy BYOM mode is enabled. */
export async function getMcpUsage(actor: { userId: string }, now = new Date()): Promise<McpUsageView | null> {
  if (!byomEnabled()) return null
  if (await isMcpQuotaExempt(actor.userId)) return { unlimited: true }
  const { startMs, resetsAt } = mcpWeekWindow(now)
  const row = await db
    .select({ callCount: mcpWeeklyUsage.callCount })
    .from(mcpWeeklyUsage)
    .where(and(eq(mcpWeeklyUsage.userId, actor.userId), eq(mcpWeeklyUsage.weekStartMs, startMs)))
    .get()
  return { unlimited: false, used: row?.callCount ?? 0, limit: FREE_WEEKLY_MCP_LIMIT, resetsAt }
}

/** Removes weekly counter rows older than 4 weeks (called from the scheduled Worker cron). */
export async function pruneOldMcpUsage(now = new Date()) {
  const cutoff = mcpWeekWindow(now).startMs - 4 * WEEK_MS
  await db.delete(mcpWeeklyUsage).where(lt(mcpWeeklyUsage.weekStartMs, cutoff))
}
