// Processing a post, the hub (docs/design/video-to-carousel.md): download its files and, for a video, transcribe it
// and draw its storyboard. Once per post, shared by every spoke that uses it. The PROCESS Workflow does the work and
// writes its progress here.
import { env } from 'cloudflare:workers'
import { and, eq, isNull, ne, or, sql } from 'drizzle-orm'
import type { PostError, PostProcessStatus } from '#/lib/carousel'
import { db } from '#/server/db/client'
import { post, socialAccount } from '#/server/db/schema'
import type { Platform, SocialAccountId } from '#/server/social/types'
import { instanceId, startOnce } from '#/server/workflows'

export type ProcessParams = { postId: string; attempt: number }

/**
 * Starts processing a post, or joins the run already going. A post that failed gets a new attempt; a ready one is
 * left alone. Idempotent: two concurrent calls start one instance.
 */
export async function processPost(postId: string): Promise<{ status: PostProcessStatus; attempt: number } | null> {
  // Only one of two concurrent calls matches, so the attempt goes up once.
  await db
    .update(post)
    .set({ processStatus: 'queued', processAttempt: sql`${post.processAttempt} + 1`, processErrorCode: null, processErrorDetail: null, processedAt: null })
    .where(and(eq(post.id, postId), or(isNull(post.processStatus), eq(post.processStatus, 'failed'))))
  const row = await db.select({ status: post.processStatus, attempt: post.processAttempt }).from(post).where(eq(post.id, postId)).get()
  if (!row?.status) return null
  // Also starts an instance a crashed earlier call saved but never started; a running one is found, not doubled.
  if (row.status !== 'ready') await startOnce(env.PROCESS, instanceId(postId, row.attempt), { postId, attempt: row.attempt })
  return { status: row.status, attempt: row.attempt }
}

export type PostProgress = {
  status: PostProcessStatus | null
  mediaType: (typeof post.$inferSelect)['mediaType']
  errorCode: PostError | null
  errorDetail: string | null
}

/** Where a post's processing stands, for a spoke that waits on it. */
export async function postProgress(postId: string): Promise<PostProgress | null> {
  const row = await db
    .select({ status: post.processStatus, mediaType: post.mediaType, errorCode: post.processErrorCode, errorDetail: post.processErrorDetail })
    .from(post)
    .where(eq(post.id, postId))
    .get()
  return row ?? null
}

// Row writes for the Workflow.

export type PostForRun = {
  id: string
  attempt: number
  platform: Platform
  platformPostId: string
  permalink: string
  /** Set when the author is an account Glendy holds a token for, so its own API can be used. */
  accountId: SocialAccountId | null
  /** TikTok union_id, Instagram account id, Facebook Page id. */
  platformAccountId: string | null
  durationMs: number | null
}

/** The post as the Workflow needs it, or null when this attempt is stale or already finished. */
export async function postForRun(postId: string, attempt: number): Promise<PostForRun | null> {
  const row = await db
    .select({
      id: post.id,
      attempt: post.processAttempt,
      status: post.processStatus,
      platform: post.platform,
      platformPostId: post.platformPostId,
      permalink: post.permalink,
      accountId: post.socialAccountId,
      platformAccountId: socialAccount.platformAccountId,
      durationMs: post.durationMs,
    })
    .from(post)
    .leftJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .where(and(eq(post.id, postId), eq(post.processAttempt, attempt)))
    .get()
  if (!row || row.status === 'ready' || row.status === 'failed') return null
  const { status: _, ...run } = row
  return { ...run, accountId: run.accountId as SocialAccountId | null }
}

/** Moves this attempt forward. Never touches a finished run or a newer attempt. */
export async function updatePost(
  postId: string,
  attempt: number,
  patch:
    | { processStatus: 'scraping' | 'downloading' | 'transcribing' | 'storyboarding' }
    | { scrapeRunId: string; scrapeCostUsd?: number | null }
    | { processStatus: 'ready' }
    | { processStatus: 'failed'; processErrorCode: PostError; processErrorDetail: string | null },
) {
  const finished = 'processStatus' in patch && (patch.processStatus === 'ready' || patch.processStatus === 'failed')
  await db
    .update(post)
    .set({ ...patch, ...(finished ? { processedAt: new Date() } : {}) })
    .where(and(eq(post.id, postId), eq(post.processAttempt, attempt), ne(post.processStatus, 'ready'), ne(post.processStatus, 'failed')))
}

/** Saves what the scrape says the post is. Its author and caption fill in only what a sync didn't already know. */
export async function saveScrape(
  postId: string,
  attempt: number,
  scraped: { mediaType: 'video' | 'carousel' | 'image'; author?: string | null; caption?: string | null },
) {
  await db
    .update(post)
    .set({
      mediaType: scraped.mediaType,
      authorHandle: sql`coalesce(${post.authorHandle}, ${scraped.author ?? null})`,
      caption: sql`coalesce(${post.caption}, ${scraped.caption ?? null})`,
    })
    .where(and(eq(post.id, postId), eq(post.processAttempt, attempt), ne(post.processStatus, 'ready'), ne(post.processStatus, 'failed')))
}
