// MCP tool catalog and single execution choke point. Reuses the carousel board/slide tools from
// src/server/carousel/tools.ts and layers brand, carousel lifecycle, style, conversion, and export tools on top.
// Every MCP tools/call flows through executeMcpTool so later PRs can enforce weekly quotas and BYOM rules in one place.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { Aspect } from '#/lib/carousel-doc'
import { MAX_REQUEST_CHARS } from '#/lib/carousel'
import { listBrands } from '#/server/brands'
import { createStyledScratchCarousel } from '#/server/carousel/scratch'
import {
  createScratchCarousel,
  cutFrame,
  cutFrameInput,
  deleteCarousel,
  deleteCarouselInput,
  generateCarousel,
  getCarousel,
  getCarouselInput,
  listCarouselRevisions,
  listCarouselRevisionsInput,
  listCarousels,
  listCarouselsInput,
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
import { listCarouselPhotos, listCarouselPhotosInput } from '#/server/carousel/library-photos'
import { getCarouselPhotoImage, getCarouselPhotoInput } from '#/server/carousel/photos'
import { previewFrame, previewFrameInput } from '#/server/carousel/preview'
import { TOOLS as CAROUSEL_TOOLS, type CarouselTool } from '#/server/carousel/tools'
import { getUploadImage, getUploadImageInput } from '#/server/library/assets'
import { uploadMedia, uploadMediaInput } from '#/server/library/upload-media'
import { getStyle, getStyleImage, getStyleImageInput, getStyleImages, getStyleInput, listStyles, listStylesInput } from '#/server/styles/styles'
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
}

const makeTool = <I extends z.ZodObject>(
  name: string,
  description: string,
  input: I,
  options: { cost: McpTool['cost']; annotations: McpToolAnnotations },
  run: (actor: McpActor, input: z.infer<I>) => Promise<unknown>,
): McpTool => ({
  tool: { name, description, input, run: run as unknown as CarouselTool['run'] },
  cost: options.cost,
  annotations: options.annotations,
})

export const CAROUSEL_TOOL_META: Record<string, { cost: McpToolCost; annotations: McpToolAnnotations }> = {
  get_carousel: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
  read_transcript: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
  find_uploads: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
  create_frame: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false } },
  update_frame: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false } },
  set_carousel_slide: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false } },
  edit_carousel: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false } },
  duplicate_carousel: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false } },
  undo_carousel: { cost: 'free', annotations: { openWorldHint: false } },
  redo_carousel: { cost: 'free', annotations: { openWorldHint: false } },
  remove_captions: { cost: 'model', annotations: { openWorldHint: false } },
  get_brand_kit: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
  update_brand_kit: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false } },
  get_photo_edit: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
  list_post_targets: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
  schedule_post: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: true } },
  list_posts: { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
  reschedule_post: { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false } },
  cancel_scheduled_post: { cost: 'free', annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false } },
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
  styleId: z.string().min(1).optional().describe("A style id from list_styles. Glendy then designs the first slides in that style (uses AI credits); poll get_carousel_status and get_carousel."),
  topic: z.string().trim().max(500).optional().describe('What the carousel is about. Used with styleId.'),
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

