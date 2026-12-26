// Glendy's board tools: what a creator or agent can do to a carousel, as named tools with zod inputs over the same
// operations the editor calls. Both Glendy's board chat (./ask-agent.ts) and the MCP server (../mcp/tools.ts) derive
// their carousel editing tools directly from TOOLS. Every tool takes the actor and checks ownership through the
// operation it calls. Boxes in agentView are px on the design canvas (./agent-edits.ts).
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { applyAll, Aspect, ASPECTS, availableFramePos, BOARD_ID, type CarouselDoc, Color, DEFAULT_FRAME_BACKGROUND, DEFAULT_TEXT_LETTER_SPACING, DEFAULT_TEXT_LINE_HEIGHT, duplicateFrameOps, finalSlots, findContainer, framePos, HtmlLayer, Id, type Layer, LayerPatch, newId, Op, PHOTO_REF, photoRefs, PhotoLayer, round, ShapeLayer, TextLayer } from '#/lib/carousel-doc'
import { BrandKitSchema } from '#/lib/brand-kit'
import { resolvedShapeStyle } from '#/lib/carousel-shape'
import { addLayoutOps, SLIDE_LAYOUTS } from '#/lib/slide-layouts'
import { getBrandKit, ownedBrand, updateBrandKit } from '#/server/brands'
import { db } from '#/server/db/client'
import { LONGEST_CAPTION } from '#/lib/publish-rules'
import { brand, PLATFORMS, postAsset, videoConversion, videoTranscript } from '#/server/db/schema'
import type { ImageReadError, ModelImage } from '#/server/images'
import { deleteBrandAssets, deleteBrandAssetsInput, getUploadImage, listBrandAssets, listBrandAssetsInput, MAX_ASSET_MATCHES, MAX_ASSET_PAGE, renameUpload, renameUploadInput, searchBrandAssets, type BrandAssetView } from '#/server/library/assets'
import { uploadMedia, uploadMediaInput } from '#/server/library/upload-media'
import { invalidInput, notBoth, oneOf, zodIssues } from '#/server/input-issues'
import { mcpOrigin } from '#/server/mcp/oauth'
import { PageArgs, pageLimit } from '#/server/paging'
import { PUBLISH_TOOLS } from '#/server/publish/tools'
import { explained } from '#/server/refusals'
import { getStyle, styleReferencePage, styleReferencePageInput } from '#/server/styles/styles'
import { expandBoardOps, HIGH_OPS, htmlSlots, landedBatch, type HighOp } from './board-ops'
import { cursor as keysetCursor } from './cursor'
import { canvasHeight, parseSource, pxBox, sourceKey, type PhotoSource } from './agent-edits'
import type { PhotoLookup } from './draft-agent'
import { draftCaption } from './caption'
import { applyCarouselOps, applyPlannedCarouselOps, cutFrame, cutFrames, cutFramesInput, duplicateCarousel, MAX_FRAME_CUTS, frameAt, landedFrames, listCarouselRevisions, listCarouselRevisionsInput, listCarousels, listCarouselsInput, owned, redoCarousel, undoCarousel, type Actor } from './carousels'
import { conversionStatus } from './conversions'
import { importFrames, importFramesInput } from './import-frames'
import { listCarouselPhotos, listCarouselPhotosInput, usePhotoForCarousel as importUploadPhoto } from './library-photos'
import { getPhotoEdit, removeCaptions } from './photo-edits'
import { conversionPhotos, getCarouselPhotoImage, sourceVideo } from './photos'
import { previewFrame, previewFrameInput } from './preview'

type Carousel = { id: string; conversionId: string; brandId: string }

/** The transcript lines of the carousel's video, with their moments. Empty before it is transcribed. */
export async function transcriptOf(conversionId: string) {
  const video = await sourceVideo(conversionId)
  if (!video) return []
  const row = await db.select({ segments: videoTranscript.segments }).from(videoTranscript).where(eq(videoTranscript.assetId, video.assetId)).get()
  return (row?.segments ?? []).map(({ startMs, endMs, text }) => ({ startMs, endMs, text }))
}

/** The video moment, and the line said then, of each of `photoIds` that has one. */
async function photoFacts(conversionId: string, photoIds: string[]) {
  if (photoIds.length === 0) return new Map<string, { timeMs: number | null; said: string | null }>()
  const [rows, lines] = await Promise.all([conversionPhotos(conversionId, photoIds), transcriptOf(conversionId)])
  const said = (t: number | null) => (t === null ? null : (lines.find((l) => t >= l.startMs && t < l.endMs)?.text ?? null))
  return new Map(rows.map((r) => [r.id, { timeMs: r.timeMs, said: said(r.timeMs) }]))
}

/** The document as an agent reads it: finalized carousel slides, unplaced board frames, and loose elements, with each box in px. */
export async function agentView(c: Carousel, doc: CarouselDoc) {
  const pool = doc.board?.pool ?? []
  const loose = doc.board?.loose.layers ?? []
  const photoIds = [...doc.slides, ...pool]
    .flatMap((s) => s.layers)
    .concat(loose)
    .flatMap((l) => (l.type === 'photo' ? [l.photoId] : []))
  const facts = await photoFacts(c.conversionId, photoIds)
  const layerView = (l: CarouselDoc['slides'][number]['layers'][number]) => {
    const common = { id: l.id, type: l.type, ...pxBox(l, doc.aspect), rotation: l.rotation, opacity: l.opacity }
    if (l.type === 'photo')
      return {
        ...common,
        photoId: l.photoId,
        crop: l.crop,
        cornerRadius: l.cornerRadius ?? 0,
        flipX: l.flipX ?? false,
        flipY: l.flipY ?? false,
        brightness: l.brightness ?? 0,
        contrast: l.contrast ?? 0,
        saturation: l.saturation ?? 0,
        ...(facts.get(l.photoId) ?? { timeMs: null, said: null }),
      }
    if (l.type === 'html') return { ...common, name: l.name, html: l.html, ...htmlSlots(l.html) }
    if (l.type === 'text')
      return {
        ...common,
        text: l.text,
        font: l.font,
        size: l.size,
        weight: l.weight,
        align: l.align,
        color: l.color,
        outline: l.outline,
        background: l.background,
        lineHeight: l.lineHeight ?? DEFAULT_TEXT_LINE_HEIGHT,
        letterSpacing: l.letterSpacing ?? DEFAULT_TEXT_LETTER_SPACING,
      }
    const { fill, stroke, strokeWidth, radius } = resolvedShapeStyle(l)
    return { ...common, shape: l.shape, fill, stroke, strokeWidth, ...(l.shape === 'rect' && { radius }) }
  }
  const slots = finalSlots(doc)
  return {
    title: doc.title,
    aspect: doc.aspect,
    canvas: { width: 1080, height: canvasHeight(doc.aspect) },
    slots,
    slides: doc.slides.map((s, i) => ({
      id: s.id,
      number: (slots.indexOf(s.id) >= 0 ? slots.indexOf(s.id) : i) + 1,
      background: s.background ?? DEFAULT_FRAME_BACKGROUND,
      pos: framePos(doc, s.id),
      layers: s.layers.map(layerView),
    })),
    frames: pool.map((s) => ({
      id: s.id,
      background: s.background ?? DEFAULT_FRAME_BACKGROUND,
      pos: framePos(doc, s.id),
      layers: s.layers.map(layerView),
    })),
    looseLayers: loose.map(layerView),
  }
}

