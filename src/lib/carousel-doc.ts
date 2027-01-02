// The carousel document and the ops that edit it (docs/design/carousel-editor.md, "Agents and MCP"). Pure, with no
// server imports: the editor runs `apply` for optimistic updates and the server runs it as the authority.
import { z } from 'zod'
import { FONTS } from './fonts.ts'

export const ASPECTS = ['4:5', '1:1', '9:16', '16:9'] as const
export type AspectPreset = (typeof ASPECTS)[number]
/** A preset, or a custom export size in px, such as `1200x1500`. */
export type Aspect = AspectPreset | `${number}x${number}`
const PRESET_SIZE: Record<AspectPreset, readonly [number, number]> = { '4:5': [1080, 1350], '1:1': [1080, 1080], '9:16': [1080, 1920], '16:9': [1920, 1080] }
export const isPreset = (aspect: Aspect): aspect is AspectPreset => aspect in PRESET_SIZE
/** The exported JPEG's width and height in pixels. */
export const exportSize = (aspect: Aspect): readonly [number, number] => {
  if (isPreset(aspect)) return PRESET_SIZE[aspect]
  const [width, height] = aspect.split('x').map(Number)
  return [width, height]
}
/** Width over height. */
export const aspectRatio = (aspect: Aspect) => {
  const [width, height] = exportSize(aspect)
  return width / height
}
/** For people: `4:5`, or `1200 × 1500`. */
export const aspectLabel = (aspect: Aspect) => aspect.replace('x', ' × ')

export const MIN_SIDE = 320
// An export holds every slide's JPEG in one Worker's memory, twice while it zips them.
export const MAX_SIDE = 2160
/** How many times longer than the other a side can be, so that thumbnails stay usable. */
export const MAX_STRETCH = 3
/** The custom size as an aspect, or null when it is out of bounds. */
export const customAspect = (width: number, height: number): Aspect | null => {
  const fits = [width, height].every((n) => Number.isInteger(n) && n >= MIN_SIDE && n <= MAX_SIDE)
  return fits && Math.max(width, height) <= MAX_STRETCH * Math.min(width, height) ? `${width}x${height}` : null
}

/** An exact size as an aspect: the preset of that size, else the custom size, or null when it is out of bounds. */
export const sizeAspect = (width: number, height: number): Aspect | null =>
  ASPECTS.find((a) => PRESET_SIZE[a][0] === width && PRESET_SIZE[a][1] === height) ?? customAspect(width, height)
/** A ratio as an aspect: 1080 px on the short side and at most 1920 px on the long one, as the presets are and TikTok takes. */
export const ratioAspect = (width: number, height: number): Aspect | null => {
  if (!(width > 0 && height > 0)) return null
  const scale = Math.min(1080 / Math.min(width, height), 1920 / Math.max(width, height))
  return sizeAspect(Math.round(width * scale), Math.round(height * scale))
}

export const BOARD_ID = 'bd_board000'
export const MAX_LAYERS = 100
export const MAX_TEXT = 500
export const MAX_HTML = 16_000
// A crop can zoom past what the Zoom slider reaches: crop mode keeps the picture still while its frame shrinks.
export const MAX_ZOOM = 10
export const MAX_DOC_BYTES = 256 * 1024
/** An html layer's markup is authored in CSS px for a box `w * DESIGN_WIDTH` wide and `h * DESIGN_WIDTH` tall. */
export const DESIGN_WIDTH = 1080
export const DEFAULT_SHAPE_RADIUS = 0.03
export const DEFAULT_STROKE_WIDTH = 0.008
export const MAX_STROKE_WIDTH = 0.05
export const MAX_SHAPE_RADIUS = 0.5

export const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n))
/** Rounds a stored fraction to 4 decimals: about 0.1 px at 1080 wide. */
export const round = (n: number) => Math.abs(n) > Number.MAX_SAFE_INTEGER / 1e4 ? n : Math.round(n * 1e4) / 1e4

