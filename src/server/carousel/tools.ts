// Glendy's tools (docs/design/carousel-editor.md, "Glendy's tools, ready for MCP"): what a creator can do to a
// carousel, as named tools with zod inputs over the same operations the editor calls. Glendy's chat runs them in its
// answers, and the MCP server will list TOOLS as they are. An agent never changes what an existing slide shows in
// place: every edit to a slide saves a new version of it (./versions.ts), and use_version puts a version in the
// carousel. Adding, deleting and reordering slides, the title, the shape, undo and redo change the carousel directly.
// Every tool takes the actor and checks ownership through the operation it calls. Boxes are px on the design canvas,
// the units Glendy writes slides in (./agent-edits.ts).
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { availableFramePos, BOARD_ID, type CarouselDoc, Color, DEFAULT_FRAME_BACKGROUND, DEFAULT_TEXT_LETTER_SPACING, DEFAULT_TEXT_LINE_HEIGHT, finalSlots, findContainer, framePos, HtmlLayer, Id, type Layer, LayerPatch, newId, Op, PhotoLayer, round, ShapeLayer, TextLayer } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { carouselPhoto, carouselRevision, videoTranscript } from '#/server/db/schema'
import { listBrandAssets, searchBrandAssets } from '#/server/library/assets'
import { canvasHeight, EDIT_DESCRIPTIONS, EDIT_INPUTS, EDIT_TOOLS, editOps, parseSource, pxBox, sourceKey, type EditCall, type EditTool, type PhotoSource } from './agent-edits'
import type { PhotoLookup } from './draft-agent'
import { applyCarouselOps, frameAt, owned, redoCarousel, undoCarousel, type Actor } from './carousels'
import { usePhotoForCarousel as importUploadPhoto } from './library-photos'
import { getPhotoEdit, removeCaptions } from './photo-edits'
import { sourceVideo } from './photos'
import { textOf } from './take-agent'
import { listVersions, saveVersion, takesCarousel, useTake, type VersionOf } from './versions'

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
  const [rows, lines] = await Promise.all([
    db.select({ id: carouselPhoto.id, timeMs: carouselPhoto.timeMs }).from(carouselPhoto).where(and(eq(carouselPhoto.conversionId, conversionId), inArray(carouselPhoto.id, photoIds))),
    transcriptOf(conversionId),
  ])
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
    if (l.type === 'photo') return { ...common, photoId: l.photoId, crop: l.crop, ...(facts.get(l.photoId) ?? { timeMs: null, said: null }) }
    if (l.type === 'html') return { ...common, name: l.name, words: textOf(l.html).slice(0, 300) }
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
    return { ...common, shape: l.shape, fill: l.fill }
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
  const rows = ids.size
    ? await db
        .select({ id: carouselPhoto.id, width: carouselPhoto.width, height: carouselPhoto.height })
        .from(carouselPhoto)
        .where(and(eq(carouselPhoto.conversionId, c.conversionId), inArray(carouselPhoto.id, [...ids.values()])))
    : []
  const sizes = new Map(rows.map((r) => [r.id, r.width > 0 && r.height > 0 ? r.width / r.height : 1]))
  const found = new Map([...ids].flatMap(([key, id]) => (sizes.has(id) ? [[key, { photoId: id, aspect: sizes.get(id) as number }] as const] : [])))
  return (s) => found.get(sourceKey(s) ?? '')
}

/** What the caller knows that the tool's input does not say: the chat ask a version answers, and its words. */
export type ToolContext = { askId?: string; text?: string }

/** A tool with its zod input: Glendy's chat and the MCP server call `run` with the actor. */
export type CarouselTool = { name: string; description: string; input: z.ZodObject; run: (actor: Actor, input: never, ctx: ToolContext) => Promise<unknown> }

const tool = <I extends z.ZodObject>(name: string, description: string, input: I, run: (actor: Actor, input: z.infer<I>, ctx: ToolContext) => Promise<unknown>) => ({ name, description, input, run }) as CarouselTool

