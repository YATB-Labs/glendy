// Scheduled publishing: validating schedule times, rescheduling, posting now, cancelling, and dispatching due posts
// from the cron trigger. Every state transition is a single conditional SQL write so concurrent sweeps or edits never
// double-start or overwrite an already-posting job.
import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/server/db/client'
import { brand, publishJob, publishPost } from '#/server/db/schema'
import type { Actor } from '#/server/social/connect'
import { startWorkflow } from './jobs'
import { getPost, type PostDetail } from './posts'

const MAX_SCHEDULE_AHEAD_MS = 365 * 86_400_000
const RECOVERY_WINDOW_MS = 86_400_000

/** A scheduled time must be in the future and within a year. */
export function validScheduleTime(scheduledAt: Date, now = Date.now()) {
  const ms = scheduledAt.getTime()
  return Number.isFinite(ms) && ms > now && ms <= now + MAX_SCHEDULE_AHEAD_MS
}

/** No job of the post has moved past waiting (`scheduled` / `preparing`). */
const stillWaiting = (postId: string) =>
  sql`NOT EXISTS (SELECT 1 FROM ${publishJob} WHERE ${publishJob.postId} = ${postId} AND ${publishJob.status} NOT IN ('scheduled', 'preparing'))`

export const reschedulePostInput = z.object({
  postId: z.string().min(1),
  scheduledAt: z.coerce.date(),
})

export type ReschedulePostResult =
  | { ok: true; post: PostDetail }
  | { ok: false; error: 'not_found' | 'invalid_schedule' | 'already_started' }

/** Moves a scheduled post to a new future time. Fails with `already_started` if any account has begun posting. */
export async function reschedulePost(
  actor: Actor,
  input: z.input<typeof reschedulePostInput>,
): Promise<ReschedulePostResult> {
  const { postId, scheduledAt } = reschedulePostInput.parse(input)
  if (!validScheduleTime(scheduledAt)) return { ok: false, error: 'invalid_schedule' }

  const owned = await db
    .select({ id: publishPost.id, scheduledAt: publishPost.scheduledAt })
    .from(publishPost)
    .innerJoin(brand, eq(brand.id, publishPost.brandId))
    .where(and(eq(publishPost.id, postId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!owned) return { ok: false, error: 'not_found' }
  if (!owned.scheduledAt) return { ok: false, error: 'already_started' }

  const [updated] = await db
    .update(publishPost)
    .set({ scheduledAt, updatedAt: new Date() })
    .where(and(eq(publishPost.id, postId), sql`${publishPost.scheduledAt} IS NOT NULL`, stillWaiting(postId)))
    .returning({ id: publishPost.id })
  if (!updated) return { ok: false, error: 'already_started' }

  const fresh = await getPost(actor, { postId })
  return fresh.ok ? { ok: true, post: fresh.post } : { ok: false, error: 'not_found' }
}

export const postScheduledNowInput = z.object({
  postId: z.string().min(1),
})

export type PostScheduledNowResult =
  | { ok: true; post: PostDetail }
  | { ok: false; error: 'not_found' | 'already_started' }

/** Releases a scheduled post immediately: moves its waiting jobs to `queued` and starts their Workflows. */
export async function postScheduledNow(
  actor: Actor,
  input: z.input<typeof postScheduledNowInput>,
): Promise<PostScheduledNowResult> {
  const { postId } = postScheduledNowInput.parse(input)
  const owned = await db
    .select({ id: publishPost.id, scheduledAt: publishPost.scheduledAt })
    .from(publishPost)
    .innerJoin(brand, eq(brand.id, publishPost.brandId))
    .where(and(eq(publishPost.id, postId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!owned) return { ok: false, error: 'not_found' }
  if (!owned.scheduledAt) return { ok: false, error: 'already_started' }

  const now = new Date()
  const [updated] = await db
    .update(publishPost)
    .set({ scheduledAt: now, updatedAt: now })
    .where(and(eq(publishPost.id, postId), sql`${publishPost.scheduledAt} IS NOT NULL`, stillWaiting(postId)))
    .returning({ id: publishPost.id })
  if (!updated) return { ok: false, error: 'already_started' }

  const claimed = await db
    .update(publishJob)
    .set({ status: 'queued', updatedAt: now })
    .where(and(eq(publishJob.postId, postId), eq(publishJob.status, 'scheduled')))
    .returning({ id: publishJob.id })
  await Promise.all(claimed.map((job) => startWorkflow(job.id)))

  const fresh = await getPost(actor, { postId })
  return fresh.ok ? { ok: true, post: fresh.post } : { ok: false, error: 'not_found' }
}

export const cancelScheduledPostInput = z.object({
  postId: z.string().min(1),
})

export type CancelScheduledPostResult =
  | { ok: true }
  | { ok: false; error: 'not_found' | 'already_started' }

/** Cancels a scheduled post before it starts posting by deleting the post row (its jobs cascade away). */
export async function cancelScheduledPost(
  actor: Actor,
  input: z.input<typeof cancelScheduledPostInput>,
): Promise<CancelScheduledPostResult> {
  const { postId } = cancelScheduledPostInput.parse(input)
  const owned = await db
    .select({ id: publishPost.id, scheduledAt: publishPost.scheduledAt })
    .from(publishPost)
    .innerJoin(brand, eq(brand.id, publishPost.brandId))
    .where(and(eq(publishPost.id, postId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!owned) return { ok: false, error: 'not_found' }
  if (!owned.scheduledAt) return { ok: false, error: 'already_started' }

  const [deleted] = await db
    .delete(publishPost)
    .where(and(eq(publishPost.id, postId), sql`${publishPost.scheduledAt} IS NOT NULL`, stillWaiting(postId)))
    .returning({ id: publishPost.id })
  if (!deleted) return { ok: false, error: 'already_started' }
  return { ok: true }
}

/**
 * Claims every due `scheduled` job in one conditional SQL update, then starts its PUBLISH Workflow. Also re-starts
 * recently due `queued` jobs whose Workflow start may have been interrupted; `startWorkflow` is idempotent per job id.
 */
export async function dispatchDuePosts(now = Date.now()): Promise<{ claimed: number; started: number }> {
  const duePosts = sql`(SELECT ${publishPost.id} FROM ${publishPost} WHERE ${publishPost.scheduledAt} IS NOT NULL AND ${publishPost.scheduledAt} <= ${now})`
  const claimed = await db
    .update(publishJob)
    .set({ status: 'queued', updatedAt: new Date(now) })
    .where(and(eq(publishJob.status, 'scheduled'), sql`${publishJob.postId} IN ${duePosts}`))
    .returning({ id: publishJob.id })

  // Crash recovery: if a prior sweep flipped a job to `queued` and died before `startWorkflow`, start it now.
  const stuck = await db
    .select({ id: publishJob.id })
    .from(publishJob)
    .innerJoin(publishPost, eq(publishPost.id, publishJob.postId))
    .where(
      and(
        eq(publishJob.status, 'queued'),
        sql`${publishPost.scheduledAt} IS NOT NULL AND ${publishPost.scheduledAt} <= ${now}`,
        sql`${publishJob.updatedAt} >= ${now - RECOVERY_WINDOW_MS}`,
      ),
    )
    .limit(50)

  const jobIds = [...new Set([...claimed.map((j) => j.id), ...stuck.map((j) => j.id)])]
  let started = 0
  for (const jobId of jobIds) {
    try {
      await startWorkflow(jobId)
      started++
    } catch {
      // Leave the job `queued` so the next sweep retries starting its Workflow.
    }
  }
  return { claimed: claimed.length, started }
}