/**
 * The photo each source names, as a carousel photo: a frame of the video (cut once, then reused), a copy of an upload,
 * or a photo the carousel's video already has. A source that fails is left out.
 */
export async function resolvePhotos(actor: Actor, c: Carousel, sources: PhotoSource[]): Promise<PhotoLookup> {
  const unique = new Map(sources.flatMap((s) => (sourceKey(s) ? [[sourceKey(s) as string, parseSource(s)] as const] : [])))
  const ids = new Map<string, string>()
  await Promise.all(
    [...unique].map(async ([key, s]) => {
      if (!s) return
      const found = s.kind === 'frame' ? await frameAt(c, s.ms) : s.kind === 'upload' ? await importUploadPhoto(actor, { carouselId: c.id, assetId: s.id }) : { ok: true as const, photoId: s.id }
      if (found.ok) ids.set(key, found.photoId)
    }),
  )
  const rows = await conversionPhotos(c.conversionId, ids.values())
  const sizes = new Map(rows.map((r) => [r.id, r.width > 0 && r.height > 0 ? r.width / r.height : 1]))
  const found = new Map([...ids].flatMap(([key, id]) => (sizes.has(id) ? [[key, { photoId: id, aspect: sizes.get(id) as number }] as const] : [])))
  return (s) => found.get(sourceKey(s) ?? '')
}

/** What the caller knows that the tool's input does not say: the chat ask a version answers, and its words. */
export type ToolContext = { askId?: string; text?: string }

/** A tool with its zod input: Glendy's chat and the MCP server call `run` with the actor. */
export type CarouselTool = { name: string; description: string; input: z.ZodObject; run: (actor: Actor, input: never, ctx: ToolContext) => Promise<unknown> }

/**
 * A tool's input schema as every agent reads it, over MCP and in the board chat: the input shape, so a field with a
 * default is optional. `hidden` drops the fields a surface fills in itself.
 */
export function toolInputSchema(input: z.ZodObject, hidden: ReadonlySet<string> = new Set()): Record<string, unknown> {
  const { $schema: _s, ...schema } = z.toJSONSchema(input, { io: 'input', target: 'draft-2020-12' }) as { $schema?: string; properties?: Record<string, unknown>; required?: string[] }
  if (!hidden.size) return schema
  const shown = (key: string) => !hidden.has(key)
  return { ...schema, properties: Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([key]) => shown(key))), required: (schema.required ?? []).filter(shown) }
}

const tool = <const Name extends string, I extends z.ZodObject>(name: Name, description: string, input: I, run: (actor: Actor, input: z.infer<I>, ctx: ToolContext) => Promise<unknown>) => ({ name, description, input, run })

const IMAGES = Symbol('glendy.tool.images')

/** A tool result that also shows the model images. Each surface turns the images into its own parts: MCP into `image` content blocks, the board chat into stored images the next turn replays. */
export type ImageResult = { readonly [IMAGES]: true; readonly result: Record<string, unknown>; readonly images: readonly ModelImage[] }
export const withImages = (result: Record<string, unknown>, images: readonly ModelImage[]): ImageResult => ({ [IMAGES]: true, result, images })
export const isImageResult = (value: unknown): value is ImageResult => typeof value === 'object' && value !== null && IMAGES in value

/** The most frames or photos one get_frame or get_photo call reads. */
export const MAX_BATCH_READS = 10

const getPhotoInput = z.object({
  photoIds: z.array(z.string().min(1)).min(1).max(MAX_BATCH_READS).optional().describe('Photos, by id: "as_…" or "ph_…". Preferred: check several photos in one call.'),
  photoId: z.string().min(1).optional().describe('One photo, by id: "as_…" or "ph_…".'),
})

const FrameRef = z
  .object({ frameId: previewFrameInput.shape.frameId, slide: previewFrameInput.shape.slide })
  .refine((f) => (f.frameId !== undefined) !== (f.slide !== undefined), { message: 'Provide exactly one of frameId or slide.' })

/** A batch read's answer: one result per item, and the found items' images in the same order. Fails only when every item failed. */
function batchAnswer(key: 'frames' | 'photos', items: Record<string, unknown>[], images: ModelImage[]) {
  const failed = items.find((item) => item.ok === false)
  if (failed && images.length === 0) return { ok: false, error: failed.error, [key]: items }
  return withImages({ ok: true, [key]: items }, images)
}

async function readPhoto(actor: Actor, photoId: string) {
  if (photoId.startsWith('ph_')) {
    const result = await getCarouselPhotoImage(actor, photoId)
    return result.ok ? { ok: true as const, photo: result.photo, image: result.image } : photoError(photoId, result.error)
  }
  if (!photoId.startsWith('as_')) return photoError(photoId, 'bad_format')
  const result = await getUploadImage(actor, { uploadId: photoId })
  return result.ok ? { ok: true as const, photo: result.upload, image: result.image } : photoError(photoId, result.error)
}

/** Renders frames of one carousel, in order, each with the details get_carousel gives it. */
async function readFrames(actor: Actor, carouselId: string, refs: { frameId?: string; slide?: number }[]) {
  const [results, row] = await Promise.all([Promise.all(refs.map((ref) => previewFrame(actor, { carouselId, ...ref }))), owned(actor, carouselId)])
  const view = row?.doc ? await agentView(row, row.doc) : null
  return results.map((result) => {
    if (!result.ok) return result
    if (!view) return { ok: false as const, error: 'not_found' as const }
    const frame = [...view.slides, ...view.frames].find((f) => f.id === result.frameId)
    const { data, mimeType, ...meta } = result
    return {
      ok: true as const,
      details: { ...meta, mimeType, background: frame?.background, pos: frame?.pos, layers: frame?.layers ?? [] },
      image: { bytes: data, mimeType },
    }
  })
}

const carouselId = z.string().min(1).describe('The carousel, by id.')
const photoUploads = (assets: BrandAssetView[]) =>
  assets.filter((a) => a.kind === 'photo').map((a) => ({ uploadId: a.id, name: a.name, width: a.width, height: a.height, carouselCount: a.carouselCount, createdAt: a.createdAt.toISOString() }))
const BrandTarget = z.object({
  carouselId: carouselId.optional().describe('A carousel; its brand. Give this or brandId, not both; omit both for the first brand.'),
  brandId: z.string().min(1).optional().describe('A brand, by id. Give this or carouselId, not both; omit both for the first brand.'),
})

/** The brand a tool targets: the carousel's, the one named, or with neither the user's first brand. */
async function targetBrandId(actor: Actor, input: z.infer<typeof BrandTarget>) {
  if (input.carouselId !== undefined && input.brandId !== undefined) return invalidInput([notBoth(input, 'carouselId', 'brandId')])
  if (input.brandId) return input.brandId
  const brandId = input.carouselId === undefined ? (await ownedBrand(actor.userId))?.id : (await owned(actor, input.carouselId))?.brandId
  return brandId ?? ({ ok: false, error: 'not_found' } as const)
}
export const uploadCarouselId = carouselId.optional().describe('A carousel; upload into its brand. Give this or brandId, not both.')

