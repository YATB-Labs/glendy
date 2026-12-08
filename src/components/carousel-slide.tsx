// One renderer for a carousel slide (docs/design/carousel-editor.md, "One renderer"). The editor canvas, thumbnails,
// and the export's render route all draw a slide with these pieces, from the document alone, at any
// width: geometry is stored as fractions of the slide, so a 48px cover and a 1080px export are the same picture.
import { useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ASPECT_RATIO, DESIGN_WIDTH, isAssetId, type Aspect, type Crop, type HtmlLayer, type ImageLayer, type Layer, type Slide, type TextLayer } from '#/lib/carousel-doc'

/** Where a photo of `mediaAspect` (width over height) sits so it covers a `width` × `height` slide, zoomed on the crop's focus point. */
export function coverBox(crop: Crop, mediaAspect: number, width: number, height: number) {
  const baseW = Math.max(width, height * mediaAspect)
  const w = baseW * crop.zoom
  const h = (baseW / mediaAspect) * crop.zoom
  return {
    w,
    h,
    left: Math.min(0, Math.max(width - w, width / 2 - crop.cx * w)),
    top: Math.min(0, Math.max(height - h, height / 2 - crop.cy * h)),
  }
}

/** Where a photo of `mediaAspect` sits so it fits whole inside a `width` × `height` box, centered. */
export function containBox(mediaAspect: number, width: number, height: number) {
  const scale = Math.min(width, height * mediaAspect) / mediaAspect
  const [w, h] = [scale * mediaAspect, scale]
  return { w, h, left: (width - w) / 2, top: (height - h) / 2 }
}

/** The id an image layer's source shows, a photo's or a library asset's. Null for an empty layer. */
export const sourceId = (source: ImageLayer['source']) => (source ? (source.kind === 'library' ? source.assetId : source.photoId) : null)

// Photos never change after they are saved, so a slide that mounts again draws at once instead of waiting for onLoad.
const aspectOf = new Map<string, number>()

/** Loads and decodes a photo before it is shown, so swapping it in draws at once. False when it failed to load. */
export async function preloadPhoto(src: string) {
  const img = new Image()
  img.src = src
  const loaded = await img.decode().then(
    () => true,
    () => false,
  )
  if (loaded) aspectOf.set(src, img.naturalWidth / img.naturalHeight)
  return loaded
}

/** A photo in its box: covering it, zoomed on the crop, or `contain`ed whole. Hidden until its shape is known, so it never jumps into place. */
export function SlidePhoto({
  src,
  crop,
  width,
  height,
  fit = 'cover',
  onLoad,
}: {
  src: string
  crop: Crop
  width: number
  height: number
  fit?: ImageLayer['fit']
  onLoad?: () => void
}) {
  const [aspect, setAspect] = useState(() => aspectOf.get(src) ?? null)
  const [shown, setShown] = useState(src)
  if (shown !== src) {
    setShown(src)
    setAspect(aspectOf.get(src) ?? null)
  }
  const reported = useRef<string | null>(null)
  // `update` draws the photo in place before onLoad says it is: flushSync from the load event, while the ref's update
  // is flushed with the commit it runs in.
  const measure = (img: HTMLImageElement | null, update: (draw: () => void) => void) => {
    if (!img?.complete || !img.naturalWidth) return
    const next = img.naturalWidth / img.naturalHeight
    aspectOf.set(src, next)
    update(() => setAspect(next))
    if (reported.current === src) return
    reported.current = src
    onLoad?.()
  }
  const box = aspect ? (fit === 'contain' ? containBox(aspect, width, height) : coverBox(crop, aspect, width, height)) : null
  return (
    <img
      // An image cached before hydration fires onLoad before React listens, so the ref measures it too.
      ref={(img) => measure(img, (draw) => draw())}
      src={src}
      alt=""
      data-slide-photo
      draggable={false}
      onLoad={(e) => measure(e.currentTarget, flushSync)}
      className="absolute max-w-none select-none"
      style={box ? { width: box.w, height: box.h, left: box.left, top: box.top } : { width, height, left: 0, top: 0, visibility: 'hidden' }}
    />
  )
}

/** The positioned box of a layer: x and w are fractions of the slide's width, y of its height, and an h of its width. */
export function layerBox(layer: Layer, width: number, height: number): CSSProperties {
  return {
    position: 'absolute',
    left: layer.x * width,
    top: layer.y * height,
    width: layer.w * width,
    height: layer.type === 'text' ? undefined : layer.h * width,
    opacity: layer.opacity,
    transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
  }
}

/** The styles of a text layer's block and of the span that carries its outline and pill. */
export function textStyles(layer: TextLayer, width: number): { block: CSSProperties; span: CSSProperties } {
  const px = layer.size * width
  return {
    block: {
      textAlign: layer.align,
      fontFamily: `'${layer.font}', ui-sans-serif, system-ui`,
      fontSize: px,
      fontWeight: layer.weight,
      lineHeight: 1.35,
      color: layer.color,
      overflowWrap: 'break-word',
      whiteSpace: 'pre-wrap',
    },
    span: {
      // paint-order puts the stroke behind the fill, so the outline grows outward and the letters keep their weight.
      ...(layer.outline && { WebkitTextStroke: `${px * 0.14}px ${layer.outline}`, paintOrder: 'stroke fill' }),
      // clone gives every wrapped line its own rounded pill.
      ...(layer.background && {
        background: layer.background,
        padding: `${px * 0.12}px ${px * 0.32}px`,
        borderRadius: px * 0.45,
        boxDecorationBreak: 'clone',
        WebkitBoxDecorationBreak: 'clone',
      }),
    },
  }
}