// Made by the client, so retries and optimistic UI agree on them.
export const Id = z.string().regex(/^[a-z]{2}_[A-Za-z0-9]{8,}$/)
/** Takes #rgb or #rrggbb in any case and stores lowercase #rrggbb, so agents that write #FFF or #FAFAFA are not refused. */
export const Color = z
  .string()
  .trim()
  .regex(/^#(?:[0-9a-fA-F]{3}){1,2}$/, 'Expected a hex color as #rrggbb or #rgb, such as #ffffff')
  .overwrite((s) => (s.length === 4 ? `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}` : s).toLowerCase())
// More fonts later are new enum values, so documents never migrate.
export const Font = z.enum(FONTS)
/** What an aspect can be, for the tools that take one. */
export const ASPECT_HINT = `${ASPECTS.join(', ')}, any other ratio as W:H, such as 3:4 (makes 1080x1440), or an exact size in px as WIDTHxHEIGHT, such as 1200x1500 (each side ${MIN_SIDE} to ${MAX_SIDE}). Neither side can be more than ${MAX_STRETCH} times the other`
const readAspect = (s: string): Aspect | null => {
  if (s.includes(':')) {
    const [width, height] = s.split(':').map(Number)
    return ratioAspect(width, height)
  }
  const [width, height] = exportSize(s as Aspect)
  return customAspect(width, height) === s ? s : null
}
// `abort`, so that a refusal says the union's words and not the pattern's. A ratio is stored as the size it makes.
const CustomAspect = z
  .string()
  .regex(/^(\d{3,4}x\d{3,4}|\d{1,4}(\.\d{1,3})?:\d{1,4}(\.\d{1,3})?)$/, { abort: true })
  .refine((s) => readAspect(s) !== null, { abort: true })
  .overwrite((s) => readAspect(s) ?? s)
export const Aspect = z.union([z.enum(ASPECTS), CustomAspect], `Use one of ${ASPECT_HINT}`) as z.ZodType<Aspect, Aspect>
export const DEFAULT_TEXT_LINE_HEIGHT = 1.35
export const DEFAULT_TEXT_LETTER_SPACING = 0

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
  // Optional without defaults: old docs omit them, and LayerPatch stays partial.
  lineHeight: z.number().min(0.7).max(3).optional(),
  letterSpacing: z.number().min(-0.1).max(0.5).optional().describe('In em, so a share of the text size: 0.05 is wide.'),
}
const shapeFields = {
  h: z.number().positive(),
  shape: z.enum(['rect', 'ellipse', 'line', 'arrow']),
  fill: Color.nullable().describe('Fill hex color, or null for no fill (outline only).'),
  stroke: Color.nullable().optional().describe('Border or line hex color, or null for no border.'),
  strokeWidth: z.number().min(0).max(MAX_STROKE_WIDTH).optional().describe("Border or line thickness as a fraction of the slide's width."),
  radius: z.number().min(0).max(MAX_SHAPE_RADIUS).optional().describe("Corner radius as a fraction of the slide's width; rect only."),
}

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
// zoom and a focus point (cx, cy) in the picture, and the picture's turn inside its frame in degrees.
export const Crop = z.strictObject({
  zoom: z.number().min(1).max(MAX_ZOOM),
  cx: z.number().min(0).max(1),
  cy: z.number().min(0).max(1),
  rotation: z.number().min(-180).max(180).default(0),
})
export const DEFAULT_CROP = { zoom: 1, cx: 0.5, cy: 0.5, rotation: 0 } as const
export const PHOTO_LOOK_NEUTRAL = { cornerRadius: 0, flipX: false, flipY: false, brightness: 0, contrast: 0, saturation: 0 } as const
const photoLookFields = {
  cornerRadius: z.number().min(0).max(0.5).optional(),
  flipX: z.boolean().optional(),
  flipY: z.boolean().optional(),
  brightness: z.number().min(-1).max(1).optional(),
  contrast: z.number().min(-1).max(1).optional(),
  saturation: z.number().min(-1).max(1).optional(),
}
// A carousel_photo filling its box as `crop` says. Where it came from, and its video moment, live on the photo's row.
export const PhotoLayer = z.strictObject({ type: z.literal('photo'), ...base, h: z.number().positive(), photoId: Id, crop: Crop, ...photoLookFields })
export const Layer = z.discriminatedUnion('type', [TextLayer, ShapeLayer, HtmlLayer, PhotoLayer])
// Old code wrote person placeholders (role "person") until migration 0047 deleted them; one written during that deploy is dropped.
const layers = z.preprocess((v) => (Array.isArray(v) ? v.filter((l) => l?.role !== 'person') : v), z.array(Layer).max(MAX_LAYERS))
// Layers on a plain background, back to front. A photo on a slide is a photo layer.
export const DEFAULT_FRAME_BACKGROUND = '#18181b'
export const Slide = z.strictObject({ id: Id, background: Color.optional(), layers })
export const FramePos = z.strictObject({ x: z.number(), y: z.number() })
export const Board = z.strictObject({
  frames: z.record(Id, FramePos),
  pool: z.array(Slide),
  loose: Slide.refine((slide) => slide.id === BOARD_ID),
  slots: z.array(Id.nullable()).optional(),
})
export const CarouselDoc = z
  .strictObject({
    v: z.literal(1),
    title: z.string().max(120),
    aspect: Aspect,
    slides: z.array(Slide),
    board: Board.optional(),
  })
  .refine((d) => d.slides.length > 0 || (d.board?.slots?.length ?? 0) > 0)

// No default on rotation here: a patch must name only the fields it changes. `html` is sanitized on the server.
const { id: _id, ...patchable } = base
export const LayerPatch = z
  .strictObject({ ...patchable, rotation: z.number(), ...textFields, ...shapeFields, name: z.string().max(80), html: z.string().max(MAX_HTML), photoId: Id, crop: Crop, ...photoLookFields })
  .partial()

