// Pure geometry and default resolution for shape layers, shared by CarouselSlide, the inspector and agentView.
import { DEFAULT_SHAPE_RADIUS, DEFAULT_STROKE_WIDTH, type ShapeLayer } from '#/lib/carousel-doc'

export const isLineShape = (shape: ShapeLayer['shape']): shape is 'line' | 'arrow' => shape === 'line' || shape === 'arrow'

export type ResolvedShapeStyle = {
  fill: string | null
  stroke: string | null
  strokeWidth: number
  radius: number
}

/** Resolves optional shape styling fields to their effective values, preserving pre-border/radius documents. */
export function resolvedShapeStyle(layer: ShapeLayer): ResolvedShapeStyle {
  const linear = isLineShape(layer.shape)
  const stroke = layer.stroke ?? (linear ? '#ffffff' : null)
  const strokeWidth = layer.strokeWidth ?? (stroke ? DEFAULT_STROKE_WIDTH : 0)
  const radius = layer.shape === 'rect' ? (layer.radius ?? DEFAULT_SHAPE_RADIUS) : 0
  return { fill: linear ? null : layer.fill, stroke, strokeWidth, radius }
}

const r2 = (n: number) => Math.round(n * 100) / 100

/** SVG path `d` for a horizontal line or right-pointing arrow inside a `widthPx × heightPx` box. */
export function linePath(shape: 'line' | 'arrow', widthPx: number, heightPx: number, strokeWidthPx: number): string {
  const pad = strokeWidthPx / 2
  const x1 = Math.min(pad, widthPx / 2)
  const x2 = Math.max(x1, widthPx - pad)
  const cy = heightPx / 2
  const shaft = `M ${r2(x1)} ${r2(cy)} L ${r2(x2)} ${r2(cy)}`
  if (shape === 'line') return shaft
  const head = Math.min(Math.max(0, heightPx / 2 - pad), (x2 - x1) * 0.45)
  if (head <= 0) return shaft
  return `${shaft} M ${r2(x2 - head)} ${r2(cy - head)} L ${r2(x2)} ${r2(cy)} L ${r2(x2 - head)} ${r2(cy + head)}`
}

/** Clamped stroke width in pixels for a shape rendered on a slide `slideWidth` px wide. */
export function shapeStrokePx(layer: ShapeLayer, slideWidth: number): number {
  const { stroke, strokeWidth } = resolvedShapeStyle(layer)
  if (!stroke || strokeWidth <= 0) return 0
  const raw = strokeWidth * slideWidth
  if (isLineShape(layer.shape)) return raw
  return Math.min(raw, (Math.min(layer.w, layer.h) * slideWidth) / 2)
}

/** Clamped corner radius in pixels for a rectangle rendered on a slide `slideWidth` px wide. */
export function shapeRadiusPx(layer: ShapeLayer, slideWidth: number): number {
  if (layer.shape !== 'rect') return 0
  const { radius } = resolvedShapeStyle(layer)
  return Math.min(radius * slideWidth, (Math.min(layer.w, layer.h) * slideWidth) / 2)
}
