// Video-to-carousel conversions (docs/design/video-to-carousel.md): the operations behind every client, and the
// row writes the CONVERT Workflow makes. functions.ts and the asset route are thin adapters.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, isNotNull, lt, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { Day } from '#/lib/calendar'
import { blockReason, carouselRequest, MAX_REQUEST_CHARS, type BlockReason, type ConversionError, type ConversionStatus, type PostProcessStatus } from '#/lib/carousel'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import type { Aspect, Slide } from '#/lib/carousel-doc'
import { brand, carousel, post, postAsset, socialAccount, socialConnection, storyboardSheet, videoConversion, videoTranscript, type TranscriptSegment } from '#/server/db/schema'
import type { Platform } from '#/server/social/types'
import { instanceId, startOnce, stopIfRunning } from '#/server/workflows'
import { blankCarouselWrites, type Actor as BoardActor, coverJson, CoverSlide, firstCarousel, newCarouselWrites, stopRuns } from './carousels'
import { cursor, cursorOf, decode } from './cursor'
import { carouselPrefix, deleteAll, photosPrefix } from './keys'

type Actor = { userId: string }

// The posts a brand sees: its accounts until it disconnects them, as on /posts.
const VISIBLE = ['active', 'needs_reauth', 'revoked'] as const

const visibleTo = (brandId: string) =>
  db
    .select({ accountId: socialConnection.socialAccountId })
    .from(socialConnection)
    .where(and(eq(socialConnection.brandId, brandId), inArray(socialConnection.status, VISIBLE)))

const POST_FIELDS = {
  id: post.id,
  platform: post.platform,
  accountId: socialAccount.id,
  handle: socialAccount.handle,
  displayName: socialAccount.displayName,
  caption: post.caption,
  title: post.title,
  mediaType: post.mediaType,
  surface: post.surface,
  durationMs: post.durationMs,
  permalink: post.permalink,
  postedAt: post.postedAt,
  hasCover: sql<boolean>`${post.coverKey} IS NOT NULL`.mapWith(Boolean),
}

type PostRow = {
  id: string
  platform: Platform
  accountId: string | null
  handle: string | null
  displayName: string | null
  caption: string | null
  title: string | null
  mediaType: (typeof post.$inferSelect)['mediaType']
  surface: (typeof post.$inferSelect)['surface']
  durationMs: number | null
  permalink: string
  postedAt: Date | null
  hasCover: boolean
}

export type PostSummary = Omit<PostRow, 'handle' | 'displayName' | 'title'> & { accountName: string | null }

const toPost = ({ handle, displayName, title, caption, ...row }: PostRow): PostSummary => ({
  ...row,
  // YouTube's caption is the video's description; its title is what people know it by.
  caption: row.platform === 'youtube' ? title : (caption ?? title),
  accountName: handle ?? displayName,
})

export const listConvertiblePostsInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
  accountId: z.string().min(1).optional(),
  before: cursor.optional(),
  limit: z.number().int().min(1).max(48).default(24),
})

export type ConvertiblePost = PostSummary & { blocked: BlockReason | null; conversionId: string | null }

