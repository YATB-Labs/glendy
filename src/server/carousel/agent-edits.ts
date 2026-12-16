// Glendy's edit tools, the parts that need no I/O (docs/design/carousel-editor.md, "Agents and MCP: one operation
// layer"): each tool's input, in px on the design canvas the way Glendy writes slides, and the ops it makes. ./tools.ts
// runs them for Glendy's chat and the MCP server, each call saved as a new version of its slide.
import { z } from 'zod'
import { ASPECT_RATIO, clamp, DEFAULT_CROP, DESIGN_WIDTH, Id, MAX_ZOOM, round, type Aspect, type CarouselDoc, type Crop, type Layer, type LayerPatch, type Op } from '#/lib/carousel-doc'

/** The canvas's height in px for an aspect, DESIGN_WIDTH wide. */
export const canvasHeight = (aspect: Aspect) => Math.round(DESIGN_WIDTH / ASPECT_RATIO[aspect])

export const Box = z
  .object({ left: z.number(), top: z.number(), width: z.number(), height: z.number() })
  .describe('A box in px on the canvas: its left and top edges, its width and height.')

// One string, not an object of nullable fields: strict tool schemas allow only so many union types per request.
export const PhotoSource = z
  .string()
  .describe('Where the photo comes from: "frame:<ms>" for the frame of the video at that moment, such as "frame:4200"; "upload:<id>" for one of the creator\'s uploads; "photo:<id>" for a photo the carousel already shows.')

export const CropInput = z
  .object({
    zoom: z.number().describe('1 shows the whole photo filling the box; 2 is twice as close. At most 10.'),
    cx: z.number().describe('The point of the photo at the middle of the box, from 0 (left edge) to 1 (right edge).'),
    cy: z.number().describe('The same from 0 (top edge) to 1 (bottom edge).'),
    rotation: z.number().describe("The photo's turn inside its box in degrees, from -180 to 180. Usually 0."),
  })
  .describe('How the photo fills its box. The photo always covers the box, so a box of another shape crops it.')

export type PhotoSource = z.infer<typeof PhotoSource>
export type Box = z.infer<typeof Box>

/** A photo source read: a moment of the video, or an upload's or a carousel photo's id. Null when it names none. */
export function parseSource(s: PhotoSource): { kind: 'frame'; ms: number } | { kind: 'upload' | 'photo'; id: string } | null {
  const m = s.trim().match(/^(frame|upload|photo):\s*(\S+)$/)
  if (!m) return null
  if (m[1] !== 'frame') return { kind: m[1] as 'upload' | 'photo', id: m[2] }
  const ms = Number(m[2].replace(/ms$/, ''))
  return Number.isFinite(ms) && ms >= 0 ? { kind: 'frame', ms: Math.round(ms) } : null
}

/** The source as a key for the photo it resolves to, the same for the same photo; null when it names none. */
export function sourceKey(s: PhotoSource): string | null {
  const p = parseSource(s)
  return p && (p.kind === 'frame' ? `frame:${p.ms}` : `${p.kind}:${p.id}`)
}

const layerRef = { slideId: Id.describe('The slide, by id.'), layerId: Id.describe('The layer, by id.') }

export const EDIT_INPUTS = {
  add_photo: z.object({
    slideId: Id.describe('The slide, by id.'),
    source: PhotoSource,
    box: Box.nullable().describe('Where the photo goes. Null centers it at 60% of the slide width, in its own shape.'),
    crop: CropInput.nullable().describe('Null shows the whole photo.'),
    opacity: z.number().nullable().describe('From 0 (invisible) to 1 (solid). Null is 1.'),
    index: z.number().int().nullable().describe("The photo's place in the stack, 0 the back. Null puts it in front."),
  }),
  replace_photo: z.object({ ...layerRef, source: PhotoSource }),
  update_layer: z.object({
    ...layerRef,
    box: Box.nullable().describe('Moves and resizes the layer. A text layer keeps the height its words need. Null leaves it.'),
    rotation: z.number().nullable().describe('Turns the whole layer, in degrees. Null leaves it.'),
    opacity: z.number().nullable().describe('From 0 (invisible) to 1 (solid). Null leaves it.'),
    crop: CropInput.nullable().describe('Zooms, pans or turns a photo inside its box. Null leaves it.'),
  }),
  remove_layer: z.object(layerRef),
  move_layer: z.object({ ...layerRef, toIndex: z.number().int().describe("The layer's new place in the stack, 0 the back.") }),
}

export type EditTool = keyof typeof EDIT_INPUTS
export const EDIT_TOOLS = Object.keys(EDIT_INPUTS) as EditTool[]

export const EDIT_DESCRIPTIONS: Record<EditTool, string> = {
  add_photo: 'Puts a photo on a slide: a frame of the video, a photo from Uploads, or one the carousel already has.',
  replace_photo: "Swaps the photo in a photo layer for another, keeping the layer's box and resetting its crop.",
  update_layer: "Moves, resizes, turns or fades any layer, and zooms, pans or turns a photo inside its box. Only the fields you set change.",
  remove_layer: 'Takes a layer off its slide.',
  move_layer: 'Moves a layer forward or back in its slide’s stack.',
}