const attr = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')

/**
 * An html layer's markup, laid out at its design size and scaled to the slide. Photos resolve through `photoSrc`, and
 * SVG ids are scoped to this drawing, so two slides' `url(#fade)` never paint with each other's gradient.
 */
function HtmlContent({ layer, width, photoSrc }: { layer: HtmlLayer; width: number; photoSrc: (photoId: string) => string }) {
  const scope = useId().replace(/[^\w-]/g, '')
  const html = layer.html
    .replace(/src="photo:([^"]+)"/g, (_, id: string) => `src="${attr(photoSrc(id))}"`)
    .replace(/ id="([^"]*)"/g, ` id="${scope}-$1"`)
    .replace(/url\(#([^)]*)\)/g, `url(#${scope}-$1)`)
  return (
    <div
      style={{ width: layer.w * DESIGN_WIDTH, height: layer.h * DESIGN_WIDTH, transform: `scale(${width / DESIGN_WIDTH})`, transformOrigin: '0 0', pointerEvents: 'none' }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

type LayerContentProps = {
  layer: Layer
  width: number
  photoSrc: (photoId: string) => string
  /** Called once an image layer's photo has loaded and is in place. */
  onPhotoLoad?: () => void
  /** Drawn in an image layer's box instead of its photo, such as a video previewing another moment. */
  photo?: ReactNode
  /** Draws an image layer with no source as an empty box, for the editor. An export leaves it out. */
  placeholders?: boolean
}

/**
 * A layer's content inside its box. An image layer's photo fills the box (`cover`, zoomed on its crop) or fits whole in
 * it (`contain`), and is cut off at the box's rounded edges.
 */
export function LayerContent({ layer, width, photoSrc, onPhotoLoad, photo, placeholders }: LayerContentProps) {
  if (layer.type === 'image') {
    const id = sourceId(layer.source)
    if (!photo && !id && !placeholders) return null
    return (
      <div className="relative size-full overflow-hidden" style={{ borderRadius: layer.radius * width }}>
        {photo ??
          (id ? (
            <SlidePhoto src={photoSrc(id)} crop={layer.crop} fit={layer.fit} width={layer.w * width} height={layer.h * width} onLoad={onPhotoLoad} />
          ) : (
            <div data-image-placeholder className="size-full border-2 border-dashed border-zinc-500 bg-zinc-800" />
          ))}
      </div>
    )
  }
  if (layer.type === 'html') return <HtmlContent layer={layer} width={width} photoSrc={photoSrc} />
  if (layer.type === 'shape') return <div className="size-full" style={{ background: layer.fill, borderRadius: layer.shape === 'ellipse' ? '50%' : width * 0.03 }} />
  const { block, span } = textStyles(layer, width)
  return (
    <div style={block}>
      <span style={span}>{layer.text}</span>
    </div>
  )
}

type CarouselSlideProps = {
  slide: Slide
  aspect: Aspect
  width: number
  /** A photo's URL, such as /api/conversions/{conversionId}/photos/{photoId}: those image layers and html layers show. */
  photoSrc: (photoId: string) => string
  /** Called once every image layer's photo has loaded and is in place. A slide with no image layer never calls it. */
  onPhotoLoad?: () => void
  /** Drawn under the layers, such as an earlier version of the slide. */
  under?: ReactNode
  /** Draws an image layer with no source as an empty box, for the editor. */
  placeholders?: boolean
}

/** A document slide at any width: its layers back to front, photos among them as image layers. */
export function CarouselSlide({ slide, aspect, width, photoSrc, onPhotoLoad, under, placeholders }: CarouselSlideProps) {
  const height = width / ASPECT_RATIO[aspect]
  // By layer and photo, so a layer whose photo changed waits for the new one.
  const loaded = useRef(new Set<string>())
  const photoLoaded = (key: string) => {
    loaded.current.add(key)
    if (slide.layers.every((l) => l.type !== 'image' || !l.source || loaded.current.has(`${l.id}:${sourceId(l.source)}`))) onPhotoLoad?.()
  }
  return (
    <div className="relative overflow-hidden bg-zinc-900" style={{ width, height }}>
      {under}
      {slide.layers.map((l) => (
        <div key={l.id} data-layer-box style={layerBox(l, width, height)}>
          <LayerContent layer={l} width={width} photoSrc={photoSrc} placeholders={placeholders} onPhotoLoad={() => l.type === 'image' && photoLoaded(`${l.id}:${sourceId(l.source)}`)} />
        </div>
      ))}
    </div>
  )
}

/** The URL of a picture a slide shows: a photo of the conversion, or a library asset (`as_…`) of the brand. */
export const photoUrl = (conversionId: string, photoId: string, brandId?: string) =>
  isAssetId(photoId) && brandId ? `/api/brands/${brandId}/assets/${photoId}/file` : `/api/conversions/${conversionId}/photos/${photoId}`
