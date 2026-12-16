import { BOARD_ID, newId, type CarouselDoc, type Layer, type Op, type Slide } from './carousel-doc'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]))
  }
  if (isRecord(a) && isRecord(b)) {
    const keysA = Object.keys(a).filter((k) => a[k] !== undefined)
    const keysB = Object.keys(b).filter((k) => b[k] !== undefined)
    if (keysA.length !== keysB.length) return false
    return keysA.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]))
  }
  return false
}

function sameLayerContent(a: Layer, b: Layer): boolean {
  if (a.type !== b.type) return false
  const { id: _a, ...restA } = a
  const { id: _b, ...restB } = b
  return deepEqual(restA, restB)
}

/** Final Carousel slides that do not yet hold an identical copy of `layer`. Loose board layers cannot be repeated. */
export function repeatTargetSlides(doc: CarouselDoc, fromSlideId: string, layer: Layer): Slide[] {
  if (fromSlideId === BOARD_ID) return []
  return doc.slides.filter(
    (slide) => slide.id !== fromSlideId && !slide.layers.some((existing) => sameLayerContent(existing, layer)),
  )
}

/** Builds one atomic batch of `layer.add` ops copying `layer` onto the top of every other Final Carousel slide. */
export function repeatLayerOps(
  doc: CarouselDoc,
  fromSlideId: string,
  layer: Layer,
  makeId: () => string = () => newId('ly'),
): Op[] {
  return repeatTargetSlides(doc, fromSlideId, layer).map((slide) => ({
    op: 'layer.add',
    slideId: slide.id,
    layer: { ...structuredClone(layer), id: makeId() },
  }))
}
