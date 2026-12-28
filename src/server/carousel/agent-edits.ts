// Pure canvas geometry shared by the carousel tools.
import { ASPECT_RATIO, DESIGN_WIDTH, type Aspect, type Layer } from '#/lib/carousel-doc'

/** The canvas's height in px for an aspect, DESIGN_WIDTH wide. Not rounded: 16:9 is 607.5 px tall. */
export const canvasHeight = (aspect: Aspect) => DESIGN_WIDTH / ASPECT_RATIO[aspect]

/** A box in px on the canvas: its left and top edges, its width and height. */
export type Box = { left: number; top: number; width: number; height: number }

/** A layer's box in px on the canvas. A text layer's height is an estimate from its size. */
export function pxBox(l: Layer, aspect: Aspect): Box {
  const px = (n: number) => Math.round(n)
  const h = l.type === 'text' ? l.size * 1.25 * Math.max(1, l.text.split('\n').length) : l.h
  return { left: px(l.x * DESIGN_WIDTH), top: px(l.y * canvasHeight(aspect)), width: px(l.w * DESIGN_WIDTH), height: px(h * DESIGN_WIDTH) }
}