export const LIFECYCLE_TOOLS: readonly McpTool[] = [
  makeTool(
    'list_brands',
    "Lists the user's brands (id and name). Use a brandId in list_carousels, create_carousel, or list_styles, or omit it to default to the first brand.",
    z.object({}),
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
    (actor) => listBrands(actor),
  ),
  makeTool(
    'list_carousels',
    "Lists carousels newest first for a brand (or one conversion), with each carousel's id, status, title, revision, and slideCount.",
    listCarouselsInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
    (actor, input) => listCarousels(actor, input),
  ),
  makeTool(
    'create_carousel',
    'Creates a draft carousel on a freeform board with one empty linked slide, ready for frames, layers, and slides. With styleId (and optionally topic), Glendy also starts designing it in that style, which uses AI credits and returns an askId.',
    createCarouselMcpInput,
    { cost: (input: z.infer<typeof createCarouselMcpInput>) => (input.styleId ? 'model' : 'free'), annotations: { idempotentHint: true, openWorldHint: false } },
    (actor, { styleId, ...input }) => (styleId ? createStyledScratchCarousel(actor, { ...input, styleId }) : createScratchCarousel(actor, input)),
  ),
  makeTool(
    'get_carousel_status',
    'Reads carousel metadata, status ("generating", "draft", or "failed"), revision, errorCode, and live progress without returning the full layer tree.',
    getCarouselInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
    async (actor, input) => {
      const result = await getCarousel(actor, input)
      return result.ok ? { ok: true, carousel: result.carousel } : result
    },
  ),
  makeTool(
    'delete_carousel',
    'Permanently deletes a carousel and its revisions/exports. Idempotent.',
    deleteCarouselInput,
    { cost: 'free', annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false } },
    (actor, input) => deleteCarousel(actor, input),
  ),
  makeTool(
    'list_carousel_revisions',
    'Lists recent revisions on a carousel newest first, including actorVia ("web", "system", "mcp") and revision numbers for undo_carousel.',
    listCarouselRevisionsInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
    (actor, input) => listCarouselRevisions(actor, input),
  ),
  makeTool(
    'list_styles',
    "Lists the brand's carousel styles (id, title, instructions preview).",
    listStylesInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
    (actor, input) => listStyles(actor, input),
  ),
  makeTool(
    'get_style',
    'Reads one carousel style, its instructions, and its reference images (up to 8 resized JPEG images inline; use get_style_image for any remaining or individual reference).',
    getStyleInput,
    { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false } },
    async (actor, input) => {
      const style = await getStyle(actor, input)
      if (!style.ok) return style
      const refs = await getStyleImages(actor, input)
      if (!refs.ok) return style
      return withContent(
        { ok: true, style: style.style, imagesIncluded: refs.images.length, imagesOmitted: refs.omitted },
        refs.images.map(imageContent),
      )
    },
  ),
  makeTool(
    'get_style_image',
    'Fetches one reference image from a carousel style (an uploaded/starter style image, an inspiration carousel slide, or a selected slide of a Glendy-made carousel) as an image.',
    getStyleImageInput,
    { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false } },
    async (actor, input) => {
      const result = await getStyleImage(actor, input)
      if (!result.ok) return result
      return withContent({ ok: true, styleId: result.styleId, reference: result.reference }, [imageContent(result.image)])
    },
  ),
  makeTool(
    'get_upload',
    "Reads a brand library upload's metadata and returns the resized image so you can inspect it visually.",
    getUploadImageInput,
    { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false } },
    async (actor, input) => {
      const result = await getUploadImage(actor, input)
      if (!result.ok) return result
      return withContent({ ok: true, upload: result.upload }, [imageContent(result.image)])
    },
  ),
  makeTool(
    'list_convertible_posts',
    "Lists the brand's synced social posts that can be converted into carousels.",
    listConvertiblePostsInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
    (actor, input) => listConvertiblePosts(actor, input),
  ),
  makeTool(
    'list_conversions',
    "Lists the brand's video conversions newest first.",
    listConversionsInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
    (actor, input) => listConversions(actor, input),
  ),
  makeTool(
    'get_conversion',
    'Reads a video conversion, its processing status, transcript, and storyboard sheets.',
    getConversionInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
    (actor, input) => getConversion(actor, input),
  ),
  makeTool(
    'convert_post',
    'Starts converting a synced post or pasted TikTok/Instagram video URL into a carousel (runs server-side transcription and AI drafting). Poll get_conversion and get_carousel_status.',
    convertPostInput,
    { cost: 'model', annotations: { openWorldHint: true } },
    (actor, input) => convertPost(actor, input),
  ),
  makeTool(
    'generate_carousel',
    'Starts AI carousel draft generation from an already-ready video conversion. Poll get_carousel_status until status leaves "generating".',
    generateCarouselMcpInput,
    { cost: 'model', annotations: { idempotentHint: true, openWorldHint: false } },
    (actor, input) => generateCarousel(actor, input),
  ),
  makeTool(
    'retry_carousel',
    'Retries a failed AI carousel draft generation.',
    retryCarouselMcpInput,
    { cost: 'model', annotations: { openWorldHint: false } },
    (actor, input) => generateCarousel(actor, input),
  ),
  makeTool(
    'list_carousel_photos',
    'Lists photos already attached to a carousel conversion (video frames, edits, and imported uploads).',
    listCarouselPhotosInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
    (actor, input) => listCarouselPhotos(actor, input),
  ),
  makeTool(
    'get_carousel_photo',
    'Fetches a carousel or conversion photo (video frame, edit, or imported upload) by photoId and returns the resized image.',
    getCarouselPhotoInput,
    { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false } },
    async (actor, input) => {
      const result = await getCarouselPhotoImage(actor, input)
      if (!result.ok) return result
      return withContent({ ok: true, photo: result.photo }, [imageContent(result.image)])
    },
  ),
  makeTool(
    'cut_frame',
    "Cuts (or reuses) a still frame at `timeMs` from the carousel's source video and returns its photoId.",
    cutFrameInput,
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false } },
    (actor, input) => cutFrame(actor, input),
  ),
  makeTool(
    'upload_media',
    "Uploads a JPEG, PNG, WebP, GIF, or AVIF image into the brand's Uploads library from inline base64 (max 4 MiB) or a public HTTPS URL (max 10 MiB). Returns an uploadId usable immediately in create_frame and update_frame, and queues Glendy's naming and semantic search indexing for find_uploads.",
    uploadMediaInput,
    { cost: 'free', annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true } },
    (actor, input) => uploadMedia(actor, input),
  ),
  makeTool(
    'preview_frame',
    'Renders one board frame or Final Carousel slide through the export renderer at half size and returns it as an image. Provide either frameId or 1-based slide, not both.',
    previewFrameInput,
    { cost: 'free', annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false } },
    async (actor, input) => {
      const result = await previewFrame(actor, input)
      if (!result.ok) return result
      const { data, mimeType, ...meta } = result
      return withContent({ ...meta, mimeType }, [imageContent({ bytes: data, mimeType })])
    },
  ),
  makeTool(
    'export_carousel',
    'Starts rendering finalized carousel slides to 1080px JPEGs and a zip archive. Poll get_export until status leaves "rendering". Download URLs accept the same Bearer token.',
    exportCarouselInput,
    { cost: 'free', annotations: { idempotentHint: true, openWorldHint: false } },
    async (actor, input) => {
      const result = await exportCarousel(actor, input)
      return result.ok ? { ok: true, export: withAbsoluteExportUrls(result.export) } : result
    },
  ),
  makeTool(
    'get_export',
    'Reads an export job status and, once ready, its absolute JPEG image URLs and zip URL (downloadable with your Bearer token).',
    getExportInput,
    { cost: 'free', annotations: { readOnlyHint: true, openWorldHint: false } },
    async (actor, input) => {
      const result = await getExport(actor, input)
      return result.ok ? { ok: true, export: withAbsoluteExportUrls(result.export) } : result
    },
  ),
]

