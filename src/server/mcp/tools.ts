// MCP tool catalog and single execution choke point. Reuses the carousel board/slide tools from
// src/server/carousel/tools.ts and layers brand, carousel lifecycle, style, conversion, and export tools on top.
// Every MCP tools/call flows through executeMcpTool so metering and gating stay in one place.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { Aspect, ASPECTS } from '#/lib/carousel-doc'
import { AUTO_REPLY_ADDON_PRICE, CALL_PLAN_UNIT_CENTS, CALLS_PER_PLAN_UNIT, formatCalls } from '#/lib/billing'
import { MAX_REQUEST_CHARS } from '#/lib/carousel'
import { WATERMARK_HOST } from '#/lib/replies'
import { siteConfig } from '#/lib/site'
import { isWaiting } from '#/lib/slide-comments'
import { admitAgentCall, settleAgentCall, type AdmittedAgentCall } from '#/server/billing/agent-calls'
import { billingEnabled, hostedAiEnabled } from '#/server/billing/flags'
import { listBrands } from '#/server/brands'
import { createStyledScratchCarousel } from '#/server/carousel/scratch'
import {
  createScratchCarousel,
  createScratchCarouselInput,
  deleteCarousel,
  deleteCarouselInput,
  generateCarousel,
  planCarousel,
  planCarouselInput,
} from '#/server/carousel/carousels'
import {
  addSlideComment,
  addSlideCommentInput,
  deleteSlideComment,
  deleteSlideCommentInput,
  editSlideComment,
  editSlideCommentInput,
  listSlideComments,
  listSlideCommentsInput,
  replyToSlideComments,
  replyToSlideCommentsInput,
  resolveSlideComment,
  resolveSlideCommentInput,
} from '#/server/carousel/comments'
import {
  convertPostToBoard,
  convertPostToBoardInput,
  getConversion,
  getConversionInput,
  listConversions,
  listConversionsInput,
  listConvertiblePosts,
  listConvertiblePostsInput,
} from '#/server/carousel/conversions'
import { exportCarousel, exportCarouselInput, getExport, getExportInput, type ExportView } from '#/server/carousel/exports'
import { carouselUrl, inUploadBrand, isImageResult, TOOLS as CAROUSEL_TOOLS, toolInputSchema, uploadCarouselId, type CarouselTool } from '#/server/carousel/tools'
import { generateImage, generateImageInput, getImageGeneration, getImageGenerationInput } from '#/server/library/generate-image'
import { finalizeMediaUpload, finalizeMediaUploadInput, requestMediaUpload, requestMediaUploadInput } from '#/server/library/media-upload'
import { flagEnabledForUser, type PostHogFlag } from '#/server/feature-flags'
import { invalidInput, zodIssues } from '#/server/input-issues'
import { captureServerException } from '#/server/posthog'
import { listReplyActivity, listReplyActivityInput } from '#/server/replies/activity'
import { getRepliesOverview, repliesOverviewInput } from '#/server/replies/overview'
import {
  createReplyRule,
  createReplyRuleInput,
  deleteReplyRule,
  getReplyRule,
  listReplyPosts,
  listReplyPostsInput,
  replyRuleIdInput,
  setReplyRuleStatus,
  setReplyRuleStatusInput,
  updateReplyRule,
  updateReplyRuleInput,
} from '#/server/replies/rules'
import { deletePublicReply, getPublicReply, publicReplyInput, writePublicReply, writePublicReplyInput } from '#/server/replies/public-reply'
import { explained } from '#/server/refusals'
import { listPostSyncs, listPostSyncsInput, syncPosts, syncPostsInput } from '#/server/sync/refresh'
import { editStyle, editStyleInput } from '#/server/styles/edit'
import { createStyle, deleteStyle, deleteStyleInput, listStyles, listStylesInput, restoreStarters, restoreStartersInput } from '#/server/styles/styles'
import { finalizeVideoFileUpload, requestAssetUpload, requestAssetUploadInput, requestDraftUpload, requestDraftUploadInput, requestFileUpload, requestFileUploadInput } from '#/server/videos/agent-upload'
import {
  createVideoComment,
  createVideoCommentInput,
  deleteVideoComment,
  deleteVideoCommentInput,
  listVideoComments,
  listVideoCommentsInput,
  createVideoCommentReply,
  createVideoCommentReplyInput,
  setVideoCommentResolved,
  setVideoCommentResolvedInput,
} from '#/server/videos/comments'
import { deleteAsset, deleteAssetInput, getVideoFileUrl, videoFileInput } from '#/server/videos/files'
import { requestVideoReview, requestVideoReviewInput } from '#/server/videos/review'
import {
  createVideo,
  createVideoInput,
  getVideo,
  listVideoAssets,
  listVideoDrafts,
  listVideos,
  listVideosInput,
  updateVideo,
  updateVideoInput,
  videoIdInput,
} from '#/server/videos/videos'
import {
  byBrandTarget,
  byCarouselId,
  byConversionId,
  byExportId,
  byImageGenerationId,
  byListCarousels,
  byOptionalBrand,
  byGetPhoto,
  byPhotoEditId,
  byPostSource,
  byPublishPostId,
  byReplyEventId,
  byReplyRuleId,
  byStyleId,
  byUploadId,
  byUploadIds,
  byUploadTokens,
  byVideoComment,
  byVideoFile,
  byVideoId,
  byVideoProjectId,
  type ToolBrandResolver,
} from './brand-of'
import { verifyConnection, type McpActor } from './oauth'
import { imageContent, isRichResult, withContent, type McpContent } from './protocol'

export type McpToolCost = 'free' | 'model'

