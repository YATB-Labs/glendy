// Publish jobs: the operations behind every publishing client, and the row writes the PUBLISH Workflow makes.
import { env } from 'cloudflare:workers'
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { FINAL_STATUSES, MAX_CAPTION, type MediaKind, type PublishError, type PublishStatus } from '#/lib/publish'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, carousel, carouselExport, carouselExportImage, media, publishJob, publishJobMedia, socialAccount, socialConnection } from '#/server/db/schema'
import type { ConnectFeature } from '#/lib/connect'
import { keptFeatures } from '#/server/social/accounts'
import { accessOf, comboAvailable, connectionFeatures, defaultCombo, effectiveScopes, grantedScopes } from '#/server/social/features'
import type { Actor } from '#/server/social/connect'
import { commentAutoReplyEnabledForUser } from '#/server/replies/flag'
import type { ConnectionId, Platform, SocialAccountId } from '#/server/social/types'
import { exportMediaId, MEDIA_VIEW, type MediaView } from './media'
import { errorFor, publishToken, type JobForRun, type Published } from './platforms'
import { PUBLISHERS } from './publishers'

/** The most files any platform takes in one post; each Publisher.maxItems is at most this. */
const MAX_MEDIA = 35

export type PublishTarget = {
  accountId: SocialAccountId
  platform: Platform
  handle: string | null
  displayName: string | null
  avatarUrl: string | null
  /** What the platform can post: a video, a photo, or both. */
  kinds: readonly MediaKind[]
  /** How many files one post takes: 1, or the limit of a carousel. */
  maxItems: number
  /** Why the account can't be posted to, or null when it can. */
  blocked: 'needs_reauth' | 'missing_scope' | 'unsupported' | null
  connectionId: ConnectionId
  /** What Reconnect asks for: the connection's own features plus posting, so reconnecting to post never drops comment
   *  replies. Null when glendy can't ask for exactly that selection now; the person picks under Accounts on /posts. */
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
      avatarUrl: socialAccount.avatarUrl,
    })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(socialConnection.brandId, input.brandId), inArray(socialConnection.status, ['active', 'needs_reauth'])))
    .orderBy(socialConnection.createdAt)
  const [featuresOf, repliesEnabled] = await Promise.all([connectionFeatures(rows), commentAutoReplyEnabledForUser(actor.userId)])
  const targets = rows.map(({ status, scopes, ...row }): PublishTarget => {
    const publisher = PUBLISHERS[row.platform]
    const blocked =
      status !== 'active'
        ? 'needs_reauth'
        : effectiveScopes(row.platform, scopes.split(' '), featuresOf.get(row.connectionId) ?? []).includes(publisher.scope)
          ? null
          : publisher.scopeRequested?.() === false
            ? 'unsupported'
            : 'missing_scope'
    // Posting on top of what the connection may ask for again; while the picker is off, the default selection.
    const own = featuresOf.get(row.connectionId) ?? []
    const wanted = repliesEnabled ? [...new Set([...keptFeatures(row.platform, own, true), 'publish' as const])] : (defaultCombo(row.platform) ?? [])
    return {
      ...row,
      connectionId: row.connectionId as ConnectionId,
      accountId: row.accountId as SocialAccountId,
      kinds: publisher.kinds,
      maxItems: publisher.maxItems,
      blocked,
      reconnectFeatures: wanted.includes('publish') && comboAvailable(row.platform, wanted, repliesEnabled) ? wanted : null,
      access:
        repliesEnabled && status === 'active'
          ? (accessOf(row.platform, own, scopes.split(' ')).find((a) => a.feature === 'publish') ?? null)
          : null,
    }
  })
  return { ok: true, targets }
}

export type JobView = {
  id: string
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
  createdAt: Date
  updatedAt: Date
}

const jobViews = () =>
  db
    .select({
      id: publishJob.id,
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
      createdAt: publishJob.createdAt,
      updatedAt: publishJob.updatedAt,
    })
    .from(publishJob)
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
      .where(and(eq(publishJob.id, input.jobId), eq(brand.ownerUserId, actor.userId)))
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
      .orderBy(desc(publishJob.createdAt))
      .limit(limit),
    commentAutoReplyEnabledForUser(actor.userId),
  ])
  return { ok: true, jobs: rows.map((row) => toView(row, repliesEnabled)) }
}

export const createPublishJobInput = z.object({
  /** Chosen by the client, so a retried or doubled submit returns the same job instead of posting twice. */
  jobId: z.uuid(),
  brandId: z.string().min(1),
  accountId: z.string().min(1),
  /** The files to post, in order. More than one is a carousel, for a platform that takes it (Publisher.maxItems). */
  mediaIds: z
    .array(z.string().min(1))
    .min(1)
    .max(MAX_MEDIA)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'duplicate' }),
  caption: z.string().max(MAX_CAPTION),
  settings: z.unknown(),
  /** The brand's carousel export whose slides mediaIds are (mediaFromExport), so the post links to its carousel. */
  carouselExportId: z.string().min(1).optional(),
})