/** One call of an edit tool, as Glendy's chat answer lists them. */
export type EditCall = { [T in EditTool]: { tool: T; input: z.infer<(typeof EDIT_INPUTS)[T]> } }[EditTool]

/** The photo a source resolved to, with its width over height (1 when unknown). */
export type ResolvedPhoto = { photoId: string; aspect: number }

const cropOf = (c: z.infer<typeof CropInput>): Crop => ({
  zoom: clamp(c.zoom, 1, MAX_ZOOM),
  cx: clamp(c.cx),
  cy: clamp(c.cy),
  rotation: clamp(c.rotation, -180, 180),
})

/** A px box as a layer's fractions, kept on the canvas. A text layer has no h: its height follows its words. */
export function boxOf(b: Box, aspect: Aspect) {
  const h = canvasHeight(aspect)
  const w = clamp(b.width, 1, DESIGN_WIDTH)
  const bh = clamp(b.height, 1, h)
  return {
    x: round(clamp(b.left, 0, DESIGN_WIDTH - w) / DESIGN_WIDTH),
    y: round(clamp(b.top, 0, h - bh) / h),
    w: round(w / DESIGN_WIDTH),
    h: round(bh / DESIGN_WIDTH),
  }
}

/** A layer's box in px on the canvas. A text layer's height is an estimate from its line height. */
export function pxBox(l: Layer, aspect: Aspect): Box {
  const px = (n: number) => Math.round(n)
  const h = l.type === 'text' ? l.size * (l.lineHeight ?? 1.35) * Math.max(1, l.text.split('\n').length) : l.h
  return { left: px(l.x * DESIGN_WIDTH), top: px(l.y * canvasHeight(aspect)), width: px(l.w * DESIGN_WIDTH), height: px(h * DESIGN_WIDTH) }
}

/** The box a photo of `aspect` (width over height) gets when none is given: 60% wide, centered, kept on the slide. */
function defaultBox(photoAspect: number, slide: Aspect): Box {
  const h = canvasHeight(slide)
  const width = Math.min(0.6 * DESIGN_WIDTH, 0.8 * h * photoAspect)
  const height = width / photoAspect
  return { left: (DESIGN_WIDTH - width) / 2, top: (h - height) / 2, width, height }
}

export type EditFailure = { error: 'slide_not_found' | 'layer_not_found' | 'not_a_photo' | 'bad_source' | 'photo_not_found' }

/**
 * The ops one edit call makes on `doc`, with each photo source already resolved by `photo`. `newLayerId` names a layer
 * the call adds. A failure names what the call got wrong, for the model.
 */
export function editOps(doc: CarouselDoc, call: EditCall, photo: (s: PhotoSource) => ResolvedPhoto | undefined, newLayerId: string): Op[] | EditFailure {
  const slide = doc.slides.find((s) => s.id === call.input.slideId)
  if (!slide) return { error: 'slide_not_found' }
  const resolve = (s: PhotoSource): ResolvedPhoto | EditFailure => (sourceKey(s) === null ? { error: 'bad_source' } : (photo(s) ?? { error: 'photo_not_found' }))
  if (call.tool === 'add_photo') {
    const { source, box, crop, opacity, index } = call.input
    const found = resolve(source)
    if ('error' in found) return found
    const layer: Layer = {
      id: newLayerId,
      type: 'photo',
      ...boxOf(box ?? defaultBox(found.aspect, doc.aspect), doc.aspect),
      rotation: 0,
      opacity: clamp(opacity ?? 1),
      photoId: found.photoId,
      crop: crop ? cropOf(crop) : DEFAULT_CROP,
    }
    return [{ op: 'layer.add', slideId: slide.id, layer, ...(index !== null && { index: clamp(index, 0, slide.layers.length) }) }]
  }
  const layer = slide.layers.find((l) => l.id === call.input.layerId)
  if (!layer) return { error: 'layer_not_found' }
  const ref = { slideId: slide.id, layerId: layer.id }
  switch (call.tool) {
    case 'replace_photo': {
      if (layer.type !== 'photo') return { error: 'not_a_photo' }
      const found = resolve(call.input.source)
      if ('error' in found) return found
      return [{ op: 'layer.update', ...ref, patch: { photoId: found.photoId, crop: DEFAULT_CROP } }]
    }
    case 'update_layer': {
      const { box, rotation, opacity, crop } = call.input
      if (crop && layer.type !== 'photo') return { error: 'not_a_photo' }
      const fit = box && boxOf(box, doc.aspect)
      const patch: LayerPatch = {
        ...(fit && (layer.type === 'text' ? { x: fit.x, y: fit.y, w: fit.w } : fit)),
        ...(rotation !== null && { rotation: clamp(rotation, -180, 180) }),
        ...(opacity !== null && { opacity: clamp(opacity) }),
        ...(crop && { crop: cropOf(crop) }),
      }
      return Object.keys(patch).length ? [{ op: 'layer.update', ...ref, patch }] : []
    }
    case 'remove_layer':
      return [{ op: 'layer.remove', ...ref }]
    case 'move_layer':
      return [{ op: 'layer.move', ...ref, toIndex: clamp(call.input.toIndex, 0, slide.layers.length - 1) }]
  }
}