export type McpToolAnnotations = {
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

export type McpTool = {
  tool: CarouselTool
  /** Whether the tool invokes glendy's own server-side AI models (`model`) or only reads/mutates board state (`free`). A function decides from the parsed input. */
  cost: McpToolCost | ((input: never) => McpToolCost)
  annotations: McpToolAnnotations
  /** Resolves the brand metered for this tool, or `'none'` for brand-less discovery calls. */
  brand: ToolBrandResolver
}

const makeTool = <I extends z.ZodObject>(
  name: string,
  description: string,
  input: I,
  options: { cost: McpTool['cost']; annotations: McpToolAnnotations; brand: ToolBrandResolver<z.infer<I>> },
  run: (actor: McpActor, input: z.infer<I>) => Promise<unknown>,
): McpTool => ({
  tool: { name, description, input, run: run as unknown as CarouselTool['run'] },
  cost: options.cost,
  annotations: options.annotations,
  brand: options.brand as ToolBrandResolver,
})

type CarouselToolName = (typeof CAROUSEL_TOOLS)[number]['name']
type CarouselToolInput<N extends CarouselToolName> = z.infer<Extract<(typeof CAROUSEL_TOOLS)[number], { name: N }>['input']>
type CarouselToolMeta<N extends CarouselToolName> = { cost: McpToolCost; annotations: McpToolAnnotations; brand: ToolBrandResolver<CarouselToolInput<N>> }

export const CAROUSEL_TOOL_META: { [N in CarouselToolName]: CarouselToolMeta<N> } = {
  get_carousel: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byCarouselId },
  list_carousels: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byListCarousels },
  import_frames: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
  get_transcript: { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }, brand: byVideoId },
  list_uploads: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byBrandTarget },
  update_upload: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byUploadId },
  delete_uploads: { cost: 'free', annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: byUploadIds },
  create_frame: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
  update_frame: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
  update_carousel: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
  duplicate_carousel: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
  undo_carousel: { cost: 'free', annotations: { openWorldHint: false }, brand: byCarouselId },
  redo_carousel: { cost: 'free', annotations: { openWorldHint: false }, brand: byCarouselId },
  remove_captions: { cost: 'model', annotations: { openWorldHint: false }, brand: byCarouselId },
  get_brand_kit: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byBrandTarget },
  get_style: { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }, brand: byStyleId },
  update_brand_kit: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byBrandTarget },
  upload_media: { cost: 'free', annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true }, brand: byBrandTarget },
  draft_caption: { cost: 'model', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
  get_photo_edit: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byPhotoEditId },
  list_carousel_photos: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byCarouselId },
  cut_frame: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
  list_carousel_revisions: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byCarouselId },
  get_photo: { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }, brand: byGetPhoto },
  get_frame: { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
  list_post_targets: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byPostSource },
  schedule_post: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: true }, brand: byPostSource },
  list_posts: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byBrandTarget },
  reschedule_post: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byPublishPostId },
  cancel_scheduled_post: { cost: 'free', annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: byPublishPostId },
}

function absoluteUrl(path: string): string {
  const base = env.BETTER_AUTH_URL
  if (!base) return path
  try {
    return new URL(path, base).toString()
  } catch {
    return path
  }
}

function withAbsoluteExportUrls(exp: ExportView): ExportView {
  return {
    ...exp,
    images: exp.images.map((image) => ({ ...image, url: absoluteUrl(image.url) })),
    zipUrl: exp.zipUrl ? absoluteUrl(exp.zipUrl) : null,
  }
}

const createCarouselMcpInput = z.object({
  brandId: z.string().min(1).optional().describe("Brand id. Omit to use the account's first brand."),
  title: z.string().trim().max(120).optional().describe('Carousel title. Defaults to "Untitled carousel".'),
  aspect: Aspect.default('4:5').describe(`Aspect ratio: ${ASPECTS.join(', ')}.`),
  requestId: z.uuid().optional().describe('Optional UUID idempotency key so retries return the same carousel.'),
  styleId: z.string().min(1).optional().describe("A style id from list_styles. Glendy then designs the first slides in that style (uses AI credits); poll get_carousel."),
  topic: z.string().trim().max(500).optional().describe('What the carousel is about. Used with styleId.'),
  uploadIds: createScratchCarouselInput.shape.uploadIds.describe('Uploads (ids from list_uploads) to start from: one slide per upload in this order, each filled with its photo.'),
  plannedDay: createScratchCarouselInput.shape.plannedDay.describe('The day the creator plans to post it, YYYY-MM-DD in their time zone. It shows on their calendar until it is posted or scheduled. It posts nothing.'),
})

const generateCarouselMcpInput = z.object({
  conversionId: z.string().min(1).describe('Prepared video conversion id.'),
  aspect: Aspect.optional().describe(`Aspect ratio: ${ASPECTS.join(', ')}.`),
  requestId: z.uuid().optional().describe('Optional UUID idempotency key.'),
  message: z.string().trim().min(1).max(MAX_REQUEST_CHARS).optional().describe('Optional prompt/direction for the draft.'),
})

const retryCarouselMcpInput = z.object({
  carouselId: z.string().min(1).describe('Failed carousel id to retry generating.'),
})

const WATERMARK_RULE = `watermark (default true) adds the ${WATERMARK_HOST} sign-off to its replies and messages; only a brand with the no-watermark add-on (${AUTO_REPLY_ADDON_PRICE}/mo, which its owner adds on /billing) may set it false, otherwise the call returns plan_required.`

