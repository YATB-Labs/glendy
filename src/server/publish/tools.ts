// Scheduling tools for the MCP server (spread into TOOLS in ../carousel/tools.ts). Each
// is a thin adapter over the publish operations: what the Share sheet, the composer and the calendar do by hand. A post
// is made of a carousel's slides or of uploaded files (mediaIds).
import { z } from 'zod'
import { exportSize, finalSlots } from '#/lib/carousel-doc'
import { POST_STATUSES } from '#/lib/publish'
import { formatOfJob, noticesFor, whatAccountGets, type MediaFacts, type PostFormat, type PostNotice } from '#/lib/publish-rules'
import { uuidFrom } from '#/lib/uuid'
import { ownedDraft } from '#/server/carousel/carousels'
import type { CarouselTool } from '#/server/carousel/tools'
import { ownedBrand } from '#/server/brands'
import { invalidInput, notBoth, oneOf } from '#/server/input-issues'
import { PageArgs, pageLimit } from '#/server/paging'
import type { Actor } from '#/server/social/connect'
import type { Platform } from '#/server/social/types'
import { postCarousel } from './carousel-post'
import { withUploadedCover } from './agent-upload'
import { listPublishTargets } from './jobs'
import { ownedFiles } from './media'
import { createPost, createPostInput, listPosts, listPostsInput, MAX_POST_PAGE, type TargetResult } from './posts'
import { PUBLISHERS } from './publishers'
import { cancelScheduledPost, reschedulePost } from './schedule'

const tool = <const Name extends string, I extends z.ZodObject>(name: Name, description: string, input: I, run: (actor: Actor, input: z.infer<I>) => Promise<unknown>) => ({ name, description, input, run })

const carouselId = z.string().min(1).optional().describe('The carousel to post, by id. Give this or mediaIds, not both.')
const mediaIds = createPostInput.shape.mediaIds
  .optional()
  .describe('Uploaded videos to post, by mediaId (from finalize_media_upload), usually one. Give this or carouselId, not both.')
const postId = z.string().min(1).describe('The post, by id (from schedule_post or list_posts).')
const when = z.iso.datetime({ offset: true })

const NOTICE_TEXT: Record<PostNotice, string> = {
  instagram_carousel_no_music:
    "Posts without music, so it won't be eligible for Instagram's Reels tab. It can still show on the profile and in followers' feeds. Music can only be added in the Instagram app. Tell the creator before you post.",
}
const notices = (platform: Platform, format: PostFormat | null) => noticesFor(platform, format).map((code) => ({ code, message: NOTICE_TEXT[code] }))

/** What a post is made of: the carousel's slides as the export will draw them, or the uploaded files. Exactly one of the two. */
async function postSource(actor: Actor, input: { carouselId?: string; mediaIds?: string[] }) {
  if (input.carouselId === undefined && input.mediaIds === undefined) return invalidInput([oneOf('carouselId', 'mediaIds')])
  if (input.carouselId !== undefined && input.mediaIds !== undefined) return invalidInput([notBoth(input, 'carouselId', 'mediaIds')])
  if (input.mediaIds) return ownedFiles(actor, input.mediaIds)
  const draft = await ownedDraft(actor, input.carouselId as string)
  if (!draft.ok) return draft
  const { brandId, doc } = draft.row
  const [width, height] = exportSize(doc.aspect)
  return { ok: true, brandId, files: doc.slides.map((): MediaFacts => ({ kind: 'image', sizeBytes: 0, durationMs: null, width, height })) } as const
}