// Inverse ops carry the information needed to restore pool order, saved coordinates, and an absent board.
const poolIndex = z.number().int().min(0).optional()
const dropEmptyBoard = z.literal(true).optional()
const restore = z.literal(true).optional()
const removeSlot = z.literal(true).optional()

export const Op = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('slide.add'), after: Id.nullable(), slide: Slide, frame: FramePos.optional() }),
  z.strictObject({ op: z.literal('slide.remove'), slideId: Id, dropEmptyBoard }),
  // The slide keeps its id, so a link to it and everything keyed to it survive.
  z.strictObject({ op: z.literal('slide.replace'), slideId: Id, slide: Slide }),
  z.strictObject({ op: z.literal('slide.setBackground'), slideId: Id, background: Color.nullable() }),
  z.strictObject({ op: z.literal('slide.move'), slideId: Id, toIndex: z.number().int().min(0) }),
  z.strictObject({ op: z.literal('frame.place'), slideId: Id, ...FramePos.shape, restore }),
  z.strictObject({ op: z.literal('frame.unplace'), slideId: Id, dropEmptyBoard }),
  z.strictObject({ op: z.literal('pool.add'), slide: Slide, x: z.number().optional(), y: z.number().optional(), poolIndex, restore }),
  z.strictObject({ op: z.literal('slide.link'), slideId: Id, toIndex: z.number().int().min(0), swap: z.boolean(), dropEmptyBoard }),
  z.strictObject({ op: z.literal('slide.unlink'), slideId: Id, poolIndex, removeSlot }),
  z.strictObject({ op: z.literal('slot.add'), index: z.number().int().min(0).optional() }),
  z.strictObject({ op: z.literal('slot.remove'), index: z.number().int().min(0), dropEmptyBoard }),
  z.strictObject({ op: z.literal('layer.add'), slideId: Id, layer: Layer, index: z.number().int().min(0).optional() }),
  z.strictObject({ op: z.literal('layer.update'), slideId: Id, layerId: Id, patch: LayerPatch }),
  z.strictObject({ op: z.literal('layer.remove'), slideId: Id, layerId: Id, dropEmptyBoard }),
  z.strictObject({ op: z.literal('layer.move'), slideId: Id, layerId: Id, toIndex: z.number().int().min(0) }),
  z.strictObject({ op: z.literal('doc.setAspect'), aspect: Aspect }),
  z.strictObject({ op: z.literal('doc.setTitle'), title: z.string().max(120) }),
])

export type Crop = z.infer<typeof Crop>
export type TextLayer = z.infer<typeof TextLayer>
export type ShapeLayer = z.infer<typeof ShapeLayer>
export type HtmlLayer = z.infer<typeof HtmlLayer>
export type PhotoLayer = z.infer<typeof PhotoLayer>
export type Layer = z.infer<typeof Layer>
export type LayerPatch = z.infer<typeof LayerPatch>
export type Slide = z.infer<typeof Slide>
export type FramePos = z.infer<typeof FramePos>
export type Board = z.infer<typeof Board>
export type CarouselDoc = z.infer<typeof CarouselDoc>
export type Op = z.infer<typeof Op>

/** Why an op was rejected. `photo_not_found` comes from the server, which knows the conversion's photos. */
export const INVALID_OP_REASONS = [
  'slide_not_found',
  'layer_not_found',
  'last_slide',
  'too_many_layers',
  'id_taken',
  'photo_not_found',
  'invalid_value',
] as const
export type InvalidOpReason = (typeof INVALID_OP_REASONS)[number]

type Applied = { doc: CarouselDoc; inverse: Op | null } | { error: InvalidOpReason }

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

export const finalCarousel = ({ v, title, aspect, slides }: CarouselDoc): Omit<CarouselDoc, 'board'> => ({ v, title, aspect, slides })

export const defaultBoard = (): Board => ({ frames: {}, pool: [], loose: { id: BOARD_ID, layers: [] } })

/** The ordered Final Carousel slots: each entry is a linked slide id or null for an empty placeholder slot. */
export const finalSlots = (doc: CarouselDoc): (string | null)[] => doc.board?.slots ?? doc.slides.map((s) => s.id)

const withSlots = (board: Board, slots: (string | null)[]): Board => {
  if (slots.some((s) => s === null)) return { ...board, slots }
  const { slots: _slots, ...rest } = board
  return rest
}

const syncSlides = (slides: readonly Slide[], slots: readonly (string | null)[]): Slide[] => {
  const byId = new Map(slides.map((s) => [s.id, s]))
  return slots.flatMap((id) => (id && byId.has(id) ? [byId.get(id)!] : []))
}

