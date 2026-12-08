// The carousel document and the ops that edit it (docs/design/carousel-editor.md, "Agents and MCP"). Pure, with no
// server imports: the editor runs `apply` for optimistic updates and the server runs it as the authority.
import { z } from 'zod'

export const ASPECTS = ['4:5', '1:1', '9:16'] as const
export type Aspect = (typeof ASPECTS)[number]
/** Width over height. */
export const ASPECT_RATIO: Record<Aspect, number> = { '4:5': 4 / 5, '1:1': 1, '9:16': 9 / 16 }
/** The exported JPEG's width and height in pixels. */
export const EXPORT_SIZE: Record<Aspect, readonly [number, number]> = { '4:5': [1080, 1350], '1:1': [1080, 1080], '9:16': [1080, 1920] }

export const MAX_SLIDES = 20
export const MAX_LAYERS = 100
export const MAX_TEXT = 500
export const MAX_HTML = 16_000
export const MAX_DOC_BYTES = 256 * 1024
/** An html layer's markup is authored in CSS px for a box `w * DESIGN_WIDTH` wide and `h * DESIGN_WIDTH` tall. */
export const DESIGN_WIDTH = 1080

export const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n))
/** Rounds a stored fraction to 4 decimals: about 0.1 px at 1080 wide. */
export const round = (n: number) => Math.round(n * 1e4) / 1e4

// Made by the client, so retries and optimistic UI agree on them.
export const Id = z.string().regex(/^[a-z]{2}_[A-Za-z0-9]{8,}$/)
export const Color = z.string().regex(/^#[0-9a-f]{6}$/)
// More fonts later are new enum values, so documents never migrate.
export const Font = z.enum(['TikTok Sans'])
export const Aspect = z.enum(ASPECTS)

// x and w are fractions of the slide's width, y of its height. Every size, an h included, is a fraction of the width.
const base = {
  id: Id,
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  rotation: z.number().default(0),
  opacity: z.number().min(0).max(1),
}
const textFields = {
  text: z.string().max(MAX_TEXT),
  font: Font,
  size: z.number().positive(),
  weight: z.union([z.literal(400), z.literal(700), z.literal(800)]),
  color: Color,
  align: z.enum(['left', 'center', 'right']),
  outline: Color.nullable(),
  background: Color.nullable(),
}
const shapeFields = { h: z.number().positive(), shape: z.enum(['rect', 'ellipse']), fill: Color }

// Strict, so a layer.update can't give a text layer a shape's field.
export const TextLayer = z.strictObject({ type: z.literal('text'), ...base, ...textFields }) // height follows the text
export const ShapeLayer = z.strictObject({ type: z.literal('shape'), ...base, ...shapeFields })
// Markup Glendy wrote, sanitized on the server (src/server/carousel/html.ts). Photos in it are <img src="photo:ph_…">.
export const HtmlLayer = z.strictObject({
  type: z.literal('html'),
  ...base,
  h: z.number().positive(),
  name: z.string().max(80),
  html: z.string().max(MAX_HTML),
})
export const Crop = z.strictObject({ zoom: z.number().min(1).max(3), cx: z.number().min(0).max(1), cy: z.number().min(0).max(1) })
export const DEFAULT_CROP = { zoom: 1, cx: 0.5, cy: 0.5 } as const
const VideoMoment = z.number().int().min(0).nullable()
// A carousel_photo filling its box as `crop` says. timeMs is the video moment, as on a slide's photo: null for a photo from Uploads.
export const PhotoLayer = z.strictObject({ type: z.literal('photo'), ...base, h: z.number().positive(), photoId: Id, crop: Crop, timeMs: VideoMoment })
export const Layer = z.discriminatedUnion('type', [TextLayer, ShapeLayer, HtmlLayer, PhotoLayer])
// photoId names a carousel_photo. timeMs is the video moment it came from (null later for uploads).
export const Photo = z.strictObject({ photoId: Id, timeMs: VideoMoment, crop: Crop })
// A slide with no photo draws its layers on a plain background, as a generated draft does.
// Old code wrote person placeholders (role "person") until migration 0047 deleted them; one written during that deploy is dropped.
const layers = z.preprocess((v) => (Array.isArray(v) ? v.filter((l) => l?.role !== 'person') : v), z.array(Layer).max(MAX_LAYERS))
export const Slide = z.strictObject({ id: Id, photo: Photo.nullable(), layers }) // back to front
export const CarouselDoc = z.strictObject({
  v: z.literal(1),
  title: z.string().max(120),
  aspect: Aspect,
  slides: z.array(Slide).min(1).max(MAX_SLIDES),
})

// No default on rotation here: a patch must name only the fields it changes. No html: a client can't rewrite markup.
// A photo layer's photoId and timeMs change together, which the server checks against the photo's row.
const { id: _id, ...patchable } = base
export const LayerPatch = z
  .strictObject({ ...patchable, rotation: z.number(), ...textFields, ...shapeFields, name: z.string().max(80), photoId: Id, crop: Crop, timeMs: VideoMoment })
  .partial()

export const Op = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('slide.add'), after: Id.nullable(), slide: Slide }),
  z.strictObject({ op: z.literal('slide.remove'), slideId: Id }),
  // The slide keeps its id, so a link to it and everything keyed to it survive.
  z.strictObject({ op: z.literal('slide.replace'), slideId: Id, slide: Slide }),
  z.strictObject({ op: z.literal('slide.move'), slideId: Id, toIndex: z.number().int().min(0) }),
  // A null photoId takes the photo off; a photo on a slide without one comes in at the default crop.
  z.strictObject({ op: z.literal('slide.setPhoto'), slideId: Id, photoId: Id.nullable(), timeMs: z.number().int().min(0).nullable() }),
  z.strictObject({ op: z.literal('slide.setCrop'), slideId: Id, crop: Crop }),
  z.strictObject({ op: z.literal('layer.add'), slideId: Id, layer: Layer, index: z.number().int().min(0).optional() }),
  z.strictObject({ op: z.literal('layer.update'), slideId: Id, layerId: Id, patch: LayerPatch }),
  z.strictObject({ op: z.literal('layer.remove'), slideId: Id, layerId: Id }),
  z.strictObject({ op: z.literal('layer.move'), slideId: Id, layerId: Id, toIndex: z.number().int().min(0) }),
  z.strictObject({ op: z.literal('doc.setAspect'), aspect: Aspect }),
  z.strictObject({ op: z.literal('doc.setTitle'), title: z.string().max(120) }),
])

