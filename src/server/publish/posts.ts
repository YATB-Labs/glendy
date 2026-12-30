// Posts: one Post click, made of one publish job per account it went to (a Try again adds a job). The operations every
// client creates, reads and retries posts by.
import { and, asc, desc, eq, exists, inArray, lt, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { POST_SOURCES, POST_STATUSES, type MediaKind, type PostSource, type PostStatus, type PublishError, type PublishStatus } from '#/lib/publish'
import { formatOf, LONGEST_CAPTION, type PostFormat } from '#/lib/publish-rules'
import { requireBrand, memberOf } from '#/server/brands'
import { exportCarousel } from '#/server/carousel/exports'
import { db } from '#/server/db/client'
import { brand, carousel, carouselExport, media, publishJob, publishJobMedia, publishPost, socialAccount } from '#/server/db/schema'
import type { Actor } from '#/server/social/connect'
import type { Platform, SocialAccountId } from '#/server/social/types'
import { postOpenToClient } from '#/server/social/youtube-data'
import { accountAvatarUrl } from '#/server/sync/avatars'
import { startPreparedJobs } from './carousel-post'
import { checkAccount, getPublishJob, insertJobMedia, sameJob, startWorkflow, type JobResult } from './jobs'
import { MEDIA_VIEW, type MediaView } from './media'
import { validScheduleTime } from './schedule'

/** One account of a post: its newest job. */
export type PostAccount = {
  jobId: string
  accountId: SocialAccountId
  platform: Platform
  accountName: string | null
  avatarUrl: string | null
  status: PublishStatus
  /** What the platform makes of the files (formatOf); null for a job without any. */
  format: PostFormat | null
  permalink: string | null
  errorCode: PublishError | null
}

export type PostView = {
  id: string
  brandId: string
  source: PostSource
  carouselExportId: string | null
  carouselId: string | null
  /** The carousel's conversion, for its editor's URL. */
  conversionId: string | null
  /** The shared caption. An account may have posted its own (PostDetail). */
  caption: string
  /** UTC time when a scheduled post should go out; null for immediate posts. */
  scheduledAt: Date | null
  createdAt: Date
  updatedAt: Date
  status: PostStatus
  mediaCount: number
  /** The first file; while a carousel's slides are drawn, its export (slide 0) instead. */
  cover: { mediaId: string | null; kind: MediaKind; exportId: string | null }
  accounts: PostAccount[]
}

/** A job's settings, as its publisher's schema parsed them: a flat record. */
export type PostSettings = Record<string, string | number | boolean | null>

/** A post with its files, in order, and what each account posted. */
export type PostDetail = Omit<PostView, 'accounts'> & {
  media: MediaView[]
  accounts: (PostAccount & { caption: string; settings: PostSettings })[]
}

/** The most files any platform takes in one post (PLATFORM_RULES). */
const MAX_MEDIA = 35
const distinct = (values: string[]) => new Set(values).size === values.length

/** PostStatus, over the newest job of each account. rowid is the order jobs were saved in, finer than created_at. */
const postStatus = sql<PostStatus>`(SELECT CASE
  WHEN sum(j.status IN ('queued', 'uploading', 'processing')) > 0 THEN 'posting'
  WHEN sum(j.status = 'scheduled') > 0 THEN 'scheduled'
  WHEN sum(j.status = 'preparing') > 0 THEN CASE WHEN ${publishPost.scheduledAt} IS NOT NULL THEN 'scheduled' ELSE 'posting' END
  WHEN sum(j.status = 'published') = count(*) THEN 'published'
  WHEN sum(j.status = 'published') > 0 THEN 'partial'
  WHEN sum(j.status = 'unconfirmed') > 0 THEN 'unconfirmed'
  ELSE 'failed' END
  FROM ${publishJob} j WHERE j.post_id = ${publishPost.id} AND NOT EXISTS (
    SELECT 1 FROM ${publishJob} k WHERE k.post_id = j.post_id AND k.social_account_id = j.social_account_id AND k.rowid > j.rowid))`

const effectiveAt = sql<number>`coalesce(${publishPost.scheduledAt}, ${publishPost.createdAt})`

const postRows = () =>
  db
    .select({
      id: publishPost.id,
      brandId: publishPost.brandId,
      source: publishPost.source,
      carouselExportId: publishPost.carouselExportId,
      carouselId: carouselExport.carouselId,
      conversionId: carousel.conversionId,
      caption: publishPost.caption,
      scheduledAt: publishPost.scheduledAt,
      createdAt: publishPost.createdAt,
      updatedAt: publishPost.updatedAt,
      status: postStatus,
    })
    .from(publishPost)
    .innerJoin(brand, eq(brand.id, publishPost.brandId))
    .leftJoin(carouselExport, eq(carouselExport.id, publishPost.carouselExportId))
    .leftJoin(carousel, eq(carousel.id, carouselExport.carouselId))
    .$dynamic()

/** Every job of these posts, oldest first, with its account and what it posts. */
const jobsOf = (postIds: string[]) =>
  db
    .select({
      postId: publishJob.postId,
      jobId: publishJob.id,
      accountId: publishJob.socialAccountId,
      platform: publishJob.platform,
      handle: socialAccount.handle,
      displayName: socialAccount.displayName,
      avatarKey: socialAccount.avatarKey,
      avatarUpdatedAt: socialAccount.avatarUpdatedAt,
      status: publishJob.status,
      permalink: publishJob.permalink,
      errorCode: publishJob.errorCode,
      caption: publishJob.caption,
      settings: publishJob.settings,
      // In order. A preparing carousel job has no files yet: its slides are photos.
      kinds: sql<string>`(SELECT json_group_array(kind) FROM (SELECT m.kind FROM ${publishJobMedia} x JOIN ${media} m ON m.id = x.media_id
        WHERE x.job_id = ${publishJob.id} ORDER BY x.ordinal))`,
      slides: sql<number>`coalesce(json_array_length(${publishJob.slideOrdinals}), 0)`,
      firstMediaId: sql<string | null>`(SELECT x.media_id FROM ${publishJobMedia} x WHERE x.job_id = ${publishJob.id} AND x.ordinal = 0)`,
    })
    .from(publishJob)
    .innerJoin(socialAccount, eq(socialAccount.id, publishJob.socialAccountId))
    // One bound JSON array: D1 caps a query at 100 bound parameters.
    .where(sql`${publishJob.postId} IN (SELECT value FROM json_each(${JSON.stringify(postIds)}))`)
    .orderBy(sql`${publishJob}.rowid`)

type PostRow = Awaited<ReturnType<ReturnType<typeof postRows>['execute']>>[number]
type JobRow = Awaited<ReturnType<typeof jobsOf>>[number]

/** The job whose files the post shows: the first that has any, as one that failed before it got them has none. */
const filesJob = (jobs: JobRow[]): JobRow | undefined => jobs.find((job) => job.firstMediaId) ?? jobs[0]

/** A post from its row and its jobs: the files are filesJob's, and each account shows its newest job. */
function toPost(row: PostRow, jobs: JobRow[]) {
  const first = filesJob(jobs)
  const kindsOf = (job: JobRow): MediaKind[] => {
    const kinds = JSON.parse(job.kinds) as MediaKind[]
    return kinds.length ? kinds : Array.from({ length: job.slides }, () => 'image' as const)
  }
  const newest = new Map(jobs.map((job) => [job.accountId, job]))
  const firstKinds = first ? kindsOf(first) : []
  return {
    ...row,
    mediaCount: firstKinds.length,
    cover: { mediaId: first?.firstMediaId ?? null, kind: firstKinds[0] ?? 'image', exportId: first?.firstMediaId ? null : row.carouselExportId },
    accounts: [...newest.values()].map((job) => ({
      jobId: job.jobId,
      accountId: job.accountId as SocialAccountId,
      platform: job.platform,
      accountName: job.handle ?? job.displayName,
      avatarUrl: accountAvatarUrl(job.accountId, job.avatarKey, job.avatarUpdatedAt),
      status: job.status,
      format: formatOf(job.platform, kindsOf(job)),
      permalink: job.permalink,
      errorCode: job.errorCode,
      caption: job.caption,
      settings: job.settings as PostSettings,
    })),
  }
}

function byPost(jobs: JobRow[]) {
  const posts = new Map<string | null, JobRow[]>()
  for (const job of jobs) posts.set(job.postId, [...(posts.get(job.postId) ?? []), job])
  return posts
}

/** The most posts one page of listPosts reads. */
export const MAX_POST_PAGE = 200

export const listPostsInput = z.object({
  brandId: z.string().min(1),
  /** Posts made at or after `from` and before `to`. */
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  /** Posts that went to any of these accounts. */
  accounts: z.array(z.string().min(1)).max(50).optional(),
  statuses: z.array(z.enum(POST_STATUSES)).optional(),
  sources: z.array(z.enum(POST_SOURCES)).optional(),
  /** nextCursor of the page before. */
  cursor: z
    .string()
    .regex(/^\d+\.\S+$/)
    .optional(),
  limit: z.number().int().min(1).max(MAX_POST_PAGE).default(50),
})

export type ListPostsResult = { ok: true; posts: PostView[]; nextCursor: string | null } | { ok: false; error: 'not_found' }

/** The brand's posts, newest first, a page at a time. */
export async function listPosts(actor: Actor, input: z.input<typeof listPostsInput>): Promise<ListPostsResult> {
  const { brandId, from, to, accounts, statuses, sources, cursor, limit } = listPostsInput.parse(input)
  if (!(await requireBrand(actor, brandId))) return { ok: false, error: 'not_found' }
  const at = cursor ? { time: Number(cursor.slice(0, cursor.indexOf('.'))), id: cursor.slice(cursor.indexOf('.') + 1) } : null
  const rows = await postRows()
    .where(
      and(
        eq(publishPost.brandId, brandId),
        postOpenToClient(actor),
        from && sql`${effectiveAt} >= ${from.getTime()}`,
        to && sql`${effectiveAt} < ${to.getTime()}`,
        sources?.length ? inArray(publishPost.source, sources) : undefined,
        statuses?.length ? inArray(postStatus, statuses) : undefined,
        accounts?.length
          ? exists(
              db
                .select({ one: sql`1` })
                .from(publishJob)
                .where(and(eq(publishJob.postId, publishPost.id), inArray(publishJob.socialAccountId, accounts))),
            )
          : undefined,
        at ? or(sql`${effectiveAt} < ${at.time}`, and(sql`${effectiveAt} = ${at.time}`, lt(publishPost.id, at.id))) : undefined,
      ),
    )
    .orderBy(desc(effectiveAt), desc(publishPost.id))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const jobs = byPost(page.length ? await jobsOf(page.map((row) => row.id)) : [])
  const posts = page.map((row): PostView => {
    const post = toPost(row, jobs.get(row.id) ?? [])
    return { ...post, accounts: post.accounts.map(({ caption: _, settings: __, ...account }) => account) }
  })
  const last = page.at(-1)
  return { ok: true, posts, nextCursor: rows.length > limit && last ? `${(last.scheduledAt ?? last.createdAt).getTime()}.${last.id}` : null }
}

export const getPostInput = z.object({ postId: z.string().min(1) })

/** One post with its files and what each account posted. */
export async function getPost(actor: Actor, input: z.infer<typeof getPostInput>): Promise<{ ok: true; post: PostDetail } | { ok: false; error: 'not_found' }> {
  const row = await postRows()
    .where(and(eq(publishPost.id, input.postId), memberOf(actor), postOpenToClient(actor)))
    .get()
  if (!row) return { ok: false, error: 'not_found' }
  const jobs = await jobsOf([row.id])
  const first = filesJob(jobs)
  const files = first
    ? await db
        .select(MEDIA_VIEW)
        .from(publishJobMedia)
        .innerJoin(media, eq(media.id, publishJobMedia.mediaId))
        .where(eq(publishJobMedia.jobId, first.jobId))
        .orderBy(asc(publishJobMedia.ordinal))
    : []
  return { ok: true, post: { ...toPost(row, jobs), media: files } }
}

export const createPostInput = z.object({
  /** Chosen by the client, like each jobId, so a retried or doubled submit returns the same post instead of posting twice. */
  postId: z.uuid(),
  brandId: z.string().min(1),
  /** The files to post, in order. */
  mediaIds: z
    .array(z.string().min(1))
    .min(1)
    .max(MAX_MEDIA)
    .refine(distinct, { message: 'duplicate' }),
  /** The shared caption; each account checks it, or its own, against its platform's limit. */
  caption: z.string().max(LONGEST_CAPTION),
  /** Optional UTC time to publish later; omit to post immediately. */
  scheduledAt: z.coerce.date().optional(),
  targets: z
    .array(
      z.object({
        accountId: z.string().min(1),
        jobId: z.uuid(),
        /** The account's own caption, in place of the shared one. */
        caption: z.string().max(LONGEST_CAPTION).optional(),
        settings: z.unknown(),
      }),
    )
    .min(1)
    .max(20)
    .refine((targets) => distinct(targets.map((t) => t.accountId)) && distinct(targets.map((t) => t.jobId)), { message: 'duplicate' }),
})

/** One target's outcome, in the order asked for. */
export type TargetResult = { accountId: string } & JobResult

export type CreatePostResult =
  | {
      ok: true
      postId: string
      results: TargetResult[]
      /** The brand's first post ever: the milestone the done state celebrates. */
      first: boolean
    }
  | { ok: false; error: 'not_found' | 'media_not_ready' | 'invalid_schedule' }

/**
 * Checks each account against the files and its caption, saves the post with one queued (or scheduled) job per account
 * that passed, and starts Workflows for immediate posts. Saves nothing when no account passed. Repeated, it returns
 * the jobs already saved and starts any still unstarted; a target with a new jobId is checked and added to the same post.
 */
export async function createPost(actor: Actor, input: z.infer<typeof createPostInput>): Promise<CreatePostResult> {
  if (!(await requireBrand(actor, input.brandId))) return { ok: false, error: 'not_found' }
  if (input.scheduledAt && !validScheduleTime(input.scheduledAt)) return { ok: false, error: 'invalid_schedule' }
  const saved = await db
    .select({ brandId: publishPost.brandId, scheduledAt: publishPost.scheduledAt })
    .from(publishPost)
    .where(eq(publishPost.id, input.postId))
    .get()
  if (saved && saved.brandId !== input.brandId) return { ok: false, error: 'not_found' }
  const scheduledAt = saved ? saved.scheduledAt : (input.scheduledAt ?? null)
  const initialStatus = scheduledAt ? 'scheduled' : 'queued'

  const rows = await db
    .select(MEDIA_VIEW)
    .from(media)
    .where(and(inArray(media.id, input.mediaIds), eq(media.brandId, input.brandId)))
  const byId = new Map(rows.map((file) => [file.id, file]))
  // In the order asked for. An id the brand doesn't have, or a repeated one, leaves the list short.
  const files = [...new Set(input.mediaIds)].flatMap((id) => byId.get(id) ?? [])
  if (files.length !== input.mediaIds.length) return { ok: false, error: 'not_found' }
  if (files.some((file) => file.status !== 'ready')) return { ok: false, error: 'media_not_ready' }

  const checked = await Promise.all(
    input.targets.map(async (target) => {
      const existing = await getPublishJob(actor, target)
      if (existing.ok) return sameJob(existing.job, input.postId, target.accountId) ? ({ ok: true, existing: true } as const) : ({ ok: false, error: 'job_conflict' } as const)
      const result = await checkAccount(actor, { brandId: input.brandId, accountId: target.accountId, files, caption: target.caption ?? input.caption, settings: target.settings })
      return result.ok ? { ...result, existing: false } : result
    }),
  )
  const fresh = input.targets.flatMap((target, i) => {
    const check = checked[i]
    return check.ok && !check.existing ? [{ target, check }] : []
  })
  const [first, ...rest] = fresh.flatMap(({ target, check }) => [
    db
      .insert(publishJob)
      .values({
        id: target.jobId,
        postId: input.postId,
        brandId: input.brandId,
        socialAccountId: target.accountId,
        platform: check.platform,
        createdByUserId: actor.userId,
        actorVia: actor.via ?? 'web',
        caption: target.caption ?? input.caption,
        settings: check.settings,
        status: initialStatus,
      })
      .onConflictDoNothing(),
    insertJobMedia({ jobId: target.jobId, userId: actor.userId, brandId: input.brandId }, files),
  ])
  if (first) {
    const post = db
      .insert(publishPost)
      .values({ id: input.postId, brandId: input.brandId, source: 'upload', caption: input.caption, scheduledAt, createdByUserId: actor.userId })
      .onConflictDoNothing()
    await db.batch([post, first, ...rest])
  }
  const results = await Promise.all(
    input.targets.map(async ({ accountId, jobId }, i): Promise<TargetResult> => {
      const check = checked[i]
      if (!check.ok) return { accountId, ...check }
      const job = await getPublishJob(actor, { jobId })
      // A retry after the job was saved but before its Workflow started starts it now.
      if (job.ok && job.job.status === 'queued') await startWorkflow(jobId)
      return { accountId, ...job }
    }),
  )
  const oldest = await db
    .select({ id: publishPost.id })
    .from(publishPost)
    .where(eq(publishPost.brandId, input.brandId))
    .orderBy(asc(publishPost.createdAt), sql`${publishPost}.rowid`)
    .get()
  return { ok: true, postId: input.postId, results, first: oldest?.id === input.postId }
}

export const retryPostAccountInput = z.object({
  postId: z.string().min(1),
  accountId: z.string().min(1),
  /** The new job's id, chosen by the client, so a doubled Try again makes one job. */
  jobId: z.uuid(),
})

export type RetryPostAccountResult = JobResult | { ok: false; error: 'not_failed' }

/**
 * Try again for one account of a post: a new job on the same post with the files, caption and settings of the
 * account's newest job, which must have failed (an unconfirmed one may have posted). A carousel job that failed before
 * it had its slides waits for the export again, drawn anew if the export failed.
 */
export async function retryPostAccount(actor: Actor, input: z.infer<typeof retryPostAccountInput>): Promise<RetryPostAccountResult> {
  const again = await getPublishJob(actor, input)
  if (again.ok) {
    if (!sameJob(again.job, input.postId, input.accountId)) return { ok: false, error: 'job_conflict' }
    if (again.job.status === 'queued') await startWorkflow(input.jobId)
    // The export may have finished since: starting is idempotent, so move the job on before reading it again.
    if (again.job.status === 'preparing' && again.job.carouselExportId) {
      await startPreparedJobs(again.job.carouselExportId)
      return getPublishJob(actor, input)
    }
    return again
  }
  const last = await db
    .select({
      id: publishJob.id,
      brandId: publishJob.brandId,
      platform: publishJob.platform,
      caption: publishJob.caption,
      settings: publishJob.settings,
      status: publishJob.status,
      slideOrdinals: publishJob.slideOrdinals,
      carouselExportId: publishJob.carouselExportId,
      postExportId: publishPost.carouselExportId,
    })
    .from(publishJob)
    .innerJoin(publishPost, eq(publishPost.id, publishJob.postId))
    .innerJoin(brand, eq(brand.id, publishJob.brandId))
    .where(and(eq(publishJob.postId, input.postId), eq(publishJob.socialAccountId, input.accountId), memberOf(actor)))
    .orderBy(sql`${publishJob}.rowid desc`)
    .get()
  if (!last) return { ok: false, error: 'not_found' }
  if (last.status !== 'failed') return { ok: false, error: 'not_failed' }
  const job = {
    id: input.jobId,
    postId: input.postId,
    brandId: last.brandId,
    socialAccountId: input.accountId,
    platform: last.platform,
    createdByUserId: actor.userId,
    actorVia: actor.via ?? 'web',
    caption: last.caption,
    settings: last.settings,
  }
  const files = await db
    .select(MEDIA_VIEW)
    .from(publishJobMedia)
    .innerJoin(media, eq(media.id, publishJobMedia.mediaId))
    .where(eq(publishJobMedia.jobId, last.id))
    .orderBy(asc(publishJobMedia.ordinal))

  if (files.length) {
    const checked = await checkAccount(actor, { brandId: last.brandId, accountId: input.accountId, files, caption: last.caption, settings: last.settings })
    if (!checked.ok) return checked
    await db.batch([
      db
        .insert(publishJob)
        .values({ ...job, settings: checked.settings, status: 'queued', carouselExportId: last.carouselExportId })
        .onConflictDoNothing(),
      insertJobMedia({ jobId: input.jobId, userId: actor.userId, brandId: last.brandId }, files),
    ])
    await startWorkflow(input.jobId)
  } else {
    // A carousel job that never got its slides: post them from the export of the same revision, drawn again if it failed.
    const exportId = last.carouselExportId ?? last.postExportId
    const source = exportId
      ? await db.select({ carouselId: carouselExport.carouselId, revision: carouselExport.revision }).from(carouselExport).where(eq(carouselExport.id, exportId)).get()
      : undefined
    if (!source || !last.slideOrdinals?.length) return { ok: false, error: 'not_found' }
    const exported = await exportCarousel(actor, source)
    if (!exported.ok) return { ok: false, error: 'not_found' }
    await db.batch([
      db
        .insert(publishJob)
        .values({ ...job, status: 'preparing', carouselExportId: exported.export.id, slideOrdinals: last.slideOrdinals })
        .onConflictDoNothing(),
      db.update(publishPost).set({ carouselExportId: exported.export.id }).where(eq(publishPost.id, input.postId)),
    ])
    await startPreparedJobs(exported.export.id)
  }
  return getPublishJob(actor, input)
}
