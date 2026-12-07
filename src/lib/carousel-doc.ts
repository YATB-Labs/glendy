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
/** A slot holds its selected slide and at most this many alternates. */
export const MAX_ALTERNATES = 10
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
// `person` marks a placeholder where a photo of the creator goes, so a later step can find it.
export const LAYER_ROLES = ['person'] as const
export const HtmlLayer = z.strictObject({
  type: z.literal('html'),
  ...base,
  h: z.number().positive(),
  name: z.string().max(80),
  html: z.string().max(MAX_HTML),
  role: z.enum(LAYER_ROLES).optional(),
})
export const Crop = z.strictObject({ zoom: z.number().min(1).max(3), cx: z.number().min(0).max(1), cy: z.number().min(0).max(1) })
export const DEFAULT_CROP = { zoom: 1, cx: 0.5, cy: 0.5 } as const
// A photo covering its box, zoomed on the crop's focus point. photoId names a photo of the board, whose row records the
// video moment it came from, or none for an upload. A full-bleed background is an image layer the size of the slide.
export const ImageLayer = z.strictObject({ type: z.literal('image'), ...base, h: z.number().positive(), photoId: Id, crop: Crop })
export const Layer = z.discriminatedUnion('type', [TextLayer, ShapeLayer, HtmlLayer, ImageLayer])
// Layers only: a slide with no image layer draws its layers on a plain background, as a generated draft does.
export const Slide = z.strictObject({ id: Id, layers: z.array(Layer).max(MAX_LAYERS) }) // back to front
export const CarouselDoc = z.strictObject({
  v: z.literal(1),
  title: z.string().max(120),
  aspect: Aspect,
  slides: z.array(Slide).min(1).max(MAX_SLIDES),
  // Each slot's unselected slides, oldest first, by the id of the slot's selected slide (docs/design/carousel-boards.md,
  // "Variants"). Absent when no slot has any. `slides` is what the carousel shows and exports.
  alternates: z.record(Id, z.array(Slide).min(1).max(MAX_ALTERNATES)).optional(),
})

// No default on rotation here: a patch must name only the fields it changes. No html: a client can't rewrite markup.
const { id: _id, ...patchable } = base
export const LayerPatch = z
  .strictObject({ ...patchable, rotation: z.number(), ...textFields, ...shapeFields, name: z.string().max(80), photoId: Id, crop: Crop })
  .partial()

export const Op = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('slide.add'), after: Id.nullable(), slide: Slide }),
  z.strictObject({ op: z.literal('slide.remove'), slideId: Id }),
  z.strictObject({ op: z.literal('slide.move'), slideId: Id, toIndex: z.number().int().min(0) }),
  // `slideId` is the slot's selected slide. `select` makes the new slide the selected one, and needs it last.
  z.strictObject({ op: z.literal('slide.addAlternate'), slideId: Id, slide: Slide, index: z.number().int().min(0).optional(), select: z.boolean().optional() }),
  z.strictObject({ op: z.literal('slide.select'), slideId: Id }),
  z.strictObject({ op: z.literal('layer.add'), slideId: Id, layer: Layer, index: z.number().int().min(0).optional() }),
  z.strictObject({ op: z.literal('layer.update'), slideId: Id, layerId: Id, patch: LayerPatch }),
  z.strictObject({ op: z.literal('layer.remove'), slideId: Id, layerId: Id }),
  z.strictObject({ op: z.literal('layer.move'), slideId: Id, layerId: Id, toIndex: z.number().int().min(0) }),
  z.strictObject({ op: z.literal('doc.setAspect'), aspect: Aspect }),
  z.strictObject({ op: z.literal('doc.setTitle'), title: z.string().max(120) }),
])

export type Crop = z.infer<typeof Crop>
export type ImageLayer = z.infer<typeof ImageLayer>
export type TextLayer = z.infer<typeof TextLayer>
export type ShapeLayer = z.infer<typeof ShapeLayer>
export type HtmlLayer = z.infer<typeof HtmlLayer>
export type Layer = z.infer<typeof Layer>
export type LayerPatch = z.infer<typeof LayerPatch>
export type Slide = z.infer<typeof Slide>
export type CarouselDoc = z.infer<typeof CarouselDoc>
export type Op = z.infer<typeof Op>

/** Why an op was rejected. `photo_not_found` comes from the server, which knows the board's photos. */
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

/** Every slide of the document: the selected ones, then each slot's alternates. */
export const allSlides = (doc: CarouselDoc) => [...doc.slides, ...Object.values(doc.alternates ?? {}).flat()]