/** Runs an upload in the brand its input targets: the carousel's, brandId's, or with neither the user's first brand. */
export async function inUploadBrand<I extends { brandId?: string; carouselId?: string }, R>(actor: Actor, { carouselId: id, ...input }: I, run: (input: Omit<I, 'carouselId'>) => Promise<R>) {
  if (id === undefined) return run(input)
  if (input.brandId !== undefined) return invalidInput([notBoth({ carouselId: id, ...input }, 'carouselId', 'brandId')])
  const row = await owned(actor, id)
  return row ? run({ ...input, brandId: row.brandId }) : ({ ok: false, error: 'not_found' } as const)
}
const batchId = z.uuid().optional().describe('Your id for this change. Sending the same id again makes it once.')
/** Why get_photo failed, naming the id asked for, so the agent can fix the id instead of guessing. */
const PHOTO_ERRORS = {
  bad_format: 'is not a photo id. Photo ids start with "as_" (an upload, from list_uploads) or "ph_" (a carousel photo, from get_carousel or list_carousel_photos); frame ids ("sl_…"), layer ids ("ly_…") and the images of a style (get_style shows them) are not photos.',
  not_found: 'is not a photo in your brands: it may be mistyped, deleted, or another account\'s. Find current ids with list_uploads or list_carousel_photos.',
  not_ready: 'is an upload that is not finished yet: call finalize_media_upload with it, then try again.',
  unsupported_type: 'is an upload that is not a photo, so it has no image to show.',
  too_large: 'is too large to show.',
  image_processing_failed: 'could not be resized to show. Try again, or use another photo.',
} as const satisfies Record<ImageReadError | 'not_ready' | 'bad_format', string>
const photoError = (photoId: string, error: keyof typeof PHOTO_ERRORS) => ({ ok: false as const, error, photoId, message: `${JSON.stringify(photoId)} ${PHOTO_ERRORS[error]}` })

const ONE_FRAME_HINT = 'Making more frames? Send them all in one create_frame call: frames takes many, as one revision.'
const layoutId = z.enum(SLIDE_LAYOUTS.map((l) => l.id) as [(typeof SLIDE_LAYOUTS)[number]['id'], ...(typeof SLIDE_LAYOUTS)[number]['id'][]])
/** The ops update_carousel runs, each with its hint in the tool description. The schema and the description both come from these keys. */
const CAROUSEL_OPS: Partial<Record<Op['op'] | 'frame.duplicate' | 'slide.addLayout', string>> = {
  'slide.link': '{slideId: a board frame, toIndex, swap: true replaces the slide there and leaves it on the board, false inserts}',
  'slide.unlink': '{slideId} (back to the board)',
  'slide.move': '{slideId, toIndex}',
  'slot.add': '{index?} (an empty slide)',
  'slot.remove': '{index} (a slide with no layers; slide.remove deletes any other)',
  'slide.addLayout': `{layout: ${SLIDE_LAYOUTS.map((l) => l.id).join(', ')}} (a new last slide from a layout)`,
  'frame.duplicate': "{frameId} (a slide's copy lands right after it, a board frame's below it)",
  'slide.add': '',
  'slide.remove': '{slideId} (deletes the slide or board frame)',
  'slide.setBackground': '',
  'frame.place': '(move a frame on the board)',
  'doc.setTitle': '{title}',
  'doc.setAspect': `{aspect: ${ASPECTS.join(', ')}}`,
}
const opError = (tool: string, ops: readonly string[]) => (issue: { code?: string }) => (issue.code === 'invalid_union' ? `Not an op of ${tool}. Name it in "op", one of: ${ops.join(', ')}.` : undefined)
/** Layers use `type`. When an op omits `op` and `type` is one of this tool's ops, treat that as `op`. Conflicting names stay refused. */
const opNamedInType = (names: ReadonlySet<string>) => (value: unknown) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
  const rec = value as Record<string, unknown>
  if (typeof rec.type !== 'string' || !names.has(rec.type)) return value
  if (rec.op !== undefined && rec.op !== rec.type) return value
  const { type, ...rest } = rec
  return { ...rest, op: type }
}
const carouselOpNames = new Set(Object.keys(CAROUSEL_OPS))
/** update_carousel's ops: the allowed core ops, plus two that need the current document to build the frame they add. */
const CarouselOp = z.preprocess(
  opNamedInType(carouselOpNames),
  z.discriminatedUnion(
    'op',
    [
      z.strictObject({ op: z.literal('frame.duplicate'), frameId: Id }),
      z.strictObject({ op: z.literal('slide.addLayout'), layout: layoutId }),
      ...Op.options.filter((o) => o.shape.op.value in CAROUSEL_OPS),
    ],
    { error: opError('update_carousel (create_frame adds a frame, update_frame changes layers)', Object.keys(CAROUSEL_OPS)) },
  ),
)

/** The batch as core ops, each resolved against the document the earlier ops leave, with the frames it adds. */
function expandCarouselOps(doc: CarouselDoc, ops: readonly z.infer<typeof CarouselOp>[]) {
  const out: Op[] = []
  const frameIds: string[] = []
  let current = doc
  for (const [index, op] of ops.entries()) {
    let resolved: Op[]
    if (op.op === 'frame.duplicate') {
      const target = op.frameId === BOARD_ID ? undefined : findContainer(current, op.frameId)
      if (!target) return { ok: false, error: 'slide_not_found', index } as const
      const built = duplicateFrameOps(current, target)
      resolved = built.ops
      frameIds.push(built.slide.id)
    } else if (op.op === 'slide.addLayout') {
      const built = addLayoutOps(current, 'final', op.layout)
      resolved = built.ops
      frameIds.push(built.slide.id)
    } else if (op.op === 'slot.remove') {
      const slots = finalSlots(current)
      if (op.index >= slots.length) return { ok: false, error: 'invalid_op', index, reason: 'invalid_value', message: `No slide at index ${op.index}: this carousel has indexes from 0 to ${slots.length - 1}.` } as const
      const slide = current.slides.find((s) => s.id === slots[op.index])
      if (slide?.layers.length) {
        return { ok: false, error: 'invalid_op', index, reason: 'invalid_value', message: `The slide at index ${op.index} is ${slide.id}, which has layers. Delete it with slide.remove {slideId}, or put it back on the board with slide.unlink {slideId}.` } as const
      }
      resolved = [slide ? { op: 'slide.remove', slideId: slide.id } : op]
    } else resolved = [op]
    const applied = applyAll(current, resolved)
    if ('error' in applied) return { ok: false, error: 'invalid_op', index, reason: applied.error } as const
    current = applied.doc
    out.push(...resolved)
  }
  return { ok: true, ops: out, frameIds } as const
}

