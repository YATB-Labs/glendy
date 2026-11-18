// Throwaway prototype of the carousel document and its edit ops (docs/design/carousel-editor.md). The editor
// prototype changes the document only through `apply`, which shows that every UI action maps to an op.
// The real build moves this to src/lib/carousel-doc.ts with zod schemas, and the server applies the same reducer.

export const ASPECTS = ['4:5', '1:1', '9:16'] as const
export type Aspect = (typeof ASPECTS)[number]
/** Width over height. */
export const ASPECT_RATIO: Record<Aspect, number> = { '4:5': 4 / 5, '1:1': 1, '9:16': 9 / 16 }
export const EXPORT_SIZE: Record<Aspect, [number, number]> = { '4:5': [1080, 1350], '1:1': [1080, 1080], '9:16': [1080, 1920] }

// v1 ships TikTok Sans only. More fonts are a later enum change, so the field stays in the document.
export const FONTS = ['TikTok Sans'] as const
export type Font = (typeof FONTS)[number]

/** Fractions of the slide: 0..1 across its width (x, w) and height (y, h). */
export type Box = { x: number; y: number; w: number; h: number }

type LayerBase = { id: string; box: Box; opacity: number }
export type TextLayer = LayerBase & {
  type: 'text'
  text: string
  font: Font
  /** A fraction of the slide's width, so text keeps its size relative to the slide at any aspect or export size. */
  size: number
  weight: 400 | 700 | 800
  color: string
  align: 'left' | 'center' | 'right'
  /** The pill behind the text, or none. */
  background: string | null
  /** The stroke around each letter, or none. Its width follows the font size. */
  outline: string | null
}
export type ShapeLayer = LayerBase & { type: 'shape'; shape: 'rect' | 'ellipse'; fill: string }
export type Layer = TextLayer | ShapeLayer

/** Which part of the frame shows: a zoom of at least 1 and the point it centers on, in fractions of the frame. */
export type Crop = { zoom: number; cx: number; cy: number }

/**
 * The image behind the layers. `photoId` names a stored image (a frame cut from the video, an edit of one, later an
 * upload), and `timeMs` is the video moment it came from, kept so the timeline and "what you said" need no lookup.
 * shortcut: the prototype has no photo store, so it draws a photo as the paused video at its timeMs; the real
 * build shows the stored JPEG, and timeMs is null for uploads.
 */
export type Photo = { photoId: string; timeMs: number; crop: Crop }

export type Slide = { id: string; photo: Photo; layers: Layer[] }

export type CarouselDoc = { v: 1; title: string; aspect: Aspect; slides: Slide[] }

type LayerPatch = { [K in keyof TextLayer | keyof ShapeLayer]?: unknown }

export type Op =
  | { op: 'slide.add'; after: string | null; slide: Slide }
  | { op: 'slide.remove'; slideId: string }
  | { op: 'slide.move'; slideId: string; toIndex: number }
  | { op: 'slide.setPhoto'; slideId: string; photoId: string; timeMs: number }
  | { op: 'slide.setCrop'; slideId: string; crop: Crop }
  | { op: 'layer.add'; slideId: string; layer: Layer; index?: number }
  | { op: 'layer.update'; slideId: string; layerId: string; patch: LayerPatch }
  | { op: 'layer.remove'; slideId: string; layerId: string }
  | { op: 'layer.move'; slideId: string; layerId: string; toIndex: number }
  | { op: 'doc.setAspect'; aspect: Aspect }
  | { op: 'doc.setTitle'; title: string }

export type OpError = 'slide_not_found' | 'layer_not_found' | 'last_slide' | 'too_many_slides' | 'id_taken'

export const MAX_SLIDES = 20

type Applied = { ok: true; doc: CarouselDoc; inverse: Op } | { ok: false; error: OpError }

const move = <T>(list: T[], from: number, to: number) => {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item)
  return next
}