/** Comment auto-reply tools: listed and callable only for a user with the comment-auto-reply flag (executeMcpTool). */
const AUTO_REPLY_TOOLS: readonly McpTool[] = [
  makeTool(
    'get_auto_replies',
    "Reads a brand's comment auto-replies: each connected Instagram account (connectionId) with its replies state and its rules. Omit brandId for the first brand.",
    repliesOverviewInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byOptionalBrand },
    (actor, input) => getRepliesOverview(actor, input),
  ),
  makeTool(
    'list_auto_reply_activity',
    'Lists the comments auto-replies matched in the last 30 days, newest first, with how each public reply, private message and link message went. Filter by connectionId or outcome; pass next as cursor for the next page. Omit brandId for the first brand.',
    listReplyActivityInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byOptionalBrand },
    (actor, input) => listReplyActivity(actor, input),
  ),
  makeTool(
    'list_auto_reply_posts',
    "Lists an Instagram account's imported posts, newest first, to pick one post (mediaId) for a rule. Empty without View posts on the account: then only all_posts rules work. Pass next as cursor for the next page.",
    listReplyPostsInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byOptionalBrand },
    (actor, input) => listReplyPosts(actor, input),
  ),
  makeTool(
    'get_auto_reply_rule',
    'Reads one auto-reply rule by ruleId (from get_auto_replies) with its whole content, in the shape update_auto_reply_rule takes.',
    replyRuleIdInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byReplyRuleId },
    (actor, input) => getReplyRule(actor, input),
  ),
  makeTool(
    'create_auto_reply_rule',
    `Creates an auto-reply rule, switched on, for a connected Instagram account (connectionId from get_auto_replies): target all_posts, post with a mediaId from list_auto_reply_posts, or next_post (waits for the first post published after the rule, then becomes a post rule for it; needs View posts). All posts, each single post and the next post take any number of rules, each with its own keywords, and at most one for any_comment. One rule answers a comment: a rule for its post before one for all_posts, then the longest matching keyword (the oldest rule on a tie), then any_comment. Each rule answers a person once per post, so a second comment with another rule's keyword is answered too; any_comment only answers a person nothing answered on that post yet. A comment holding one of the rule's excludeKeywords gets nothing from that rule. A matching comment (trigger keywords or any_comment) gets one of publicReplies, a private message (dmText, with an optional linkUrl), or both. dmMode button (Ask first) sends dmText with a dmButtonLabel button, then linkDmText and linkUrl behind linkButtonLabel after the tap. ${WATERMARK_RULE} Errors: not_found, replies_off (allow replies on the account first), view_off (next_post needs View posts on the account), account_taken (another brand answers this account), keyword_taken (another rule for the same posts has the returned keyword), all_posts_taken, post_taken or next_post_taken (those posts already have an any_comment rule), plan_required.`,
    createReplyRuleInput,
    { cost: 'free', annotations: { openWorldHint: false }, brand: byOptionalBrand },
    (actor, input) => createReplyRule(actor, input),
  ),
  makeTool(
    'update_auto_reply_rule',
    `Replaces an auto-reply rule's whole content: send rule as get_auto_reply_rule returns it, with your changes, since a left-out field takes its default. The account, target and post stay. ${WATERMARK_RULE} Errors: not_found, keyword_taken (another rule for the same posts has the returned keyword), all_posts_taken, post_taken or next_post_taken (those posts already have an any_comment rule), plan_required.`,
    updateReplyRuleInput,
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byReplyRuleId },
    (actor, input) => updateReplyRule(actor, input),
  ),
  makeTool(
    'set_auto_reply_rule_status',
    'Pauses (paused) or resumes (active) an auto-reply rule. Resuming needs an account that can answer comments. Errors: not_found, replies_off, account_taken.',
    setReplyRuleStatusInput,
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byReplyRuleId },
    (actor, input) => setReplyRuleStatus(actor, input),
  ),
  makeTool(
    'delete_auto_reply_rule',
    'Permanently deletes an auto-reply rule and its activity. The comments it answered are never answered again. Errors: not_found.',
    replyRuleIdInput,
    { cost: 'free', annotations: { destructiveHint: true, openWorldHint: false }, brand: byReplyRuleId },
    (actor, input) => deleteReplyRule(actor, input),
  ),
  makeTool(
    'get_public_reply',
    'Reads the public reply under a matched comment as it is on Instagram now, without the sign-off. Errors: not_found, no_reply, replies_off, reconnect, rate_limited, unreadable.',
    publicReplyInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: true }, brand: byReplyEventId },
    (actor, input) => getPublicReply(actor, input),
  ),
  makeTool(
    'update_public_reply',
    'Posts text on Instagram as the public reply under a matched comment. A reply that is already up is replaced: Instagram cannot edit a comment, so the new one is posted and the old one deleted. Confirm the text with the creator first. Errors: not_found, replies_off, busy (the auto reply or another change is still going out), old_reply_left (the new reply is up, the old one could not be deleted), reconnect, rate_limited, failed, uncertain (it may have been posted: check on Instagram before trying again).',
    writePublicReplyInput,
    { cost: 'free', annotations: { destructiveHint: true, openWorldHint: true }, brand: byReplyEventId },
    (actor, input) => writePublicReply(actor, input),
  ),
  makeTool(
    'delete_public_reply',
    'Deletes the public reply under a matched comment from Instagram. No rule answers that comment again. Errors: not_found, no_reply, replies_off, busy, reconnect, rate_limited, failed, uncertain (check on Instagram: a reply may still be up).',
    publicReplyInput,
    { cost: 'free', annotations: { destructiveHint: true, openWorldHint: true }, brand: byReplyEventId },
    (actor, input) => deletePublicReply(actor, input),
  ),
]

const SLIDE_COMMENT_TOOLS: readonly McpTool[] = [
  makeTool(
    'list_slide_comments',
    "Lists the comments pinned to a carousel's slides, each with its whole thread. These are the creator's notes to you about the design, not comments on Instagram posts (the auto-reply tools are about those). waiting true means the creator spoke last, so it is your turn: make the change, then answer with reply_to_slide_comments. slideId works as the frameId of get_frame and update_frame. x and y are where the comment points, as fractions of the slide's width and height, and layerId is the layer it was placed on, if any.",
    listSlideCommentsInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byCarouselId },
    async (actor, input) => {
      const result = await listSlideComments(actor, input)
      return result.ok ? { ...result, comments: result.comments.map((comment) => ({ ...comment, waiting: isWaiting(comment) })) } : result
    },
  ),
  makeTool(
    'add_slide_comment',
    'Pins a new comment to a slide, such as a question for the creator about that spot. To answer a comment that is there, use reply_to_slide_comments.',
    addSlideCommentInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
    (actor, input) => addSlideComment(actor, input),
  ),
  makeTool(
    'reply_to_slide_comments',
    'Replies to one or more slide comments. Send all your replies in one call. After a change, say what you changed in one short sentence. Leave the comment open: the creator resolves it. If a commentId is not on the carousel, no reply is sent, and commentIds names the missing ones.',
    replyToSlideCommentsInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
    (actor, input) => replyToSlideComments(actor, input),
  ),
  makeTool(
    'edit_slide_comment',
    'Changes the text of a comment or reply that an agent wrote. What the creator wrote is refused with not_yours.',
    editSlideCommentInput,
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
    (actor, input) => editSlideComment(actor, input),
  ),
  makeTool(
    'delete_slide_comment',
    'Permanently deletes a comment or reply that an agent wrote. Deleting the first message deletes its whole thread. What the creator wrote, or a thread they replied in, is refused with not_yours.',
    deleteSlideCommentInput,
    { cost: 'free', annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
    (actor, input) => deleteSlideComment(actor, input),
  ),
  makeTool(
    'resolve_slide_comment',
    'Resolves a slide comment, or reopens it. Call it only when the creator asks for it in so many words. After you address a comment, reply and leave it open, so that they can check your work.',
    resolveSlideCommentInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
    (actor, input) => resolveSlideComment(actor, input),
  ),
]

/** Adds the page the creator can open. */
const withVideoUrl = <V extends { id: string }>(video: V) => ({ ...video, url: absoluteUrl(`/videos/${video.id}`) })

/** Says where video ids come from. Not in refusals.ts, whose words reach creators without the flag. */
const videoRefusal = <R extends { ok: boolean; error?: string }>(result: R) =>
  result.error === 'not_found' ? { ...result, message: "Nothing in this account has that id. list_videos lists the videos, get_video a video's assets and drafts, and list_video_comments the comments on them." } : result

