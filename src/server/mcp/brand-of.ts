// Ownership-aware brand resolution for every brand-scoped MCP tool.
// Runs before metering in executeMcpTool so unowned/missing targets never get charged,
// and mixed-brand multi-item batches are rejected cleanly before mutating anything.
import { and, eq, inArray } from 'drizzle-orm'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import {
  brand,
  brandAsset,
  carousel,
  carouselExport,
  carouselPhoto,
  carouselStyle,
  imageGeneration,
  media,
  postAsset,
  publishPost,
  replyEvent,
  replyRule,
  video,
  videoAsset,
  videoComment,
  videoConversion,
  videoDraft,
} from '#/server/db/schema'
import { invalidInput } from '#/server/input-issues'
import type { VideoFileRef } from '#/lib/videos'
import type { McpActor } from './oauth'

export type ResolvedToolBrand =
  | { kind: 'brand'; brandId: string }
  | { kind: 'unowned' }
  | { kind: 'error'; result: Record<string, unknown> }

export type ToolBrandResolver<I = never> = 'none' | ((actor: McpActor, input: I) => Promise<ResolvedToolBrand>)

const found = (brandId: string | null | undefined): ResolvedToolBrand => (brandId ? { kind: 'brand', brandId } : { kind: 'unowned' })

const D1_ID_CHUNK = 50

function chunkIds(ids: readonly string[]): string[][] {
  const unique = [...new Set(ids)]
  const chunks: string[][] = []
  for (let i = 0; i < unique.length; i += D1_ID_CHUNK) chunks.push(unique.slice(i, i + D1_ID_CHUNK))
  return chunks
}

/** Explicit owned `brandId`, or the actor's oldest owned brand when omitted. */
export async function byOptionalBrand(actor: McpActor, input: { brandId?: string }): Promise<ResolvedToolBrand> {
  const row = await ownedBrand(actor.userId, input.brandId)
  return found(row?.id)
}

