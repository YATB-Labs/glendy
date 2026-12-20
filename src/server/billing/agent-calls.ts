// Free external agent (MCP) calls: 100 per user per Monday 00:00 UTC week, shared by the user's brands that have no
// monthly plan. Subscribed brands draw from their plan instead (call-plan.ts) and never touch this quota.
// Self-hosted builds (BILLING_ENABLED=false) bypass metering and write zero rows.
import { and, asc, eq, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { FREE_WEEKLY_MCP_LIMIT } from '#/lib/billing'
import { db } from '#/server/db/client'
import { agentCallFreeWeeklyUsage, brand } from '#/server/db/schema'
import { mcpWeekWindow } from '#/server/mcp/quota'
import { agentCallsEnabled } from './flags'

export type AgentCallsActor = { userId: string }

export type FreeWeeklyUsage = { used: number; limit: number; resetsAt: string }

/**
 * Atomically admits one free call for `userId` in the UTC week holding `now`. One conditional upsert
 * (`WHERE call_count < limit RETURNING call_count`), so concurrent calls at 99 admit at most one.
 * Writes nothing while metering is off.
 */
export async function admitFreeCall(
  userId: string,
  now = new Date(),
): Promise<{ ok: true; used: number } | ({ ok: false } & FreeWeeklyUsage)> {
  if (!agentCallsEnabled()) return { ok: true, used: 0 }
  const { startMs, resetsAt } = mcpWeekWindow(now)
  const [row] = await db
    .insert(agentCallFreeWeeklyUsage)
    .values({ userId, weekStartMs: startMs, callCount: 1, updatedAt: now })
    .onConflictDoUpdate({
      target: [agentCallFreeWeeklyUsage.userId, agentCallFreeWeeklyUsage.weekStartMs],
      set: { callCount: sql`${agentCallFreeWeeklyUsage.callCount} + 1`, updatedAt: now },
      setWhere: lt(agentCallFreeWeeklyUsage.callCount, FREE_WEEKLY_MCP_LIMIT),
    })
    .returning({ callCount: agentCallFreeWeeklyUsage.callCount })
  if (row) return { ok: true, used: row.callCount }
  return { ok: false, used: FREE_WEEKLY_MCP_LIMIT, limit: FREE_WEEKLY_MCP_LIMIT, resetsAt }
}

/** Free calls `actor` has used in the current UTC week. */
export async function getFreeWeeklyUsage(actor: AgentCallsActor, now = new Date()): Promise<FreeWeeklyUsage> {
  const { startMs, resetsAt } = mcpWeekWindow(now)
  const row = await db
    .select({ callCount: agentCallFreeWeeklyUsage.callCount })
    .from(agentCallFreeWeeklyUsage)
    .where(and(eq(agentCallFreeWeeklyUsage.userId, actor.userId), eq(agentCallFreeWeeklyUsage.weekStartMs, startMs)))
    .get()
  return { used: row?.callCount ?? 0, limit: FREE_WEEKLY_MCP_LIMIT, resetsAt }
}

export type BrandCallsOverview = {
  ok: true
  selectedBrandId: string
  selectedBrandName: string
  brands: { brandId: string; brandName: string }[]
  free: FreeWeeklyUsage
}

export const getBrandCallsOverviewInput = z.object({
  brandId: z.string().min(1).optional(),
})

/** The brands the actor owns and their free weekly usage, for `/billing` and headless clients. */
export async function getBrandCallsOverview(
  actor: AgentCallsActor,
  raw: z.input<typeof getBrandCallsOverviewInput> = {},
): Promise<BrandCallsOverview | { ok: false; error: 'billing_off' | 'not_found' }> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = getBrandCallsOverviewInput.parse(raw)
  const brands = await db
    .select({ brandId: brand.id, brandName: brand.name })
    .from(brand)
    .where(eq(brand.ownerUserId, actor.userId))
    .orderBy(asc(brand.createdAt), asc(brand.id))
  const selected = brandId ? brands.find((b) => b.brandId === brandId) : brands[0]
  if (!selected) return { ok: false, error: 'not_found' }
  return {
    ok: true,
    selectedBrandId: selected.brandId,
    selectedBrandName: selected.brandName,
    brands,
    free: await getFreeWeeklyUsage(actor),
  }
}