const UPLOAD_STEPS =
  'Then run the returned uploadCommand in a shell (or PUT each part of partBytes bytes to partUrl, with {partNumber} from 1 to partCount), and call finalize_video_upload with the returned type and fileId. partUrl works for 6 hours, until expiresAt. If the upload stops or the URL expires, request_video_file_upload goes on with the parts still missing.'

/** Video project tools: listed and callable only for a user with the video-editing flag (executeMcpTool). */
const VIDEO_TOOLS: readonly McpTool[] = [
  makeTool(
    'create_video',
    'Creates a video project: a place for the files of one video and every version of its finished cut. It makes no footage and edits nothing: edit on your own computer, then upload each cut as a draft with request_video_draft_upload. Returns the video with its url, the page to show the creator. Omit brandId for the first brand.',
    createVideoInput,
    { cost: 'free', annotations: { destructiveHint: false, openWorldHint: false }, brand: byOptionalBrand },
    async (actor, input) => {
      const result = await createVideo(actor, input)
      return result.ok ? { ...result, video: withVideoUrl(result.video) } : result
    },
  ),
  makeTool(
    'update_video',
    "Changes a video project's title, description or status. A field you leave out stays as it is, and description null clears it.",
    updateVideoInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: byVideoProjectId },
    async (actor, input) => {
      const result = await updateVideo(actor, input)
      return result.ok ? { ...result, video: withVideoUrl(result.video) } : videoRefusal(result)
    },
  ),
  makeTool(
    'list_videos',
    "Lists a brand's video projects, the last one worked on first, each with its latestDraft and assetCount. These are not posted videos: list_posts and list_convertible_posts show those. Omit brandId for the first brand.",
    listVideosInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byOptionalBrand },
    async (actor, input) => {
      const result = await listVideos(actor, input)
      return result.ok ? { ...result, videos: result.videos.map(withVideoUrl) } : result
    },
  ),
  makeTool(
    'get_video',
    'Reads a video project with its assets (footage, audio, pictures, project files) and its drafts (finished cuts), the newest version first. A draft whose status is uploading has no video here yet, and can be reviewed all the same once it has a versionNumber. openComments counts its review comments still to handle: list_video_comments reads them. To read a file itself, call get_video_file_url.',
    videoIdInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byVideoProjectId },
    async (actor, input) => {
      const result = await getVideo(actor, input)
      return result.ok ? { ...result, video: withVideoUrl(result.video) } : videoRefusal(result)
    },
  ),
  makeTool(
    'list_video_assets',
    "Lists a video project's assets, newest first: only that half of get_video.",
    videoIdInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byVideoProjectId },
    async (actor, input) => videoRefusal(await listVideoAssets(actor, input)),
  ),
  makeTool(
    'list_video_drafts',
    "Lists a video project's drafts, the newest version first, with each one's changeNote and the draft it follows (parentDraftId): only that half of get_video.",
    videoIdInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byVideoProjectId },
    async (actor, input) => videoRefusal(await listVideoDrafts(actor, input)),
  ),
  makeTool(
    'request_video_asset_upload',
    `Opens the upload of one local file of any type to a video project's assets. ${UPLOAD_STEPS} The page shows durationMs, width and height if you give them (ffprobe).`,
    requestAssetUploadInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false }, brand: byVideoProjectId },
    async (actor, input) => videoRefusal(await requestAssetUpload(actor, input)),
  ),
  makeTool(
    'request_video_draft_upload',
    `Adds a finished cut to a video project as its next version (versionNumber: v1, v2, …) at once, and opens the upload of its file. The creator can watch and comment on the version while the file is still on your computer (request_video_review), so send it in the background and don't make them wait. A version can't be deleted. Say what changed in changeNote, and give durationMs, width and height (ffprobe), which the page has only from you until the file is here. ${UPLOAD_STEPS}`,
    requestDraftUploadInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false }, brand: byVideoProjectId },
    async (actor, input) => videoRefusal(await requestDraftUpload(actor, input)),
  ),
  makeTool(
    'request_video_file_upload',
    "Opens the upload of an asset's or a draft's file again, to go on after it stopped, or to send a version's file for the first time. missingParts are the parts not here yet, and uploadCommand sends only those. Then call finalize_video_upload. Call it again whenever a part fails, partUrl expires, or a part answers 410 (upload_expired: parts are kept for 7 days, and then all of them are missing). Give the file's size now: a file of another size, such as a cut exported again, starts over, and a command still sending the old one stops. An asset unfinished for 7 days is removed, and needs request_video_asset_upload. already_uploaded means there is nothing to send.",
    requestFileUploadInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: byVideoFile },
    async (actor, input) => videoRefusal(await requestFileUpload(actor, input)),
  ),
  makeTool(
    'finalize_video_upload',
    `Finishes an upload from request_video_asset_upload, request_video_draft_upload or request_video_file_upload, and returns the asset, or the draft with its versionNumber. For a draft up to 1 GiB, ${siteConfig.name} also reads the length, size and poster from the file. Finalizing again returns the same, and never makes a second version. Errors: not_found, not_uploaded (call request_video_file_upload to send the missingParts, then finalize again), bad_part (the parts did not join this time: finalize again), invalid_video (the draft isn't a video that can be read: send the right file for this version with request_video_file_upload), processing_failed (the draft was not read this time: finalize again, nothing to send).`,
    videoFileInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: byVideoFile },
    async (actor, input) => videoRefusal(await finalizeVideoFileUpload(actor, input)),
  ),
  makeTool(
    'get_video_file_url',
    "Returns a url that downloads an asset or a draft for one hour, to anyone who has it, so don't publish it. It answers Range requests. For a draft, posterUrl is a small JPEG of one frame, when its hasPoster is true. not_uploaded means the file isn't here yet.",
    videoFileInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byVideoFile },
    async (actor, input) => videoRefusal(await getVideoFileUrl(actor, input)),
  ),
  makeTool(
    'request_video_review',
    "Opens a video project's review page on the creator's own computer, where they watch cuts and comment before anything is uploaded. Run the returned command in a shell on that computer (it needs Node 18 or later and curl), and open the URL it prints in your in-app browser, or send it to the creator. The page has this one video only: its versions, comments and files, with no way to the rest of the account. It shows new versions and comments by itself. Give files the ids and paths of the cuts, footage and audio you have on disk. Export each cut to a new file: one written over plays no more, as it is another version's picture. After each new cut, call this again with that file: the command answers at once with the same URL. The page works until expiresAt, 24 hours; then call this again. The command holds a key to this video, so don't publish it.",
    requestVideoReviewInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byVideoProjectId },
    async (actor, input) => videoRefusal(await requestVideoReview(actor, input)),
  ),
  makeTool(
    'delete_video_asset',
    'Permanently deletes one asset and its file from a video project. There is no undo, so confirm with the creator first. Drafts cannot be deleted.',
    deleteAssetInput,
    { cost: 'free', annotations: { destructiveHint: true, openWorldHint: false }, brand: (actor, { assetId }) => byVideoFile(actor, { type: 'asset', fileId: assetId }) },
    async (actor, input) => videoRefusal(await deleteAsset(actor, input)),
  ),
  makeTool(
    'list_video_comments',
    "Reads the review comments on a video project's drafts, open ones only unless you change status. Each is a thread with the draft and versionNumber it's on, its replies, and timeMs, the moment in that version it's about (null: the whole video). agent names the AI app that wrote a comment, and null means the creator did. To act on them: edit on your own computer, upload the new cut with request_video_draft_upload, then reply with what you did and resolve each one you handled. timeMs belongs to its own version, so find the same moment again in a newer cut.",
    listVideoCommentsInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byVideoProjectId },
    async (actor, input) => videoRefusal(await listVideoComments(actor, input)),
  ),
  makeTool(
    'create_video_comment',
    'Starts a review comment on a draft, at a moment of it (timeMs) or on the whole video. The creator sees it on the page under your AI app\'s name. past_end means timeMs is after the end of the video, which is at durationMs.',
    createVideoCommentInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false }, brand: (actor, { draftId }) => byVideoFile(actor, { type: 'draft', fileId: draftId }) },
    async (actor, input) => videoRefusal(await createVideoComment(actor, input)),
  ),
  makeTool(
    'create_video_comment_reply',
    'Replies in the thread of a review comment, such as to say what you changed or to ask what the creator meant. Returns the thread.',
    createVideoCommentReplyInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false }, brand: byVideoComment },
    async (actor, input) => videoRefusal(await createVideoCommentReply(actor, input)),
  ),
  makeTool(
    'set_video_comment_resolved',
    "Marks a review comment's thread as resolved, which takes it off the open ones, or opens it again with resolved false. Resolve one only after a draft that handles it is uploaded.",
    setVideoCommentResolvedInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: byVideoComment },
    async (actor, input) => videoRefusal(await setVideoCommentResolved(actor, input)),
  ),
  makeTool(
    'delete_video_comment',
    'Permanently deletes a review comment. One that starts a thread takes its replies with it. There is no undo, so confirm with the creator first, and to finish with a comment use set_video_comment_resolved instead.',
    deleteVideoCommentInput,
    { cost: 'free', annotations: { destructiveHint: true, openWorldHint: false }, brand: byVideoComment },
    async (actor, input) => videoRefusal(await deleteVideoComment(actor, input)),
  ),
]