/** A video's transcript, when one of the actor's brands converted it. */
async function getTranscript(actor: Actor, videoId: string) {
  const mine = await db
    .select({ id: videoConversion.id })
    .from(postAsset)
    .innerJoin(videoConversion, eq(videoConversion.postId, postAsset.postId))
    .innerJoin(brand, eq(brand.id, videoConversion.brandId))
    .where(and(eq(postAsset.id, videoId), eq(postAsset.role, 'video'), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!mine) return { ok: false, error: 'not_found' } as const
  const row = await db.select({ language: videoTranscript.language, hasSpeech: videoTranscript.hasSpeech, segments: videoTranscript.segments }).from(videoTranscript).where(eq(videoTranscript.assetId, videoId)).get()
  return { ok: true, videoId, language: row?.language ?? null, hasSpeech: row?.hasSpeech ?? null, lines: (row?.segments ?? []).map(({ startMs, endMs, text }) => ({ startMs, endMs, text })) } as const
}

const layout = layoutId.optional().describe(`Optional starting layout: ${SLIDE_LAYOUTS.map((l) => l.id).join(', ')}. Its text layers come first, in the carousel's own colors.`)

type PoolAdd = Extract<Op, { op: 'pool.add' }>
const optionalId = Id.optional().describe('Optional layer id ("ly_..."). Auto-generated when omitted.')
const MAX_FRAMES_WIDE = 20
const fraction = z.number().positive().max(MAX_FRAMES_WIDE, 'A fraction of the frame width (1 is the full width), not px. Divide px by 1080')
const boardOpacity = z.number().min(0).max(1).default(1)
const BoardTextLayer = TextLayer.extend({ id: optionalId, w: fraction, size: fraction, opacity: boardOpacity })
const BoardShapeLayer = ShapeLayer.extend({ id: optionalId, w: fraction, h: fraction, opacity: boardOpacity })
const BoardHtmlLayer = HtmlLayer.extend({ id: optionalId, w: fraction, h: fraction, opacity: boardOpacity })
const BoardPhotoLayer = PhotoLayer.extend({ id: optionalId, w: fraction, h: fraction, opacity: boardOpacity, photoId: z.string().min(1).describe('A carousel photoId ("ph_...") or an uploadId returned by list_uploads.') })
const BoardLayer = z.discriminatedUnion('type', [BoardTextLayer, BoardShapeLayer, BoardHtmlLayer, BoardPhotoLayer])
const BoardLayerPatch = LayerPatch.extend({ photoId: z.string().min(1).optional(), w: fraction.optional(), h: fraction.optional(), size: fraction.optional() })
const BOARD_OPS = [
  z.strictObject({ op: z.literal('layer.add'), slideId: Id, layer: BoardLayer, index: z.number().int().min(0).optional() }),
  z.strictObject({ op: z.literal('layer.update'), slideId: Id, layerId: Id, patch: BoardLayerPatch }),
  z.strictObject({ op: z.literal('layer.remove'), slideId: Id, layerId: Id }),
  z.strictObject({ op: z.literal('layer.move'), slideId: Id, layerId: Id, toIndex: z.number().int().min(0) }),
  ...HIGH_OPS,
] as const
const boardOpNames = new Set(BOARD_OPS.map((o) => o.shape.op.value))
const BoardOp = z.preprocess(opNamedInType(boardOpNames), z.discriminatedUnion('op', BOARD_OPS, { error: opError('update_frame', [...boardOpNames]) }))

type BoardLayerInput = z.infer<typeof BoardLayer>
type BoardOpInput = z.infer<typeof BoardOp>

type PhotoRefusal = { ok: false; error: 'not_found' | 'not_ready'; photoId: string }

/** Resolves any brand uploadId to a carousel photoId ("ph_...") via usePhotoForCarousel; existing "ph_..." ids pass through. */
async function resolveBoardPhotoId(actor: Actor, carouselId: string, photoId: string, cache: Map<string, string>): Promise<{ ok: true; photoId: string } | PhotoRefusal> {
  if (photoId.startsWith('ph_')) return { ok: true, photoId }
  const cached = cache.get(photoId)
  if (cached) return { ok: true, photoId: cached }
  const picked = await importUploadPhoto(actor, { carouselId, assetId: photoId })
  if (!picked.ok) return { ...picked, photoId }
  cache.set(photoId, picked.photoId)
  return { ok: true, photoId: picked.photoId }
}

/** Rewrites `photo:as_…` in html to the carousel photo imported from that upload, the same way a photo layer's photoId is resolved. */
async function resolveHtmlPhotos(actor: Actor, carouselId: string, html: string, cache: Map<string, string>): Promise<{ ok: true; html: string } | PhotoRefusal> {
  const ids = new Map<string, string>()
  for (const photoId of photoRefs(html)) {
    const resolved = await resolveBoardPhotoId(actor, carouselId, photoId, cache)
    if (!resolved.ok) return resolved
    ids.set(photoId, resolved.photoId)
  }
  if (ids.size === 0) return { ok: true, html }
  const src = new RegExp(`src="${PHOTO_REF.source}"`, 'g')
  return { ok: true, html: html.replace(src, (match, id: string) => (ids.has(id) ? `src="photo:${ids.get(id)}"` : match)) }
}

async function resolveBoardLayer(actor: Actor, carouselId: string, layer: BoardLayerInput, cache: Map<string, string>): Promise<{ ok: true; layer: Layer } | PhotoRefusal> {
  const id = layer.id || newId('ly')
  if (layer.type === 'html') {
    const html = await resolveHtmlPhotos(actor, carouselId, layer.html, cache)
    if (!html.ok) return html
    return { ok: true, layer: { ...layer, id, html: html.html } }
  }
  if (layer.type !== 'photo') return { ok: true, layer: { ...layer, id } }
  const resolved = await resolveBoardPhotoId(actor, carouselId, layer.photoId, cache)
  if (!resolved.ok) return resolved
  return { ok: true, layer: { ...layer, id, photoId: resolved.photoId } }
}

async function resolveBoardLayers(actor: Actor, carouselId: string, layers: BoardLayerInput[], cache = new Map<string, string>()): Promise<{ ok: true; layers: Layer[] } | PhotoRefusal> {
  const out: Layer[] = []
  for (const layer of layers) {
    const resolved = await resolveBoardLayer(actor, carouselId, layer, cache)
    if (!resolved.ok) return resolved
    out.push(resolved.layer)
  }
  return { ok: true, layers: out }
}

async function resolveBoardOps(actor: Actor, carouselId: string, ops: BoardOpInput[], cache = new Map<string, string>()): Promise<{ ok: true; ops: (Op | HighOp)[] } | PhotoRefusal> {
  const out: (Op | HighOp)[] = []
  for (const op of ops) {
    if (op.op === 'layer.add') {
      const resolved = await resolveBoardLayer(actor, carouselId, op.layer, cache)
      if (!resolved.ok) return resolved
      out.push({ ...op, layer: resolved.layer })
    } else if (op.op === 'layer.update' && (op.patch.photoId !== undefined || op.patch.html !== undefined)) {
      let patch = op.patch
      if (patch.photoId !== undefined) {
        const resolved = await resolveBoardPhotoId(actor, carouselId, patch.photoId, cache)
        if (!resolved.ok) return resolved
        patch = { ...patch, photoId: resolved.photoId }
      }
      if (patch.html !== undefined) {
        const html = await resolveHtmlPhotos(actor, carouselId, patch.html, cache)
        if (!html.ok) return html
        patch = { ...patch, html: html.html }
      }
      out.push({ ...op, patch })
    } else {
      out.push(op as Op | HighOp)
    }
  }
  return { ok: true, ops: out }
}

/** Rewrites html photo refs on the core ops update_carousel runs, so slide.add can name an upload the same way create_frame does. */
async function resolveCarouselHtml(actor: Actor, carouselId: string, ops: Op[]): Promise<{ ok: true; ops: Op[] } | PhotoRefusal> {
  const cache = new Map<string, string>()
  const out: Op[] = []
  for (const op of ops) {
    if (op.op !== 'slide.add') {
      out.push(op)
      continue
    }
    const layers: Layer[] = []
    for (const layer of op.slide.layers) {
      if (layer.type !== 'html') {
        layers.push(layer)
        continue
      }
      const html = await resolveHtmlPhotos(actor, carouselId, layer.html, cache)
      if (!html.ok) return html
      layers.push({ ...layer, html: html.html })
    }
    out.push({ ...op, slide: { ...op.slide, layers } })
  }
  return { ok: true, ops: out }
}

/** The board in the creator's browser. */
export const carouselUrl = (conversionId: string, id: string) => `${mcpOrigin()}/carousels/${conversionId}/${id}`

export const TOOLS = [
  tool(
    'get_carousel',
    'Reads the carousel: its status ("generating", "draft" or "failed"; poll while generating), its source videoId (for get_transcript), its videoStatus ("ready" once the video is downloaded and transcribed; until then wait a few seconds and read again; "failed" comes with videoErrorCode), its editor url (give it to the creator early, so they can watch), and once it is a draft its slides, board frames and loose elements with their layers, back to front, each box in px. An html layer gives its full markup (photos in it are <img src="photo:ph_…">). A photo layer says its video moment and the words said then.',
    z.object({ carouselId }),
    async (actor, { carouselId: id }) => {
      const row = await owned(actor, id)
      if (!row) return { ok: false, error: 'not_found' }
      const video = await sourceVideo(row.conversionId)
      const conversion = await conversionStatus(actor, row.conversionId)
      const head = {
        ok: true,
        status: row.status,
        errorCode: row.errorCode,
        progress: row.progress,
        revision: row.revision,
        videoId: video?.assetId ?? null,
        videoStatus: conversion?.status ?? null,
        videoErrorCode: conversion?.errorCode ?? null,
        url: carouselUrl(row.conversionId, row.id),
      }
      if (!row.doc) return { ...head, title: row.title }
      const kit = await getBrandKit(actor, { brandId: row.brandId })
      return { ...head, ...(await agentView(row, row.doc)), brandKit: kit.ok ? { colors: kit.colors, fonts: kit.fonts } : { colors: [], fonts: [] } }
    },
  ),
  tool(
    'list_carousels',
    "Lists a brand's carousels newest first (or one conversion's), with each one's id, status, title, revision and slideCount. Give carouselId for that carousel's brand, or brandId, or neither for the first brand. With a query, only titles holding it.",
    listCarouselsInput.omit({ previews: true }).extend({
      carouselId: carouselId.optional().describe("A carousel; list its brand's carousels. Give this or brandId, not both."),
      query: listCarouselsInput.shape.query.describe('Words the title holds, case ignored. Omit for every carousel.'),
    }),
    async (actor, { carouselId: id, ...input }) => {
      if (id === undefined) return listCarousels(actor, input)
      if (input.brandId !== undefined) return invalidInput([notBoth({ carouselId: id, ...input }, 'carouselId', 'brandId')])
      const row = await owned(actor, id)
      return row ? listCarousels(actor, { ...input, brandId: row.brandId }) : { ok: false, error: 'not_found' }
    },
  ),
  tool('get_brand_kit', "Reads a brand's kit: its colors (#rrggbb) and fonts.", BrandTarget, async (actor, input) => {
    const brandId = await targetBrandId(actor, input)
    return typeof brandId === 'string' ? getBrandKit(actor, { brandId }) : brandId
  }),
  tool(
    'update_brand_kit',
    "Replaces a brand's kit colors and/or fonts with the lists you give, and returns the saved kit. A list you omit is left as it is. To add or remove one color, call get_brand_kit and send the full list.",
    BrandTarget.extend(BrandKitSchema.partial().shape),
    async (actor, { carouselId: id, brandId: named, colors, fonts }) => {
      const brandId = await targetBrandId(actor, { carouselId: id, brandId: named })
      return typeof brandId === 'string' ? updateBrandKit(actor, { brandId, colors, fonts }) : brandId
    },
  ),
  tool(
    'get_style',
    "Reads one carousel style: its title, its instructions, and every reference image (its uploaded images and each slide of its inspiration and Glendy-made carousels) as resized JPEGs, in order. Each entry of references says which image it is and whether it is shown.",
    styleReferencePageInput,
    async (actor, input) => {
      const style = await getStyle(actor, input)
      if (!style.ok) return style
      const page = await styleReferencePage(actor, input)
      if (!page.ok) return page
      return withImages(
        { ok: true, style: style.style, references: page.references.map(({ reference, image }) => ({ ...reference, shown: image !== null })), referenceCount: page.total, nextCursor: page.nextCursor },
        page.references.flatMap(({ image }) => (image ? [image] : [])),
      )
    },
  ),
  tool(
    'get_transcript',
    "Reads a video's transcript: its language, whether it has speech, and each line with the ms it starts and ends at, for finding the frame to show. videoId comes from get_carousel or get_conversion.",
    z.object({ videoId: z.string().min(1).describe('The video, by id.') }),
    (actor, { videoId }) => getTranscript(actor, videoId),
  ),
  tool(
    'list_uploads',
    `Lists photos in the creator's Uploads, or with a query the ones that show it, best match first (at most ${MAX_ASSET_MATCHES}). Each result has its size and carouselCount, the number of carousels that use it.`,
    BrandTarget.extend({
      query: z.string().nullable().optional().describe('Words for what the photo shows. Omit to list every upload.'),
      sort: listBrandAssetsInput.shape.sort.describe('Order of a listing: newest or oldest first. A query is always best match first.'),
      used: listBrandAssetsInput.shape.used.describe('used: only uploads in a carousel. unused: only uploads in none.'),
      ...PageArgs.shape,
    }),
    async (actor, { carouselId: id, brandId: named, query, sort, used, ...page }) => {
      const brandId = await targetBrandId(actor, { carouselId: id, brandId: named })
      if (typeof brandId !== 'string') return brandId
      if (query?.trim()) {
        if (page.cursor) return { ok: false, error: 'bad_cursor' }
        const found = await searchBrandAssets(actor, { brandId, query, used, limit: pageLimit(page, MAX_ASSET_MATCHES) })
        return found.ok ? { ok: true, uploads: photoUploads(found.assets), nextCursor: null } : found
      }
      if (page.cursor && !keysetCursor.safeParse(page.cursor).success) return { ok: false, error: 'bad_cursor' }
      const found = await listBrandAssets(actor, { brandId, kind: 'photo', sort, used, cursor: page.cursor, limit: pageLimit(page, MAX_ASSET_PAGE) })
      return found.ok ? { ok: true, uploads: photoUploads(found.assets), nextCursor: found.next } : found
    },
  ),
  tool(
    'get_photo',
    `Reads photos whole, by id, and returns each resized image with its details. Prefer photoIds with every photo you want to check (up to ${MAX_BATCH_READS}) in one call: it returns photos, one { photo } or { error } per id in the order given, and the images of the photos found, in that order. photoId reads one photo. Give one of the two. An upload ("as_…", from list_uploads) gives its name, size, what it shows and the carousels that use it. A carousel photo ("ph_…", from get_carousel, list_carousel_photos, cut_frame or remove_captions) gives its video moment and size. It shows the photo uncropped, as no frame does. An error names the photoId asked for, with a message on how to recover: bad_format (not an "as_…" or "ph_…" id), not_found, not_ready (an upload to finalize first), unsupported_type, too_large or image_processing_failed.`,
    getPhotoInput,
    async (actor, { photoIds, photoId }) => {
      if (photoIds && photoId !== undefined) return invalidInput([notBoth({ photoIds, photoId }, 'photoIds', 'photoId')])
      if (!photoIds) {
        if (photoId === undefined) return invalidInput([oneOf('photoIds', 'photoId')])
        const read = await readPhoto(actor, photoId)
        return read.ok ? withImages({ ok: true, photo: read.photo }, [read.image]) : read
      }
      const reads = await Promise.all(photoIds.map((id) => readPhoto(actor, id)))
      return batchAnswer(
        'photos',
        reads.map((read, i) => (read.ok ? { ok: true, photo: read.photo } : { ...read, photoId: photoIds[i] })),
        reads.flatMap((read) => (read.ok ? [read.image] : [])),
      )
    },
  ),
  tool('update_upload', 'Updates an upload: its name. Glendy keeps the name you give, and list_uploads searches by it.', renameUploadInput.omit({ brandId: true }), (actor, input) => renameUpload(actor, input)),
  tool(
    'delete_uploads',
    'Permanently deletes uploads. A carousel that already uses one keeps its own copy. Returns the ids deleted and the ids that were already gone or not yours, so a retry is safe.',
    z.object({ uploadIds: deleteBrandAssetsInput.shape.assetIds.describe('Upload ids (e.g. from list_uploads).') }),
    (actor, { uploadIds }) => deleteBrandAssets(actor, { assetIds: uploadIds }),
  ),
  tool(
    'get_frame',
    `Reads board frames or Final Carousel slides whole: each image, rendered through the export renderer at half size, and its details (background, board position, and every layer as get_carousel gives it, with full html). Prefer frames with every frame or slide you want to check (up to ${MAX_BATCH_READS}) in one call: it returns frames, one result per entry in the order given, and the images of the frames that rendered, in that order. Or give frameId or slide for one. Each entry gives either frameId or 1-based slide, not both.`,
    z.object({
      carouselId: previewFrameInput.shape.carouselId,
      frames: z.array(FrameRef).min(1).max(MAX_BATCH_READS).optional().describe('Frames or slides to read. Preferred: check every slide of a deck in one call.'),
      frameId: previewFrameInput.shape.frameId,
      slide: previewFrameInput.shape.slide,
    }),
    async (actor, { carouselId: id, frames, frameId, slide }) => {
      const input = { frames, frameId, slide }
      if (frames && frameId !== undefined) return invalidInput([notBoth(input, 'frames', 'frameId')])
      if (frames && slide !== undefined) return invalidInput([notBoth(input, 'frames', 'slide')])
      if (!frames) {
        if (frameId !== undefined && slide !== undefined) return invalidInput([notBoth(input, 'frameId', 'slide')])
        if (frameId === undefined && slide === undefined) return invalidInput([{ ...oneOf('frameId', 'slide'), path: 'frames', message: 'Give frames, frameId or slide.', expected: 'frames, frameId or slide' }])
        const [read] = await readFrames(actor, id, [{ frameId, slide }])
        return read.ok ? withImages(read.details, [read.image]) : read
      }
      const reads = await readFrames(actor, id, frames)
      return batchAnswer(
        'frames',
        reads.map((read, i) => (read.ok ? read.details : explained(frames[i], { ...read, ...frames[i] }))),
        reads.flatMap((read) => (read.ok ? [read.image] : [])),
      )
    },
  ),
  tool(
    'create_frame',
    'Creates new frames directly on the freeform board, all in one call and one revision, so the creator can inspect them and optionally use them as slides in the Final Carousel. Batch: put every frame you are about to make (all the slides of a carousel, every design variant) in this one call\'s frames array. Never call create_frame once per frame: each call is a separate MCP call against the plan\'s limit, a separate revision to undo, and slower. Each frame takes an optional layout (hook, title-body, list, quote, cta, blank) for starting text layers, layers (with fractional x/w/h of frame width and y of frame height; opacity is optional and defaults to 1; photo layers and html <img src="photo:…"> accept either a carousel photoId or an uploadId from list_uploads; photo layers support crop/zoom/rotation), optional background hex color (e.g. "#ffffff"), and optional x/y board coordinates (in frame widths/heights); frames without x/y land in free board space. Returns frameIds in the order given.',
    z.object({
      carouselId,
      batchId,
      frames: z
        .array(
          z.object({
            background: Color.optional().describe('Optional hex background color for the frame, e.g. "#ffffff" or "#18181b".'),
            layers: z.array(BoardLayer).max(100).default([]),
            x: z.number().optional().describe('Optional horizontal board coordinate in frame widths.'),
            y: z.number().optional().describe('Optional vertical board coordinate in frame heights.'),
            layout,
          }),
        )
        .min(1)
        .describe('Every frame to create, in order: send all of them in this one call, not one call per frame.'),
    }),
    async (actor, { carouselId: id, batchId: batch, frames }) => {
      // Some clients make one call per frame; the description alone did not stop them, so the result says it too.
      const made = (r: { frameIds?: string[]; revision: number }) => ({ ok: true, ...r, ...(r.frameIds?.length === 1 && { hint: ONE_FRAME_HINT }) })
      if (batch) {
        const existing = await landedFrames(id, batch)
        if (existing?.frameIds) return (await owned(actor, id)) ? made(existing) : { ok: false, error: 'not_found' }
      }
      const row = await owned(actor, id)
      if (!row?.doc) return { ok: false, error: row ? 'not_draft' : 'not_found' }
      const photos = new Map<string, string>()
      const resolvedFrames: { background?: string; layers: Layer[]; x?: number; y?: number; layout?: z.infer<typeof layoutId> }[] = []
      for (const frame of frames) {
        const resolved = await resolveBoardLayers(actor, id, frame.layers, photos)
        if (!resolved.ok) return resolved
        resolvedFrames.push({ background: frame.background, layers: resolved.layers, x: frame.x, y: frame.y, layout: frame.layout })
      }
      const effectiveBatchId = batch ?? crypto.randomUUID()
      // Plan inside edit()'s retry loop so parallel auto-placed calls recompute free board spots on conflict.
      const result = await applyPlannedCarouselOps<string[], { ok: false; error: 'invalid_op'; index: number; reason: string }>(
        actor,
        id,
        effectiveBatchId,
        (initialDoc) => {
          const ops: PoolAdd[] = []
          let doc = initialDoc
          for (const [index, frame] of resolvedFrames.entries()) {
            const start = frame.layout ? addLayoutOps(doc, 'board', frame.layout).slide : null
            const auto = availableFramePos(doc, { x: 0, y: 1.28 })
            const background = frame.background ?? start?.background
            const op: PoolAdd = {
              op: 'pool.add',
              slide: { id: start?.id ?? newId('sl'), ...(background ? { background } : {}), layers: [...(start?.layers ?? []), ...frame.layers] },
              x: frame.x !== undefined ? round(frame.x) : auto.x,
              y: frame.y !== undefined ? round(frame.y) : auto.y,
            }
            const applied = applyAll(doc, [op])
            if ('error' in applied) return { ok: false, error: 'invalid_op', index, reason: applied.error }
            doc = applied.doc
            ops.push(op)
          }
          return { ok: true, ops, meta: ops.map((o) => o.slide.id) }
        },
      )
      if (!result.ok) return result
      if (result.meta) return made({ frameIds: result.meta, revision: result.revision })
      const existing = await landedFrames(id, effectiveBatchId)
      return made({ frameIds: existing?.frameIds ?? [], revision: existing?.revision ?? result.revision })
    },
  ),
  tool(
    'update_frame',
    'Directly updates any frame on the board (whether currently used as a Final Carousel slide or unplaced) or loose board elements (frameId = "bd_board000"). Pass `background` (hex color or null to reset), full replacement `layers` (x, w, h and size are fractions of the frame width, y of its height, never px; opacity is optional and defaults to 1), and/or raw `ops` (layer.add/update/remove/move — including across frames in one batch, photo uploadIds from list_uploads in photo layers and in html <img src="photo:…">, and crop/zoom/resize patches; layer.copy {toSlideId, cut}, layer.repeat, layers.align, layers.distribute, html.setText {index into get_carousel texts}, html.setColor {from, to hex of get_carousel colors}). Name each op in `op`. A `type` that is one of those op names is accepted as `op`. A batch runs in order and returns layerIds for the layers it added. Each op names its own slideId, so one call with ops edits every frame of a deck: prefer that to one call per frame.',
    z.object({
      carouselId,
      batchId,
      frameId: z.string().min(1).describe(`The frame id, or "${BOARD_ID}" for loose board elements.`),
      background: Color.nullable().optional().describe('Optional hex background color (e.g. "#ffffff"), or null to reset to default dark.'),
      layers: z.array(BoardLayer).max(100).optional(),
      ops: z.array(BoardOp).min(1).max(200).optional(),
    })
      .refine((i) => i.frameId !== BOARD_ID || i.background === undefined, { message: `Loose board elements (${BOARD_ID}) have no background`, path: ['background'] }),
    async (actor, { carouselId: id, batchId: batch, frameId, background, layers, ops }) => {
      const nextOps: Op[] = []
      let layerIds: string[] | undefined
      // A retried batch answers from its landed revision: its ops resolve against a document it has already changed.
      if (batch && ops && !layers) {
        const landed = await landedBatch(id, batch)
        if (landed && (await owned(actor, id))) return { ok: true, frameId, revision: landed.revision, ...(landed.layerIds.length ? { layerIds: landed.layerIds } : {}) }
      }
      if (layers) {
        const resolved = await resolveBoardLayers(actor, id, layers)
        if (!resolved.ok) return resolved
        const row = await owned(actor, id)
        if (!row) return { ok: false, error: 'not_found' }
        if (!row.doc) return { ok: false, error: 'not_draft', status: row.status, progress: row.progress }
        const current = findContainer(row.doc, frameId)
        if (frameId === BOARD_ID) {
          nextOps.push(
            ...(current?.layers ?? []).map((l): Op => ({ op: 'layer.remove', slideId: BOARD_ID, layerId: l.id })),
            ...resolved.layers.map((layer): Op => ({ op: 'layer.add', slideId: BOARD_ID, layer })),
          )
          if (!nextOps.length) return { ok: true, frameId, revision: row.revision }
        } else {
          const bg = background === undefined ? current?.background : (background ?? undefined)
          nextOps.push({ op: 'slide.replace', slideId: frameId, slide: { id: frameId, ...(bg ? { background: bg } : {}), layers: resolved.layers } })
        }
      } else if (ops) {
        const resolved = await resolveBoardOps(actor, id, ops)
        if (!resolved.ok) return resolved
        const row = await owned(actor, id)
        if (!row) return { ok: false, error: 'not_found' }
        if (!row.doc) return { ok: false, error: 'not_draft', status: row.status, progress: row.progress }
        const expanded = expandBoardOps(row.doc, resolved.ops)
        if (!expanded.ok) return expanded
        nextOps.push(...expanded.ops)
        layerIds = expanded.layerIds
      }
      if (background !== undefined && !layers) {
        nextOps.push({ op: 'slide.setBackground', slideId: frameId, background })
      }
      if (!nextOps.length) {
        return invalidInput([{ path: '(root)', message: 'Nothing to change.', received: 'no layers, ops or background', expected: 'layers, ops or background' }])
      }
      const result = await applyCarouselOps(actor, { carouselId: id, batchId: batch ?? crypto.randomUUID(), ops: nextOps })
      return result.ok ? { ok: true, frameId, revision: result.revision, ...(layerIds?.length ? { layerIds } : {}) } : result
    },
  ),
  tool(
    'update_carousel',
    `Changes the carousel as one revision, ops in order: ${Object.entries(CAROUSEL_OPS)
      .map(([op, hint]) => (hint ? `${op} ${hint}` : op))
      .join(', ')}. Name each op in \`op\`. A \`type\` that is one of those op names is accepted as \`op\`. Indexes are 0-based Final Carousel slides. Returns frameIds for the frames it added.`,
    z.object({ carouselId, batchId, ops: z.array(CarouselOp).min(1).max(200) }),
    async (actor, { carouselId: id, batchId: batch, ops }) => {
      if (batch) {
        const landed = await landedFrames(id, batch)
        if (landed) return (await owned(actor, id)) ? { ok: true, ...landed } : { ok: false, error: 'not_found' }
      }
      const row = await owned(actor, id)
      if (!row) return { ok: false, error: 'not_found' }
      if (!row.doc) return { ok: false, error: 'not_draft', status: row.status }
      const expanded = expandCarouselOps(row.doc, ops)
      if (!expanded.ok) return expanded
      const resolved = await resolveCarouselHtml(actor, id, expanded.ops)
      if (!resolved.ok) return resolved
      const result = await applyCarouselOps(actor, { carouselId: id, batchId: batch ?? crypto.randomUUID(), ops: resolved.ops })
      return result.ok ? { ok: true, revision: result.revision, ...(expanded.frameIds.length ? { frameIds: expanded.frameIds } : {}) } : result
    },
  ),
  tool(
    'import_frames',
    'Copies frames or slides from another carousel of the same brand into this one, as they are, in one revision that one undo_carousel takes back. The copies have new ids and keep their layers, html and photos; editing or deleting the source never changes them. A different aspect ratio is not adjusted. They land on the board as frames, or with addToCarousel also as Final Carousel slides (at the end, or after afterSlideId). Find the source with list_carousels and read it with get_carousel. Returns frameIds in the order given.',
    importFramesInput.extend({ batchId }),
    async (actor, { batchId: batch, ...input }) => {
      const result = await importFrames(actor, { ...input, batchId: batch ?? crypto.randomUUID() })
      if (!result.ok) return result
      const { doc: _doc, ...rest } = result
      return rest
    },
  ),
  tool(
    'duplicate_carousel',
    `Makes a copy of a draft carousel under the same source, optionally at a different aspect ratio (${ASPECTS.join(', ')}) or with a new title. Returns the new carousel.`,
    z.object({
      carouselId,
      batchId,
      aspect: Aspect.optional().describe(`Optional aspect ratio for the copy: ${ASPECTS.join(', ')}.`),
      title: z.string().trim().min(1).max(120).optional().describe('Optional title for the copy.'),
    }),
    (actor, { carouselId: id, batchId: batch, aspect, title }) => duplicateCarousel(actor, { carouselId: id, aspect, title, requestId: batch }),
  ),
  tool(
    'undo_carousel',
    "Undoes a change to the carousel: a revision by its number, or your newest change.",
    z.object({ carouselId, revision: z.number().int().min(1).optional() }),
    (actor, input) => undoCarousel(actor, input),
  ),
  tool('redo_carousel', 'Redoes your newest undo.', z.object({ carouselId }), (actor, input) => redoCarousel(actor, input)),
  tool(
    'remove_captions',
    "Makes a copy of a photo layer's photo with the burned-in captions taken out. It runs in the background: poll get_photo_edit until it is ready (it automatically updates the layer if it still shows the original photo, or you can apply its resultPhotoId with update_frame).",
    z.object({ carouselId, slideId: z.string().min(1), layerId: z.string().min(1) }),
    (actor, input) => removeCaptions(actor, input),
  ),
  tool('get_photo_edit', 'Reads a photo edit started by remove_captions.', z.object({ editId: z.string().min(1) }), (actor, input) => getPhotoEdit(actor, input)),
  tool('list_carousel_photos', "Lists the carousel's photos: frames of its video, edits of them, and photos imported from Uploads. Each photoId goes in a photo layer.", listCarouselPhotosInput, (actor, input) => listCarouselPhotos(actor, input)),
  tool(
    'cut_frame',
    `Cuts (or reuses) still frames from the carousel's source video. Prefer timesMs with every moment you need (up to ${MAX_FRAME_CUTS}) in one call: it returns frames, one { photoId, timeMs } or { error } per moment in the order given. timeMs cuts one frame and returns its photoId. Give one of the two. Each timeMs snaps to the start of the frame on screen then.`,
    z.object({
      carouselId,
      timesMs: cutFramesInput.shape.timesMs.optional().describe('Moments of the video, in ms. Preferred: cut every frame a deck needs in one call.'),
      timeMs: z.number().optional().describe('One moment of the video, in ms.'),
    }),
    async (actor, { carouselId: id, timesMs, timeMs }) => {
      if (timesMs && timeMs !== undefined) return invalidInput([notBoth({ timesMs, timeMs }, 'timesMs', 'timeMs')])
      if (timesMs) return cutFrames(actor, { carouselId: id, timesMs })
      if (timeMs === undefined) return invalidInput([oneOf('timesMs', 'timeMs')])
      return cutFrame(actor, { carouselId: id, timeMs })
    },
  ),
  tool(
    'list_carousel_revisions',
    'Lists recent revisions on a carousel newest first, including actorVia ("web", "system", "mcp") and revision numbers for undo_carousel.',
    listCarouselRevisionsInput,
    (actor, input) => listCarouselRevisions(actor, input),
  ),
  tool(
    'upload_media',
    "Uploads a JPEG, PNG, WebP, GIF, or AVIF image into the brand's Uploads library from inline base64 (max 4 MiB) or a public HTTPS URL (max 10 MiB). Returns an uploadId usable immediately in create_frame and update_frame, and queues Glendy's naming and semantic search indexing for list_uploads. Give carouselId for that carousel's brand, or brandId, or neither for the first brand. For a file on the agent's local disk, use request_media_upload -> PUT the file with curl -> finalize_media_upload instead of base64. For a video at a public URL, use request_media_upload with videoUrls.",
    uploadMediaInput.extend({ carouselId: uploadCarouselId }),
    (actor, input) => inUploadBrand(actor, input, (target) => uploadMedia(actor, target)),
  ),
  tool(
    'draft_caption',
    "Drafts a post caption for the carousel from its slides, its video's transcript and its brand style, and returns it as text. It costs a model call. schedule_post takes the caption.",
    z.object({
      carouselId,
      batchId,
      slides: z.array(z.number().int().min(1)).min(1).max(35).optional().describe('Slide numbers as get_carousel shows them. Omit for every slide.'),
      platform: z.enum(PLATFORMS).optional().describe('The platform the caption is for. Omit for a caption that suits any.'),
      maxLength: z.number().int().min(1).max(LONGEST_CAPTION).optional().describe('The most characters the caption may have. Default 2200.'),
    }),
    async (actor, { carouselId: id, slides, platform, maxLength }) => {
      let ordinals: number[] | undefined
      if (slides) {
        const row = await owned(actor, id)
        if (!row) return { ok: false, error: 'not_found' }
        if (!row.doc) return { ok: false, error: 'not_draft' }
        const { doc } = row
        const slots = finalSlots(doc)
        // The number get_carousel gives each slide (agentView).
        ordinals = slides.map((n) => doc.slides.findIndex((s, i) => (slots.indexOf(s.id) >= 0 ? slots.indexOf(s.id) : i) + 1 === n))
      }
      if (ordinals?.includes(-1)) return { ok: false, error: 'bad_slides' }
      return draftCaption(actor, { carouselId: id, ordinals, platform, maxLength })
    },
  ),
  ...PUBLISH_TOOLS,
] as const satisfies readonly CarouselTool[]

/** Runs a tool by name with raw input, as an adapter receives it. */
export async function runTool(actor: Actor, name: string, raw: unknown, ctx: ToolContext = {}, tools: readonly CarouselTool[] = TOOLS) {
  const found = tools.find((t) => t.name === name)
  if (!found) return { ok: false, error: 'unknown_tool' } as const
  const parsed = found.input.safeParse(raw)
  if (!parsed.success) return invalidInput(zodIssues(parsed.error, raw))
  return explained(parsed.data, await found.run(actor, parsed.data as never, ctx))
}