const carouselId = z.string().min(1).describe('The carousel, by id.')
const batchId = z.uuid().optional().describe('Your id for this change. Sending the same id again makes it once.')
/** Every change is a new version of its slide: where it starts, and what it is called. */
const version = {
  fromTakeId: z.string().nullable().default(null).describe('The version of the slide to change, by takeId, such as one an earlier call returned, to stack changes. Null changes the slide as it is in the carousel.'),
  name: z.string().nullable().default(null).describe('Two or three words that name the new version, such as "Dashboard frame". Null names it after the change.'),
}
const VERSION_NOTE = ' It never changes the slide in the carousel: it saves a new version of the slide and returns its takeId, which use_version puts in the carousel.'
/** The ops that change carousel structure, title, aspect, slots, frame backgrounds, or frame positions. */
const CAROUSEL_OPS = new Set<Op['op']>(['slide.add', 'slide.remove', 'slide.move', 'slide.setBackground', 'slot.add', 'slot.remove', 'frame.place', 'doc.setTitle', 'doc.setAspect'])

const NAMES: Record<EditTool, string> = { add_photo: 'Photo added', replace_photo: 'Photo swapped', update_layer: 'Layer adjusted', remove_layer: 'Layer removed', move_layer: 'Layers restacked' }

const versionOf = (input: { carouselId: string; slideId: string; fromTakeId: string | null; name: string | null; batchId?: string }, fallback: string, ctx: ToolContext): VersionOf => ({
  carouselId: input.carouselId,
  slideId: input.slideId,
  fromTakeId: input.fromTakeId,
  name: input.name ?? fallback,
  text: ctx.text ?? input.name ?? fallback,
  askId: ctx.askId ?? null,
  key: input.batchId ?? crypto.randomUUID(),
})

/** An edit tool: the ops one call makes, saved as a new version of its slide. add_photo also returns the new layer's id. */
const editTool = (name: EditTool) =>
  tool(name, EDIT_DESCRIPTIONS[name] + VERSION_NOTE, EDIT_INPUTS[name].extend({ carouselId, batchId, ...version }), async (actor, input, ctx) => {
    const { carouselId: _c, batchId: _b, fromTakeId: _f, name: _n, ...rest } = input as Record<string, unknown>
    const call = { tool: name, input: rest } as EditCall
    const layerId = newId('ly')
    const saved = await saveVersion(actor, versionOf(input as Parameters<typeof versionOf>[0], NAMES[name], ctx), async (doc, row) => {
      const source = call.tool === 'add_photo' || call.tool === 'replace_photo' ? call.input.source : null
      const ops = editOps(doc, call, await resolvePhotos(actor, row, source ? [source] : []), layerId)
      return 'error' in ops ? ops : { ops }
    })
    return saved.ok && name === 'add_photo' ? { ...saved, layerId } : saved
  })

const optionalId = Id.optional().describe('Optional layer id ("ly_..."). Auto-generated when omitted.')
const BoardTextLayer = TextLayer.extend({ id: optionalId })
const BoardShapeLayer = ShapeLayer.extend({ id: optionalId })
const BoardHtmlLayer = HtmlLayer.extend({ id: optionalId })
const BoardPhotoLayer = PhotoLayer.extend({ id: optionalId, photoId: z.string().min(1).describe('A carousel photoId ("ph_...") or an uploadId returned by find_uploads.') })
const BoardLayer = z.discriminatedUnion('type', [BoardTextLayer, BoardShapeLayer, BoardHtmlLayer, BoardPhotoLayer])
const BoardLayerPatch = LayerPatch.extend({ photoId: z.string().min(1).optional() })
const BoardOp = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('layer.add'), slideId: Id, layer: BoardLayer, index: z.number().int().min(0).optional() }),
  z.strictObject({ op: z.literal('layer.update'), slideId: Id, layerId: Id, patch: BoardLayerPatch }),
  z.strictObject({ op: z.literal('layer.remove'), slideId: Id, layerId: Id }),
  z.strictObject({ op: z.literal('layer.move'), slideId: Id, layerId: Id, toIndex: z.number().int().min(0) }),
])

type BoardLayerInput = z.infer<typeof BoardLayer>
type BoardOpInput = z.infer<typeof BoardOp>

/** Resolves any brand uploadId to a carousel photoId ("ph_...") via usePhotoForCarousel; existing "ph_..." ids pass through. */
async function resolveBoardPhotoId(actor: Actor, carouselId: string, photoId: string, cache: Map<string, string>): Promise<{ ok: true; photoId: string } | { ok: false; error: 'not_found' | 'not_ready' }> {
  if (photoId.startsWith('ph_')) return { ok: true, photoId }
  const cached = cache.get(photoId)
  if (cached) return { ok: true, photoId: cached }
  const picked = await importUploadPhoto(actor, { carouselId, assetId: photoId })
  if (!picked.ok) return picked
  cache.set(photoId, picked.photoId)
  return { ok: true, photoId: picked.photoId }
}

