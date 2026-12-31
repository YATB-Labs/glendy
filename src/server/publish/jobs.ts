// Publish jobs: the operations behind every publishing client, and the row writes the PUBLISH Workflow makes.
import { env } from 'cloudflare:workers'
import { and, asc, desc, eq, inArray, ne, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { FINAL_STATUSES, type MediaKind, type PublishError, type PublishStatus } from '#/lib/publish'
import { COVER_MAX_BYTES, type Cover } from '#/lib/meta-publish'
import { whatAccountGets } from '#/lib/publish-rules'
import { requireBrand, memberOf } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, carouselExport, media, publishJob, publishJobMedia, publishPost, socialAccount, socialConnection } from '#/server/db/schema'
import type { ConnectFeature } from '#/lib/connect'
import { keptFeatures } from '#/server/social/accounts'
import { captureServerException, captureUserEvent } from '#/server/posthog'
import { accessOf, comboAvailable, connectionFeatures, defaultCombo, effectiveScopes, grantedScopes } from '#/server/social/features'
import type { Actor } from '#/server/social/connect'
import { commentAutoReplyEnabledForUser } from '#/server/replies/flag'
import { accountAvatarUrl } from '#/server/sync/avatars'
import type { ConnectionId, Platform, SocialAccountId } from '#/server/social/types'
import { MEDIA_VIEW, type MediaView } from './media'
import { errorFor, publishToken, type JobForRun, type Published } from './platforms'
import { PUBLISHERS } from './publishers'

export type PublishTarget = {
  accountId: SocialAccountId
  platform: Platform
  handle: string | null
  displayName: string | null
  avatarUrl: string | null
  /** Why the account can't be posted to, or null when it can. */
  blocked: 'needs_reauth' | 'missing_scope' | 'unsupported' | 'pending_review' | 'creator_must_post' | null
  connectionId: ConnectionId
  /** What Reconnect asks for: the connection's own features plus posting, so reconnecting to post never drops comment
   *  replies. Null when glendy can't ask for exactly that selection now; the person picks under Accounts on /accounts. */
  reconnectFeatures: ConnectFeature[] | null
  /** Posting's switch on the account (accessOf), while the picker is on (COMMENT_AUTO_REPLY_ENABLED) and the connection
   *  is active; else null, and Reconnect uses reconnectFeatures. */
  access: ReturnType<typeof accessOf>[number] | null
}

export const listPublishTargetsInput = z.object({ brandId: z.string().min(1) })

/** The brand's live accounts, each with whether Glendy may post to it. */
export async function listPublishTargets(
  actor: Actor,
  input: z.infer<typeof listPublishTargetsInput>,
): Promise<{ ok: true; targets: PublishTarget[] } | { ok: false; error: 'not_found' }> {
  if (!(await requireBrand(actor.userId, input.brandId))) return { ok: false, error: 'not_found' }
  const rows = await db
    .select({
      connectionId: socialConnection.id,
      accountId: socialAccount.id,
      platform: socialConnection.platform,
      status: socialConnection.status,
      scopes: socialConnection.scopes,
      handle: socialAccount.handle,
      displayName: socialAccount.displayName,
      avatarKey: socialAccount.avatarKey,
      avatarUpdatedAt: socialAccount.avatarUpdatedAt,
    })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(socialConnection.brandId, input.brandId), inArray(socialConnection.status, ['active', 'needs_reauth'])))
    .orderBy(socialConnection.createdAt)
  const [featuresOf, repliesEnabled] = await Promise.all([connectionFeatures(rows), commentAutoReplyEnabledForUser(actor.userId)])
  const targets = rows.flatMap(({ status, scopes, avatarKey, avatarUpdatedAt, ...row }): PublishTarget[] => {
    const publisher = PUBLISHERS[row.platform]
    if (!publisher) return []
    const blocked = publisher.inReview?.()
      ? 'pending_review'
      : status !== 'active'
        ? 'needs_reauth'
        : publisher.creatorOnly && actor.via === 'mcp'
          ? 'creator_must_post'
          : effectiveScopes(row.platform, scopes.split(' '), featuresOf.get(row.connectionId) ?? []).includes(publisher.scope)
            ? null
            : publisher.scopeRequested?.() === false
              ? 'unsupported'
              : 'missing_scope'
    // Posting on top of what the connection may ask for again; while the picker is off, the default selection.
    const own = featuresOf.get(row.connectionId) ?? []
    const wanted = repliesEnabled ? [...new Set([...keptFeatures(row.platform, own, true), 'publish' as const])] : (defaultCombo(row.platform) ?? [])
    return [{
      ...row,
      avatarUrl: accountAvatarUrl(row.accountId, avatarKey, avatarUpdatedAt),
      connectionId: row.connectionId as ConnectionId,
      accountId: row.accountId as SocialAccountId,
      blocked,
      reconnectFeatures: wanted.includes('publish') && comboAvailable(row.platform, wanted, repliesEnabled) ? wanted : null,
      access:
        repliesEnabled && status === 'active'
          ? (accessOf(row.platform, own, scopes.split(' ')).find((a) => a.feature === 'publish') ?? null)
          : null,
    }]
  })
  return { ok: true, targets }
}

