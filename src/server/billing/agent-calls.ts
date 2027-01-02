// Free external agent (MCP) calls: FREE_WEEKLY_MCP_LIMIT per user per Monday 00:00 UTC week, shared by the user's brands without a plan.
import { waitUntil } from 'cloudflare:workers'
import { and, eq, gte, lt, notExists, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { z } from 'zod'
import { FREE_WEEKLY_MCP_LIMIT, mcpWeekWindow, WEEK_MS } from '#/lib/billing'
import { listBrands, ownedBrand, type BrandActor } from '#/server/brands'
import { db } from '#/server/db/client'
import { agentCallFreeWeeklyAlert, agentCallFreeWeeklyUsage, agentCallPeriodUsage, billingAnalyticsEvent, brand, brandMember, profile } from '#/server/db/schema'
import { inLoopsAudience, loopsReady, sendLoopsEvents } from '#/server/loops'
import { captureBillingEvent } from './analytics'
import { entitledPlan, planBrandIds, sendFreeWeeklyLimitAlert } from './call-plan'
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

/** An admitted call until it settles. One on a paid seat has no limit, so nothing is counted yet. A free one holds a slot of its week. */
export type AdmittedAgentCall =
  | { kind: 'seat'; brandId: string; seats: number; periodStartMs: number | null }
  | { kind: 'free'; brandId: string; userId: string; weekStartMs: number }

export type AgentCallAdmission =
  | { ok: true; call: AdmittedAgentCall }
  | ({ ok: false; error: 'weekly_free_limit_reached' } & FreeWeeklyUsage)

/**
 * Admits one MCP call on `brandId`, which `actor` is in. With a plan on that brand they have a paid seat there (seats.ts), so
 * there is no limit and their free calls are left alone. On every other brand the call takes one of `actor`'s free calls,
 * which holds its slot until `settleAgentCall`, so concurrent calls can never go over the limit.
 */
export async function admitAgentCall(actor: AgentCallsActor, brandId: string, now = new Date()): Promise<AgentCallAdmission> {
  const plan = await entitledPlan(brandId, now.getTime())
  if (plan) return { ok: true, call: { kind: 'seat', brandId, seats: plan.quantity, periodStartMs: plan.currentPeriodStart?.getTime() ?? null } }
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

/** Ends an admitted call. A success is counted; a failure is not, and gives a free call's slot back. */
export async function settleAgentCall(call: AdmittedAgentCall, succeeded: boolean): Promise<void> {
  if (succeeded) {
    waitUntil(recordAgentCall(call.brandId, call))
    if (call.kind === 'seat' && call.periodStartMs !== null) waitUntil(countPeriodCall(call.brandId, call.periodStartMs))
    return
  }
  if (call.kind !== 'free') return
  try {
    await refundFreeCall(call.userId, call.weekStartMs)
  } catch (error) {
    console.error('Refunding a failed external agent call failed', { brandId: call.brandId, error: String(error) })
  }
}

/** The calls a brand made in its billing period, for /billing. */
async function countPeriodCall(brandId: string, periodStartMs: number) {
  try {
    await db
      .insert(agentCallPeriodUsage)
      .values({ brandId, periodStartMs, callCount: 1 })
      .onConflictDoUpdate({
        target: [agentCallPeriodUsage.brandId, agentCallPeriodUsage.periodStartMs],
        set: { callCount: sql`${agentCallPeriodUsage.callCount} + 1`, updatedAt: new Date() },
      })
  } catch (error) {
    console.error('Billing period call count failed', { brandId, error: String(error) })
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
    db.delete(billingAnalyticsEvent).where(and(gte(billingAnalyticsEvent.eventKey, RESET_CLAIM), lt(billingAnalyticsEvent.eventKey, `${RESET_CLAIM}${cutoff}`))),
  ])
}

const RESET_CLAIM = 'loops:free_calls_reset:'

/**
 * Tells Loops, once per person and week, whose free calls came back on Monday, which starts a workflow there: people who
 * used some last week, want product updates, are in Loops, and are in a brand without a plan. Those who already spent this
 * week's are left out. The event names their brands without a plan, which share the calls. The weekday cron runs it, so
 * the days after Monday reach whoever a stopped run did not.
 */
export async function reportFreeCallsReset(now: Date) {
  if (!billingEnabled() || !loopsReady()) return
  const { startMs } = mcpWeekWindow(now)
  const lastWeek = agentCallFreeWeeklyUsage
  const thisWeek = alias(agentCallFreeWeeklyUsage, 'this_week')
  const keyPrefix = `${RESET_CLAIM}${startMs}:`
  const [members, planned] = await Promise.all([
    db
      .select({ userId: lastWeek.userId, brandId: brand.id, brandName: brand.name })
      .from(lastWeek)
      .innerJoin(profile, and(eq(profile.userId, lastWeek.userId), eq(profile.productUpdates, true)))
      .innerJoin(brandMember, eq(brandMember.userId, lastWeek.userId))
      .innerJoin(brand, eq(brand.id, brandMember.brandId))
      .where(
        and(
          eq(lastWeek.weekStartMs, startMs - WEEK_MS),
          notExists(db.select({ one: sql`1` }).from(billingAnalyticsEvent).where(eq(billingAnalyticsEvent.eventKey, sql`${keyPrefix} || ${lastWeek.userId}`))),
          notExists(db.select({ one: sql`1` }).from(thisWeek).where(and(eq(thisWeek.userId, lastWeek.userId), eq(thisWeek.weekStartMs, startMs), gte(thisWeek.callCount, FREE_WEEKLY_MCP_LIMIT)))),
        ),
      )
      .orderBy(brand.name),
    planBrandIds(null, now.getTime()),
  ])
  const freeBrands = new Map<string, string[]>()
  for (const { userId, brandId, brandName } of members) if (!planned.has(brandId)) freeBrands.set(userId, [...(freeBrands.get(userId) ?? []), brandName])
  const people = [...freeBrands].map(([userId, names]) => ({ userId, eventProperties: { brandNames: names.join(', ') } }))
  // Claimed before the send, so no run sends it twice. A failed send keeps its claim: a second email is worse than none.
  await sendLoopsEvents('free_calls_reset', people, async (userId) => {
    if (!(await inLoopsAudience(userId))) return false
    const claimed = await db.insert(billingAnalyticsEvent).values({ eventKey: keyPrefix + userId }).onConflictDoNothing().returning()
    return claimed.length > 0
  })
}

export type BrandCallsOverview = {
  ok: true
  selectedBrandId: string
  selectedBrandName: string
  free: FreeWeeklyUsage
}

export const getBrandCallsOverviewInput = z.object({
  brandId: z.string().min(1).optional(),
})

export async function getBrandCallsOverview(
  actor: BrandActor,
  raw: z.input<typeof getBrandCallsOverviewInput> = {},
): Promise<BrandCallsOverview | { ok: false; error: 'billing_off' | 'not_found' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = getBrandCallsOverviewInput.parse(raw)
  const selected = await ownedBrand(actor, brandId)
  if (!selected) return { ok: false, error: 'not_found' }
  return {
    ok: true,
    selectedBrandId: selected.id,
    selectedBrandName: selected.name,
    free: await getFreeWeeklyUsage(actor),
  }
}