export function framePos(doc: CarouselDoc, slideId: string): FramePos | undefined {
  const saved = doc.board?.frames[slideId]
  if (saved) return saved
  const finalIndex = doc.slides.findIndex((slide) => slide.id === slideId)
  if (finalIndex >= 0) return { x: round(finalIndex * 1.2), y: 0 }
  const draftIndex = doc.board?.pool.findIndex((slide) => slide.id === slideId) ?? -1
  return draftIndex >= 0 ? { x: round(draftIndex * 1.2), y: 1.28 } : undefined
}

export const docContainers = (doc: CarouselDoc) =>
  doc.board ? [...doc.slides, ...doc.board.pool, doc.board.loose] : doc.slides

export function findContainer(doc: CarouselDoc, slideId: string): Slide | undefined {
  return docContainers(doc).find((slide) => slide.id === slideId)
}

export function reparentOps(doc: CarouselDoc, layerId: string, fromSlideId: string, toSlideId: string, nextX: number, nextY: number): Op[] {
  const layer = findContainer(doc, fromSlideId)?.layers.find((item) => item.id === layerId)
  if (!layer) return []
  return [
    { op: 'layer.remove', slideId: fromSlideId, layerId },
    { op: 'layer.add', slideId: toSlideId, layer: { ...layer, x: round(nextX), y: round(nextY) } },
  ]
}

function withBoard(doc: CarouselDoc, board: Board, drop?: true): CarouselDoc {
  const hasEmpty = Boolean(board.slots?.some((s) => s === null))
  const normalized = hasEmpty ? board : withSlots(board, [])
  if (drop && !normalized.pool.length && !normalized.loose.layers.length && !Object.keys(normalized.frames).length && !hasEmpty) {
    const { board: _board, ...rest } = doc
    return rest
  }
  return { ...doc, board: normalized }
}

function conflictingLayers(containers: Slide[], layers: Layer[], containerId: string, replacing?: Slide) {
  const ids = new Set(layers.map((layer) => layer.id))
  if (ids.size !== layers.length || ids.has(containerId) || ids.has(BOARD_ID)) return true
  return containers.some((slide) => ids.has(slide.id) || (slide !== replacing && slide.layers.some((layer) => ids.has(layer.id))))
}

const frameCoords = (x: number, y: number, exact?: true): FramePos => exact ? { x, y } : { x: round(x), y: round(y) }
const oldPosition = (position: FramePos) => ({ ...position, restore: true as const })

