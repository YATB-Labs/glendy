// Video-to-carousel conversions (docs/design/video-to-carousel.md): the operations behind every client, and the
// row writes the CONVERT Workflow makes. functions.ts and the asset route are thin adapters.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, lt, ne, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { blockReason, type BlockReason, type ConversionError, type ConversionStatus } from '#/lib/carousel'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import type { Aspect, Slide } from '#/lib/carousel-doc'
import { brand, carousel, post, postAsset, socialAccount, socialConnection, storyboardSheet, videoConversion, videoTranscript, type TranscriptSegment } from '#/server/db/schema'
import type { Platform, SocialAccountId } from '#/server/social/types'
import { conversionPhotosPrefix, deleteAll } from './photos'

type Actor = { userId: string }

// The posts a brand sees: its accounts until it disconnects them, as on /analytics.
const VISIBLE = ['active', 'needs_reauth', 'revoked'] as const

const visibleTo = (brandId: string) =>
  db
    .select({ accountId: socialConnection.socialAccountId })
    .from(socialConnection)
    .where(and(eq(socialConnection.brandId, brandId), inArray(socialConnection.status, VISIBLE)))

const POST_FIELDS = {
  id: post.id,
  platform: socialAccount.platform,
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
  accountId: string
  handle: string | null
  displayName: string | null
  caption: string | null
  title: string | null
  mediaType: (typeof post.$inferSelect)['mediaType']
  surface: (typeof post.$inferSelect)['surface']
  durationMs: number | null
  permalink: string
  postedAt: Date
  hasCover: boolean
}

export type PostSummary = Omit<PostRow, 'handle' | 'displayName' | 'title'> & { accountName: string | null }

const toPost = ({ handle, displayName, title, caption, ...row }: PostRow): PostSummary => ({
  ...row,
  caption: caption ?? title,
  accountName: handle ?? displayName,
})

// Cursors are `${postedAt or createdAt ms}:${id}`: newest first, ties broken by id.
export const cursor = z.string().regex(/^\d+:.+$/)
export const decode = (c: string) => {
  const at = c.indexOf(':')
  return { at: new Date(Number(c.slice(0, at))), id: c.slice(at + 1) }
}
export const cursorOf = (at: Date, id: string) => `${at.getTime()}:${id}`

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
      blocked: blockReason(row.mediaType, row.durationMs),
      conversionId,
    })),
    next: rows.length > limit && last ? cursorOf(last.postedAt, last.id) : null,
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

const conversionViews = () =>
  db
    .select({
      id: videoConversion.id,
      brandId: videoConversion.brandId,
      status: videoConversion.status,
      attempt: videoConversion.attempt,
      errorCode: videoConversion.errorCode,
      createdAt: videoConversion.createdAt,
      updatedAt: videoConversion.updatedAt,
      finishedAt: videoConversion.finishedAt,
      post: POST_FIELDS,
    })
    .from(videoConversion)
    .innerJoin(brand, eq(brand.id, videoConversion.brandId))
    .innerJoin(post, eq(post.id, videoConversion.postId))
    .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .$dynamic()

const toView = (row: Awaited<ReturnType<typeof conversionViews>>[number]): ConversionView => ({
  ...row,
  post: toPost(row.post),
})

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
  const rows = await conversionViews()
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
  // One query for the whole page, not one per row.
  const carousels = page.length
    ? await db
        .select({
          id: videoConversion.id,
          // Spelled out: in a one-table select drizzle writes the column without its table, and c.id would shadow it.
          count: sql<number>`(select count(*) from ${carousel} c where c.conversion_id = video_conversion.id)`,
          cover: sql<string | null>`(select json_object('aspect', json_extract(c.doc, '$.aspect'), 'slide', json(json_extract(c.doc, '$.slides[0]')))
            from ${carousel} c where c.conversion_id = video_conversion.id and c.doc is not null order by c.created_at desc limit 1)`,
        })
        .from(videoConversion)
        .where(inArray(videoConversion.id, page.map((r) => r.id)))
    : []
  const extras = new Map(carousels.map((c) => [c.id, c]))
  return {
    ok: true,
    brandId: owned.id,
    conversions: page.map((row) => ({
      ...toView(row),
      carouselCount: extras.get(row.id)?.count ?? 0,
      cover: extras.get(row.id)?.cover ? JSON.parse(extras.get(row.id)!.cover!) : null,
    })),
    next: rows.length > limit && last ? cursorOf(last.createdAt, last.id) : null,
  }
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

export const convertPostInput = z.object({ brandId: z.string().min(1).optional(), postId: z.string().min(1) })

type ConvertPostResult =
  | { ok: true; conversion: ConversionView; created: boolean }
  | { ok: false; error: 'not_found' | BlockReason }

/**
 * Starts converting a post, or returns the brand's conversion of it: in progress, ready, or retried when it
 * failed. Idempotent: a doubled submit inserts one row and starts one Workflow instance.
 */