/** `carouselId` -> owned `carousel.brand_id`. A conversionId the actor owns resolves to that conversion's brand. */
export async function byCarouselId(actor: McpActor, input: { carouselId: string }): Promise<ResolvedToolBrand> {
  const row = await db
    .select({ brandId: carousel.brandId })
    .from(carousel)
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(carousel.id, input.carouselId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (row?.brandId) return found(row.brandId)
  const ofConversion = await db
    .select({ brandId: carousel.brandId })
    .from(carousel)
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(carousel.conversionId, input.carouselId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (ofConversion?.brandId) return found(ofConversion.brandId)
  const conversion = await db
    .select({ brandId: videoConversion.brandId })
    .from(videoConversion)
    .innerJoin(brand, eq(brand.id, videoConversion.brandId))
    .where(and(eq(videoConversion.id, input.carouselId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(conversion?.brandId)
}

/** `conversionId` -> owned `video_conversion.brand_id`. */
export async function byConversionId(actor: McpActor, input: { conversionId: string }): Promise<ResolvedToolBrand> {
  const row = await db
    .select({ brandId: videoConversion.brandId })
    .from(videoConversion)
    .innerJoin(brand, eq(brand.id, videoConversion.brandId))
    .where(and(eq(videoConversion.id, input.conversionId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(row?.brandId)
}

/** `list_carousels`: owned `conversionId` if provided, otherwise optional `brandId`. Rejects contradictory pair. */
export async function byListCarousels(actor: McpActor, input: { brandId?: string; conversionId?: string }): Promise<ResolvedToolBrand> {
  if (!input.conversionId) return byOptionalBrand(actor, input)
  const conv = await byConversionId(actor, { conversionId: input.conversionId })
  if (conv.kind !== 'brand') return conv
  if (input.brandId && input.brandId !== conv.brandId) return { kind: 'unowned' }
  return conv
}

/** `carouselId` xor optional `brandId`, defaulting to the oldest brand (list_uploads, get_brand_kit, list_posts, upload_media, ...). Both: the tool answers why. */
export async function byBrandTarget(actor: McpActor, input: { carouselId?: string; brandId?: string }): Promise<ResolvedToolBrand> {
  if (input.carouselId !== undefined && input.brandId !== undefined) return { kind: 'unowned' }
  if (input.carouselId !== undefined) return byCarouselId(actor, { carouselId: input.carouselId })
  return byOptionalBrand(actor, input)
}

/** `styleId` -> owned `carousel_style.brand_id`. */
export async function byStyleId(actor: McpActor, input: { styleId: string }): Promise<ResolvedToolBrand> {
  const row = await db
    .select({ brandId: carouselStyle.brandId })
    .from(carouselStyle)
    .innerJoin(brand, eq(brand.id, carouselStyle.brandId))
    .where(and(eq(carouselStyle.id, input.styleId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(row?.brandId)
}

/** `exportId` -> `carousel_export` -> owned `carousel.brand_id`. */
export async function byExportId(actor: McpActor, input: { exportId: string }): Promise<ResolvedToolBrand> {
  const row = await db
    .select({ brandId: carousel.brandId })
    .from(carouselExport)
    .innerJoin(carousel, eq(carousel.id, carouselExport.carouselId))
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(carouselExport.id, input.exportId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(row?.brandId)
}

/** `videoId` -> `post_asset` (video) -> owned `video_conversion.brand_id`. */
export async function byVideoId(actor: McpActor, input: { videoId: string }): Promise<ResolvedToolBrand> {
  const row = await db
    .select({ brandId: videoConversion.brandId })
    .from(postAsset)
    .innerJoin(videoConversion, eq(videoConversion.postId, postAsset.postId))
    .innerJoin(brand, eq(brand.id, videoConversion.brandId))
    .where(and(eq(postAsset.id, input.videoId), eq(postAsset.role, 'video'), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(row?.brandId)
}

/** `uploadId` -> owned `brand_asset.brand_id`. */
export async function byUploadId(actor: McpActor, input: { uploadId: string }): Promise<ResolvedToolBrand> {
  const row = await db
    .select({ brandId: brandAsset.brandId })
    .from(brandAsset)
    .innerJoin(brand, eq(brand.id, brandAsset.brandId))
    .where(and(eq(brandAsset.id, input.uploadId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(row?.brandId)
}

/** `generationId` -> owned `image_generation.brand_id`. */
export async function byImageGenerationId(actor: McpActor, input: { generationId: string }): Promise<ResolvedToolBrand> {
  const row = await db
    .select({ brandId: imageGeneration.brandId })
    .from(imageGeneration)
    .innerJoin(brand, eq(brand.id, imageGeneration.brandId))
    .where(and(eq(imageGeneration.id, input.generationId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(row?.brandId)
}

/** The brands of the owned rows among `ids`, read in D1-safe chunks. */
async function brandsOf(actor: McpActor, table: typeof brandAsset | typeof carouselPhoto | typeof media, ids: readonly string[]) {
  const brandIds: string[] = []
  for (const chunk of chunkIds(ids)) {
    const rows = await db
      .select({ brandId: table.brandId })
      .from(table)
      .innerJoin(brand, eq(brand.id, table.brandId))
      .where(and(inArray(table.id, chunk), eq(brand.ownerUserId, actor.userId)))
    brandIds.push(...rows.map((r) => r.brandId))
  }
  return brandIds
}

/** The one brand of a batch; rejects multi-brand batches cleanly. */
function oneBrand(owned: readonly string[], fieldName: string): ResolvedToolBrand {
  const brandIds = new Set(owned)
  if (brandIds.size === 0) return { kind: 'unowned' }
  if (brandIds.size > 1) {
    return {
      kind: 'error',
      result: {
        ...invalidInput([{ path: fieldName, message: `All ${fieldName} must belong to the same brand.`, received: `ids from ${brandIds.size} brands`, expected: 'ids of one brand' }]),
        message: `All ${fieldName} must belong to the same brand.`,
      },
    }
  }
  return { kind: 'brand', brandId: [...brandIds][0] }
}

/** `get_photo`: `photoId` or `photoIds`. `ph_…` ids resolve through `carousel_photo`; every other id through `brand_asset`. Owned ids must be one brand; missing ids stay for the tool's per-id errors. Both or neither stays uncharged so the tool can answer `invalid_input`. */
export async function byGetPhoto(actor: McpActor, input: { photoId?: string; photoIds?: string[] }): Promise<ResolvedToolBrand> {
  if ((input.photoId === undefined) === (input.photoIds === undefined)) return { kind: 'unowned' }
  const ids = input.photoIds ?? (input.photoId ? [input.photoId] : [])
  return oneBrand(
    [...(await brandsOf(actor, carouselPhoto, ids.filter((id) => id.startsWith('ph_')))), ...(await brandsOf(actor, brandAsset, ids.filter((id) => !id.startsWith('ph_'))))],
    input.photoIds ? 'photoIds' : 'photoId',
  )
}

/** `delete_uploads`: all owned `uploadIds` must belong to one brand; empty owned set stays uncharged. */
export const byUploadIds = async (actor: McpActor, input: { uploadIds: string[] }) => oneBrand(await brandsOf(actor, brandAsset, input.uploadIds), 'uploadIds')

/** `finalize_media_upload`: tokens are `brand_asset.id` (images) or `media.id` (videos); all owned tokens must belong to one brand. */
export const byUploadTokens = async (actor: McpActor, input: { uploadTokens: string[] }) =>
  oneBrand([...(await brandsOf(actor, brandAsset, input.uploadTokens)), ...(await brandsOf(actor, media, input.uploadTokens))], 'uploadTokens')

/** `list_post_targets` / `schedule_post`: exactly one of `carouselId` or `mediaIds`, whose files must be of one brand. */
export async function byPostSource(actor: McpActor, input: { carouselId?: string; mediaIds?: string[] }): Promise<ResolvedToolBrand> {
  if ((input.carouselId === undefined) === (input.mediaIds === undefined)) return { kind: 'unowned' }
  if (input.carouselId !== undefined) return byCarouselId(actor, { carouselId: input.carouselId })
  return oneBrand(await brandsOf(actor, media, input.mediaIds ?? []), 'mediaIds')
}

/** `postId` -> owned `publish_post.brand_id`. */
export async function byPublishPostId(actor: McpActor, input: { postId: string }): Promise<ResolvedToolBrand> {
  const row = await db
    .select({ brandId: publishPost.brandId })
    .from(publishPost)
    .innerJoin(brand, eq(brand.id, publishPost.brandId))
    .where(and(eq(publishPost.id, input.postId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(row?.brandId)
}

export async function byReplyEventId(actor: McpActor, input: { eventId: string }): Promise<ResolvedToolBrand> {
  const row = await db
    .select({ brandId: replyEvent.brandId })
    .from(replyEvent)
    .innerJoin(brand, eq(brand.id, replyEvent.brandId))
    .where(and(eq(replyEvent.id, input.eventId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(row?.brandId)
}

/** `ruleId` -> owned `reply_rule.brand_id`. */
export async function byReplyRuleId(actor: McpActor, input: { ruleId: string }): Promise<ResolvedToolBrand> {
  const row = await db
    .select({ brandId: replyRule.brandId })
    .from(replyRule)
    .innerJoin(brand, eq(brand.id, replyRule.brandId))
    .where(and(eq(replyRule.id, input.ruleId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(row?.brandId)
}

/** `videoId` of a video project -> owned `video.brand_id`. (`byVideoId` takes the source video of a conversion.) */
export async function byVideoProjectId(actor: McpActor, input: { videoId: string }): Promise<ResolvedToolBrand> {
  const row = await db
    .select({ brandId: video.brandId })
    .from(video)
    .innerJoin(brand, eq(brand.id, video.brandId))
    .where(and(eq(video.id, input.videoId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(row?.brandId)
}

/** An asset or a draft -> its video -> owned `video.brand_id`. */
export async function byVideoFile(actor: McpActor, { type, fileId }: VideoFileRef): Promise<ResolvedToolBrand> {
  const file = (type === 'asset' ? videoAsset : videoDraft) as typeof videoAsset
  const row = await db
    .select({ brandId: video.brandId })
    .from(file)
    .innerJoin(video, eq(video.id, file.videoId))
    .innerJoin(brand, eq(brand.id, video.brandId))
    .where(and(eq(file.id, fileId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return found(row?.brandId)
}

/** What an upload is for: a file on a comment is a `brand_asset`, and the others are a video's own. */
export const byVideoUpload = (actor: McpActor, { type, fileId }: { type: VideoFileRef['type'] | 'attachment'; fileId: string }) =>
  type === 'attachment' ? byUploadId(actor, { uploadId: fileId }) : byVideoFile(actor, { type, fileId })

/** A review comment -> its draft -> its video -> owned `video.brand_id`. */
export async function byVideoComment(actor: McpActor, { commentId }: { commentId: string }): Promise<ResolvedToolBrand> {
  const row = await db.select({ draftId: videoComment.draftId }).from(videoComment).where(eq(videoComment.id, commentId)).get()
  return row ? byVideoFile(actor, { type: 'draft', fileId: row.draftId }) : { kind: 'unowned' }
}