/** Applies one op and returns the op that reverts it. Never mutates `doc`. */
export function apply(doc: CarouselDoc, op: Op): Applied {
  const board = doc.board
  const pool = board?.pool ?? []
  const createdBoard = board ? {} : { dropEmptyBoard: true as const }
  switch (op.op) {
    case 'doc.setAspect':
      return { doc: { ...doc, aspect: op.aspect }, inverse: { op: 'doc.setAspect', aspect: doc.aspect } }
    case 'doc.setTitle':
      return { doc: { ...doc, title: op.title }, inverse: { op: 'doc.setTitle', title: doc.title } }
    case 'slot.add': {
      const slots = finalSlots(doc)
      const at = Math.min(op.index ?? slots.length, slots.length)
      const nextSlots = spliced(slots, at, 0, null)
      return {
        doc: withBoard(doc, withSlots(board ?? defaultBoard(), nextSlots)),
        inverse: { op: 'slot.remove', index: at, ...createdBoard },
      }
    }
    case 'slot.remove': {
      const slots = finalSlots(doc)
      if (op.index < 0 || op.index >= slots.length || slots[op.index] !== null) return { error: 'invalid_value' }
      if (slots.length <= 1) return { error: 'last_slide' }
      const nextSlots = spliced(slots, op.index, 1)
      return {
        doc: withBoard(doc, withSlots(board ?? defaultBoard(), nextSlots), op.dropEmptyBoard),
        inverse: { op: 'slot.add', index: op.index },
      }
    }
    case 'slide.add':
    case 'pool.add': {
      const isPool = op.op === 'pool.add'
      const { id } = op.slide
      const boardContainers = board ? [...pool, board.loose] : []
      const taken = id === BOARD_ID || board?.frames[id] || findContainer(doc, id)
      const containers = isPool ? docContainers(doc) : boardContainers
      if (taken || containers.some((slide) => slide.layers.some((layer) => layer.id === id)) || conflictingLayers(containers, op.slide.layers, id)) return { error: 'id_taken' }
      if (isPool) {
        const base = board ?? defaultBoard()
        const frames = op.x !== undefined && op.y !== undefined
          ? { ...base.frames, [op.slide.id]: frameCoords(op.x, op.y, op.restore) }
          : base.frames
        return {
          doc: withBoard(doc, { ...base, frames, pool: spliced(pool, op.poolIndex ?? pool.length, 0, op.slide) }),
          inverse: { op: 'slide.remove', slideId: op.slide.id, ...createdBoard },
        }
      }
      const at = op.after === null ? 0 : doc.slides.findIndex((slide) => slide.id === op.after) + 1
      if (at === 0 && op.after !== null) return { error: 'slide_not_found' }
      const next = { ...doc, slides: spliced(doc.slides, at, 0, op.slide) }
      const nextSlots = board?.slots ? spliced(board.slots, op.after === null ? 0 : Math.max(0, board.slots.indexOf(op.after) + 1), 0, op.slide.id) : undefined
      const base = board ? (nextSlots ? withSlots(board, nextSlots) : board) : undefined
      if (!op.frame) return { doc: base ? withBoard(next, base) : next, inverse: { op: 'slide.remove', slideId: id } }
      const targetBoard = base ?? defaultBoard()
      return {
        doc: withBoard(next, { ...targetBoard, frames: { ...targetBoard.frames, [id]: op.frame } }),
        inverse: { op: 'slide.remove', slideId: id, ...createdBoard },
      }
    }
  }

  const index = doc.slides.findIndex((slide) => slide.id === op.slideId)
  const draftIndex = pool.findIndex((slide) => slide.id === op.slideId)
  const isLoose = op.slideId === BOARD_ID
  const slide = doc.slides[index] ?? pool[draftIndex] ?? (isLoose ? board?.loose ?? (op.op === 'layer.add' ? defaultBoard().loose : undefined) : undefined)
  const saved = board?.frames[op.slideId]

  if (op.op === 'frame.unplace') {
    if (!board || !saved) return { doc, inverse: null }
    const frames = { ...board.frames }
    delete frames[op.slideId]
    return { doc: withBoard(doc, { ...board, frames }, op.dropEmptyBoard), inverse: { op: 'frame.place', slideId: op.slideId, ...oldPosition(saved) } }
  }
  if (!slide) return { error: 'slide_not_found' }

  const withSlide = (next: Slide, inverse: Op): Applied => ({
    doc: index >= 0 ? { ...doc, slides: spliced(doc.slides, index, 1, next) }
      : isLoose ? withBoard(doc, { ...(board ?? defaultBoard()), loose: next }, op.op === 'layer.remove' ? op.dropEmptyBoard : undefined)
      : withBoard(doc, { ...board!, pool: spliced(pool, draftIndex, 1, next) }),
    inverse,
  })

  switch (op.op) {
    case 'frame.place': {
      if (isLoose) return { error: 'slide_not_found' }
      const base = board ?? defaultBoard()
      return {
        doc: withBoard(doc, { ...base, frames: { ...base.frames, [slide.id]: frameCoords(op.x, op.y, op.restore) } }),
        inverse: saved ? { op: 'frame.place', slideId: slide.id, ...oldPosition(saved) } : { op: 'frame.unplace', slideId: slide.id, ...createdBoard },
      }
    }
    case 'slide.link': {
      if (!board || draftIndex < 0) return { error: 'slide_not_found' }
      const slots = finalSlots(doc)
      const targetSlot = op.swap && op.toIndex < slots.length ? slots[op.toIndex] : undefined
      const displaced = targetSlot ? doc.slides.find((s) => s.id === targetSlot) : undefined
      const fillingEmpty = op.swap && op.toIndex < slots.length && targetSlot === null
      const nextSlots = displaced || fillingEmpty ? spliced(slots, op.toIndex, 1, slide.id) : spliced(slots, Math.min(op.toIndex, slots.length), 0, slide.id)
      const allLinked = [...doc.slides.filter((s) => s.id !== displaced?.id), slide]
      const next = { ...doc, slides: syncSlides(allLinked, nextSlots) }
      const nextPool = spliced(pool, draftIndex, 1, ...(displaced ? [displaced] : []))
      return {
        doc: withBoard(next, withSlots({ ...board, pool: nextPool }, nextSlots), op.dropEmptyBoard),
        inverse: displaced
          ? { op: 'slide.link', slideId: displaced.id, toIndex: op.toIndex, swap: true }
          : { op: 'slide.unlink', slideId: slide.id, ...(draftIndex === pool.length - 1 ? {} : { poolIndex: draftIndex }), ...(!fillingEmpty && { removeSlot: true as const }) },
      }
    }
    case 'slide.unlink': {
      if (index < 0) return { error: 'slide_not_found' }
      const slots = finalSlots(doc)
      const slotIndex = slots.indexOf(slide.id)
      if (op.removeSlot && slots.length <= 1) return { error: 'last_slide' }
      const nextSlots = op.removeSlot ? spliced(slots, slotIndex, 1) : spliced(slots, slotIndex, 1, null)
      const nextPool = spliced(pool, op.poolIndex ?? pool.length, 0, slide)
      return {
        doc: withBoard({ ...doc, slides: spliced(doc.slides, index, 1) }, withSlots({ ...(board ?? defaultBoard()), pool: nextPool }, nextSlots)),
        inverse: { op: 'slide.link', slideId: slide.id, toIndex: slotIndex, swap: !op.removeSlot, ...createdBoard },
      }
    }
    case 'slide.remove': {
      if (isLoose) return { error: 'slide_not_found' }
      if (index >= 0 && doc.slides.length === 1 && !board?.slots?.some((s) => s === null)) return { error: 'last_slide' }
      const frames = { ...board?.frames }
      delete frames[slide.id]
      const next = index >= 0 ? { ...doc, slides: spliced(doc.slides, index, 1) } : doc
      const nextSlots = index >= 0 && board?.slots ? board.slots.filter((id) => id !== slide.id) : board?.slots
      return {
        doc: board ? withBoard(next, withSlots({ ...board, frames, pool: index >= 0 ? pool : spliced(pool, draftIndex, 1) }, nextSlots ?? []), op.dropEmptyBoard) : next,
        inverse: index >= 0
          ? { op: 'slide.add', after: index === 0 ? null : doc.slides[index - 1].id, slide, ...(saved && { frame: saved }) }
          : { op: 'pool.add', slide, ...(saved && oldPosition(saved)), ...(draftIndex === pool.length - 1 ? {} : { poolIndex: draftIndex }) },
      }
    }
    case 'slide.move': {
      if (index < 0) return { error: 'slide_not_found' }
      if (board?.slots) {
        const fromSlot = board.slots.indexOf(slide.id)
        const nextSlots = moved(board.slots, fromSlot, op.toIndex)
        return {
          doc: withBoard({ ...doc, slides: syncSlides(doc.slides, nextSlots) }, withSlots(board, nextSlots)),
          inverse: { op: 'slide.move', slideId: slide.id, toIndex: fromSlot },
        }
      }
      return { doc: { ...doc, slides: moved(doc.slides, index, op.toIndex) }, inverse: { op: 'slide.move', slideId: slide.id, toIndex: index } }
    }
    case 'slide.replace':
      if (isLoose) return { error: 'slide_not_found' }
      if (op.slide.id !== slide.id) return { error: 'invalid_value' }
      if (conflictingLayers(docContainers(doc), op.slide.layers, slide.id, slide)) return { error: 'id_taken' }
      return withSlide(op.slide, { op: 'slide.replace', slideId: slide.id, slide })
    case 'slide.setBackground': {
      if (isLoose) return { error: 'slide_not_found' }
      const { background: prev, ...rest } = slide
      const next = op.background ? { ...rest, background: op.background } : rest
      return withSlide(next, { op: 'slide.setBackground', slideId: slide.id, background: prev ?? null })
    }
    case 'layer.add': {
      if (slide.layers.length >= MAX_LAYERS) return { error: 'too_many_layers' }
      const containers = index < 0 ? docContainers(doc) : [slide, ...pool, ...(board ? [board.loose] : [])]
      if (conflictingLayers(containers, [op.layer], slide.id)) return { error: 'id_taken' }
      return withSlide(
        { ...slide, layers: spliced(slide.layers, op.index ?? slide.layers.length, 0, op.layer) },
        { op: 'layer.remove', slideId: slide.id, layerId: op.layer.id, ...(isLoose && createdBoard) },
      )
    }
  }

  const at = slide.layers.findIndex((l) => l.id === op.layerId)
  if (at < 0) return { error: 'layer_not_found' }
  const layer = slide.layers[at]
  switch (op.op) {
    case 'layer.update': {
      const next = Layer.safeParse({ ...layer, ...op.patch })
      if (!next.success) return { error: 'invalid_value' }
      const beforeValue = (k: string) => {
        const value = layer[k as keyof Layer]
        if (value !== undefined) return value
        if (k === 'rotation') return 0
        if (layer.type === 'text') {
          if (k === 'lineHeight') return DEFAULT_TEXT_LINE_HEIGHT
          if (k === 'letterSpacing') return DEFAULT_TEXT_LETTER_SPACING
        }
        if (layer.type === 'shape') {
          if (k === 'stroke') return null
          if (k === 'strokeWidth') return 0
          if (k === 'radius') return layer.shape === 'rect' ? DEFAULT_SHAPE_RADIUS : 0
        }
        if (layer.type === 'photo') return PHOTO_LOOK_NEUTRAL[k as keyof typeof PHOTO_LOOK_NEUTRAL]
        return value
      }
      const before = Object.fromEntries(Object.keys(op.patch).map((k) => [k, beforeValue(k)])) as LayerPatch
      return withSlide({ ...slide, layers: spliced(slide.layers, at, 1, next.data) }, { op: 'layer.update', slideId: slide.id, layerId: layer.id, patch: before })
    }
    case 'layer.remove':
      return withSlide({ ...slide, layers: spliced(slide.layers, at, 1) }, { op: 'layer.add', slideId: slide.id, layer, index: at })
    case 'layer.move':
      return withSlide({ ...slide, layers: moved(slide.layers, at, op.toIndex) }, { op: 'layer.move', slideId: slide.id, layerId: layer.id, toIndex: at })
  }
}