/** Applies one op. Pure: the same call on the client (optimistic) and the server (authoritative) gives the same doc. */
export function apply(doc: CarouselDoc, op: Op): Applied {
  const setSlides = (slides: Slide[], inverse: Op): Applied => ({ ok: true, doc: { ...doc, slides }, inverse })
  if (op.op === 'doc.setAspect') return { ok: true, doc: { ...doc, aspect: op.aspect }, inverse: { op: 'doc.setAspect', aspect: doc.aspect } }
  if (op.op === 'doc.setTitle') return { ok: true, doc: { ...doc, title: op.title }, inverse: { op: 'doc.setTitle', title: doc.title } }
  if (op.op === 'slide.add') {
    if (doc.slides.length >= MAX_SLIDES) return { ok: false, error: 'too_many_slides' }
    if (doc.slides.some((s) => s.id === op.slide.id)) return { ok: false, error: 'id_taken' }
    const at = op.after === null ? 0 : doc.slides.findIndex((s) => s.id === op.after) + 1
    if (at === 0 && op.after !== null) return { ok: false, error: 'slide_not_found' }
    const slides = [...doc.slides]
    slides.splice(at, 0, op.slide)
    return setSlides(slides, { op: 'slide.remove', slideId: op.slide.id })
  }

  const index = doc.slides.findIndex((s) => s.id === op.slideId)
  if (index < 0) return { ok: false, error: 'slide_not_found' }
  const slide = doc.slides[index]
  const withSlide = (next: Slide, inverse: Op) => setSlides(doc.slides.map((s, i) => (i === index ? next : s)), inverse)

  switch (op.op) {
    case 'slide.remove':
      if (doc.slides.length === 1) return { ok: false, error: 'last_slide' }
      return setSlides(
        doc.slides.filter((s) => s.id !== slide.id),
        { op: 'slide.add', after: index === 0 ? null : doc.slides[index - 1].id, slide },
      )
    case 'slide.move':
      return setSlides(move(doc.slides, index, op.toIndex), { op: 'slide.move', slideId: slide.id, toIndex: index })
    case 'slide.setPhoto':
      return withSlide(
        { ...slide, photo: { ...slide.photo, photoId: op.photoId, timeMs: op.timeMs } },
        { op: 'slide.setPhoto', slideId: slide.id, photoId: slide.photo.photoId, timeMs: slide.photo.timeMs },
      )
    case 'slide.setCrop':
      return withSlide({ ...slide, photo: { ...slide.photo, crop: op.crop } }, { op: 'slide.setCrop', slideId: slide.id, crop: slide.photo.crop })
    case 'layer.add': {
      if (slide.layers.some((l) => l.id === op.layer.id)) return { ok: false, error: 'id_taken' }
      const layers = [...slide.layers]
      layers.splice(op.index ?? layers.length, 0, op.layer)
      return withSlide({ ...slide, layers }, { op: 'layer.remove', slideId: slide.id, layerId: op.layer.id })
    }
  }

  const at = slide.layers.findIndex((l) => l.id === op.layerId)
  if (at < 0) return { ok: false, error: 'layer_not_found' }
  const layer = slide.layers[at]
  switch (op.op) {
    case 'layer.update': {
      const before = Object.fromEntries(Object.keys(op.patch).map((k) => [k, layer[k as keyof Layer]]))
      const next = { ...layer, ...op.patch } as Layer
      return withSlide({ ...slide, layers: slide.layers.map((l, i) => (i === at ? next : l)) }, { op: 'layer.update', slideId: slide.id, layerId: layer.id, patch: before })
    }
    case 'layer.remove':
      return withSlide({ ...slide, layers: slide.layers.filter((l) => l.id !== layer.id) }, { op: 'layer.add', slideId: slide.id, layer, index: at })
    case 'layer.move':
      return withSlide({ ...slide, layers: move(slide.layers, at, op.toIndex) }, { op: 'layer.move', slideId: slide.id, layerId: layer.id, toIndex: at })
  }
}

/** Applies a batch atomically: every op or none. The inverse undoes the whole batch. */
export function applyAll(doc: CarouselDoc, ops: Op[]): { ok: true; doc: CarouselDoc; inverse: Op[] } | { ok: false; error: OpError; index: number } {
  const inverse: Op[] = []
  let current = doc
  for (const [index, op] of ops.entries()) {
    const result = apply(current, op)
    if (!result.ok) return { ok: false, error: result.error, index }
    current = result.doc
    inverse.unshift(result.inverse)
  }
  return { ok: true, doc: current, inverse }
}

export const newId = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`

/** A copy with fresh ids, for "Duplicate slide". */
export const cloneSlide = (slide: Slide): Slide => ({ ...slide, id: newId('sl'), layers: slide.layers.map((l) => ({ ...l, id: newId('ly') })) })

export const textLayer = (patch: Partial<TextLayer> = {}): TextLayer => ({
  id: newId('ly'),
  type: 'text',
  box: { x: 0.1, y: 0.62, w: 0.8, h: 0.12 },
  opacity: 1,
  text: 'Your words here',
  font: 'TikTok Sans',
  size: 0.064,
  weight: 800,
  color: '#ffffff',
  align: 'center',
  background: null,
  outline: '#000000',
  ...patch,
})

export const shapeLayer = (shape: ShapeLayer['shape']): ShapeLayer => ({
  id: newId('ly'),
  type: 'shape',
  shape,
  box: { x: 0.35, y: 0.35, w: 0.3, h: 0.3 * ASPECT_RATIO['4:5'] },
  opacity: 1,
  fill: '#548cff',
})
