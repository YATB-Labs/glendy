// Internal monitor: counts every admitted metered MCP call per brand per Monday–Sunday UTC week, plan or prepaid, and
// posts an internal Slack alert at each 100k milestone and once when a week passes 1M. executeMcpTool runs it inside
// waitUntil, and it swallows its own errors, so it never slows or fails an MCP response.
// Writes nothing while prepaid billing is off (self-hosted). Sends nothing while SLACK_BOT_TOKEN or
// SLACK_ALERTS_CHANNEL_ID is blank (src/server/slack.ts).
import { env } from 'cloudflare:workers'
import { and, eq, sql } from 'drizzle-orm'
import { formatCalls } from '#/lib/billing'
import { db } from '#/server/db/client'
import { agentCallWeeklyAlert, agentCallWeeklyUsage, brand, type AGENT_CALL_ALERT_KINDS } from '#/server/db/schema'
import { mcpWeekWindow } from '#/server/mcp/quota'
import { postSlackMessage, slackReady } from '#/server/slack'
import { agentCallsEnabled } from './flags'

export const WEEKLY_MILESTONE_CALLS = 100_000
export const WEEKLY_ESCALATION_CALLS = 1_000_000
const WEEK_MS = 7 * 86_400_000

/** What a call was admitted under: a monthly call plan of `units` x 1M calls, prepaid pay-as-you-go, or prepaid calls spilled over after a plan's limit. */
export type AgentCallPlan = { kind: 'subscription'; units: number } | { kind: 'spillover'; units: number } | { kind: 'payg' }
export type WeeklyAlert = { threshold: number; kind: (typeof AGENT_CALL_ALERT_KINDS)[number] }

/** Monday 00:00:00.000 UTC through Sunday 23:59:59.999 UTC of the week holding `now`. */
export function agentCallWeek(now = new Date()) {
  const { startMs } = mcpWeekWindow(now)
  return { startMs, endMs: startMs + WEEK_MS - 1 }
}

/**
 * Alerts due when a weekly count moves from `before` to `after`: one milestone per multiple of 100k reached, plus the
 * escalation once the count exceeds 1M (stored as threshold 1,000,001 so it never collides with the 1M milestone).
 */
export function weeklyAlertsCrossed(before: number, after: number): WeeklyAlert[] {
  const alerts: WeeklyAlert[] = []
  for (let t = (Math.floor(before / WEEKLY_MILESTONE_CALLS) + 1) * WEEKLY_MILESTONE_CALLS; t <= after; t += WEEKLY_MILESTONE_CALLS) {
    alerts.push({ threshold: t, kind: 'milestone' })
  }
  if (before <= WEEKLY_ESCALATION_CALLS && after > WEEKLY_ESCALATION_CALLS) alerts.push({ threshold: WEEKLY_ESCALATION_CALLS + 1, kind: 'exceeded_1m' })
  return alerts
}

const alertsChannel = () => (env as { SLACK_ALERTS_CHANNEL_ID?: string }).SLACK_ALERTS_CHANNEL_ID

/** Adds one admitted call to `brandId`'s weekly count and sends any alert it makes due. Never throws. */
export async function recordAgentCall(brandId: string, plan: AgentCallPlan, now = new Date()): Promise<void> {
  if (!agentCallsEnabled()) return
  try {
    const { startMs } = agentCallWeek(now)
    const [row] = await db
      .insert(agentCallWeeklyUsage)
      .values({ brandId, weekStartMs: startMs, callCount: 1, updatedAt: now })
      .onConflictDoUpdate({
        target: [agentCallWeeklyUsage.brandId, agentCallWeeklyUsage.weekStartMs],
        set: { callCount: sql`${agentCallWeeklyUsage.callCount} + 1`, updatedAt: now },
      })
      .returning({ callCount: agentCallWeeklyUsage.callCount })
    const due = weeklyAlertsCrossed(row.callCount - 1, row.callCount)
    for (const alert of due) await sendWeeklyAlert({ brandId, weekStartMs: startMs, callCount: row.callCount, plan, alert, now })
  } catch (error) {
    console.error('Weekly external agent call count failed', { brandId, plan: plan.kind, error: String(error) })
  }
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** Claims the alert in agent_call_weekly_alert (the primary key lets one claimant win) and posts it to Slack. */
async function sendWeeklyAlert(input: { brandId: string; weekStartMs: number; callCount: number; plan: AgentCallPlan; alert: WeeklyAlert; now: Date }) {
  const channel = alertsChannel()
  if (!slackReady(channel)) return
  const { brandId, weekStartMs, callCount, plan, alert, now } = input
  const claimed = await db
    .insert(agentCallWeeklyAlert)
    .values({ brandId, weekStartMs, threshold: alert.threshold, kind: alert.kind, createdAt: now })
    .onConflictDoNothing()
    .returning({ threshold: agentCallWeeklyAlert.threshold })
  if (claimed.length === 0) return

  const named = await db.select({ name: brand.name }).from(brand).where(eq(brand.id, brandId)).get()
  const exceeded = alert.kind === 'exceeded_1m'
  const text = [
    exceeded
      ? `:rotating_light: *Exceeded ${formatCalls(WEEKLY_ESCALATION_CALLS)} external agent calls this week*`
      : `:chart_with_upwards_trend: *Reached ${formatCalls(alert.threshold)} external agent calls this week*`,
    `Brand: ${named?.name ?? '(deleted)'} (${brandId})`,
    `Week (UTC): Mon ${isoDay(weekStartMs)} – Sun ${isoDay(weekStartMs + WEEK_MS - 1)}`,
    `Calls this week: ${formatCalls(callCount)}`,
    `Plan: ${plan.kind === 'payg' ? 'payg' : `subscription (${plan.units} × 1M/mo)${plan.kind === 'spillover' ? ', pay-as-you-go spillover' : ''}`}`,
    `Alert: ${exceeded ? 'exceeded_1m (over 1M/week)' : 'milestone'}`,
  ].join('\n')

  const sent = await postSlackMessage({ channel, text, blocks: [{ type: 'section', text: { type: 'mrkdwn', text } }] })
  // A failed post keeps its claim with sent_at null: a record of the miss, and no duplicate from a later call.
  if (!sent.ok) return
  await db
    .update(agentCallWeeklyAlert)
    .set({ sentAt: new Date() })
    .where(
      and(
        eq(agentCallWeeklyAlert.brandId, brandId),
        eq(agentCallWeeklyAlert.weekStartMs, weekStartMs),
        eq(agentCallWeeklyAlert.threshold, alert.threshold),
      ),
    )
}