export const docBytes = (doc: CarouselDoc) => new TextEncoder().encode(JSON.stringify(doc)).length

/** Pins any implicit positions that a change to the slide order would shift. */
export function frameSequenceOps(doc: CarouselDoc, op: Op): Op[] {
  const result = apply(doc, op)
  if ('error' in result) return [op]
  const pins = [...doc.slides, ...(doc.board?.pool ?? [])].flatMap((frame): Op[] => {
    if (doc.board?.frames[frame.id]) return []
    const before = framePos(doc, frame.id)
    const after = framePos(result.doc, frame.id)
    return before && after && (before.x !== after.x || before.y !== after.y)
      ? [{ op: 'frame.place', slideId: frame.id, ...before }]
      : []
  })
  return [...pins, op]
}

/** A copy with fresh slide and layer ids. */
export const cloneSlide = (slide: Slide): Slide => ({ ...slide, id: newId('sl'), layers: slide.layers.map((l) => ({ ...l, id: newId('ly') })) })

/** The copy of a frame and the ops that place it below the original; a Final Carousel slide's copy goes right after it. */
export function duplicateFrameOps(doc: CarouselDoc, target: Slide): { slide: Slide; ops: Op[] } {
  const slide = cloneSlide(target)
  const origin = framePos(doc, target.id) ?? { x: 0, y: 0 }
  const position = availableFramePos(doc, { x: origin.x, y: origin.y + 1.28 })
  const ops = doc.slides.some((s) => s.id === target.id) ? frameSequenceOps(doc, { op: 'slide.add', after: target.id, slide, frame: position }) : [{ op: 'pool.add' as const, slide, ...position }]
  return { slide, ops }
}

