// Free external agent (MCP) calls: FREE_WEEKLY_MCP_LIMIT per user per Monday 00:00 UTC week, shared by the user's brands without a plan.
import { waitUntil } from 'cloudflare:workers'
import { and, eq, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { CALLS_PER_PLAN_UNIT, FREE_WEEKLY_MCP_LIMIT, mcpWeekWindow, WEEK_MS } from '#/lib/billing'
import { listBrands } from '#/server/brands'
import { db } from '#/server/db/client'
import { agentCallFreeWeeklyAlert, agentCallFreeWeeklyUsage } from '#/server/db/schema'
import { captureBillingEvent } from './analytics'
import { admitPlanCall, planBrandIds, refundPlanCall, sendCallLimitAlert, sendFreeWeeklyLimitAlert } from './call-plan'
import { billingEnabled } from './flags'
import { recordAgentCall } from './weekly-usage'

export type AgentCallsActor = { userId: string }

export type FreeWeeklyUsage = { used: number; limit: number; resetsAt: string }

export async function admitFreeCall(
  userId: string,
  now = new Date(),
): Promise<{ ok: true; used: number } | ({ ok: false } & FreeWeeklyUsage)> {
  if (!billingEnabled()) return { ok: true, used: 0 }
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

export async function getFreeWeeklyUsage(actor: AgentCallsActor, now = new Date()): Promise<FreeWeeklyUsage> {
  const { startMs, resetsAt } = mcpWeekWindow(now)
  const row = await db
    .select({ callCount: agentCallFreeWeeklyUsage.callCount })
    .from(agentCallFreeWeeklyUsage)
    .where(and(eq(agentCallFreeWeeklyUsage.userId, actor.userId), eq(agentCallFreeWeeklyUsage.weekStartMs, startMs)))
    .get()
  return { used: row?.callCount ?? 0, limit: FREE_WEEKLY_MCP_LIMIT, resetsAt }
}

export type PlanBrands = 'none' | 'some' | 'all'

export async function getMcpCallsStatus(actor: AgentCallsActor, now = new Date()): Promise<FreeWeeklyUsage & { planBrands: PlanBrands }> {
  const [free, { brands }, planned] = await Promise.all([getFreeWeeklyUsage(actor, now), listBrands(actor), planBrandIds(actor.userId, now.getTime())])
  const planBrands = planned.size === 0 ? 'none' : planned.size < brands.length ? 'some' : 'all'
  return { ...free, planBrands }
}

/** The quota slot an admitted call holds until it settles: the plan period or the free week it was counted in. */
export type AdmittedAgentCall =
  | { kind: 'subscription'; brandId: string; units: number; periodStartMs: number }
  | { kind: 'free'; brandId: string; userId: string; weekStartMs: number }

export type AgentCallAdmission =
  | { ok: true; call: AdmittedAgentCall }
  | { ok: false; error: 'monthly_limit_reached'; used: number; limit: number }
  | ({ ok: false; error: 'weekly_free_limit_reached' } & FreeWeeklyUsage)

/**
 * Admits one MCP call on `brandId`, which `actor` owns: from the brand's plan if it has one, else `actor`'s free calls.
 * The admitted call holds its slot until `settleAgentCall`, so concurrent calls can never go over the limit.
 */
export async function admitAgentCall(actor: AgentCallsActor, brandId: string, now = new Date()): Promise<AgentCallAdmission> {
  const plan = await admitPlanCall(brandId, now.getTime())
  if (plan.kind === 'at_limit') {
    waitUntil(sendCallLimitAlert({ brandId, periodStartMs: plan.periodStartMs, limit: plan.limit }))
    return { ok: false, error: 'monthly_limit_reached', used: plan.used, limit: plan.limit }
  }
  if (plan.kind === 'admitted') {
    return { ok: true, call: { kind: 'subscription', brandId, units: plan.limit / CALLS_PER_PLAN_UNIT, periodStartMs: plan.periodStartMs } }
  }
  const free = await admitFreeCall(actor.userId, now)
  if (!free.ok) {
    const { startMs } = mcpWeekWindow(now)
    captureBillingEvent(
      actor.userId,
      { event: 'free_weekly_limit_reached', properties: { brand_id: brandId, limit: free.limit } },
      { onceKey: `free_weekly_limit_reached:${actor.userId}:${startMs}` },
    )
    waitUntil(sendFreeWeeklyLimitAlert({ userId: actor.userId, brandId, weekStartMs: startMs, limit: free.limit, resetsAt: free.resetsAt }))
    return { ...free, error: 'weekly_free_limit_reached' }
  }
  return { ok: true, call: { kind: 'free', brandId, userId: actor.userId, weekStartMs: mcpWeekWindow(now).startMs } }
}

/** Ends an admitted call. A success joins the weekly monitor; a failure gives its slot back, so it does not count. */
export async function settleAgentCall(call: AdmittedAgentCall, succeeded: boolean): Promise<void> {
  if (succeeded) {
    waitUntil(recordAgentCall(call.brandId, call))
    return
  }
  try {
    if (call.kind === 'free') await refundFreeCall(call.userId, call.weekStartMs)
    else await refundPlanCall(call.brandId, call.periodStartMs)
  } catch (error) {
    console.error('Refunding a failed external agent call failed', { brandId: call.brandId, plan: call.kind, error: String(error) })
  }
}

async function refundFreeCall(userId: string, weekStartMs: number) {
  await db
    .update(agentCallFreeWeeklyUsage)
    .set({ callCount: sql`max(${agentCallFreeWeeklyUsage.callCount} - 1, 0)`, updatedAt: new Date() })
    .where(and(eq(agentCallFreeWeeklyUsage.userId, userId), eq(agentCallFreeWeeklyUsage.weekStartMs, weekStartMs)))
}

export async function pruneOldFreeCallUsage(now = new Date()) {
  const cutoff = mcpWeekWindow(now).startMs - 4 * WEEK_MS
  await Promise.all([
    db.delete(agentCallFreeWeeklyUsage).where(lt(agentCallFreeWeeklyUsage.weekStartMs, cutoff)),
    db.delete(agentCallFreeWeeklyAlert).where(lt(agentCallFreeWeeklyAlert.weekStartMs, cutoff)),
  ])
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

export async function getBrandCallsOverview(
  actor: AgentCallsActor,
  raw: z.input<typeof getBrandCallsOverviewInput> = {},
): Promise<BrandCallsOverview | { ok: false; error: 'billing_off' | 'not_found' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = getBrandCallsOverviewInput.parse(raw)
  const brands = (await listBrands(actor)).brands.map((b) => ({ brandId: b.id, brandName: b.name }))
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
