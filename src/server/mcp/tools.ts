// MCP tool catalog and single execution choke point. Reuses the carousel board/slide tools from
// src/server/carousel/tools.ts and layers brand, carousel lifecycle, style, conversion, and export tools on top.
// Every MCP tools/call flows through executeMcpTool so later PRs can enforce weekly quotas and BYOM rules in one place.
import { env, waitUntil } from 'cloudflare:workers'
import { z } from 'zod'
import { Aspect } from '#/lib/carousel-doc'
import { CALL_PLAN_UNIT_CENTS, CALLS_PER_PLAN_UNIT, formatCalls, MIN_CALL_PACK_CENTS } from '#/lib/billing'
import { MAX_REQUEST_CHARS } from '#/lib/carousel'
import { consumeBrandAgentCall } from '#/server/billing/agent-calls'
import { agentCallsEnabled, byomEnabled, hostedMcpAiEnabled } from '#/server/billing/flags'
import { admitPlanCall, sendCallLimitAlert } from '#/server/billing/call-plan'
import { recordAgentCall, type AgentCallPlan } from '#/server/billing/weekly-usage'
import { listBrands } from '#/server/brands'
import { createStyledScratchCarousel } from '#/server/carousel/scratch'
import {
  createScratchCarousel,
  createScratchCarouselInput,
  deleteCarousel,
  deleteCarouselInput,
  generateCarousel,
} from '#/server/carousel/carousels'
import {
  convertPost,
  convertPostInput,
  getConversion,
  getConversionInput,
  listConversions,
  listConversionsInput,
  listConvertiblePosts,
  listConvertiblePostsInput,
} from '#/server/carousel/conversions'
import { exportCarousel, exportCarouselInput, getExport, getExportInput, type ExportView } from '#/server/carousel/exports'
import { inUploadBrand, isImageResult, TOOLS as CAROUSEL_TOOLS, toolInputSchema, uploadCarouselId, type CarouselTool } from '#/server/carousel/tools'
import { finalizeMediaUpload, finalizeMediaUploadInput, requestMediaUpload, requestMediaUploadInput } from '#/server/library/media-upload'
import { listPostSyncs, listPostSyncsInput, syncPosts, syncPostsInput } from '#/server/sync/refresh'
import { editStyle, editStyleInput } from '#/server/styles/edit'
import { createStyle, deleteStyle, deleteStyleInput, listStyles, listStylesInput, restoreStarters, restoreStartersInput } from '#/server/styles/styles'
import {
  byBrandTarget,
  byCarouselId,
  byConversionId,
  byExportId,
  byListCarousels,
  byOptionalBrand,
  byPhotoEditId,
  byPhotoId,
  byPublishPostId,
  byStyleId,
  byUploadId,
  byUploadIds,
  byUploadTarget,
  byUploadTokens,
  byVideoId,
  type ToolBrandResolver,
} from './brand-of'
import type { McpActor } from './oauth'
import { imageContent, isRichResult, withContent, type McpContent } from './protocol'
import { consumeMcpCall } from './quota'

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

export const CAROUSEL_TOOL_META: Record<string, { cost: McpToolCost; annotations: McpToolAnnotations; brand: ToolBrandResolver }> = {
  get_carousel: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  list_carousels: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byListCarousels as ToolBrandResolver },
  import_frames: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  get_transcript: { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }, brand: byVideoId as ToolBrandResolver },
  list_uploads: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byBrandTarget as ToolBrandResolver },
  update_upload: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byUploadId as ToolBrandResolver },
  delete_uploads: { cost: 'free', annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: byUploadIds as ToolBrandResolver },
  create_frame: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  update_frame: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  update_carousel: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  duplicate_carousel: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  undo_carousel: { cost: 'free', annotations: { openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  redo_carousel: { cost: 'free', annotations: { openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  remove_captions: { cost: 'model', annotations: { openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  get_brand_kit: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byBrandTarget as ToolBrandResolver },
  get_style: { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }, brand: byStyleId as ToolBrandResolver },
  update_brand_kit: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byBrandTarget as ToolBrandResolver },
  upload_media: { cost: 'free', annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true }, brand: byUploadTarget as ToolBrandResolver },
  draft_caption: { cost: 'model', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  get_photo_edit: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byPhotoEditId as ToolBrandResolver },
  list_carousel_photos: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  cut_frame: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  list_carousel_revisions: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  get_photo: { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }, brand: byPhotoId as ToolBrandResolver },
  get_frame: { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  list_post_targets: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  schedule_post: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: true }, brand: byCarouselId as ToolBrandResolver },
  list_posts: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: byCarouselId as ToolBrandResolver },
  reschedule_post: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byPublishPostId as ToolBrandResolver },
  cancel_scheduled_post: { cost: 'free', annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: byPublishPostId as ToolBrandResolver },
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
  aspect: Aspect.default('4:5').describe('Aspect ratio: "4:5", "1:1", or "9:16".'),
  requestId: z.uuid().optional().describe('Optional UUID idempotency key so retries return the same carousel.'),
  styleId: z.string().min(1).optional().describe("A style id from list_styles. Glendy then designs the first slides in that style (uses AI credits); poll get_carousel."),
  topic: z.string().trim().max(500).optional().describe('What the carousel is about. Used with styleId.'),
  uploadIds: createScratchCarouselInput.shape.uploadIds.describe('Uploads (ids from list_uploads) to start from: one slide per upload in this order, each filled with its photo.'),
})