/** Finds room on the same row, starting at the requested position. */
export function availableFramePos(doc: CarouselDoc, position: FramePos): FramePos {
  const occupied = [...doc.slides, ...(doc.board?.pool ?? [])].map((frame) => framePos(doc, frame.id)!)
  let { x } = position
  const { y } = position
  while (occupied.some((frame) => Math.abs(frame.x - x) < 1.1 && Math.abs(frame.y - y) < 1.2)) {
    const next = x + 1.2
    if (next === x) return { x: 0, y: 0 }
    x = next
  }
  return { x: round(x), y: round(y) }
}

/** Applies a batch atomically: every op or none. The inverse reverts the whole batch, newest op first. */
export function applyAll(doc: CarouselDoc, ops: readonly Op[]): { doc: CarouselDoc; inverse: Op[] } | { error: InvalidOpReason; index: number } {
  const inverse: Op[] = []
  let current = doc
  for (const [index, op] of ops.entries()) {
    const result = apply(current, op)
    if ('error' in result) return { error: result.error, index }
    current = result.doc
    if (result.inverse) inverse.unshift(result.inverse)
  }
  // Checked once per batch: the last op is the one that crossed the limit as far as the caller can act on it.
  if (ops.length > 0 && docBytes(current) > MAX_DOC_BYTES) return { error: 'invalid_value', index: ops.length - 1 }
  return { doc: current, inverse }
}

/** How an html layer's markup names one of the carousel's photos, as an img's src: `photo:` and the photo's id. */
export const PHOTO_REF = /photo:([a-z]{2}_[A-Za-z0-9]{8,})/

/** An img `src` that names a photo. Agents write `"`, `'`, or no quotes; sanitize-html keeps all three and stores `"`. */
const photoSrcAttr = () => new RegExp(`src\\s*=\\s*(?:"${PHOTO_REF.source}"|'${PHOTO_REF.source}'|${PHOTO_REF.source})`, 'gi')
const photoSrcId = (match: RegExpMatchArray) => match[1] ?? match[2] ?? match[3]

/** The photo ids an html layer's markup shows, in order, each once. */
export const photoRefs = (html: string) => [...new Set(Array.from(html.matchAll(photoSrcAttr()), photoSrcId))]

/** Rewrites each photo `src`. `next` returns the new src value, or undefined to leave that tag as written. */
export const rewritePhotoSrc = (html: string, next: (id: string) => string | undefined) =>
  html.replace(photoSrcAttr(), (match, quoted: string, single: string, bare: string) => {
    const src = next(quoted ?? single ?? bare)
    return src === undefined ? match : `src="${src}"`
  })

/** Every photo a slide shows, each once: its photo layers', and those its html layers name. */
export const slidePhotos = (slide: Slide) => [...new Set(slide.layers.flatMap((l) => (l.type === 'photo' ? [l.photoId] : l.type === 'html' ? photoRefs(l.html) : [])))]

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