/** The document with the alternates under `set` replaced and those under `drop` gone. An empty list is no entry. */
function withAlternates(doc: CarouselDoc, set: Record<string, Slide[]>, drop: string[] = []): CarouselDoc {
  const next = { ...doc.alternates }
  for (const key of drop) delete next[key]
  for (const [key, list] of Object.entries(set)) {
    if (list.length) next[key] = list
    else delete next[key]
  }
  const { alternates: _, ...rest } = doc
  return Object.keys(next).length ? { ...rest, alternates: next } : rest
}

/** Where a slide is: selected at `index` of `slides` (`key` null), or at `index` of the alternates under `key`. */
function locate(doc: CarouselDoc, slideId: string) {
  const index = doc.slides.findIndex((s) => s.id === slideId)
  if (index >= 0) return { slide: doc.slides[index], key: null, index, put: (next: Slide) => ({ ...doc, slides: spliced(doc.slides, index, 1, next) }) }
  for (const [key, list] of Object.entries(doc.alternates ?? {})) {
    const at = list.findIndex((s) => s.id === slideId)
    if (at >= 0) return { slide: list[at], key, index: at, put: (next: Slide) => withAlternates(doc, { [key]: spliced(list, at, 1, next) }) }
  }
  return null
}

/** A slide the document may take: an id no slide has, and no layer id twice. */
const fresh = (doc: CarouselDoc, slide: Slide) =>
  !allSlides(doc).some((s) => s.id === slide.id) && new Set(slide.layers.map((l) => l.id)).size === slide.layers.length