/** Tools behind a PostHog flag. Without it a tool doesn't exist for the user. */
const TOOL_FLAGS = new Map<string, PostHogFlag>([
  ...AUTO_REPLY_TOOLS.map((entry) => [entry.tool.name, 'commentAutoReply'] as const),
  ...VIDEO_TOOLS.map((entry) => [entry.tool.name, 'videoEditing'] as const),
])

/**
 * Tools only MCP clients get. The board chat works on its open carousel, so account-wide tools stay out of it, and it
 * has no local disk, so neither do the signed upload tools.
 */
// MCP clients commonly give up on a call after 60 seconds.
const IMAGE_WAIT_MS = 45_000

/** Paid from the user's wallet, so they exist only while billing is on. */
const WALLET_TOOLS: readonly McpTool[] = [
  makeTool(
    'generate_image',
    "Makes an image with an AI model and saves it in the brand's Uploads. ONLY call this if you, the agent or its host, have no built-in image generation tool. If you have one (ChatGPT and Antigravity do), use yours and add the result with upload_media or request_media_upload. This tool spends the user's prepaid image wallet, which is optional and used for nothing else: exactly what the provider charges for the whole request (prompt, references, thinking and image), with no markup. With too little in the wallet it makes nothing and returns insufficient_balance with topUpUrl, where the user can add money if they want to. An upper estimate of the cost is held first, then settled to the real one: costUsd is the final charge, and a failed image costs nothing. Returns uploadId, usable at once as a photoId in create_frame and update_frame; look at the image with get_photo. If it answers status generating, poll get_image_generation. Errors: insufficient_balance, reference_not_found, refused (the model's safety system blocked it: change the prompt), generation_failed.",
    generateImageInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true }, brand: byOptionalBrand },
    async (actor, input) => {
      const started = await generateImage(actor, input)
      if (!started.ok) return started
      const result = await getImageGeneration(actor, started.generation, { waitMs: IMAGE_WAIT_MS })
      if (!result.ok) return result
      const { generation } = result
      return generation.status === 'failed' ? { ok: false, error: generation.errorCode, ...generation } : { ok: true, ...generation }
    },
  ),
  makeTool(
    'get_image_generation',
    'Reads an image generate_image started, by generationId: generating, ready (with uploadId, url and costUsd) or failed (with errorCode; the wallet was refunded). Waits up to 45 seconds for it to finish.',
    getImageGenerationInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byImageGenerationId },
    async (actor, input) => {
      const result = await getImageGeneration(actor, input, { waitMs: IMAGE_WAIT_MS })
      return result.ok ? { ok: true, ...result.generation } : result
    },
  ),
]
const WALLET_TOOL_NAMES = new Set(WALLET_TOOLS.map((entry) => entry.tool.name))