export const defaultShapeLayer = (shape: ShapeLayer['shape'], aspect: Aspect): ShapeLayer => {
  if (shape === 'line' || shape === 'arrow') {
    const h = shape === 'line' ? 0.04 : 0.06
    return {
      id: newId('ly'),
      type: 'shape',
      shape,
      x: 0.3,
      y: round(0.5 - (h / 2) * aspectRatio(aspect)),
      w: 0.4,
      h,
      rotation: 0,
      opacity: 1,
      fill: null,
      stroke: '#ffffff',
      strokeWidth: DEFAULT_STROKE_WIDTH,
    }
  }
  return {
    id: newId('ly'),
    type: 'shape',
    shape,
    x: 0.35,
    y: round(0.5 - 0.15 * aspectRatio(aspect)),
    w: 0.3,
    h: 0.3,
    rotation: 0,
    opacity: 1,
    fill: '#548cff',
    stroke: null,
    strokeWidth: 0,
    ...(shape === 'rect' && { radius: DEFAULT_SHAPE_RADIUS }),
  }
}

/**
 * A photo layer for a photo `mediaAspect` wide over tall, 60% of the slide's width (less if that is too tall), centered
 * on `at` (fractions of the slide's width and height) and kept on the slide.
 */
export function photoLayer(photo: { photoId: string; mediaAspect: number }, aspect: Aspect, at = { x: 0.5, y: 0.5 }): PhotoLayer {
  const slideH = 1 / aspectRatio(aspect)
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
    crop: DEFAULT_CROP,
  }
}

const SEQUENCE_OPS = new Set<Op['op']>(['slide.add', 'slide.remove', 'slide.move', 'slide.link', 'slide.unlink', 'slot.add', 'slot.remove'])
const LAYOUT_PATCH_KEYS = ['x', 'y', 'w', 'h', 'size'] as const

const opSlideId = (op: Op): string | null => {
  if ('slideId' in op) return op.slideId
  if (op.op === 'slide.add' || op.op === 'pool.add') return op.slide.id
  return null
}

const isLayoutOp = (op: Op): boolean =>
  op.op === 'layer.add' ||
  op.op === 'slide.replace' ||
  op.op === 'frame.place' ||
  (op.op === 'layer.update' && LAYOUT_PATCH_KEYS.some((k) => op.patch[k] !== undefined))

const isLayerOrderOp = (op: Op): boolean => op.op === 'layer.add' || op.op === 'layer.remove' || op.op === 'layer.move'

function pairConflicts(a: Op, b: Op): boolean {
  if (a.op === 'doc.setTitle' && b.op === 'doc.setTitle') return true
  if (a.op === 'doc.setAspect' && (b.op === 'doc.setAspect' || isLayoutOp(b))) return true
  if (b.op === 'doc.setAspect' && isLayoutOp(a)) return true
  if (SEQUENCE_OPS.has(a.op) && SEQUENCE_OPS.has(b.op)) return true

  const sa = opSlideId(a)
  const sb = opSlideId(b)
  if (!sa || !sb || sa !== sb) return false

  if (a.op === 'slide.replace' || a.op === 'slide.remove' || b.op === 'slide.replace' || b.op === 'slide.remove') return true
  if (a.op === 'slide.setBackground' && b.op === 'slide.setBackground') return true
  if ((a.op === 'frame.place' || a.op === 'frame.unplace') && (b.op === 'frame.place' || b.op === 'frame.unplace')) return true

  if (a.op === 'layer.move' && isLayerOrderOp(b)) return true
  if (b.op === 'layer.move' && isLayerOrderOp(a)) return true
  if (a.op === 'layer.add' && a.index !== undefined && isLayerOrderOp(b)) return true
  if (b.op === 'layer.add' && b.index !== undefined && isLayerOrderOp(a)) return true
  if (a.op === 'layer.add' && b.op === 'layer.add' && a.layer.id === b.layer.id) return true

  if (a.op === 'layer.remove' && (b.op === 'layer.remove' || b.op === 'layer.update') && a.layerId === b.layerId) return true
  if (b.op === 'layer.remove' && a.op === 'layer.update' && a.layerId === b.layerId) return true

  if (a.op === 'layer.update' && b.op === 'layer.update' && a.layerId === b.layerId) {
    for (const key of Object.keys(a.patch) as (keyof LayerPatch)[]) {
      if (a.patch[key] !== undefined && b.patch[key] !== undefined) return true
    }
  }
  return false
}

/**
 * True when an incoming batch of ops overlaps with ops committed since the client's base revision. Disjoint edits
 * (e.g. different slides, different layers, or different fields on one layer) return false and merge cleanly.
 */
export function opsConflict(incoming: readonly Op[], intervening: readonly Op[]): boolean {
  for (const a of incoming) {
    for (const b of intervening) {
      if (pairConflicts(a, b)) return true
    }
  }
  return false
}
