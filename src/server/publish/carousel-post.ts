// Posting a carousel in one call (docs/design/carousel-editor.md, "Post"). The jobs are saved at once as `preparing`,
// while the export renders on the server. Whichever sees the export finished and the jobs saved starts them: the Post
// call itself when the export was ready first, or the export's last step (ExportWorkflow). Both may; starting is
// idempotent. The client can leave right after the call.
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { exportSize } from '#/lib/carousel-doc'
import type { PublishError } from '#/lib/publish'
import { LONGEST_CAPTION } from '#/lib/publish-rules'
import { ownedDraft } from '#/server/carousel/carousels'
import { exportCarousel, firstReady } from '#/server/carousel/exports'
import { db } from '#/server/db/client'
import { brandMember, carouselExport, publishJob, publishPost } from '#/server/db/schema'
import type { Actor } from '#/server/social/connect'
import { mediaFromExport, mediaFromExportInput } from './from-export'
import { checkAccount, endJobs, getPublishJob, insertJobMedia, sameJob, startWorkflow, type JobResult } from './jobs'
import type { MediaView } from './media'
import { validScheduleTime } from './schedule'

const distinct = (values: string[]) => new Set(values).size === values.length

export const postCarouselInput = z.object({
  /** Chosen by the client, like each jobId: the post the jobs make up. A Post again with a new account adds to it. */
  postId: z.uuid(),
  carouselId: z.string().min(1),
  /** The saved revision to post. The client saves first, so this is the document it shows. */
  revision: z.number().int().min(1),
  /** The slides to post, in order. 0 is the first slide. */
  ordinals: mediaFromExportInput.shape.ordinals,
  /** The shared caption; each account checks it, or its own, against its platform's limit. */
  caption: z.string().max(LONGEST_CAPTION),
  /** Optional UTC time to publish later; omit to post immediately. */
  scheduledAt: z.coerce.date().optional(),
  targets: z
    .array(
      z.object({
        accountId: z.string().min(1),
        /** Chosen by the client, so a retried or doubled Post returns the same job instead of posting twice. */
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

export type CarouselPost = { accountId: string } & JobResult

export type PostCarouselResult =
  | {
      ok: true
      /** One per target, in order: the job, or why that account can't take the post. */
      posts: CarouselPost[]
      /** The export is the brand's first: the milestone the done state celebrates. */
      first: boolean
    }
  | { ok: false; error: 'not_found' | 'conversion_id' | 'not_draft' | 'bad_slides' | 'invalid_schedule' }

/**
 * Checks each account against the slides as the export will draw them, starts (or reuses) the export of the revision,
 * and saves the post with one `preparing` job per account that passed. Returns at once: the jobs post when the export
 * is ready, or wait in `scheduled` until `scheduledAt`.
 */
export async function postCarousel(actor: Actor, input: z.infer<typeof postCarouselInput>): Promise<PostCarouselResult> {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  if (input.scheduledAt && !validScheduleTime(input.scheduledAt)) return { ok: false, error: 'invalid_schedule' }
  const { brandId, doc } = draft.row
  const saved = await db
    .select({ brandId: publishPost.brandId, scheduledAt: publishPost.scheduledAt })
    .from(publishPost)
    .where(eq(publishPost.id, input.postId))
    .get()
  if (saved && saved.brandId !== brandId) return { ok: false, error: 'not_found' }
  const scheduledAt = saved ? saved.scheduledAt : (input.scheduledAt ?? null)
  if (input.ordinals.some((ordinal) => ordinal >= doc.slides.length)) return { ok: false, error: 'bad_slides' }
  const [width, height] = exportSize(doc.aspect)
  // What the export will draw. startPreparedJobs checks again with the real files, for what only they show (their size).
  const slides = input.ordinals.map(
    (ordinal): MediaView => ({ id: `slide-${ordinal}`, kind: 'image', status: 'ready', fileName: '', contentType: 'image/jpeg', sizeBytes: 0, durationMs: null, width, height }),
  )
  const checked = await Promise.all(
    input.targets.map(async (target) => {
      const existing = await getPublishJob(actor, target)
      if (existing.ok) return sameJob(existing.job, input.postId, target.accountId) ? ({ ok: true, existing: true } as const) : ({ ok: false, error: 'job_conflict' } as const)
      const result = await checkAccount(actor, { brandId, accountId: target.accountId, files: slides, caption: target.caption ?? input.caption, settings: target.settings })
      return result.ok ? { ...result, existing: false } : result
    }),
  )
  let exportId: string | null = null
  if (checked.some((c) => c.ok)) {
    const exported = await exportCarousel(actor, { carouselId: draft.row.id, revision: input.revision })
    if (!exported.ok) return exported
    exportId = exported.export.id
    const fresh = input.targets.flatMap((target, i) => {
      const check = checked[i]
      return check.ok && !check.existing
        ? [
            db
              .insert(publishJob)
              .values({
                id: target.jobId,
                postId: input.postId,
                brandId,
                socialAccountId: target.accountId,
                platform: check.platform,
                createdByUserId: actor.userId,
                actorVia: actor.via ?? 'web',
                caption: target.caption ?? input.caption,
                settings: check.settings,
                status: 'preparing',
                carouselExportId: exported.export.id,
                slideOrdinals: input.ordinals,
              })
              .onConflictDoNothing(),
          ]
        : []
    })
    const [first, ...rest] = fresh
    if (first) {
      const post = db
        .insert(publishPost)
        .values({ id: input.postId, brandId, source: 'carousel', carouselExportId: exported.export.id, caption: input.caption, scheduledAt, createdByUserId: actor.userId })
        .onConflictDoNothing()
      await db.batch([post, first, ...rest])
    }
    // The export may have finished before the jobs existed, and then its last step found none to start.
    await startPreparedJobs(exported.export.id)
  }
  const posts = await Promise.all(
    input.targets.map(async ({ accountId, jobId }, i): Promise<CarouselPost> => {
      const check = checked[i]
      if (!check.ok) return { accountId, ...check }
      const saved = await getPublishJob(actor, { jobId })
      return { accountId, ...saved }
    }),
  )
  return { ok: true, posts, first: exportId !== null && ((await firstReady(brandId))?.id ?? exportId) === exportId }
}

/**
 * Moves the jobs waiting on an export forward once it has finished: each `preparing` job gets its slides as media and
 * is checked again with them, then goes to `queued` and its PUBLISH Workflow starts. A failed export fails them with
 * `render_failed`. Does nothing while the export renders. Safe to run any number of times, at once or again: a `queued`
 * job is started again too, which finds its running instance.
 */
export async function startPreparedJobs(exportId: string) {
  const done = await db.select({ status: carouselExport.status }).from(carouselExport).where(eq(carouselExport.id, exportId)).get()
  if (done?.status === 'failed') {
    await endPreparing(eq(publishJob.carouselExportId, exportId), 'render_failed')
    return
  }
  if (done?.status !== 'ready') return
  const jobs = await db
    .select({
      id: publishJob.id,
      postId: publishJob.postId,
      brandId: publishJob.brandId,
      accountId: publishJob.socialAccountId,
      userId: publishJob.createdByUserId,
      // Who made the post can have left the brand since. The post is the brand's, so the slides are read as an owner.
      ownerId: sql<string>`(select ${brandMember.userId} from ${brandMember} where ${brandMember.brandId} = ${publishJob.brandId} and ${brandMember.role} = 'owner' limit 1)`,
      caption: publishJob.caption,
      settings: publishJob.settings,
      status: publishJob.status,
      ordinals: publishJob.slideOrdinals,
    })
    .from(publishJob)
    .where(and(eq(publishJob.carouselExportId, exportId), inArray(publishJob.status, ['preparing', 'queued'])))
  await Promise.all(
    jobs.map(async (job) => {
      if (job.status === 'preparing') {
        const files = job.ordinals?.length ? await mediaFromExport({ userId: job.ownerId }, { exportId, ordinals: job.ordinals }) : ({ ok: false, error: 'not_found' } as const)
        if (!files.ok) return endPreparing(eq(publishJob.id, job.id), files.error)
        const checked = await checkAccount({ userId: job.userId }, { ...job, files: files.media })
        if (!checked.ok) return endPreparing(eq(publishJob.id, job.id), checked.error)
        const post = job.postId
          ? await db.select({ scheduledAt: publishPost.scheduledAt }).from(publishPost).where(eq(publishPost.id, job.postId)).get()
          : null
        // Post was cancelled while the export rendered.
        if (job.postId && !post) return
        const waitForSchedule = post?.scheduledAt != null && post.scheduledAt.getTime() > Date.now()
        const nextStatus = waitForSchedule ? 'scheduled' : 'queued'
        await db.batch([
          insertJobMedia({ jobId: job.id, userId: job.userId, brandId: job.brandId }, files.media),
          db.update(publishJob).set({ status: nextStatus }).where(and(eq(publishJob.id, job.id), eq(publishJob.status, 'preparing'))),
        ])
        if (waitForSchedule) return
      }
      await startWorkflow(job.id)
    }),
  )
}

/** Fails preparing jobs before anything was posted. */
const endPreparing = (where: SQL, errorCode: PublishError) => endJobs(and(where, eq(publishJob.status, 'preparing')), { status: 'failed', errorCode })
