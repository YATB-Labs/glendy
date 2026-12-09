// TikTok Direct Post: creator_info, then FILE_UPLOAD from R2, then status polling.
// Docs and the review requirements: docs/app-review/tiktok.md.
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { PublishError } from '#/lib/publish'
import { minutes, tiktokProblem, tiktokSettings, type TiktokCreator } from '#/lib/tiktok-publish'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { socialConnection } from '#/server/db/schema'
import type { Actor } from '#/server/social/connect'
import { grantedScopes } from '#/server/social/features'
import {
  TIKTOK_PUBLISH_SCOPE,
  tiktokCreatorInfo,
  tiktokPublishEnabled,
  tiktokInitVideo,
  tiktokPublishStatus,
  tiktokUpload,
} from '#/server/social/tiktok'
import { PlatformError, type SocialAccountId } from '#/server/social/types'
import { readMedia } from './media'
import { errorFor, PublishFailure, publishToken, type Publisher } from './platforms'

/** TikTok's error codes that mean something specific to a creator. Others map by PlatformError kind. */
const TIKTOK_ERRORS: Record<string, PublishError> = {
  spam_risk_too_many_posts: 'cannot_post_now',
  spam_risk_user_banned_from_posting: 'cannot_post_now',
  reached_active_user_cap: 'cannot_post_now',
  unaudited_client_can_only_post_to_private_accounts: 'account_must_be_private',
  privacy_level_option_mismatch: 'privacy_not_allowed',
}

function tiktokError(error: unknown): PublishError {
  const code = error instanceof PlatformError ? String(error.detail.code ?? '') : ''
  return TIKTOK_ERRORS[code] ?? errorFor(error)
}

/** Rethrows a TikTok error as a PublishFailure that keeps TikTok's code. Transient errors pass through. */
function refuse(error: unknown): never {
  if (error instanceof PlatformError && error.kind === 'transient') throw error
  const code = error instanceof PlatformError && error.detail.code !== undefined ? String(error.detail.code) : null
  throw new PublishFailure(tiktokError(error), { platformError: code })
}

export const getTiktokCreatorInput = z.object({ brandId: z.string().min(1), accountId: z.string().min(1) })

export type TiktokCreatorResult = { ok: true; creator: TiktokCreator } | { ok: false; error: PublishError }

/** What the publish page shows before a TikTok post: the creator and what they may choose. Queried each time,
 *  because the creator can change their TikTok settings at any moment. */
export async function getTiktokCreator(
  actor: Actor,
  input: z.infer<typeof getTiktokCreatorInput>,
): Promise<TiktokCreatorResult> {
  if (!(await requireBrand(actor.userId, input.brandId))) return { ok: false, error: 'not_found' }
  const connection = await db
    .select({ connectionId: socialConnection.id, status: socialConnection.status, scopes: socialConnection.scopes })
    .from(socialConnection)
    .where(
      and(
        eq(socialConnection.brandId, input.brandId),
        eq(socialConnection.socialAccountId, input.accountId),
        eq(socialConnection.platform, 'tiktok'),
        eq(socialConnection.status, 'active'),
      ),
    )
    .get()
  if (!connection) return { ok: false, error: 'not_found' }
  if (!(await grantedScopes({ ...connection, platform: 'tiktok' })).includes(TIKTOK_PUBLISH_SCOPE)) return { ok: false, error: 'missing_scope' }
  try {
    return { ok: true, creator: await tiktokCreatorInfo(await publishToken(input.accountId as SocialAccountId, TIKTOK_PUBLISH_SCOPE)) }
  } catch (error) {
    return { ok: false, error: tiktokError(error) }
  }
}

export const tiktokPublisher: Publisher = {
  scope: TIKTOK_PUBLISH_SCOPE,
  scopeRequested: tiktokPublishEnabled,
  kinds: ['video'],
  maxItems: 1,
  settings: tiktokSettings,
  async check(token, { media: [file], settings }) {
    try {
      return tiktokProblem(await tiktokCreatorInfo(token), tiktokSettings.parse(settings), file.durationMs)
    } catch (error) {
      return tiktokError(error)
    }
  },
  async run(ctx) {
    const { job } = ctx
    const [file] = job.media
    const s = tiktokSettings.parse(JSON.parse(job.settings))
    const init = await ctx.do('init', async (token) => {
      // Checked again right before posting: the creator may have changed a setting since the job was made.
      const creator = await tiktokCreatorInfo(token).catch(refuse)
      const problem = tiktokProblem(creator, s, file.durationMs)
      if (problem) {
        const detail = problem === 'video_too_long' ? `max ${minutes(creator.maxDurationSec * 1000)}` : null
        throw new PublishFailure(problem, { platformError: detail })
      }
      return tiktokInitVideo(
        token,
        {
          title: job.caption,
          privacy_level: s.privacyLevel,
          disable_comment: !s.allowComment,
          disable_duet: !s.allowDuet,
          disable_stitch: !s.allowStitch,
          brand_content_toggle: s.brandedContent,
          brand_organic_toggle: s.yourBrand,
        },
        file.sizeBytes,
      ).catch(refuse)
    })
    await ctx.progress('uploading', init.publishId)
    // Once: the last chunk makes TikTok post, so a retried upload could post twice.
    await ctx.do(
      'upload',
      async () => {
        await tiktokUpload(init.uploadUrl, file.sizeBytes, file.contentType, (range) =>
          readMedia(job.brandId, file.id, range),
        )
        return null
      },
      { once: true },
    )
    await ctx.progress('processing')
    const postId = await ctx.poll('status', async (token) => {
      const status = await tiktokPublishStatus(token, init.publishId).catch(refuse)
      if (status.status === 'FAILED') {
        throw new PublishFailure('platform_rejected', { platformError: status.failReason, definite: true })
      }
      // Private posts never get a public id, so PUBLISH_COMPLETE alone finishes the job.
      return status.status === 'PUBLISH_COMPLETE' ? { postId: status.postId } : null
    })
    const permalink =
      postId.postId && job.handle ? `https://www.tiktok.com/@${job.handle}/video/${postId.postId}` : null
    return { platformPostId: postId.postId, permalink }
  },
}