export const MCP_ONLY_TOOLS: readonly McpTool[] = [
  makeTool(
    'verify_connection',
    `Checks that you can reach ${siteConfig.name}, and tells the creator's ${siteConfig.name} page that you are connected. Call it when the creator asks you to connect or to check the connection. Changes no content and uses no MCP calls.`,
    z.object({}),
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: 'none' },
    (actor) => verifyConnection(actor),
  ),
  makeTool(
    'list_brands',
    "Lists the user's brands (id and name). Use a brandId in list_carousels, create_carousel, or list_styles, or omit it to default to the first brand.",
    z.object({}),
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: 'none' },
    (actor) => listBrands(actor),
  ),
  makeTool(
    'create_carousel',
    'Creates a draft carousel on a freeform board with one empty linked slide, ready for frames, layers, and slides; with uploadIds, one slide per upload instead. With styleId (and optionally topic), Glendy also starts designing it in that style and returns an askId. Returns the board\'s url: open it in a browser, or send it to the creator, before you design anything, so they can watch.',
    createCarouselMcpInput,
    { cost: (input: z.infer<typeof createCarouselMcpInput>) => (input.styleId ? 'model' : 'free'), annotations: { idempotentHint: true, openWorldHint: false }, brand: byOptionalBrand },
    async (actor, { styleId, ...input }) => {
      const made = await (styleId ? createStyledScratchCarousel(actor, { ...input, styleId }) : createScratchCarousel(actor, input))
      return made.ok ? { ...made, url: carouselUrl(made.conversionId, made.carousel.id) } : made
    },
  ),
  makeTool(
    'set_planned_day',
    "Puts a carousel on a day of the creator's calendar, moves it to another day, or takes it off with day null. It posts nothing: schedule_post does, and then the post takes its place on the calendar. A carousel that is already posted or scheduled is refused.",
    planCarouselInput.extend({ day: planCarouselInput.shape.day.describe("The day, YYYY-MM-DD in the creator's time zone, or null.") }),
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
    (actor, input) => planCarousel(actor, input),
  ),
  makeTool(
    'delete_carousel',
    'Permanently deletes a carousel and its revisions/exports. Idempotent.',
    deleteCarouselInput,
    { cost: 'free', annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
    (actor, input) => deleteCarousel(actor, input),
  ),
  makeTool(
    'list_styles',
    "Lists the brand's carousel styles (id, title, instructions preview).",
    listStylesInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byOptionalBrand },
    (actor, input) => listStyles(actor, input),
  ),
  makeTool(
    'create_style',
    'Creates an empty carousel style in a brand with an optional title and instructions, and returns it. Fill it with update_style. Sending the same batchId again returns the same style.',
    z.object({
      brandId: z.string().min(1).optional().describe("Brand id. Omit to use the account's first brand."),
      batchId: z.uuid().optional().describe('Your id for this change. Sending the same id again makes it once.'),
      title: z.string().optional(),
      instructions: z.string().optional().describe('How carousels in this style look and read.'),
    }),
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byOptionalBrand },
    (actor, { batchId, ...input }) => createStyle(actor, { ...input, id: batchId ?? crypto.randomUUID() }),
  ),
  makeTool(
    'create_starter_styles',
    "Adds Glendy's starter styles to a brand: the slugs list_styles gives under starters, or omit slugs for every one the brand is missing. A starter the brand already has is skipped.",
    restoreStartersInput.extend({ brandId: restoreStartersInput.shape.brandId.describe("Brand id. Omit to use the account's first brand.") }),
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byOptionalBrand },
    (actor, input) => restoreStarters(actor, input),
  ),
  makeTool(
    'update_style',
    "Edits a carousel style in one call, as the style screen does: its title and instructions, its reference images (add from uploads, delete, reorder), its inspiration carousels (add by post link, unlink, retry a failed download) and the carousels made in Glendy it holds (save a carousel or some of its slides into it, take one out). Removals run first, then adds, then imageOrder. Removing an image deletes it from the style for good; unlinking a carousel keeps the carousel. Returns the style as get_style gives it, without images, and failed: each step that did not apply, with its field, id and error. Every step is safe to repeat.",
    editStyleInput,
    { cost: 'free', annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: true }, brand: byStyleId },
    (actor, input) => editStyle(actor, input),
  ),
  makeTool(
    'delete_style',
    'Permanently deletes a carousel style with its reference images and its links to inspiration and Glendy-made carousels. The carousels and uploads themselves stay. This cannot be undone. Deleting a style that is already gone returns ok.',
    deleteStyleInput.extend({ styleId: deleteStyleInput.shape.styleId.describe('The style, by id (from list_styles).') }),
    { cost: 'free', annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: byStyleId },
    (actor, input) => deleteStyle(actor, input),
  ),
  makeTool(
    'list_convertible_posts',
    "Lists the brand's synced social posts that can be converted into carousels.",
    listConvertiblePostsInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byOptionalBrand },
    (actor, input) => listConvertiblePosts(actor, input),
  ),
  makeTool(
    'sync_posts',
    'Starts a fresh import of posts and metrics from the brand\'s connected Instagram, TikTok and Facebook accounts, in the background. Each account comes back as started, joins the sync already running, or recent when it was synced in the last 5 minutes (nothing starts then), or failed when its last sync failed in the last 5 minutes or could not start. Poll list_post_syncs with the returned syncIds until each is complete or failed, then read posts with list_convertible_posts.',
    syncPostsInput.extend({
      brandId: syncPostsInput.shape.brandId.describe("Brand id. Omit to use the account's first brand."),
      accountId: syncPostsInput.shape.accountId.describe('One account, by accountId from list_convertible_posts. Omit to sync every connected account with View posts.'),
    }),
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: true }, brand: byOptionalBrand },
    (actor, input) => syncPosts(actor, input),
  ),
  makeTool(
    'list_post_syncs',
    'Reads where each post sync stands from the ledger: running, complete or failed (with a short error code), its trigger, start and finish times, and the account\'s lastSyncedAt. Accounts you cannot see are left out.',
    listPostSyncsInput.extend({ syncIds: listPostSyncsInput.shape.syncIds.describe('syncId values sync_posts returned.') }),
    // Only list_brands may be unmetered, so this resolves the first owned brand; the read itself is scoped by account ownership.
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: (actor) => byOptionalBrand(actor, {}) },
    (actor, input) => listPostSyncs(actor, input),
  ),
  makeTool(
    'list_conversions',
    "Lists the brand's video conversions newest first.",
    listConversionsInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byOptionalBrand },
    (actor, input) => listConversions(actor, input),
  ),
  makeTool(
    'get_conversion',
    "Reads a video conversion: its processing status, its source post's assets, its storyboard sheets, and videoId (for get_transcript).",
    getConversionInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byConversionId },
    async (actor, input) => {
      const result = await getConversion(actor, input)
      if (!result.ok) return result
      const { transcript: _transcript, ...rest } = result
      return { ...rest, videoId: result.assets.find((a) => a.role === 'video' && a.ordinal === 0)?.id ?? null }
    },
  ),
  makeTool(
    'convert_post',
    'Starts a carousel from a synced video post: makes a blank board for you to design on, and downloads and transcribes the video in the background. Answers at once with the board\'s carouselId and its url: open the url in a browser, or send it to the creator, before you do anything else, so they can watch. Then poll get_carousel until videoStatus is "ready", and read get_transcript. Calling again returns the same board, and retries a video that failed. A video converted before can come back with a board that has slides on it: to start over, send a new requestId.',
    convertPostToBoardInput.extend({
      brandId: convertPostToBoardInput.shape.brandId.describe("Brand id. Omit to use the account's first brand."),
      postId: convertPostToBoardInput.shape.postId.describe('The post, by id (from list_convertible_posts).'),
      requestId: convertPostToBoardInput.shape.requestId.describe('A UUID that names the board: the same one returns the same board, and a new one adds another board for the same video. Omit to get the newest board the video has, or its first.'),
      plannedDay: convertPostToBoardInput.shape.plannedDay.describe('The day the creator plans to post a new board, YYYY-MM-DD in their time zone. For a board that exists, use set_planned_day.'),
    }),
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: true }, brand: byOptionalBrand },
    async (actor, input) => {
      const result = await convertPostToBoard(actor, input)
      if (!result.ok) return result
      const { conversion, carouselId } = result
      return { ok: true, conversionId: conversion.id, carouselId, url: carouselUrl(conversion.id, carouselId), videoStatus: conversion.status }
    },
  ),
  makeTool(
    'generate_carousel',
    'Starts AI carousel draft generation from an already-ready video conversion. Poll get_carousel until status leaves "generating".',
    generateCarouselMcpInput,
    { cost: 'model', annotations: { idempotentHint: true, openWorldHint: false }, brand: byConversionId },
    (actor, input) => generateCarousel(actor, input),
  ),
  makeTool(
    'retry_carousel',
    'Retries a failed AI carousel draft generation.',
    retryCarouselMcpInput,
    { cost: 'model', annotations: { openWorldHint: false }, brand: byCarouselId },
    (actor, input) => generateCarousel(actor, input),
  ),
  makeTool(
    'export_carousel',
    'Starts rendering finalized carousel slides to JPEGs, 1080 px on the short side (16:9 is 1920 × 1080), and a zip archive. Poll get_export until status leaves "rendering". Download URLs accept the same Bearer token.',
    exportCarouselInput,
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId },
    async (actor, input) => {
      const result = await exportCarousel(actor, input)
      return result.ok ? { ok: true, export: withAbsoluteExportUrls(result.export) } : result
    },
  ),
  makeTool(
    'get_export',
    'Reads an export job status and, once ready, its absolute JPEG image URLs and zip URL (downloadable with your Bearer token).',
    getExportInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byExportId },
    async (actor, input) => {
      const result = await getExport(actor, input)
      return result.ok ? { ok: true, export: withAbsoluteExportUrls(result.export) } : result
    },
  ),
  makeTool(
    'request_media_upload',
    "Starts uploads of up to 20 files from your local disk (files), and of videos at public URLs (videoUrls). Files can be images (JPEG, PNG, WebP, GIF or AVIF, max 10 MiB each) into the brand's Uploads library, and videos (MP4 or MOV, max 1 GiB each) to publish with schedule_post. An image gets one signed PUT URL: PUT the file right away, since it expires in 15 minutes, and send the returned headers exactly as given, because the URL takes only the file's declared type and exact size. curlExample is the real command for the first image. A video goes up in parts: run its uploadCommand, or PUT each partBytes slice (the last is shorter) to partUrl with {partNumber} counted from 1; a part can be sent again, until expiresAt. The files go straight to storage and never pass through the MCP. A video in videoUrls needs nothing sent: Glendy downloads it. Then call finalize_media_upload with the uploadTokens. Give carouselId for that carousel's brand, or brandId, or neither for the first brand.",
    requestMediaUploadInput.extend({ carouselId: uploadCarouselId }),
    { cost: 'free', annotations: { openWorldHint: true }, brand: byBrandTarget },
    (actor, input) => inUploadBrand(actor, input, (target) => requestMediaUpload(actor, target)),
  ),
  makeTool(
    'finalize_media_upload',
    "Finishes the uploads request_media_upload started: files you PUT, and videos Glendy downloads from videoUrls. Glendy checks each file's real bytes and gives each token its own result. An image joins the brand's Uploads library: an uploadId, usable at once as a photoId in create_frame and update_frame, or an error (not_uploaded, expired, size_mismatch, invalid_image, not_found); Glendy names and indexes it for list_uploads in the background. A video gets a mediaId for list_post_targets and schedule_post, with its length and size, or an error (not_uploaded with the missingParts to send, bad_part: send every part again, invalid_video, not_found, or processing_failed: finalize again). A video from videoUrls can also answer in_progress (still downloading after a 20 second wait: finalize again), fetch_failed (the link did not work, or its host was down), blocked_url (not a public HTTPS link) or too_large; these and invalid_video are final for that token, so call request_media_upload again to try the link again. Finalizing a token again returns the same id.",
    finalizeMediaUploadInput,
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byUploadTokens },
    (actor, input) => finalizeMediaUpload(actor, input),
  ),
  ...SLIDE_COMMENT_TOOLS,
  ...WALLET_TOOLS,
  ...AUTO_REPLY_TOOLS,
  ...VIDEO_TOOLS,
]