async function resolveBoardLayer(actor: Actor, carouselId: string, layer: BoardLayerInput, cache: Map<string, string>): Promise<{ ok: true; layer: Layer } | { ok: false; error: 'not_found' | 'not_ready' }> {
  const id = layer.id || newId('ly')
  if (layer.type !== 'photo') return { ok: true, layer: { ...layer, id } }
  const resolved = await resolveBoardPhotoId(actor, carouselId, layer.photoId, cache)
  if (!resolved.ok) return resolved
  return { ok: true, layer: { ...layer, id, photoId: resolved.photoId } }
}

async function resolveBoardLayers(actor: Actor, carouselId: string, layers: BoardLayerInput[], cache = new Map<string, string>()): Promise<{ ok: true; layers: Layer[] } | { ok: false; error: 'not_found' | 'not_ready' }> {
  const out: Layer[] = []
  for (const layer of layers) {
    const resolved = await resolveBoardLayer(actor, carouselId, layer, cache)
    if (!resolved.ok) return resolved
    out.push(resolved.layer)
  }
  return { ok: true, layers: out }
}

async function resolveBoardOps(actor: Actor, carouselId: string, ops: BoardOpInput[], cache = new Map<string, string>()): Promise<{ ok: true; ops: Op[] } | { ok: false; error: 'not_found' | 'not_ready' }> {
  const out: Op[] = []
  for (const op of ops) {
    if (op.op === 'layer.add') {
      const resolved = await resolveBoardLayer(actor, carouselId, op.layer, cache)
      if (!resolved.ok) return resolved
      out.push({ ...op, layer: resolved.layer })
    } else if (op.op === 'layer.update' && op.patch.photoId !== undefined) {
      const resolved = await resolveBoardPhotoId(actor, carouselId, op.patch.photoId, cache)
      if (!resolved.ok) return resolved
      out.push({ ...op, patch: { ...op.patch, photoId: resolved.photoId } })
    } else {
      out.push(op as Op)
    }
  }
  return { ok: true, ops: out }
}

