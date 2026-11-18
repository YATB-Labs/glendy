// One renderer for a carousel slide (docs/design/carousel-editor.md, "One renderer"). The editor canvas, thumbnails,
// the Script view and the export's render route all draw a slide with these pieces, from the document alone, at any
// width: geometry is stored as fractions of the slide, so a 48px cover and a 1080px export are the same picture.
import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ASPECT_RATIO, type Aspect, type Crop, type Layer, type Slide, type TextLayer } from '#/lib/carousel-doc'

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

/** The slide's photo, covering the slide. Hidden until its shape is known, so it never jumps into place. */
export function SlidePhoto({ src, crop, width, height, onLoad }: { src: string; crop: Crop; width: number; height: number; onLoad?: () => void }) {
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
  const box = aspect ? coverBox(crop, aspect, width, height) : null
  return (
    <img
      // An image cached before hydration fires onLoad before React listens, so the ref measures it too.
      ref={(img) => measure(img, (draw) => draw())}
      src={src}
      alt=""
      draggable={false}
      onLoad={(e) => measure(e.currentTarget, flushSync)}
      className="absolute max-w-none select-none"
      style={box ? { width: box.w, height: box.h, left: box.left, top: box.top } : { width, height, left: 0, top: 0, visibility: 'hidden' }}
    />
  )
}

/** The positioned box of a layer: x and w are fractions of the slide's width, y of its height, and a shape's h of its width. */
export function layerBox(layer: Layer, width: number, height: number): CSSProperties {
  return {
    position: 'absolute',
    left: layer.x * width,
    top: layer.y * height,
    width: layer.w * width,
    height: layer.type === 'shape' ? layer.h * width : undefined,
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

/** A layer's content inside its box. */
export function LayerContent({ layer, width }: { layer: Layer; width: number }) {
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
  /** The slide photo's URL, such as /api/conversions/{conversionId}/photos/{photoId}. */
  photoUrl: string
  /** Called once the photo has loaded and is in place. */
  onPhotoLoad?: () => void
  /** Drawn between the photo and the layers, such as a video previewing another moment. */
  under?: ReactNode
}

/** A document slide at any width: the photo covering it, then the layers back to front. */
export function CarouselSlide({ slide, aspect, width, photoUrl, onPhotoLoad, under }: CarouselSlideProps) {
  const height = width / ASPECT_RATIO[aspect]
  return (
    <div className="relative overflow-hidden bg-zinc-900" style={{ width, height }}>
      <SlidePhoto src={photoUrl} crop={slide.photo.crop} width={width} height={height} onLoad={onPhotoLoad} />
      {under}
      {slide.layers.map((l) => (
        <div key={l.id} style={layerBox(l, width, height)}>
          <LayerContent layer={l} width={width} />
        </div>
      ))}
    </div>
  )
}

/** The URL of a conversion's stored photo. */
export const photoUrl = (conversionId: string, photoId: string) => `/api/conversions/${conversionId}/photos/${photoId}`