export const MCP_TOOLS: readonly McpTool[] = [
  ...MCP_ONLY_TOOLS,
  ...CAROUSEL_TOOLS.map((tool) => {
    const meta = CAROUSEL_TOOL_META[tool.name]
    if (!meta) throw new Error(`Missing CAROUSEL_TOOL_META entry for ${tool.name}`)
    return { tool, ...meta }
  }),
]

const TOOL_MAP = new Map(MCP_TOOLS.map((entry) => [entry.tool.name, entry]))

export type McpToolDescriptor = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: McpToolAnnotations
}

const CREATE_CAROUSEL_EXTERNAL_ONLY_DESCRIPTION =
  'Creates a draft carousel on a freeform board with one empty linked slide, ready for frames, layers, and slides; with uploadIds, one slide per upload instead.'
const CREATE_CAROUSEL_HOSTED_AI_FIELDS = new Set(['styleId', 'topic'])

let cachedAllDescriptors: McpToolDescriptor[] | undefined
let cachedExternalOnlyDescriptors: McpToolDescriptor[] | undefined

/** Tool definitions formatted for MCP `tools/list`: hosted AI tools only while hosted AI is on, wallet tools only while billing is. */
export function listMcpTools(): McpToolDescriptor[] {
  const tools = describeTools()
  return billingEnabled() ? tools : tools.filter((tool) => !WALLET_TOOL_NAMES.has(tool.name))
}