export const MCP_TOOLS: readonly McpTool[] = [
  ...LIFECYCLE_TOOLS,
  ...CAROUSEL_TOOLS.map((tool) => ({
    tool,
    ...(CAROUSEL_TOOL_META[tool.name] ?? { cost: 'free' as const, annotations: { openWorldHint: false } }),
  })),
]

const TOOL_MAP = new Map(MCP_TOOLS.map((entry) => [entry.tool.name, entry]))

export type McpToolDescriptor = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: McpToolAnnotations
}

let cachedDescriptors: McpToolDescriptor[] | undefined

/** Tool definitions formatted for MCP `tools/list`, using Zod v4 input schemas (`io: 'input'`) so defaults stay optional. */
export function listMcpTools(): McpToolDescriptor[] {
  if (!cachedDescriptors) {
    cachedDescriptors = MCP_TOOLS.map(({ tool, annotations }) => {
      const { $schema: _s, ...schema } = z.toJSONSchema(tool.input, { io: 'input', target: 'draft-2020-12' }) as Record<string, unknown>
      return { name: tool.name, description: tool.description, inputSchema: schema, annotations }
    })
  }
  return cachedDescriptors
}

export type McpToolDispatchResult =
  | { kind: 'unknown_tool' }
  | { kind: 'result'; result: Record<string, unknown>; content?: readonly McpContent[]; isError: boolean; cost: McpToolCost }

/**
 * Single execution choke point for every MCP `tools/call`.
 * Later PRs hook weekly MCP call quotas (PR 3) and BYOM gating (PR 4) right here.
 */
export async function executeMcpTool(actor: McpActor, name: string, rawArgs: unknown): Promise<McpToolDispatchResult> {
  const entry = TOOL_MAP.get(name)
  if (!entry) return { kind: 'unknown_tool' }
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
  const quota = await consumeMcpCall(actor)
  if (!quota.ok) {
    return { kind: 'result', cost, isError: true, result: quota }
  }
  const output = await entry.tool.run(actor, parsed.data as never, {})
  if (isRichResult(output)) {
    return { kind: 'result', cost, isError: output.result.ok === false, result: output.result, content: output.content }
  }
  const json = output as Record<string, unknown>
  return { kind: 'result', cost, isError: json.ok === false, result: json }
}
