// Pure canvas geometry and photo-source helpers shared by the carousel agents and tools.
import { z } from 'zod'
import { ASPECT_RATIO, DESIGN_WIDTH, type Aspect, type Layer } from '#/lib/carousel-doc'

/** The canvas's height in px for an aspect, DESIGN_WIDTH wide. Not rounded: 16:9 is 607.5 px tall. */
export const canvasHeight = (aspect: Aspect) => DESIGN_WIDTH / ASPECT_RATIO[aspect]

export const Box = z
  .object({ left: z.number(), top: z.number(), width: z.number(), height: z.number() })
  .describe('A box in px on the canvas: its left and top edges, its width and height.')

// One string, not an object of nullable fields: strict tool schemas allow only so many union types per request.
export const PhotoSource = z
  .string()
  .describe('Where the photo comes from: "frame:<ms>" for the frame of the video at that moment, such as "frame:4200"; "upload:<id>" for one of the creator\'s uploads; "photo:<id>" for a photo the carousel already shows.')

export const CropInput = z
  .object({
    zoom: z.number().describe('1 shows the whole photo filling the box; 2 is twice as close. At most 10.'),
    cx: z.number().describe('The point of the photo at the middle of the box, from 0 (left edge) to 1 (right edge).'),
    cy: z.number().describe('The same from 0 (top edge) to 1 (bottom edge).'),
    rotation: z.number().describe("The photo's turn inside its box in degrees, from -180 to 180. Usually 0."),
  })
  .describe('How the photo fills its box. The photo always covers the box, so a box of another shape crops it.')

export type PhotoSource = z.infer<typeof PhotoSource>
export type Box = z.infer<typeof Box>

/** A photo source read: a moment of the video, or an upload's or a carousel photo's id. Null when it names none. */
export function parseSource(s: PhotoSource): { kind: 'frame'; ms: number } | { kind: 'upload' | 'photo'; id: string } | null {
  const m = s.trim().match(/^(frame|upload|photo):\s*(\S+)$/)
  if (!m) return null
  if (m[1] !== 'frame') return { kind: m[1] as 'upload' | 'photo', id: m[2] }
  const ms = Number(m[2].replace(/ms$/, ''))
  return Number.isFinite(ms) && ms >= 0 ? { kind: 'frame', ms: Math.round(ms) } : null
}

/** The source as a key for the photo it resolves to, the same for the same photo; null when it names none. */
export function sourceKey(s: PhotoSource): string | null {
  const p = parseSource(s)
  return p && (p.kind === 'frame' ? `frame:${p.ms}` : `${p.kind}:${p.id}`)
}

/** The photo a source resolved to, with its width over height (1 when unknown). */
export type ResolvedPhoto = { photoId: string; aspect: number }

/** A layer's box in px on the canvas. A text layer's height is an estimate from its size. */
export function pxBox(l: Layer, aspect: Aspect): Box {
  const px = (n: number) => Math.round(n)
  const h = l.type === 'text' ? l.size * 1.25 * Math.max(1, l.text.split('\n').length) : l.h
  return { left: px(l.x * DESIGN_WIDTH), top: px(l.y * canvasHeight(aspect)), width: px(l.w * DESIGN_WIDTH), height: px(h * DESIGN_WIDTH) }
}