const generateCarouselMcpInput = z.object({
  conversionId: z.string().min(1).describe('Prepared video conversion id.'),
  aspect: Aspect.optional().describe('Aspect ratio: "4:5", "1:1", or "9:16".'),
  requestId: z.uuid().optional().describe('Optional UUID idempotency key.'),
  message: z.string().trim().min(1).max(MAX_REQUEST_CHARS).optional().describe('Optional prompt/direction for the draft.'),
})

const retryCarouselMcpInput = z.object({
  carouselId: z.string().min(1).describe('Failed carousel id to retry generating.'),
})

/**
 * Tools only MCP clients get. The board chat works on its open carousel, so account-wide tools stay out of it, and it
 * has no local disk, so neither do the signed upload tools.
 */
export const MCP_ONLY_TOOLS: readonly McpTool[] = [
  makeTool(
    'list_brands',
    "Lists the user's brands (id and name). Use a brandId in list_carousels, create_carousel, or list_styles, or omit it to default to the first brand.",
    z.object({}),
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false }, brand: 'none' },
    (actor) => listBrands(actor),
  ),
  makeTool(
    'create_carousel',
    'Creates a draft carousel on a freeform board with one empty linked slide, ready for frames, layers, and slides; with uploadIds, one slide per upload instead. With styleId (and optionally topic), Glendy also starts designing it in that style and returns an askId.',
    createCarouselMcpInput,
    { cost: (input: z.infer<typeof createCarouselMcpInput>) => (input.styleId ? 'model' : 'free'), annotations: { idempotentHint: true, openWorldHint: false }, brand: byOptionalBrand },
    (actor, { styleId, ...input }) => (styleId ? createStyledScratchCarousel(actor, { ...input, styleId }) : createScratchCarousel(actor, input)),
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
    'Starts converting a synced post or pasted TikTok/Instagram video URL into a carousel (runs server-side transcription and AI drafting). Poll get_conversion and get_carousel.',
    convertPostInput,
    { cost: 'model', annotations: { openWorldHint: true }, brand: byOptionalBrand },
    (actor, input) => convertPost(actor, input),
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
    'Starts rendering finalized carousel slides to 1080px JPEGs and a zip archive. Poll get_export until status leaves "rendering". Download URLs accept the same Bearer token.',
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
    "Starts uploading JPEG, PNG, WebP, GIF, or AVIF files from your local disk into the brand's Uploads library (max 10 MiB each, 20 per call). Returns one signed PUT URL per file: PUT the file right away, since the URLs expire in 15 minutes, and send the returned headers exactly as given, because each URL takes only its file's declared type and exact size. curlExample is the real command for the first file. The file goes straight to storage and never passes through the MCP. Then call finalize_media_upload with the uploadTokens. Give carouselId for that carousel's brand, or brandId, or neither for the first brand.",
    requestMediaUploadInput.extend({ carouselId: uploadCarouselId }),
    { cost: 'free', annotations: { openWorldHint: false }, brand: byUploadTarget },
    (actor, input) => inUploadBrand(actor, input, (target) => requestMediaUpload(actor, target)),
  ),
  makeTool(
    'finalize_media_upload',
    "Adds files you PUT with request_media_upload's URLs to the brand's Uploads library. Glendy checks each file's real bytes and gives each token its own result: an uploadId, usable at once as a photoId in create_frame and update_frame, or an error (not_uploaded, expired, size_mismatch, invalid_image, not_found). Glendy names and indexes each upload for list_uploads in the background. Finalizing a token again returns the same uploadId.",
    finalizeMediaUploadInput,
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false }, brand: byUploadTokens },
    (actor, input) => finalizeMediaUpload(actor, input),
  ),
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