export const PUBLISH_TOOLS = [
  tool(
    'list_post_targets',
    "Lists the accounts the brand of a carousel, or of uploaded files, can post to. Each says its platform, whether it is blocked (needs_reauth, missing_scope, unsupported, pending_review: TikTok is still reviewing glendy's posting access, so post to the other accounts for now; creator_must_post: YouTube, where the creator approves each upload, so tell them to post it themselves with New post on glendy's calendar), the post format and caption limit it gives these slides or files (or why it cannotTake them, such as video_too_long), notices the creator should hear before you post (such as instagram_carousel_no_music), and the JSON Schema of the settings schedule_post passes through for it: a Reel's cover (a frame of the video by ms, or a picture, whose mediaId can be an uploadId from list_uploads) and Instagram trial, or TikTok's privacy and interaction choices.",
    z.object({ carouselId, mediaIds }),
    async (actor, input) => {
      const source = await postSource(actor, input)
      if (!source.ok) return source
      const found = await listPublishTargets(actor, { brandId: source.brandId })
      if (!found.ok) return found
      return {
        ok: true,
        targets: found.targets.map((t) => {
          const gets = whatAccountGets(t.platform, source.files)
          return {
            accountId: t.accountId,
            platform: t.platform,
            handle: t.handle,
            displayName: t.displayName,
            blocked: t.blocked,
            ...(gets.ok ? { format: gets.format, captionMax: gets.captionMax, notices: notices(t.platform, gets.format) } : { cannotTake: gets.reason }),
            settings: z.toJSONSchema(PUBLISHERS[t.platform]!.settings, { io: 'input', unrepresentable: 'any' }),
          }
        }),
      }
    },
  ),
  tool(
    'schedule_post',
    "Posts the carousel's current revision, or uploaded files such as a video (mediaIds), to one or more accounts now, or later at scheduledAt, with one shared caption and optional per-account captions and platform settings (as list_post_targets describes them; nothing is defaulted for you). Returns the postId and each account's outcome, with the notices list_post_targets gives. It can't post to YouTube (creator_must_post). Sending the same batchId again returns the same post and posts nothing twice. Check the result with list_posts.",
    z.object({
      carouselId,
      mediaIds,
      batchId: z.uuid().optional().describe('Your id for this post. Sending the same id again makes it once.'),
      scheduledAt: when
        .optional()
        .describe(
          "When to post, ISO 8601 with the creator's UTC offset, in the future and within a year. Omit to post now. Use the creator's time zone; when you can't tell it, ask them rather than guess.",
        ),
      caption: z.string().describe('The shared caption. Each account checks it against its captionMax.'),
      slides: z.array(z.number().int().min(1)).min(1).optional().describe("Slide numbers from get_carousel's Final Carousel, in the order to post. Omit for all. Not for uploaded files."),
      targets: z
        .array(
          z.object({
            accountId: z.string().min(1).describe('An accountId from list_post_targets.'),
            caption: z.string().optional().describe("This account's own caption, in place of the shared one."),
            settings: z.record(z.string(), z.unknown()).optional().describe("The platform's settings for this account."),
          }),
        )
        .min(1)
        .max(20)
        .refine((list) => new Set(list.map((t) => t.accountId)).size === list.length, { message: 'Each account can be a target once' }),
    }),
    async (actor, { carouselId: id, mediaIds: files, batchId, scheduledAt, caption, slides, targets }) => {
      if (id === undefined && files === undefined) return invalidInput([oneOf('carouselId', 'mediaIds')])
      if (id !== undefined && files !== undefined) return invalidInput([notBoth({ carouselId: id, mediaIds: files }, 'carouselId', 'mediaIds')])
      if (files && slides) return invalidInput([notBoth({ mediaIds: files, slides }, 'mediaIds', 'slides')])
      const seed = `${actor.userId}.${id ?? files?.join()}.${batchId ?? crypto.randomUUID()}`
      const common = {
        postId: await uuidFrom(seed),
        caption,
        scheduledAt: scheduledAt ? new Date(scheduledAt) : undefined,
        targets: await Promise.all(targets.map(async (t) => ({ ...t, jobId: await uuidFrom(`${seed}.${t.accountId}`), settings: t.settings ?? {} }))),
      }
      const answer = (results: readonly TargetResult[], made: { revision?: number }) => {
        const posts = results.map((p) => (p.ok ? { accountId: p.accountId, ok: true, jobId: p.job.id, status: p.job.status, notices: notices(p.job.platform, formatOfJob(p.job)) } : { accountId: p.accountId, ok: false, error: p.error }))
        return posts.some((p) => p.ok) ? { ok: true, postId: common.postId, scheduledAt: scheduledAt ?? null, ...made, posts } : { ok: false, error: 'no_target_accepted', posts }
      }
      if (files) {
        const source = await ownedFiles(actor, files)
        if (!source.ok) return source
        // One at a time: a cover is decoded in memory, and targets often share one.
        for (const t of common.targets) t.settings = await withUploadedCover(actor, source.brandId, t.settings)
        const result = await createPost(actor, { ...common, brandId: source.brandId, mediaIds: files })
        return result.ok ? answer(result.results, {}) : result
      }
      const draft = await ownedDraft(actor, id as string)
      if (!draft.ok) return draft
      const { doc, revision } = draft.row
      const numbers = finalSlots(doc)
      const ordinals = slides
        ? slides.map((n) => doc.slides.findIndex((s) => numbers.indexOf(s.id) + 1 === n))
        : doc.slides.map((_, i) => i)
      if (ordinals.includes(-1)) return { ok: false, error: 'bad_slides' }
      const result = await postCarousel(actor, { ...common, carouselId: id as string, revision, ordinals })
      return result.ok ? answer(result.posts, { revision }) : result
    },
  ),
  tool(
    'list_posts',
    "Lists a brand's posts (brandId, a carousel's brand, or with neither the active brand), newest first, with each post's status, schedule, and per-account outcome. Filter by status and by a time range (a scheduled post counts at its scheduledAt).",
    z.object({
      carouselId: z.string().min(1).optional().describe('A carousel; its brand. Give this or brandId, not both; omit both for the active brand.'),
      brandId: z.string().min(1).optional().describe('A brand, by id. Give this or carouselId, not both; omit both for the active brand.'),
      statuses: z.array(z.enum(POST_STATUSES)).optional(),
      from: when.optional().describe('At or after this time.'),
      to: when.optional().describe('Before this time.'),
      ...PageArgs.shape,
    }),
    async (actor, { carouselId: id, brandId, limit, cursor, ...filters }) => {
      if (id !== undefined && brandId !== undefined) return invalidInput([notBoth({ carouselId: id, brandId }, 'carouselId', 'brandId')])
      if (cursor && !listPostsInput.shape.cursor.safeParse(cursor).success) return { ok: false, error: 'bad_cursor' }
      const page = { ...filters, cursor, limit: pageLimit({ limit }, MAX_POST_PAGE) }
      if (brandId) return listPosts(actor, { brandId, ...page })
      if (id === undefined) {
        const first = await ownedBrand(actor)
        return first ? listPosts(actor, { brandId: first.id, ...page }) : { ok: false, error: 'not_found' }
      }
      const draft = await ownedDraft(actor, id as string)
      return draft.ok ? listPosts(actor, { brandId: draft.row.brandId, ...page }) : draft
    },
  ),
  tool(
    'reschedule_post',
    'Moves a scheduled post to a new time, in the future and within a year. Fails with already_started once an account has begun posting, and with creator_must_post when the post also goes to YouTube: the creator moves it on the calendar.',
    z.object({ postId, scheduledAt: when.describe("The new time, ISO 8601 with the creator's UTC offset.") }),
    async (actor, input) => {
      const result = await reschedulePost(actor, input)
      return result.ok ? { ok: true, postId: result.post.id, scheduledAt: result.post.scheduledAt, status: result.post.status } : result
    },
  ),
  tool('cancel_scheduled_post', 'Cancels a scheduled post before it starts posting. The post is removed, so list_posts no longer shows it. Fails with already_started once an account has begun posting.', z.object({ postId }), (actor, input) => cancelScheduledPost(actor, input)),
] as const satisfies readonly CarouselTool[]