/** The alternate at `at` under `key` as its slot's selected slide; the old one takes its place in the list. */
function select(doc: CarouselDoc, key: string, at: number): CarouselDoc {
  const list = doc.alternates?.[key] ?? []
  const index = doc.slides.findIndex((s) => s.id === key)
  const chosen = list[at]
  return { ...withAlternates(doc, { [chosen.id]: spliced(list, at, 1, doc.slides[index]) }, [key]), slides: spliced(doc.slides, index, 1, chosen) }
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
      if (!fresh(doc, op.slide)) return { error: 'id_taken' }
      const at = op.after === null ? 0 : doc.slides.findIndex((s) => s.id === op.after) + 1
      if (at === 0 && op.after !== null) return { error: 'slide_not_found' }
      return { doc: { ...doc, slides: spliced(doc.slides, at, 0, op.slide) }, inverse: { op: 'slide.remove', slideId: op.slide.id } }
    }
  }

  const found = locate(doc, op.slideId)
  if (!found) return { error: 'slide_not_found' }
  const { slide, key, index } = found

  switch (op.op) {
    case 'slide.remove': {
      if (key !== null) {
        return { doc: withAlternates(doc, { [key]: spliced(doc.alternates?.[key] ?? [], index, 1) }), inverse: { op: 'slide.addAlternate', slideId: key, slide, index } }
      }
      const list = doc.alternates?.[slide.id] ?? []
      // The newest alternate takes the slot.
      const promoted = list.at(-1)
      if (promoted) {
        return {
          doc: { ...withAlternates(doc, { [promoted.id]: list.slice(0, -1) }, [slide.id]), slides: spliced(doc.slides, index, 1, promoted) },
          inverse: { op: 'slide.addAlternate', slideId: promoted.id, slide, select: true },
        }
      }
      if (doc.slides.length === 1) return { error: 'last_slide' }
      return {
        doc: { ...doc, slides: spliced(doc.slides, index, 1) },
        inverse: { op: 'slide.add', after: index === 0 ? null : doc.slides[index - 1].id, slide },
      }
    }
    case 'slide.move':
      if (key !== null) return { error: 'slide_not_found' }
      return { doc: { ...doc, slides: moved(doc.slides, index, op.toIndex) }, inverse: { op: 'slide.move', slideId: slide.id, toIndex: index } }
    case 'slide.addAlternate': {
      if (key !== null) return { error: 'slide_not_found' }
      const list = doc.alternates?.[slide.id] ?? []
      if (list.length >= MAX_ALTERNATES) return { error: 'too_many_slides' }
      if (!fresh(doc, op.slide)) return { error: 'id_taken' }
      const at = Math.min(op.index ?? list.length, list.length)
      // Removing a selected slide promotes the newest alternate, so only a last one reverts exactly.
      if (op.select && at !== list.length) return { error: 'invalid_value' }
      const added = withAlternates(doc, { [slide.id]: spliced(list, at, 0, op.slide) })
      return { doc: op.select ? select(added, slide.id, at) : added, inverse: { op: 'slide.remove', slideId: op.slide.id } }
    }
    case 'slide.select': {
      if (key === null) return { doc, inverse: op }
      return { doc: select(doc, key, index), inverse: { op: 'slide.select', slideId: key } }
    }
    case 'layer.add':
      if (slide.layers.length >= MAX_LAYERS) return { error: 'too_many_layers' }
      if (slide.layers.some((l) => l.id === op.layer.id)) return { error: 'id_taken' }
      return {
        doc: found.put({ ...slide, layers: spliced(slide.layers, op.index ?? slide.layers.length, 0, op.layer) }),
        inverse: { op: 'layer.remove', slideId: slide.id, layerId: op.layer.id },
      }
  }

  const at = slide.layers.findIndex((l) => l.id === op.layerId)
  if (at < 0) return { error: 'layer_not_found' }
  const layer = slide.layers[at]
  const withLayers = (layers: Layer[], inverse: Op): Applied => ({ doc: found.put({ ...slide, layers }), inverse })
  switch (op.op) {
    case 'layer.update': {
      const next = Layer.safeParse({ ...layer, ...op.patch })
      if (!next.success) return { error: 'invalid_value' }
      const before = Object.fromEntries(Object.keys(op.patch).map((k) => [k, layer[k as keyof Layer]])) as LayerPatch
      return withLayers(spliced(slide.layers, at, 1, next.data), { op: 'layer.update', slideId: slide.id, layerId: layer.id, patch: before })
    }
    case 'layer.remove':
      return withLayers(spliced(slide.layers, at, 1), { op: 'layer.add', slideId: slide.id, layer, index: at })
    case 'layer.move':
      return withLayers(moved(slide.layers, at, op.toIndex), { op: 'layer.move', slideId: slide.id, layerId: layer.id, toIndex: at })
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

/** The photo ids layers show, as image layers and in html markup, each once. */
export const layerPhotos = (layers: readonly Layer[]) => [
  ...new Set(layers.flatMap((l) => (l.type === 'image' ? [l.photoId] : l.type === 'html' ? photoRefs(l.html) : []))),
]

/**
 * The slide's photo, which the photo tools (a moment of the video, Adjust photo, Remove captions) act on: its backmost
 * image layer, such as a full-bleed background. Null on a slide with none.
 */
export const slidePhoto = (slide: Slide) => slide.layers.find((l): l is ImageLayer => l.type === 'image') ?? null

/** An image layer covering the whole slide, at the default crop. */
export const fullBleedImage = (photoId: string, aspect: Aspect, id = newId('ly')): ImageLayer => ({
  id,
  type: 'image',
  x: 0,
  y: 0,
  w: 1,
  h: round(1 / ASPECT_RATIO[aspect]),
  rotation: 0,
  opacity: 1,
  photoId,
  crop: DEFAULT_CROP,
})

/** An image layer showing all of a `width` by `height` photo, centered and as large as fits in 80% of the slide. */
export function fittedImage(photoId: string, size: { width: number; height: number }, aspect: Aspect, id = newId('ly')): ImageLayer {
  // Every size is a fraction of the slide's width, so the slide is this many widths tall.
  const tall = 1 / ASPECT_RATIO[aspect]
  const ratio = size.height / size.width
  const w = Math.min(0.8, (0.8 * tall) / ratio)
  const h = w * ratio
  return { id, type: 'image', x: round((1 - w) / 2), y: round((tall - h) / 2 / tall), w: round(w), h: round(h), rotation: 0, opacity: 1, photoId, crop: DEFAULT_CROP }
}

/**
 * The ops that change the slide shape: `doc.setAspect`, then a `layer.update` for each unrotated image layer that
 * covers a slide or an alternate, so a background keeps covering it in the new shape. Each op undoes exactly, as one batch.
 */
export function aspectOps(doc: CarouselDoc, aspect: Aspect): Op[] {
  const covering = round(1 / ASPECT_RATIO[doc.aspect])
  const h = round(1 / ASPECT_RATIO[aspect])
  return [
    { op: 'doc.setAspect', aspect },
    ...allSlides(doc).flatMap((s) =>
      s.layers
        .filter((l) => l.type === 'image' && l.x === 0 && l.y === 0 && l.w === 1 && l.h === covering && l.rotation === 0)
        .map((l): Op => ({ op: 'layer.update', slideId: s.id, layerId: l.id, patch: { h } })),
    ),
  ]
}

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