function describeTools(): McpToolDescriptor[] {
  if (hostedAiEnabled()) {
    if (!cachedAllDescriptors) {
      cachedAllDescriptors = MCP_TOOLS.map(({ tool, annotations }) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: toolInputSchema(tool.input),
        annotations,
      }))
    }
    return cachedAllDescriptors
  }
  if (!cachedExternalOnlyDescriptors) {
    cachedExternalOnlyDescriptors = MCP_TOOLS.filter((entry) => entry.cost !== 'model').map(({ tool, annotations }) =>
      tool.name === 'create_carousel'
        ? {
            name: tool.name,
            description: CREATE_CAROUSEL_EXTERNAL_ONLY_DESCRIPTION,
            inputSchema: toolInputSchema(tool.input, CREATE_CAROUSEL_HOSTED_AI_FIELDS),
            annotations,
          }
        : {
            name: tool.name,
            description: tool.description,
            inputSchema: toolInputSchema(tool.input),
            annotations,
          },
    )
  }
  return cachedExternalOnlyDescriptors
}

/** MCP `tools/list` for one user: a flagged tool only with the user's flag. */
export async function listMcpToolsFor(actor: McpActor): Promise<McpToolDescriptor[]> {
  const flags = [...new Set(TOOL_FLAGS.values())]
  const on = await Promise.all(flags.map((flag) => flagEnabledForUser(flag, actor.userId)))
  const off = new Set(flags.filter((_, i) => !on[i]))
  return listMcpTools().filter((tool) => {
    const flag = TOOL_FLAGS.get(tool.name)
    return !flag || !off.has(flag)
  })
}

function hostedAiDisabledResult(name: string): McpToolDispatchResult {
  return {
    kind: 'result',
    cost: 'model',
    isError: true,
    result: {
      ok: false,
      error: 'hosted_ai_disabled',
      tool: name,
      message:
        name === 'create_carousel'
          ? 'Creating a carousel with styleId uses glendy hosted AI and is disabled. Call create_carousel without styleId and build slides with your own agent.'
          : `${name} uses glendy hosted AI and is currently disabled. Build and edit slides directly with your own agent instead.`,
    },
  }
}

export type McpToolDispatchResult =
  | { kind: 'unknown_tool' }
  | { kind: 'result'; result: Record<string, unknown>; content?: readonly McpContent[]; isError: boolean; cost: McpToolCost }

/**
 * Single execution choke point for every MCP `tools/call`.
 */
export async function executeMcpTool(actor: McpActor, name: string, rawArgs: unknown): Promise<McpToolDispatchResult> {
  const entry = TOOL_MAP.get(name)
  if (!entry) return { kind: 'unknown_tool' }
  // Without its flag a tool doesn't exist: no metering, no parse, the same answer as a made-up name.
  const flag = TOOL_FLAGS.get(name)
  if (flag && !(await flagEnabledForUser(flag, actor.userId))) return { kind: 'unknown_tool' }
  if (WALLET_TOOL_NAMES.has(name) && !billingEnabled()) return { kind: 'unknown_tool' }
  if (entry.cost === 'model' && !hostedAiEnabled()) {
    return hostedAiDisabledResult(name)
  }
  const parsed = entry.tool.input.safeParse(rawArgs ?? {})
  if (!parsed.success) {
    return {
      kind: 'result',
      cost: typeof entry.cost === 'string' ? entry.cost : 'free',
      isError: true,
      result: invalidInput(zodIssues(parsed.error, rawArgs ?? {})),
    }
  }
  const cost = typeof entry.cost === 'string' ? entry.cost : entry.cost(parsed.data as never)
  if (cost === 'model' && !hostedAiEnabled()) {
    return hostedAiDisabledResult(name)
  }
  let admitted: AdmittedAgentCall | null = null
  if (billingEnabled()) {
    if (entry.brand !== 'none') {
      const resolved = await entry.brand(actor, parsed.data as never)
      if (resolved.kind === 'error') {
        return { kind: 'result', cost, isError: true, result: resolved.result }
      }
      if (resolved.kind === 'brand') {
        // Brand resolvers only return brands the actor owns, so the free allowance charged is the brand owner's.
        const admission = await admitAgentCall(actor, resolved.brandId)
        if (!admission.ok) {
          const billingUrl = absoluteUrl(`/billing?brand=${encodeURIComponent(resolved.brandId)}`)
          const price = `$${CALL_PLAN_UNIT_CENTS / 100}/mo`
          const unit = formatCalls(CALLS_PER_PLAN_UNIT)
          const message =
            admission.error === 'monthly_limit_reached'
              ? `This brand used all ${formatCalls(admission.limit)} monthly MCP calls (${formatCalls(admission.used)} / ${formatCalls(admission.limit)}). Add a unit (+${price} per ${unit} calls) at ${billingUrl}.`
              : `${formatCalls(admission.used)} / ${formatCalls(admission.limit)} free MCP calls used this week. They reset Monday 00:00 UTC (${admission.resetsAt}). Subscribe at ${billingUrl} (${price} for ${unit} MCP calls/mo per brand).`
          return { kind: 'result', cost, isError: true, result: { ...admission, brandId: resolved.brandId, remaining: 0, billingUrl, message } }
        }
        admitted = admission.call
      }
    }
  }
  const answer = await runTool(entry, actor, name, parsed.data, cost)
  // Failed calls don't count: settling a failure gives back the slot the call was admitted with.
  if (admitted) await settleAgentCall(admitted, !answer.isError)
  return answer
}

async function runTool(
  entry: NonNullable<ReturnType<typeof TOOL_MAP.get>>,
  actor: McpActor,
  name: string,
  data: unknown,
  cost: McpToolCost,
): Promise<Extract<McpToolDispatchResult, { kind: 'result' }>> {
  let ran: Awaited<ReturnType<typeof entry.tool.run>>
  try {
    ran = await entry.tool.run(actor, data as never, {})
  } catch (error) {
    // A throw would answer HTTP 500, which MCP clients and proxies show as a bad gateway with no tool result.
    console.error('MCP tool threw', { tool: name, error })
    captureServerException(error, 'mcp_tool', { tool: name })
    return { kind: 'result', cost, isError: true, result: { ok: false, error: 'internal_error' } }
  }
  const output = isImageResult(ran) ? withContent(ran.result, ran.images.map(imageContent)) : explained(data, ran)
  if (isRichResult(output)) {
    return { kind: 'result', cost, isError: output.result.ok === false, result: output.result, content: output.content }
  }
  const json = output as Record<string, unknown>
  return { kind: 'result', cost, isError: json.ok === false, result: json }
}