export async function convertPost(actor: Actor, input: z.infer<typeof convertPostInput>): Promise<ConvertPostResult> {
  const owned = await ownedBrand(actor.userId, input.brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const target = await db
    .select({ id: post.id, mediaType: post.mediaType, durationMs: post.durationMs })
    .from(post)
    .where(and(eq(post.id, input.postId), inArray(post.socialAccountId, visibleTo(owned.id))))
    .get()
  if (!target) return { ok: false, error: 'not_found' }
  const blocked = blockReason(target.mediaType, target.durationMs)
  if (blocked) return { ok: false, error: blocked }

  const id = crypto.randomUUID()
  await db
    .insert(videoConversion)
    .values({ id, brandId: owned.id, postId: target.id, createdByUserId: actor.userId, status: 'queued' })
    .onConflictDoNothing()
  // A failed conversion goes back to queued under a new attempt. Only one of two concurrent retries matches.
  await db
    .update(videoConversion)
    .set({ status: 'queued', attempt: sql`${videoConversion.attempt} + 1`, errorCode: null, errorDetail: null, finishedAt: null })
    .where(and(eq(videoConversion.brandId, owned.id), eq(videoConversion.postId, target.id), eq(videoConversion.status, 'failed')))
  const row = await conversionViews()
    .where(and(eq(videoConversion.brandId, owned.id), eq(videoConversion.postId, target.id)))
    .get()
  if (!row) return { ok: false, error: 'not_found' }
  // Also starts an instance a crashed earlier call saved but never started; a running one is found, not doubled.
  if (row.status !== 'ready') await startWorkflow(row.id, row.attempt)
  return { ok: true, conversion: toView(row), created: row.id === id }
}

const instanceId = (conversionId: string, attempt: number) => `${conversionId}-${attempt}`

async function startWorkflow(conversionId: string, attempt: number) {
  await env.CONVERT.create({ id: instanceId(conversionId, attempt), params: { conversionId, attempt } }).catch((error: unknown) => {
    // Miniflare says "already exists"; the error code is instance.already_exists.
    if (!/already.exists/i.test(String(error))) throw error
  })
}

export const deleteConversionInput = z.object({ conversionId: z.string().min(1) })

/**
 * Deletes a conversion, and the post's downloaded files when no other conversion uses them. Idempotent:
 * a conversion that is already gone, or was never the actor's, returns ok without a trace of whether it existed.
 */
export async function deleteConversion(actor: Actor, input: z.infer<typeof deleteConversionInput>): Promise<{ ok: true }> {
  const row = await db
    .select({ id: videoConversion.id, brandId: videoConversion.brandId, postId: videoConversion.postId, attempt: videoConversion.attempt })
    .from(videoConversion)
    .innerJoin(brand, eq(brand.id, videoConversion.brandId))
    .innerJoin(post, eq(post.id, videoConversion.postId))
    .where(and(eq(videoConversion.id, input.conversionId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!row) return { ok: true }
  await env.CONVERT.get(instanceId(row.id, row.attempt))
    .then((instance) => instance.terminate())
    .catch(() => {}) // Finished, or never started.
  // Its carousels go with the row, and a CAROUSEL run still going finds no row and writes nothing. Photos are files.
  await deleteAll(conversionPhotosPrefix(row.brandId, row.id))
  await db.delete(videoConversion).where(eq(videoConversion.id, row.id))

  const others = await db.select({ id: videoConversion.id }).from(videoConversion).where(eq(videoConversion.postId, row.postId)).get()
  if (others) return { ok: true }
  const assets = await db.select({ key: postAsset.r2Key }).from(postAsset).where(eq(postAsset.postId, row.postId))
  const sheets = await db
    .select({ key: storyboardSheet.r2Key })
    .from(storyboardSheet)
    .innerJoin(postAsset, eq(postAsset.id, storyboardSheet.assetId))
    .where(eq(postAsset.postId, row.postId))
  const keys = [...assets, ...sheets].map((a) => a.key)
  if (keys.length) await env.MEDIA.delete(keys)
  await db.delete(postAsset).where(eq(postAsset.postId, row.postId))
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

export type ConversionForRun = {
  id: string
  attempt: number
  postId: string
  accountId: SocialAccountId
  platform: Platform
  /** TikTok union_id, Instagram account id, Facebook Page id. */
  platformAccountId: string
  platformPostId: string
  permalink: string
  mediaType: (typeof post.$inferSelect)['mediaType']
  durationMs: number | null
}

/** The conversion as the Workflow needs it, or null when this attempt is stale or already finished. */
export async function conversionForRun(conversionId: string, attempt: number): Promise<ConversionForRun | null> {
  const row = await db
    .select({
      id: videoConversion.id,
      attempt: videoConversion.attempt,
      status: videoConversion.status,
      postId: post.id,
      accountId: socialAccount.id,
      platform: socialAccount.platform,
      platformAccountId: socialAccount.platformAccountId,
      platformPostId: post.platformPostId,
      permalink: post.permalink,
      mediaType: post.mediaType,
      durationMs: post.durationMs,
    })
    .from(videoConversion)
    .innerJoin(post, eq(post.id, videoConversion.postId))
    .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .where(and(eq(videoConversion.id, conversionId), eq(videoConversion.attempt, attempt)))
    .get()
  if (!row || row.status === 'ready' || row.status === 'failed') return null
  const { status: _, ...run } = row
  return { ...run, accountId: run.accountId as SocialAccountId }
}

/** Moves this attempt forward. Never touches a finished conversion or a newer attempt. */
export async function updateConversion(
  conversionId: string,
  attempt: number,
  patch:
    | { status: 'downloading' | 'transcribing' | 'storyboarding' }
    | { scrapeRunId: string; scrapeCostUsd?: number | null }
    | { status: 'ready' }
    | { status: 'failed'; errorCode: ConversionError; errorDetail: string | null },
) {
  const finished = 'status' in patch && (patch.status === 'ready' || patch.status === 'failed')
  await db
    .update(videoConversion)
    .set({ ...patch, ...(finished ? { finishedAt: new Date() } : {}) })
    .where(
      and(
        eq(videoConversion.id, conversionId),
        eq(videoConversion.attempt, attempt),
        ne(videoConversion.status, 'ready'),
        ne(videoConversion.status, 'failed'),
      ),
    )
}