/** Tool definitions formatted for MCP `tools/list`, with hosted AI tools omitted while hosted AI is disabled. */
export function listMcpTools(): McpToolDescriptor[] {
  if (hostedMcpAiEnabled()) {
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
 * Gates hosted-AI tools before metering, then enforces brand-scoped external agent calls (the monthly call plan's
 * limit, else the prepaid balance) or legacy BYOM, and counts each admitted brand call toward the weekly usage monitor.
 */
export async function executeMcpTool(actor: McpActor, name: string, rawArgs: unknown): Promise<McpToolDispatchResult> {
  const entry = TOOL_MAP.get(name)
  if (!entry) return { kind: 'unknown_tool' }
  if (entry.cost === 'model' && !hostedMcpAiEnabled()) {
    return hostedAiDisabledResult(name)
  }
  const parsed = entry.tool.input.safeParse(rawArgs ?? {})
  if (!parsed.success) {
    return {
      kind: 'result',
      cost: typeof entry.cost === 'string' ? entry.cost : 'free',
      isError: true,
      result: {
        ok: false,
        error: 'invalid_input',
        issues: parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
      },
    }
  }
  const cost = typeof entry.cost === 'string' ? entry.cost : entry.cost(parsed.data as never)
  if (cost === 'model' && !hostedMcpAiEnabled()) {
    return hostedAiDisabledResult(name)
  }
  if (agentCallsEnabled()) {
    if (entry.brand !== 'none') {
      const resolved = await entry.brand(actor, parsed.data as never)
      if (resolved.kind === 'error') {
        return { kind: 'result', cost, isError: true, result: resolved.result }
      }
      if (resolved.kind === 'brand') {
        // An entitled plan counts the call against its monthly limit. Once that is spent, or with no plan, the call
        // debits the prepaid balance, and only a brand with neither left is refused.
        const plan = await admitPlanCall(resolved.brandId)
        let admittedAs: AgentCallPlan = { kind: 'payg' }
        if (plan.kind === 'admitted') {
          admittedAs = { kind: 'subscription', units: plan.limit / CALLS_PER_PLAN_UNIT }
        } else {
          const debit = await consumeBrandAgentCall(actor, { brandId: resolved.brandId, tool: name })
          if (!debit.ok) {
            const billingUrl = absoluteUrl(`/billing?brand=${encodeURIComponent(resolved.brandId)}`)
            if (plan.kind === 'none') {
              return {
                kind: 'result',
                cost,
                isError: true,
                result: {
                  ok: false,
                  error: 'out_of_calls',
                  brandId: debit.brandId,
                  remaining: 0,
                  billingUrl,
                  message: `This brand is out of external agent calls. Buy more at ${billingUrl}`,
                },
              }
            }
            waitUntil(sendCallLimitAlert({ brandId: resolved.brandId, periodStartMs: plan.periodStartMs, limit: plan.limit }))
            return {
              kind: 'result',
              cost,
              isError: true,
              result: {
                ok: false,
                error: 'monthly_limit_reached',
                brandId: resolved.brandId,
                used: plan.used,
                limit: plan.limit,
                remaining: 0,
                billingUrl,
                message: `This brand used all ${formatCalls(plan.limit)} monthly MCP calls (${formatCalls(plan.used)} / ${formatCalls(plan.limit)}) and has no pay-as-you-go calls left. Add a monthly unit (+$${CALL_PLAN_UNIT_CENTS / 100}/mo per 1M calls) or buy a pay-as-you-go pack (from $${MIN_CALL_PACK_CENTS / 100}) at ${billingUrl}.`,
              },
            }
          }
          if (plan.kind === 'blocked') admittedAs = { kind: 'spillover', units: plan.limit / CALLS_PER_PLAN_UNIT }
        }
        waitUntil(recordAgentCall(resolved.brandId, admittedAs))
      }
    }
  } else if (byomEnabled()) {
    const quota = await consumeMcpCall(actor)
    if (!quota.ok) {
      return { kind: 'result', cost, isError: true, result: quota }
    }
  }
  let ran: Awaited<ReturnType<typeof entry.tool.run>>
  try {
    ran = await entry.tool.run(actor, parsed.data as never, {})
  } catch (error) {
    // A throw would answer HTTP 500, which MCP clients and proxies show as a bad gateway with no tool result.
    console.error('MCP tool threw', { tool: name, error })
    return { kind: 'result', cost, isError: true, result: { ok: false, error: 'internal_error' } }
  }
  const output = isImageResult(ran) ? withContent(ran.result, ran.images.map(imageContent)) : ran
  if (isRichResult(output)) {
    return { kind: 'result', cost, isError: output.result.ok === false, result: output.result, content: output.content }
  }
  const json = output as Record<string, unknown>
  return { kind: 'result', cost, isError: json.ok === false, result: json }
}