export type Crop = z.infer<typeof Crop>
export type Photo = z.infer<typeof Photo>
export type TextLayer = z.infer<typeof TextLayer>
export type ShapeLayer = z.infer<typeof ShapeLayer>
export type HtmlLayer = z.infer<typeof HtmlLayer>
export type PhotoLayer = z.infer<typeof PhotoLayer>
export type Layer = z.infer<typeof Layer>
export type LayerPatch = z.infer<typeof LayerPatch>
export type Slide = z.infer<typeof Slide>
export type CarouselDoc = z.infer<typeof CarouselDoc>
export type Op = z.infer<typeof Op>

/** Why an op was rejected. `photo_not_found` comes from the server, which knows the conversion's photos. */
export const INVALID_OP_REASONS = [
  'slide_not_found',
  'layer_not_found',
  'last_slide',
  'too_many_slides',
  'too_many_layers',
  'id_taken',
  'photo_not_found',
  'invalid_value',
] as const
export type InvalidOpReason = (typeof INVALID_OP_REASONS)[number]

type Applied = { doc: CarouselDoc; inverse: Op } | { error: InvalidOpReason }

// An index past the end lands at the end, so a batch made against an older document still applies.
const moved = <T>(list: readonly T[], from: number, to: number) => {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(Math.min(to, next.length), 0, item)
  return next
}
// Array#toSpliced and Array#with are ES2023; the project targets ES2022.
const spliced = <T>(list: readonly T[], at: number, remove: number, ...items: T[]) => {
  const next = [...list]
  next.splice(at, remove, ...items)
  return next
}