export type CreatePublishJobResult = { ok: true; job: JobView } | { ok: false; error: PublishError }

/** Checks the request, saves the job and starts the Workflow that posts it. */
export async function createPublishJob(
  actor: Actor,
  input: z.infer<typeof createPublishJobInput>,
): Promise<CreatePublishJobResult> {
  const existing = await getPublishJob(actor, input)
  if (existing.ok) {
    // A retry after the row was saved but before the Workflow started: start it now.
    if (existing.job.status === 'queued') await startWorkflow(input.jobId)
    return existing
  }
  if (!(await requireBrand(actor.userId, input.brandId))) return { ok: false, error: 'not_found' }

  const rows = await db
    .select()
    .from(media)
    .where(and(inArray(media.id, input.mediaIds), eq(media.brandId, input.brandId)))
  const byId = new Map(rows.map((file) => [file.id, file]))
  // In the order asked for. An id the brand doesn't have, or a repeated one, leaves the list short.
  const files = [...new Set(input.mediaIds)].flatMap((id) => byId.get(id) ?? [])
  if (files.length !== input.mediaIds.length) return { ok: false, error: 'not_found' }
  if (files.some((file) => file.status !== 'ready')) return { ok: false, error: 'media_not_ready' }
  if (input.carouselExportId !== undefined) {
    const exportId = input.carouselExportId
    const slides = await db
      .select({ ordinal: carouselExportImage.ordinal })
      .from(carouselExportImage)
      .innerJoin(carouselExport, eq(carouselExport.id, carouselExportImage.exportId))
      .innerJoin(carousel, eq(carousel.id, carouselExport.carouselId))
      .where(and(eq(carouselExport.id, exportId), eq(carousel.brandId, input.brandId)))
    const copied = new Set(slides.map((slide) => exportMediaId(exportId, slide.ordinal)))
    if (!input.mediaIds.every((id) => copied.has(id))) return { ok: false, error: 'not_found' }
  }
  const checked = await checkAccount({ ...input, files })
  if (!checked.ok) return checked

  await db.batch([
    db
      .insert(publishJob)
      .values({
        id: input.jobId,
        brandId: input.brandId,
        socialAccountId: input.accountId,
        platform: checked.platform,
        createdByUserId: actor.userId,
        caption: input.caption,
        settings: checked.settings,
        status: 'queued',
        carouselExportId: input.carouselExportId,
      })
      .onConflictDoNothing(),
    insertJobMedia({ jobId: input.jobId, userId: actor.userId, brandId: input.brandId }, files),
  ])
  const saved = await getPublishJob(actor, input)
  if (!saved.ok) return { ok: false, error: 'not_found' }
  await startWorkflow(input.jobId)
  return saved
}

/**
 * Every check of one account against a post before anything is saved: the brand's live connection to it, its grant to
 * post, the platform's limits on the files, the settings, and the publisher's own check with the platform.
 */
export async function checkAccount(request: {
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
  if (connection.status !== 'active') return { ok: false, error: 'needs_reauth' }
  if (!(await grantedScopes(connection)).includes(publisher.scope)) return { ok: false, error: 'missing_scope' }
  const { files } = request
  if (files.length > publisher.maxItems || files.some((file) => !publisher.kinds.includes(file.kind))) {
    return { ok: false, error: 'unsupported_media' }
  }
  const settings = publisher.settings.safeParse(request.settings)
  if (!settings.success) return { ok: false, error: 'invalid_settings' }
  if (publisher.check) {
    try {
      const problem = await publisher.check(await publishToken(request.accountId as SocialAccountId, publisher.scope), {
        media: files,
        caption: request.caption,
        settings: settings.data,
      })
      if (problem) return { ok: false, error: problem }
    } catch (error) {
      return { ok: false, error: errorFor(error) }
    }
  }
  return { ok: true, platform: connection.platform, settings: settings.data }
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
  if (!row || FINAL_STATUSES.has(row.status)) return null
  const files = await db
    .select(MEDIA_VIEW)
    .from(publishJobMedia)
    .innerJoin(media, eq(media.id, publishJobMedia.mediaId))
    .where(eq(publishJobMedia.jobId, jobId))
    .orderBy(asc(publishJobMedia.ordinal))
  const { status: _, ...job } = row
  return { ...job, media: files, settings: JSON.stringify(job.settings), socialAccountId: job.socialAccountId as SocialAccountId }
}

/** Moves a job forward. Never moves a job out of a final status. */
export async function updateJob(
  jobId: string,
  patch:
    | { status: 'uploading' | 'processing'; remoteId?: string }
    | ({ status: 'published' } & Published)
    | { status: 'failed' | 'unconfirmed'; errorCode: PublishError; platformError: string | null },
) {
  await db
    .update(publishJob)
    .set(patch)
    .where(and(eq(publishJob.id, jobId), inArray(publishJob.status, ['queued', 'uploading', 'processing'])))
}