export const TOOLS: CarouselTool[] = [
  tool('get_carousel', 'Reads the carousel: its slides and their layers, back to front, with each box in px. A photo layer says its video moment and the words said then.', z.object({ carouselId }), async (actor, { carouselId: id }) => {
    const row = await owned(actor, id)
    if (!row) return { ok: false, error: 'not_found' }
    if (!row.doc) return { ok: false, error: 'not_draft', status: row.status, progress: row.progress }
    return { ok: true, revision: row.revision, ...(await agentView(row, row.doc)) }
  }),
  tool('read_transcript', "Reads the video's transcript: each line with the ms it starts and ends at, for finding the frame to show.", z.object({ carouselId }), async (actor, { carouselId: id }) => {
    const row = await owned(actor, id)
    return row ? { ok: true, lines: await transcriptOf(row.conversionId) } : { ok: false, error: 'not_found' }
  }),
  tool(
    'find_uploads',
    "Finds photos in the creator's Uploads by what they show, or lists the newest when query is null.",
    z.object({ carouselId, query: z.string().nullable().describe('Words for what the photo shows, or null.') }),
    async (actor, { carouselId: id, query }) => {
      const row = await owned(actor, id)
      if (!row) return { ok: false, error: 'not_found' }
      const found = query?.trim() ? await searchBrandAssets(actor, { brandId: row.brandId, query, limit: 20 }) : await listBrandAssets(actor, { brandId: row.brandId, kind: 'photo', limit: 20 })
      return found.ok ? { ok: true, uploads: found.assets.filter((a) => a.kind === 'photo').map((a) => ({ uploadId: a.id, name: a.name })) } : found
    },
  ),
  ...EDIT_TOOLS.map(editTool),
  tool(
    'edit_slide',
    "Applies raw layer ops to one slide, for any change the other tools don't cover, such as a layer's words or color. Only layer.add, layer.update, layer.remove and layer.move on this slide. Boxes here are fractions: x and w of the slide's width, y of its height, h of its width." + VERSION_NOTE,
    z.object({ carouselId, batchId, slideId: z.string().min(1).describe('The slide, by id.'), ...version, ops: z.array(Op).min(1).max(200) }),
    (actor, input, ctx) => saveVersion(actor, versionOf(input, 'Edited', ctx), async () => ({ ops: input.ops })),
  ),
  tool(
    'create_frame',
    'Creates a new frame directly on the freeform board so the creator can inspect it and optionally use it as a slide in the Final Carousel. Pass layers (with fractional x/w/h of frame width and y of frame height; photo layers accept either a carousel photoId or an uploadId from find_uploads and support crop/zoom/rotation), optional background hex color (e.g. "#ffffff"), and optional x/y board coordinates (in frame widths/heights).',
    z.object({
      carouselId,
      batchId,
      background: Color.optional().describe('Optional hex background color for the frame, e.g. "#ffffff" or "#18181b".'),
      layers: z.array(BoardLayer).max(100).default([]),
      x: z.number().optional().describe('Optional horizontal board coordinate in frame widths.'),
      y: z.number().optional().describe('Optional vertical board coordinate in frame heights.'),
    }),
    async (actor, { carouselId: id, batchId: batch, background, layers, x, y }) => {
      if (batch) {
        const existing = await db
          .select({ revision: carouselRevision.revision, ops: carouselRevision.ops })
          .from(carouselRevision)
          .where(and(eq(carouselRevision.carouselId, id), eq(carouselRevision.batchId, batch)))
          .get()
        const existingOp = existing?.ops.find((o) => o.op === 'pool.add')
        if (existing && existingOp && existingOp.op === 'pool.add') {
          const check = await owned(actor, id)
          if (!check) return { ok: false, error: 'not_found' }
          return { ok: true, frameId: existingOp.slide.id, revision: existing.revision }
        }
      }
      const resolved = await resolveBoardLayers(actor, id, layers)
      if (!resolved.ok) return resolved
      const frameId = newId('sl')
      const row = x === undefined || y === undefined ? await owned(actor, id) : null
      const auto = row?.doc ? availableFramePos(row.doc, { x: 0, y: 1.28 }) : null
      const px = x !== undefined ? round(x) : auto?.x
      const py = y !== undefined ? round(y) : auto?.y
      const result = await applyCarouselOps(actor, {
        carouselId: id,
        batchId: batch ?? crypto.randomUUID(),
        ops: [{ op: 'pool.add', slide: { id: frameId, ...(background ? { background } : {}), layers: resolved.layers }, ...(px !== undefined ? { x: px } : {}), ...(py !== undefined ? { y: py } : {}) }],
      })
      return result.ok ? { ok: true, frameId, revision: result.revision } : result
    },
  ),
  tool(
    'update_frame',
    'Directly updates any frame on the board (whether currently used as a Final Carousel slide or unplaced) or loose board elements (frameId = "bd_board000"). Pass `background` (hex color or null to reset), full replacement `layers`, and/or raw `ops` (layer.add/update/remove/move — including across frames in one batch, photo uploadIds from find_uploads, and crop/zoom/resize patches).',
    z.object({
      carouselId,
      batchId,
      frameId: z.string().min(1).describe(`The frame id, or "${BOARD_ID}" for loose board elements.`),
      background: Color.nullable().optional().describe('Optional hex background color (e.g. "#ffffff"), or null to reset to default dark.'),
      layers: z.array(BoardLayer).max(100).optional(),
      ops: z.array(BoardOp).min(1).max(200).optional(),
    }),
    async (actor, { carouselId: id, batchId: batch, frameId, background, layers, ops }) => {
      const nextOps: Op[] = []
      if (layers) {
        const resolved = await resolveBoardLayers(actor, id, layers)
        if (!resolved.ok) return resolved
        const currentDoc = background === undefined ? (await owned(actor, id))?.doc : null
        const preserved = currentDoc ? findContainer(currentDoc, frameId)?.background : undefined
        const bg = background === undefined ? preserved : (background ?? undefined)
        nextOps.push({ op: 'slide.replace', slideId: frameId, slide: { id: frameId, ...(bg ? { background: bg } : {}), layers: resolved.layers } })
      } else if (ops) {
        const resolved = await resolveBoardOps(actor, id, ops)
        if (!resolved.ok) return resolved
        nextOps.push(...resolved.ops)
      }
      if (background !== undefined && !layers) {
        nextOps.push({ op: 'slide.setBackground', slideId: frameId, background })
      }
      if (!nextOps.length) return { ok: false, error: 'invalid_input' }
      const result = await applyCarouselOps(actor, { carouselId: id, batchId: batch ?? crypto.randomUUID(), ops: nextOps })
      return result.ok ? { ok: true, frameId, revision: result.revision } : result
    },
  ),
  tool(
    'set_carousel_slide',
    'Manages slides in the Final Carousel: assigns a board frame to a slide (link), removes a slide back to an unplaced board frame (unlink), reorders a slide (move), adds an empty slide (add_slide), or removes an empty slide (remove_slide).',
    z.object({
      carouselId,
      batchId,
      action: z.enum(['link', 'unlink', 'move', 'add_slide', 'remove_slide']),
      frameId: z.string().min(1).optional().describe('Required for link, unlink, and move.'),
      toIndex: z.number().int().min(0).optional().describe('0-based Final Carousel slide index for link, move, or remove_slide.'),
      swap: z.boolean().default(true).describe('For link: true replaces the slide at toIndex (leaving the previous slide as an unplaced frame); false inserts a new slide.'),
    }),
    async (actor, { carouselId: id, batchId: batch, action, frameId, toIndex, swap }) => {
      let op: Op
      if (action === 'add_slide') {
        op = { op: 'slot.add' }
      } else if (action === 'remove_slide') {
        if (toIndex === undefined) return { ok: false, error: 'invalid_input' }
        op = { op: 'slot.remove', index: toIndex }
      } else {
        if (!frameId) return { ok: false, error: 'invalid_input' }
        op =
          action === 'unlink'
            ? { op: 'slide.unlink', slideId: frameId }
            : action === 'move'
              ? { op: 'slide.move', slideId: frameId, toIndex: toIndex ?? 0 }
              : { op: 'slide.link', slideId: frameId, toIndex: toIndex ?? 0, swap }
      }
      const result = await applyCarouselOps(actor, { carouselId: id, batchId: batch ?? crypto.randomUUID(), ops: [op] })
      return result.ok ? { ok: true, revision: result.revision } : result
    },
  ),
  tool(
    'edit_carousel',
    'Changes carousel structure or metadata as one revision: adds or removes slides (slide.add, slide.remove, slot.add, slot.remove), reorders slides (slide.move), moves frames on the board (frame.place), retitles the carousel (doc.setTitle), or changes its aspect ratio (doc.setAspect).',
    z.object({ carouselId, batchId, ops: z.array(Op).min(1).max(200) }),
    (actor, { carouselId: id, batchId: batch, ops }) =>
      ops.every((op) => CAROUSEL_OPS.has(op.op)) ? applyCarouselOps(actor, { carouselId: id, batchId: batch ?? crypto.randomUUID(), ops }) : Promise.resolve({ ok: false, error: 'slide_edit_needs_version' }),
  ),
  tool(
    'list_versions',
    "Lists a slide's versions, oldest first: each one's takeId, name, status, the version it was made from, what was asked, and which one the carousel uses now.",
    z.object({ carouselId, slideId: z.string().min(1).describe('The slide, by id.') }),
    (actor, input) => listVersions(actor, input),
  ),
  tool(
    'use_version',
    'Puts ready versions in the carousel, each in place of its slide, all as one change the creator can undo. take_not_ready names the versions that are not ready and changes nothing.',
    z.object({ carouselId, batchId, takeIds: z.array(z.string().min(1)).min(1).max(50).describe('The versions, by takeId, at most one per slide.') }),
    async (actor, { carouselId: id, batchId: batch, takeIds }) => {
      if ((await takesCarousel(actor, takeIds)) !== id) return { ok: false, error: 'take_not_found' }
      const used = await useTake(actor, { takeIds, batchId: batch ?? crypto.randomUUID() })
      return used.ok ? { ok: true, revision: used.revision } : used
    },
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
    "Makes a copy of a photo layer's photo with the burned-in captions taken out, without changing the slide. It runs in the background: read it with get_photo_edit until it is ready, then put the new photo on the slide with replace_photo and source \"photo:<its photo id>\".",
    z.object({ carouselId, slideId: z.string().min(1), layerId: z.string().min(1) }),
    (actor, input) => removeCaptions(actor, input),
  ),
  tool('get_photo_edit', 'Reads a photo edit started by remove_captions.', z.object({ editId: z.string().min(1) }), (actor, input) => getPhotoEdit(actor, input)),
]

/** Runs a tool by name with raw input, as an adapter receives it. */
export async function runTool(actor: Actor, name: string, raw: unknown, ctx: ToolContext = {}, tools: readonly CarouselTool[] = TOOLS) {
  const found = tools.find((t) => t.name === name)
  if (!found) return { ok: false, error: 'unknown_tool' } as const
  const parsed = found.input.safeParse(raw)
  if (!parsed.success) return { ok: false, error: 'invalid_input', issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) } as const
  return found.run(actor, parsed.data as never, ctx)
}