/** Applies one op and returns the op that reverts it. Never mutates `doc`. */
export function apply(doc: CarouselDoc, op: Op): Applied {
  switch (op.op) {
    case 'doc.setAspect':
      return { doc: { ...doc, aspect: op.aspect }, inverse: { op: 'doc.setAspect', aspect: doc.aspect } }
    case 'doc.setTitle':
      return { doc: { ...doc, title: op.title }, inverse: { op: 'doc.setTitle', title: doc.title } }
    case 'slide.add': {
      if (doc.slides.length >= MAX_SLIDES) return { error: 'too_many_slides' }
      const layerIds = new Set(op.slide.layers.map((l) => l.id))
      if (doc.slides.some((s) => s.id === op.slide.id) || layerIds.size < op.slide.layers.length) return { error: 'id_taken' }
      const at = op.after === null ? 0 : doc.slides.findIndex((s) => s.id === op.after) + 1
      if (at === 0 && op.after !== null) return { error: 'slide_not_found' }
      return { doc: { ...doc, slides: spliced(doc.slides, at, 0, op.slide) }, inverse: { op: 'slide.remove', slideId: op.slide.id } }
    }
  }

  const index = doc.slides.findIndex((s) => s.id === op.slideId)
  if (index < 0) return { error: 'slide_not_found' }
  const slide = doc.slides[index]
  if (op.op === 'slide.replace') {
    if (op.slide.id !== op.slideId) return { error: 'invalid_value' }
    const layerIds = new Set(op.slide.layers.map((l) => l.id))
    const taken = new Set(doc.slides.filter((s) => s.id !== slide.id).flatMap((s) => s.layers.map((l) => l.id)))
    if (layerIds.size < op.slide.layers.length || op.slide.layers.some((l) => taken.has(l.id))) return { error: 'id_taken' }
    return { doc: { ...doc, slides: spliced(doc.slides, index, 1, op.slide) }, inverse: { op: 'slide.replace', slideId: slide.id, slide } }
  }
  const withSlide = (next: Slide, inverse: Op): Applied => ({ doc: { ...doc, slides: spliced(doc.slides, index, 1, next) }, inverse })

  switch (op.op) {
    case 'slide.remove':
      if (doc.slides.length === 1) return { error: 'last_slide' }
      return {
        doc: { ...doc, slides: spliced(doc.slides, index, 1) },
        inverse: { op: 'slide.add', after: index === 0 ? null : doc.slides[index - 1].id, slide },
      }
    case 'slide.move':
      return { doc: { ...doc, slides: moved(doc.slides, index, op.toIndex) }, inverse: { op: 'slide.move', slideId: slide.id, toIndex: index } }
    case 'slide.setPhoto': {
      const inverse: Op = { op: 'slide.setPhoto', slideId: slide.id, photoId: slide.photo?.photoId ?? null, timeMs: slide.photo?.timeMs ?? null }
      if (op.photoId === null) return slide.photo ? withSlide({ ...slide, photo: null }, inverse) : { error: 'invalid_value' }
      return withSlide({ ...slide, photo: { crop: DEFAULT_CROP, ...slide.photo, photoId: op.photoId, timeMs: op.timeMs } }, inverse)
    }
    case 'slide.setCrop':
      if (!slide.photo) return { error: 'invalid_value' }
      return withSlide({ ...slide, photo: { ...slide.photo, crop: op.crop } }, { op: 'slide.setCrop', slideId: slide.id, crop: slide.photo.crop })
    case 'layer.add':
      if (slide.layers.length >= MAX_LAYERS) return { error: 'too_many_layers' }
      if (slide.layers.some((l) => l.id === op.layer.id)) return { error: 'id_taken' }
      return withSlide(
        { ...slide, layers: spliced(slide.layers, op.index ?? slide.layers.length, 0, op.layer) },
        { op: 'layer.remove', slideId: slide.id, layerId: op.layer.id },
      )
  }

  const at = slide.layers.findIndex((l) => l.id === op.layerId)
  if (at < 0) return { error: 'layer_not_found' }
  const layer = slide.layers[at]
  switch (op.op) {
    case 'layer.update': {
      const next = Layer.safeParse({ ...layer, ...op.patch })
      if (!next.success) return { error: 'invalid_value' }
      const before = Object.fromEntries(Object.keys(op.patch).map((k) => [k, layer[k as keyof Layer]])) as LayerPatch
      return withSlide({ ...slide, layers: spliced(slide.layers, at, 1, next.data) }, { op: 'layer.update', slideId: slide.id, layerId: layer.id, patch: before })
    }
    case 'layer.remove':
      return withSlide({ ...slide, layers: spliced(slide.layers, at, 1) }, { op: 'layer.add', slideId: slide.id, layer, index: at })
    case 'layer.move':
      return withSlide({ ...slide, layers: moved(slide.layers, at, op.toIndex) }, { op: 'layer.move', slideId: slide.id, layerId: layer.id, toIndex: at })
  }
}