export type JobView = {
  id: string
  /** The post (one Post click) the job is one account of. */
  postId: string | null
  platform: Platform
  accountId: SocialAccountId
  accountName: string | null
  /** The kind of the first file. */
  mediaKind: MediaKind
  /** How many files the post has: more than one is a carousel. */
  mediaCount: number
  caption: string
  status: PublishStatus
  permalink: string | null
  errorCode: PublishError | null
  /** A published Instagram post's "Reply to comments": the brand's connection to the account and the post's media id. */
  replyTo: { connectionId: string; mediaId: string } | null
  /** The carousel export the post was made from, and its carousel; null for files uploaded as they are. */
  carouselExportId: string | null
  carouselId: string | null
  scheduledAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const jobViews = () =>
  db
    .select({
      id: publishJob.id,
      postId: publishJob.postId,
      platform: publishJob.platform,
      accountId: publishJob.socialAccountId,
      handle: socialAccount.handle,
      displayName: socialAccount.displayName,
      // A preparing carousel job has no files yet: its slide numbers count, and slides are images.
      mediaKind: sql<MediaKind>`coalesce(${media.kind}, 'image')`,
      mediaCount: sql<number>`coalesce(nullif((select count(*) from ${publishJobMedia} where ${publishJobMedia.jobId} = ${publishJob.id}), 0), json_array_length(${publishJob.slideOrdinals}), 0)`,
      caption: publishJob.caption,
      status: publishJob.status,
      permalink: publishJob.permalink,
      errorCode: publishJob.errorCode,
      platformPostId: publishJob.platformPostId,
      connectionId: socialConnection.id,
      carouselExportId: publishJob.carouselExportId,
      carouselId: carouselExport.carouselId,
      scheduledAt: publishPost.scheduledAt,
      createdAt: publishJob.createdAt,
      updatedAt: publishJob.updatedAt,
    })
    .from(publishJob)
    .leftJoin(publishPost, eq(publishPost.id, publishJob.postId))
    .innerJoin(socialAccount, eq(socialAccount.id, publishJob.socialAccountId))
    .leftJoin(publishJobMedia, and(eq(publishJobMedia.jobId, publishJob.id), eq(publishJobMedia.ordinal, 0)))
    .leftJoin(media, eq(media.id, publishJobMedia.mediaId))
    .innerJoin(brand, eq(brand.id, publishJob.brandId))
    .leftJoin(carouselExport, eq(carouselExport.id, publishJob.carouselExportId))
    .leftJoin(
      socialConnection,
      and(
        eq(socialConnection.brandId, publishJob.brandId),
        eq(socialConnection.socialAccountId, publishJob.socialAccountId),
        eq(socialConnection.platform, publishJob.platform),
        ne(socialConnection.status, 'disconnected'),
      ),
    )
    .$dynamic()

const toView = (
  { handle, displayName, platformPostId, connectionId, ...row }: Awaited<ReturnType<typeof jobViews>>[number],
  repliesEnabled: boolean,
): JobView => ({
  ...row,
  accountId: row.accountId as SocialAccountId,
  accountName: handle ?? displayName,
  replyTo:
    repliesEnabled && row.platform === 'instagram' && row.status === 'published' && platformPostId && connectionId
      ? { connectionId, mediaId: platformPostId }
      : null,
})

export const getPublishJobInput = z.object({ jobId: z.string().min(1) })

/** One job, for polling its status. */
export async function getPublishJob(
  actor: Actor,
  input: z.infer<typeof getPublishJobInput>,
): Promise<{ ok: true; job: JobView } | { ok: false; error: 'not_found' }> {
  const [row, repliesEnabled] = await Promise.all([
    jobViews()
      .where(and(eq(publishJob.id, input.jobId), memberOf(actor.userId)))
      .get(),
    commentAutoReplyEnabledForUser(actor.userId),
  ])
  return row ? { ok: true, job: toView(row, repliesEnabled) } : { ok: false, error: 'not_found' }
}

export const listPublishJobsInput = z.object({
  brandId: z.string().min(1),
  /** Only the posts made from this carousel's exports. */
  carouselId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(20),
})

/** The brand's jobs, newest first. */
export async function listPublishJobs(
  actor: Actor,
  input: z.input<typeof listPublishJobsInput>,
): Promise<{ ok: true; jobs: JobView[] } | { ok: false; error: 'not_found' }> {
  const { brandId, carouselId, limit } = listPublishJobsInput.parse(input)
  if (!(await requireBrand(actor.userId, brandId))) return { ok: false, error: 'not_found' }
  const [rows, repliesEnabled] = await Promise.all([
    jobViews()
      .where(and(eq(publishJob.brandId, brandId), carouselId === undefined ? undefined : eq(carouselExport.carouselId, carouselId)))
      // rowid breaks a tie in the second: the job saved last is the newest.
      .orderBy(desc(publishJob.createdAt), sql`${publishJob}.rowid desc`)
      .limit(limit),
    commentAutoReplyEnabledForUser(actor.userId),
  ])
  return { ok: true, jobs: rows.map((row) => toView(row, repliesEnabled)) }
}

/** A repeated jobId is the same request only if it names the job's own post and account. */
export const sameJob = (job: JobView, postId: string, accountId: string) => job.postId === postId && job.accountId === accountId

/** One account's outcome: its job, or why it can't take the post. */
export type JobResult = { ok: true; job: JobView } | { ok: false; error: PublishError }

/**
 * Every check of one account against a post before anything is saved: that the actor may post there, the brand's live connection to it, its grant to
 * post, what the platform takes of the files and the caption (whatAccountGets), the settings, and the publisher's own
 * check with the platform.
 */
export async function checkAccount(actor: Actor, request: {
  brandId: string
  accountId: string
  files: MediaView[]
  caption: string
  settings: unknown
}): Promise<{ ok: true; platform: Platform; settings: unknown } | { ok: false; error: PublishError }> {
  const connection = await db
    .select({ connectionId: socialConnection.id, platform: socialConnection.platform, status: socialConnection.status, scopes: socialConnection.scopes })
    .from(socialConnection)
    .where(
      and(
        eq(socialConnection.brandId, request.brandId),
        eq(socialConnection.socialAccountId, request.accountId),
        inArray(socialConnection.status, ['active', 'needs_reauth']),
      ),
    )
    .get()
  if (!connection) return { ok: false, error: 'not_found' }
  const publisher = PUBLISHERS[connection.platform]
  if (!publisher) return { ok: false, error: 'not_found' }
  if (publisher.inReview?.()) return { ok: false, error: 'pending_review' }
  if (publisher.creatorOnly && actor.via === 'mcp') return { ok: false, error: 'creator_must_post' }
  if (connection.status !== 'active') return { ok: false, error: 'needs_reauth' }
  if (!(await grantedScopes(connection)).includes(publisher.scope)) return { ok: false, error: 'missing_scope' }
  const { files } = request
  const gets = whatAccountGets(connection.platform, files, { caption: request.caption })
  if (!gets.ok) return { ok: false, error: gets.reason }
  const settings = publisher.settings.safeParse(request.settings)
  if (!settings.success || !(await reelOptionsOk(request.brandId, connection.platform, files, settings.data as { cover?: Cover; trial?: unknown }))) return { ok: false, error: 'invalid_settings' }
  if (publisher.check) {
    try {
      const problem = await publisher.check(await publishToken(request.accountId as SocialAccountId, publisher.scope), {
        media: files,
        caption: request.caption,
        settings: settings.data,
      })
      if (problem) return { ok: false, error: problem }
    } catch (error) {
      captureServerException(error, 'server_function')
      return { ok: false, error: errorFor(error) }
    }
  }
  return { ok: true, platform: connection.platform, settings: settings.data }
}

/** A cover and a trial are for a single video: a frame within it, or a ready JPEG of the brand's within the platform's
 *  size limit, so a post can never sign another brand's file for Meta to fetch. */
async function reelOptionsOk(brandId: string, platform: Platform, files: MediaView[], settings: { cover?: Cover; trial?: unknown }) {
  if (!settings.cover && !settings.trial) return true
  const [video] = files
  if (files.length !== 1 || video.kind !== 'video') return false
  const { cover } = settings
  if (cover?.kind === 'frame') return cover.ms < (video.durationMs ?? 0)
  if (cover?.kind !== 'image' || platform === 'tiktok') return true
  const image = await db
    .select({ status: media.status, contentType: media.contentType, sizeBytes: media.sizeBytes })
    .from(media)
    .where(and(eq(media.id, cover.mediaId), eq(media.brandId, brandId)))
    .get()
  return image?.status === 'ready' && image.contentType === 'image/jpeg' && image.sizeBytes <= COVER_MAX_BYTES[platform]
}

/**
 * A job's files, in order. Only into a job of this user and brand, so never into another user's job with the same id,
 * and only into a job with none, so never a second list from a concurrent request. One bound list, so 35 files stay
 * under D1's 100 parameters a statement.
 */
export const insertJobMedia = (job: { jobId: string; userId: string; brandId: string }, files: readonly { id: string }[]) =>
  db
    .insert(publishJobMedia)
    .select(
      sql`SELECT ${job.jobId}, key, value FROM json_each(${JSON.stringify(files.map((file) => file.id))})
          WHERE EXISTS (SELECT 1 FROM ${publishJob} WHERE id = ${job.jobId} AND created_by_user_id = ${job.userId} AND brand_id = ${job.brandId})
            AND NOT EXISTS (SELECT 1 FROM ${publishJobMedia} WHERE job_id = ${job.jobId})`,
    )
    .onConflictDoNothing()

/** The instance id is the job id, so starting a job twice finds the first instance instead of posting twice. */
export async function startWorkflow(jobId: string) {
  await env.PUBLISH.create({ id: jobId, params: { jobId } }).catch((error: unknown) => {
    // Miniflare says "already exists"; the error code is instance.already_exists.
    if (!/already.exists/i.test(String(error))) throw error
  })
}

/** The job as the Workflow needs it, or null once it can't change any more. */
export async function jobForRun(jobId: string): Promise<JobForRun | null> {
  const row = await db
    .select({
      id: publishJob.id,
      brandId: publishJob.brandId,
      platform: publishJob.platform,
      socialAccountId: publishJob.socialAccountId,
      platformAccountId: socialAccount.platformAccountId,
      handle: socialAccount.handle,
      caption: publishJob.caption,
      settings: publishJob.settings,
      status: publishJob.status,
    })
    .from(publishJob)
    .innerJoin(socialAccount, eq(socialAccount.id, publishJob.socialAccountId))
    .where(eq(publishJob.id, jobId))
    .get()
  if (!row || row.status === 'preparing' || row.status === 'scheduled' || FINAL_STATUSES.has(row.status)) return null
  const files = await db
    .select(MEDIA_VIEW)
    .from(publishJobMedia)
    .innerJoin(media, eq(media.id, publishJobMedia.mediaId))
    .where(eq(publishJobMedia.jobId, jobId))
    .orderBy(asc(publishJobMedia.ordinal))
  const { status: _, ...job } = row
  return { ...job, media: files, settings: JSON.stringify(job.settings), socialAccountId: job.socialAccountId as SocialAccountId }
}

/** Whether the job is still there. It goes with its brand. */
export const jobExists = async (jobId: string) => Boolean(await db.select({ id: publishJob.id }).from(publishJob).where(eq(publishJob.id, jobId)).get())

type JobEnd = ({ status: 'published' } & Published) | { status: 'failed' | 'unconfirmed'; errorCode: PublishError; platformError?: string | null }

/** Moves a job forward. Never moves a job out of a final status. */
export async function updateJob(jobId: string, patch: { status: 'uploading' | 'processing'; remoteId?: string } | JobEnd) {
  const running = and(eq(publishJob.id, jobId), inArray(publishJob.status, ['queued', 'uploading', 'processing']))
  if (patch.status === 'published' || 'errorCode' in patch) await endJobs(running, patch)
  else await db.update(publishJob).set(patch).where(running)
}

/** Ends the jobs `where` matches, which must leave out ended ones: a repeated call then ends, and reports, none. */
export async function endJobs(where: SQL | undefined, end: JobEnd) {
  const ended = await db
    .update(publishJob)
    .set(end)
    .where(where)
    .returning({
      userId: publishJob.createdByUserId,
      platform: publishJob.platform,
      via: publishJob.actorVia,
      // A Try again after the post's time goes out at once, so it isn't scheduled. Raw names: Drizzle drops a column's table here.
      scheduled: sql`EXISTS (SELECT 1 FROM publish_post p WHERE p.id = publish_job.post_id AND p.scheduled_at >= publish_job.created_at)`.mapWith(Boolean),
    })
  for (const { userId, platform, via, scheduled } of ended) {
    captureUserEvent(userId, {
      event: 'post_publish_finished',
      properties: { platform, status: end.status === 'published' ? 'published' : 'failed', scheduled, ...(via && { source: via === 'mcp' ? 'mcp' : 'web' }) },
    })
  }
}
