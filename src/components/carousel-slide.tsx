// One renderer for a carousel slide (docs/design/carousel-editor.md, "One renderer"). The editor canvas, thumbnails,
// and the export's render route all draw a slide with these pieces, from the document alone, at any
// width: geometry is stored as fractions of the slide, so a 48px cover and a 1080px export are the same picture.
import { useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ASPECT_RATIO, DEFAULT_TEXT_LINE_HEIGHT, DESIGN_WIDTH, type Aspect, type Crop, type HtmlLayer, type Layer, type ShapeLayer, type Slide, type TextLayer } from '#/lib/carousel-doc'
import { coverBox, photoLookStyle, photoRadius, turnedSpan, type PhotoLook } from '#/lib/carousel-geometry'
import { isLineShape, linePath, resolvedShapeStyle, shapeRadiusPx, shapeStrokePx } from '#/lib/carousel-shape'

// Photos never change after they are saved, so a slide that mounts again draws at once instead of waiting for onLoad.
const aspectOf = new Map<string, number>()

/** A loaded photo's width over height, or undefined before it loads. */
export const photoAspect = (src: string) => aspectOf.get(src)

/** Loads and decodes a photo before it is shown, so swapping it in draws at once. Its width over height, or null when it failed to load. */
export async function preloadPhoto(src: string) {
  const img = new Image()
  img.src = src
  const loaded = await img.decode().then(
    () => true,
    () => false,
  )
  if (!loaded) return null
  aspectOf.set(src, img.naturalWidth / img.naturalHeight)
  return img.naturalWidth / img.naturalHeight
}

/** A photo covering a box as `crop` says. Hidden until its shape is known, so it never jumps into place. */
export function CoverPhoto({ src, crop, width, height, look, onLoad }: { src: string; crop: Crop; width: number; height: number; look?: PhotoLook; onLoad?: () => void }) {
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
  const lookStyle = photoLookStyle(look)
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
      style={box ? { width: box.w, height: box.h, left: box.left, top: box.top, ...lookStyle } : { width, height, left: 0, top: 0, visibility: 'hidden' }}
    />
  )
}

/** A box clipping what it holds, turned by the crop: `children` gets the size it must cover, in its own axes. */
export function TurnedCrop({ crop, width, height, radius, children }: { crop: Crop; width: number; height: number; radius?: number; children: (width: number, height: number) => ReactNode }) {
  const span = turnedSpan(crop.rotation, width, height)
  return (
    <div className="relative isolate size-full overflow-hidden" style={radius ? { borderRadius: radius } : undefined}>
      <div
        className="absolute"
        style={{
          left: (width - span.width) / 2,
          top: (height - span.height) / 2,
          width: span.width,
          height: span.height,
          transform: crop.rotation ? `rotate(${crop.rotation}deg)` : undefined,
        }}
      >
        {children(span.width, span.height)}
      </div>
    </div>
  )
}

/** A photo layer's picture, covering its box. */
export const PhotoFrame = ({ src, crop, width, height, radius, look }: { src: string; crop: Crop; width: number; height: number; radius?: number; look?: PhotoLook }) => (
  <TurnedCrop crop={crop} width={width} height={height} radius={photoRadius(radius, width, height)}>
    {(w, h) => <CoverPhoto src={src} crop={crop} width={w} height={h} look={look} />}
  </TurnedCrop>
)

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
      lineHeight: layer.lineHeight ?? DEFAULT_TEXT_LINE_HEIGHT,
      letterSpacing: layer.letterSpacing ? `${layer.letterSpacing}em` : undefined,
      color: layer.color,
      overflowWrap: 'break-word',
      whiteSpace: 'pre-wrap',
      // Each line reads in its own direction, so an Arabic one has its full stop on the left.
      unicodeBidi: 'plaintext',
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

function ShapeContent({ layer, width }: { layer: ShapeLayer; width: number }) {
  const { fill, stroke } = resolvedShapeStyle(layer)
  const sw = shapeStrokePx(layer, width)
  if (isLineShape(layer.shape)) {
    const w = layer.w * width
    const h = layer.h * width
    return (
      <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} className="block size-full overflow-visible">
        <path d={linePath(layer.shape, w, h, sw)} fill="none" stroke={stroke ?? '#ffffff'} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <div
      className="size-full box-border"
      style={{
        background: fill ?? 'transparent',
        ...(stroke && sw > 0 && { border: `${sw}px solid ${stroke}` }),
        borderRadius: layer.shape === 'ellipse' ? '50%' : shapeRadiusPx(layer, width),
      }}
    />
  )
}

/** A layer's content inside its box. */
export function LayerContent({ layer, width, photoSrc }: { layer: Layer; width: number; photoSrc: (photoId: string) => string }) {
  if (layer.type === 'html') return <HtmlContent layer={layer} width={width} photoSrc={photoSrc} />
  if (layer.type === 'photo') return <PhotoFrame src={photoSrc(layer.photoId)} crop={layer.crop} width={layer.w * width} height={layer.h * width} radius={layer.cornerRadius} look={layer} />
  if (layer.type === 'shape') return <ShapeContent layer={layer} width={width} />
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
  /** A photo's URL, such as /api/conversions/{conversionId}/photos/{photoId}, for the photos its layers show. */
  photoSrc: (photoId: string) => string
  /** Drawn under the layers, such as another version of the slide. */
  under?: ReactNode
}

/** A document slide at any width: its layers back to front. */
export function CarouselSlide({ slide, aspect, width, photoSrc, under }: CarouselSlideProps) {
  const height = width / ASPECT_RATIO[aspect]
  return (
    <div dir="ltr" className="relative overflow-hidden bg-zinc-900" style={{ width, height, ...(slide.background && { backgroundColor: slide.background }) }}>
      {under}
      {slide.layers.map((l) => (
        <div key={l.id} data-layer-box style={layerBox(l, width, height)}>
          <LayerContent layer={l} width={width} photoSrc={photoSrc} />
        </div>
      ))}
    </div>
  )
}

/** The URL of a conversion's stored photo. */
export const photoUrl = (conversionId: string, photoId: string) => `/api/conversions/${conversionId}/photos/${photoId}`