export const docBytes = (doc: CarouselDoc) => new TextEncoder().encode(JSON.stringify(doc)).length

/** Applies a batch atomically: every op or none. The inverse reverts the whole batch, newest op first. */
export function applyAll(doc: CarouselDoc, ops: readonly Op[]): { doc: CarouselDoc; inverse: Op[] } | { error: InvalidOpReason; index: number } {
  const inverse: Op[] = []
  let current = doc
  for (const [index, op] of ops.entries()) {
    const result = apply(current, op)
    if ('error' in result) return { error: result.error, index }
    current = result.doc
    inverse.unshift(result.inverse)
  }
  // Checked once per batch: the last op is the one that crossed the limit as far as the caller can act on it.
  if (ops.length > 0 && docBytes(current) > MAX_DOC_BYTES) return { error: 'invalid_value', index: ops.length - 1 }
  return { doc: current, inverse }
}

/** How an html layer's markup names one of the carousel's photos, as an img's src: `photo:` and the photo's id. */
export const PHOTO_REF = /photo:([a-z]{2}_[A-Za-z0-9]{8,})/

/** The photo ids an html layer's markup shows, in order, each once. */
export const photoRefs = (html: string) => [...new Set(Array.from(html.matchAll(new RegExp(`src="${PHOTO_REF.source}"`, 'g')), (m) => m[1]))]

/** Every photo a slide shows, each once: its own, its photo layers', and those its html layers name. */
export const slidePhotos = (slide: Slide) => [
  ...new Set([...(slide.photo ? [slide.photo.photoId] : []), ...slide.layers.flatMap((l) => (l.type === 'photo' ? [l.photoId] : l.type === 'html' ? photoRefs(l.html) : []))]),
]

/** A fresh id such as `sl_3f9a0c1b2d4e`: `sl` slides, `ly` layers, `ph` photos. */
export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`

/** A text layer in the default style: white TikTok Sans with a black outline, no background, centered, 84% wide. */
export const defaultTextLayer = (patch: Partial<Omit<TextLayer, 'type'>> = {}): TextLayer => ({
  id: newId('ly'),
  type: 'text',
  x: 0.08,
  y: 0.62,
  w: 0.84,
  rotation: 0,
  opacity: 1,
  text: 'Your words here',
  font: 'TikTok Sans',
  size: 0.064,
  weight: 800,
  color: '#ffffff',
  align: 'center',
  outline: '#000000',
  background: null,
  ...patch,
})

/**
 * A photo layer for a photo `mediaAspect` wide over tall, 60% of the slide's width (less if that is too tall), centered
 * on `at` (fractions of the slide's width and height) and kept on the slide.
 */
export function photoLayer(photo: { photoId: string; timeMs: number | null; mediaAspect: number }, aspect: Aspect, at = { x: 0.5, y: 0.5 }): PhotoLayer {
  const slideH = 1 / ASPECT_RATIO[aspect]
  const w = Math.min(0.6, (0.8 * slideH) * photo.mediaAspect)
  const h = w / photo.mediaAspect
  const hFrac = h / slideH
  return {
    id: newId('ly'),
    type: 'photo',
    x: round(clamp(at.x - w / 2, 0, 1 - w)),
    y: round(clamp(at.y - hFrac / 2, 0, 1 - hFrac)),
    w: round(w),
    h: round(h),
    rotation: 0,
    opacity: 1,
    photoId: photo.photoId,
    timeMs: photo.timeMs,
    crop: DEFAULT_CROP,
  }
}