/** The brand's posts newest first, each with whether it can be converted and the conversion it already has. */
export async function listConvertiblePosts(
  actor: Actor,
  input: z.input<typeof listConvertiblePostsInput>,
): Promise<{ ok: true; brandId: string; posts: ConvertiblePost[]; next: string | null } | { ok: false; error: 'not_found' }> {
  const { brandId, accountId, before: after, limit } = listConvertiblePostsInput.parse(input)
  const before = after ? decode(after) : undefined
  const owned = await ownedBrand(actor.userId, brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const rows = await db
    .select({ ...POST_FIELDS, conversionId: videoConversion.id })
    .from(post)
    .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .leftJoin(videoConversion, and(eq(videoConversion.postId, post.id), eq(videoConversion.brandId, owned.id)))
    .where(
      and(
        inArray(post.socialAccountId, visibleTo(owned.id)),
        accountId ? eq(post.socialAccountId, accountId) : undefined,
        // A synced post always has one; the cursor needs it.
        isNotNull(post.postedAt),
        before ? or(lt(post.postedAt, before.at), and(eq(post.postedAt, before.at), lt(post.id, before.id))) : undefined,
      ),
    )
    .orderBy(desc(post.postedAt), desc(post.id))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return {
    ok: true,
    brandId: owned.id,
    posts: page.map(({ conversionId, ...row }) => ({
      ...toPost(row),
      blocked: blockReason(row.platform, row.mediaType, row.durationMs),
      conversionId,
    })),
    next: rows.length > limit && last?.postedAt ? cursorOf(last.postedAt, last.id) : null,
  }
}

export type ConversionView = {
  id: string
  brandId: string
  status: ConversionStatus
  attempt: number
  errorCode: ConversionError | null
  post: PostSummary
  createdAt: Date
  updatedAt: Date
  finishedAt: Date | null
}

const VIEW = {
  id: videoConversion.id,
  brandId: videoConversion.brandId,
  status: videoConversion.status,
  attempt: videoConversion.attempt,
  errorCode: videoConversion.errorCode,
  createdAt: videoConversion.createdAt,
  updatedAt: videoConversion.updatedAt,
  finishedAt: videoConversion.finishedAt,
  postStatus: post.processStatus,
  post: POST_FIELDS,
}

const conversionViews = <Extra extends object = object>(extra?: Extra) =>
  db
    .select({ ...VIEW, ...(extra as Extra) })
    .from(videoConversion)
    .innerJoin(brand, eq(brand.id, videoConversion.brandId))
    .innerJoin(post, eq(post.id, videoConversion.postId))
    .leftJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .$dynamic()

/** While a conversion waits, clients see its post's stage: the same statuses whoever started the processing. */
const STAGE: Record<PostProcessStatus, ConversionStatus> = {
  queued: 'queued',
  scraping: 'downloading',
  downloading: 'downloading',
  transcribing: 'transcribing',
  storyboarding: 'storyboarding',
  ready: 'storyboarding',
  failed: 'queued',
}

const toView = <Row extends { status: StoredStatus; postStatus: PostProcessStatus | null; post: PostRow }>({ postStatus, ...row }: Row) => ({
  ...row,
  status: row.status === 'queued' && postStatus ? STAGE[postStatus] : row.status,
  post: toPost(row.post),
})

type StoredStatus = (typeof videoConversion.$inferSelect)['status']

export const listConversionsInput = z.object({
  brandId: z.string().min(1).optional(),
  before: cursor.optional(),
  limit: z.number().int().min(1).max(100).default(30),
})

/** A conversion in the list, with how many carousels it has and the first slide of its newest one, its cover. */
export type ConversionListItem = ConversionView & { carouselCount: number; cover: { aspect: Aspect; slide: Slide } | null }

/** The brand's conversions, newest first. */
export async function listConversions(
  actor: Actor,
  input: z.input<typeof listConversionsInput>,
): Promise<{ ok: true; brandId: string; conversions: ConversionListItem[]; next: string | null } | { ok: false; error: 'not_found' }> {
  const { brandId, before: after, limit } = listConversionsInput.parse(input)
  const before = after ? decode(after) : undefined
  const owned = await ownedBrand(actor.userId, brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const rows = await conversionViews({
    // Spelled out: drizzle writes no table alias in a subquery, and c.id would shadow video_conversion.id.
    carouselCount: sql<number>`(select count(*) from ${carousel} c where c.conversion_id = video_conversion.id)`,
    cover: sql<string | null>`(select ${coverJson(sql.raw('c.doc'))} from ${carousel} c where c.conversion_id = video_conversion.id and c.doc is not null order by c.created_at desc limit 1)`,
  })
    .where(
      and(
        eq(videoConversion.brandId, owned.id),
        before
          ? or(lt(videoConversion.createdAt, before.at), and(eq(videoConversion.createdAt, before.at), lt(videoConversion.id, before.id)))
          : undefined,
      ),
    )
    .orderBy(desc(videoConversion.createdAt), desc(videoConversion.id))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return {
    ok: true,
    brandId: owned.id,
    conversions: page.map(({ cover, ...row }) => ({ ...toView(row), cover: cover ? CoverSlide.parse(JSON.parse(cover)) : null })),
    next: rows.length > limit && last ? cursorOf(last.createdAt, last.id) : null,
  }
}

/** The prep status of one of the actor's conversions, or null when it is missing or someone else's. */
export async function conversionStatus(actor: Actor, conversionId: string): Promise<Pick<ConversionView, 'status' | 'errorCode'> | null> {
  const row = await conversionViews()
    .where(and(eq(videoConversion.id, conversionId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return row ? { status: toView(row).status, errorCode: row.errorCode } : null
}

export type AssetView = { id: string; role: 'video' | 'image' | 'audio' | 'cover'; ordinal: number; contentType: string; sizeBytes: number; durationMs: number | null }

export type TranscriptView = { language: string | null; hasSpeech: boolean; text: string; srt: string; segments: TranscriptSegment[] }

/** A storyboard image. Frame i is at startMs + i × intervalMs, in cell (i mod columns, i div columns). */
export type SheetView = {
  sheet: number
  startMs: number
  intervalMs: number
  columns: number
  rows: number
  frameCount: number
  tileWidth: number
  tileHeight: number
}

export const getConversionInput = z.object({ conversionId: z.string().min(1) })

/** One conversion, for polling its status, with what is prepared so far: files, transcript and storyboard sheets. */
export async function getConversion(
  actor: Actor,
  input: z.infer<typeof getConversionInput>,
): Promise<
  | { ok: true; conversion: ConversionView; assets: AssetView[]; transcript: TranscriptView | null; sheets: SheetView[] }
  | { ok: false; error: 'not_found' }
> {
  const row = await conversionViews()
    .where(and(eq(videoConversion.id, input.conversionId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!row) return { ok: false, error: 'not_found' }
  const assets = await db
    .select({
      id: postAsset.id,
      role: postAsset.role,
      ordinal: postAsset.ordinal,
      contentType: postAsset.contentType,
      sizeBytes: postAsset.sizeBytes,
      durationMs: postAsset.durationMs,
    })
    .from(postAsset)
    .where(eq(postAsset.postId, row.post.id))
    .orderBy(postAsset.ordinal, postAsset.role)
  const video = assets.find((a) => a.role === 'video' && a.ordinal === 0)
  const [transcript, sheets] = video
    ? await Promise.all([
        db
          .select({ language: videoTranscript.language, hasSpeech: videoTranscript.hasSpeech, text: videoTranscript.text, srt: videoTranscript.srt, segments: videoTranscript.segments })
          .from(videoTranscript)
          .where(eq(videoTranscript.assetId, video.id))
          .get(),
        db
          .select({
            sheet: storyboardSheet.sheet,
            startMs: storyboardSheet.startMs,
            intervalMs: storyboardSheet.intervalMs,
            columns: storyboardSheet.columns,
            rows: storyboardSheet.rows,
            frameCount: storyboardSheet.frameCount,
            tileWidth: storyboardSheet.tileWidth,
            tileHeight: storyboardSheet.tileHeight,
          })
          .from(storyboardSheet)
          .where(eq(storyboardSheet.assetId, video.id))
          .orderBy(storyboardSheet.sheet),
      ])
    : [undefined, []]
  return { ok: true, conversion: toView(row), assets, transcript: transcript ?? null, sheets }
}

export const convertPostInput = z.object({
  brandId: z.string().min(1).optional(),
  postId: z.string().min(1),
  /**
   * What the creator asks Glendy for in the first draft, such as "Turn this video into an Instagram carousel in my
   * style, Cozy.". Absent is the default request, or on a retry the message the conversion has.
   */
  message: z.string().trim().min(1).max(MAX_REQUEST_CHARS).optional(),
  /** The calendar day the new carousel is planned for. */
  plannedDay: Day.optional(),
})

type ConvertPostResult =
  /** `carouselId` is the conversion's first carousel, whose editor shows the video's prep and then its draft. */
  | { ok: true; conversion: ConversionView; created: boolean; carouselId: string | null }
  | { ok: false; error: 'not_found' | BlockReason }

/**
 * The brand's conversion of a post: a new one, the one it has, or a failed one queued again. Starts no Workflow. Refuses a
 * `boardId` that names another conversion's carousel before it writes anything.
 */
async function openConversion(actor: Actor, input: z.infer<typeof convertPostInput>, boardId?: string) {
  const owned = await ownedBrand(actor.userId, input.brandId)
  if (!owned) return { ok: false, error: 'not_found' } as const
  const target = await db
    .select({ id: post.id, platform: post.platform, mediaType: post.mediaType, durationMs: post.durationMs, title: post.title, caption: post.caption })
    .from(post)
    .where(and(eq(post.id, input.postId), inArray(post.socialAccountId, visibleTo(owned.id))))
    .get()
  if (!target) return { ok: false, error: 'not_found' } as const
  const blocked = blockReason(target.platform, target.mediaType, target.durationMs)
  if (blocked) return { ok: false, error: blocked } as const
  const taken = boardId && (await db.select({ brandId: carousel.brandId, postId: videoConversion.postId }).from(carousel).innerJoin(videoConversion, eq(videoConversion.id, carousel.conversionId)).where(eq(carousel.id, boardId)).get())
  if (taken && (taken.brandId !== owned.id || taken.postId !== target.id)) return { ok: false, error: 'not_found' } as const

  const id = crypto.randomUUID()
  await db
    .insert(videoConversion)
    .values({ id, brandId: owned.id, postId: target.id, createdByUserId: actor.userId, status: 'queued', message: input.message })
    .onConflictDoNothing()
  // A failed conversion goes back to queued under a new attempt. Only one of two concurrent retries matches.
  await db
    .update(videoConversion)
    .set({ status: 'queued', attempt: sql`${videoConversion.attempt} + 1`, errorCode: null, errorDetail: null, finishedAt: null, ...(input.message !== undefined && { message: input.message }) })
    .where(and(eq(videoConversion.brandId, owned.id), eq(videoConversion.postId, target.id), eq(videoConversion.status, 'failed')))
  const row = await conversionViews()
    .where(and(eq(videoConversion.brandId, owned.id), eq(videoConversion.postId, target.id)))
    .get()
  if (!row) return { ok: false, error: 'not_found' } as const
  return { ok: true, row, created: row.id === id, target } as const
}

/**
 * Starts converting a post, or returns the brand's conversion of it: in progress, ready, or retried when it
 * failed. The call that creates the conversion also saves its first carousel, which the CONVERT Workflow starts
 * writing once the video is ready. Idempotent: a doubled submit inserts one of each and starts one Workflow instance.
 */
export async function convertPost(actor: Actor, input: z.infer<typeof convertPostInput>): Promise<ConvertPostResult> {
  const opened = await openConversion(actor, input)
  if (!opened.ok) return opened
  const { row, created } = opened
  if (created) {
    // Only the creating call, so a doubled submit makes one carousel. If it crashes first, startFirstCarousel makes one.
    await db.batch(newCarouselWrites({ id: crypto.randomUUID(), conversionId: row.id, brandId: row.brandId, userId: actor.userId, plannedDay: input.plannedDay }, input.message ?? carouselRequest(null)))
  }
  await startWorkflow(row)
  const first = await firstCarousel(row.id)
  return { ok: true, conversion: toView(row), created, carouselId: first?.id ?? null }
}

export const convertPostToBoardInput = convertPostInput.pick({ brandId: true, postId: true, plannedDay: true }).extend({
  /** The new board's id. The same one again returns the same board. Absent, the video's newest board, or its first. */
  requestId: z.uuid().optional(),
})

/**
 * Starts converting a post for the creator's own agent, which designs the carousel: a blank board instead of Glendy's
 * draft, so no Glendy model writes anything. Idempotent: a repeated call returns the same board.
 */
export async function convertPostToBoard(
  actor: BoardActor,
  input: z.infer<typeof convertPostToBoardInput>,
): Promise<{ ok: true; conversion: ConversionView; carouselId: string } | Extract<ConvertPostResult, { ok: false }>> {
  const opened = await openConversion(actor, input, input.requestId)
  if (!opened.ok) return opened
  const { row, target } = opened
  // The conversion's own id names its first board, so two calls at once save one.
  const carouselId = input.requestId ?? (await newestDraft(row.id))?.id ?? row.id
  const title = target.title?.trim() || target.caption?.trim().split('\n')[0]?.slice(0, 80) || 'Untitled carousel'
  // Saved before the Workflow starts, which would have Glendy draft a conversion that has no carousel.
  await db.batch(blankCarouselWrites({ id: carouselId, conversionId: row.id, brandId: row.brandId, userId: actor.userId, via: actor.via ?? 'web', runId: actor.runId, title, aspect: '4:5', plannedDay: input.plannedDay }))
  await startWorkflow(row)
  return { ok: true, conversion: toView(row), carouselId }
}

const newestDraft = (conversionId: string) =>
  db
    .select({ id: carousel.id })
    .from(carousel)
    .where(and(eq(carousel.conversionId, conversionId), eq(carousel.status, 'draft')))
    .orderBy(desc(carousel.createdAt), desc(carousel.id))
    .get()

/** Also starts an instance a crashed earlier call saved but never started; a running one is found, not doubled. */
async function startWorkflow({ id, attempt, status }: { id: string; attempt: number; status: StoredStatus }) {
  if (status !== 'ready') await startOnce(env.CONVERT, instanceId(id, attempt), { conversionId: id, attempt })
}

export const deleteConversionInput = z.object({ conversionId: z.string().min(1) })

/**
 * Deletes a conversion with its carousels and photos. The post's files stay: the post, the hub, owns them. Idempotent:
 * a conversion that is already gone, or was never the actor's, returns ok without a trace of whether it existed.
 */
export async function deleteConversion(actor: Actor, input: z.infer<typeof deleteConversionInput>): Promise<{ ok: true }> {
  const row = await db
    .select({ id: videoConversion.id, brandId: videoConversion.brandId, attempt: videoConversion.attempt })
    .from(videoConversion)
    .innerJoin(brand, eq(brand.id, videoConversion.brandId))
    .where(and(eq(videoConversion.id, input.conversionId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!row) return { ok: true }
  await stopIfRunning(env.CONVERT, instanceId(row.id, row.attempt))
  // Its carousels go with the row; their runs stop first, and their files and the photos go before the rows.
  const carousels = (await db.select({ id: carousel.id }).from(carousel).where(eq(carousel.conversionId, row.id))).map((c) => c.id)
  await stopRuns(carousels)
  for (const id of carousels) await deleteAll(carouselPrefix(row.brandId, id))
  await deleteAll(photosPrefix(row.brandId, row.id))
  await db.delete(videoConversion).where(eq(videoConversion.id, row.id))
  return { ok: true }
}

export const getStoryboardInput = z.object({ conversionId: z.string().min(1), sheet: z.coerce.number().int().min(0) })

/** Where a storyboard sheet of the actor's conversion lives in R2, for the route that streams it. */
export async function conversionStoryboardKey(actor: Actor, input: z.input<typeof getStoryboardInput>) {
  const parsed = getStoryboardInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'not_found' } as const
  const row = await db
    .select({ key: storyboardSheet.r2Key })
    .from(storyboardSheet)
    .innerJoin(postAsset, eq(postAsset.id, storyboardSheet.assetId))
    .innerJoin(videoConversion, eq(videoConversion.postId, postAsset.postId))
    .innerJoin(brand, eq(brand.id, videoConversion.brandId))
    .where(and(eq(storyboardSheet.sheet, parsed.data.sheet), eq(videoConversion.id, parsed.data.conversionId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return row ? ({ ok: true, key: row.key, contentType: 'image/jpeg' } as const) : ({ ok: false, error: 'not_found' } as const)
}

export const getConversionAssetInput = z.object({ conversionId: z.string().min(1), assetId: z.string().min(1) })

/** Where an asset of the actor's conversion lives in R2, for the route that streams it. */
export async function conversionAssetKey(actor: Actor, input: z.infer<typeof getConversionAssetInput>) {
  const row = await db
    .select({ key: postAsset.r2Key, contentType: postAsset.contentType })
    .from(postAsset)
    .innerJoin(videoConversion, eq(videoConversion.postId, postAsset.postId))
    .innerJoin(brand, eq(brand.id, videoConversion.brandId))
    .where(and(eq(postAsset.id, input.assetId), eq(videoConversion.id, input.conversionId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return row ? ({ ok: true, ...row } as const) : ({ ok: false, error: 'not_found' } as const)
}

// Row writes for the Workflow.

export type ConversionForRun = { id: string; attempt: number; postId: string }

/** The conversion as the Workflow needs it, or null when this attempt is stale or already finished. */
export async function conversionForRun(conversionId: string, attempt: number): Promise<ConversionForRun | null> {
  const row = await db
    .select({ id: videoConversion.id, attempt: videoConversion.attempt, postId: videoConversion.postId })
    .from(videoConversion)
    .where(and(eq(videoConversion.id, conversionId), eq(videoConversion.attempt, attempt), eq(videoConversion.status, 'queued')))
    .get()
  return row ?? null
}

/** Ends this attempt. Never touches a finished conversion or a newer attempt. */
export async function updateConversion(
  conversionId: string,
  attempt: number,
  patch: { status: 'ready' } | { status: 'failed'; errorCode: ConversionError; errorDetail: string | null },
) {
  await db
    .update(videoConversion)
    .set({ ...patch, finishedAt: new Date() })
    .where(and(eq(videoConversion.id, conversionId), eq(videoConversion.attempt, attempt), eq(videoConversion.status, 'queued')))
}
