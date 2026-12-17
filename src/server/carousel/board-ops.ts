// High-level board ops: layer actions the editor does by hand (copy, repeat, align, distribute, html words and colors),
// each resolved into core Ops with the same lib helpers the editor uses. They need the current document, so a batch is
// resolved in order against the document as the earlier ops leave it, then lands as one revision.
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { applyAll, DESIGN_WIDTH, findContainer, Id, round, type CarouselDoc, type Layer, type Op } from '#/lib/carousel-doc'
import { alignShifts, distributeShifts, type Frame } from '#/lib/carousel-geometry'
import { extractHtmlColors, extractHtmlTextSlots, replaceHtmlColor, setHtmlTextSlot } from '#/lib/html-layer'
import { pasteLayerFromClipboard, toClipboard } from '#/lib/layer-clipboard'
import { repeatLayerOps } from '#/lib/carousel-repeat'
import { db } from '#/server/db/client'
import { carouselRevision } from '#/server/db/schema'
import { canvasHeight, pxBox } from './agent-edits'

const layerIds = (min: number) => z.array(Id).min(min).max(100)

export const HIGH_OPS = [
  z.strictObject({
    op: z.literal('layer.copy'),
    slideId: Id,
    layerId: Id,
    toSlideId: Id.optional().describe('Paste onto this frame. Omit to duplicate in place, a little down and right.'),
    cut: z.literal(true).optional().describe('Remove the original, so it moves.'),
  }),
  z.strictObject({ op: z.literal('layer.repeat'), slideId: Id, layerId: Id }),
  z.strictObject({ op: z.literal('layers.align'), slideId: Id, layerIds: layerIds(2), align: z.enum(['left', 'center', 'right', 'top', 'middle', 'bottom']) }),
  z.strictObject({ op: z.literal('layers.distribute'), slideId: Id, layerIds: layerIds(3), axis: z.enum(['x', 'y']) }),
  z.strictObject({ op: z.literal('html.setText'), slideId: Id, layerId: Id, index: z.number().int().min(0), text: z.string().max(2000) }),
  z.strictObject({ op: z.literal('html.setColor'), slideId: Id, layerId: Id, from: z.string(), to: z.string() }),
] as const

export type HighOp = z.infer<(typeof HIGH_OPS)[number]>
const HIGH_NAMES = new Set<string>(HIGH_OPS.map((o) => o.shape.op.value))
const isHigh = (op: Op | HighOp): op is HighOp => HIGH_NAMES.has(op.op)

export type BoardOpError = 'slide_not_found' | 'layer_not_found' | 'too_few_layers' | 'not_html_layer' | 'bad_html_slot' | 'bad_html_color'
export type Expanded = { ok: true; ops: Op[]; layerIds: string[] } | { ok: false; error: BoardOpError; index: number } | { ok: false; error: 'invalid_op'; index: number; reason: string }

/** A layer's box as the geometry helpers read it, from the px box get_carousel reports. */
// shortcut: a text layer's height is pxBox's estimate (size x 1.25 per line), not the drawn height the editor measures; upgrade when the server can measure text.
const frameOf = (l: Layer, aspect: CarouselDoc['aspect']): Frame => {
  const b = pxBox(l, aspect)
  return { cx: b.left + b.width / 2, cy: b.top + b.height / 2, w: b.width, h: b.height, rotation: l.rotation }
}

function resolve(doc: CarouselDoc, op: HighOp): Op[] | BoardOpError {
  const slide = findContainer(doc, op.slideId)
  if (!slide) return 'slide_not_found'
  if (op.op === 'layers.align' || op.op === 'layers.distribute') {
    const layers = [...new Set(op.layerIds)].map((id) => slide.layers.find((l) => l.id === id))
    if (layers.some((l) => !l)) return 'layer_not_found'
    if (layers.length < (op.op === 'layers.align' ? 2 : 3)) return 'too_few_layers'
    const found = layers as Layer[]
    const frames = found.map((l) => frameOf(l, doc.aspect))
    const shifts = op.op === 'layers.align' ? alignShifts(frames, op.align) : distributeShifts(frames, op.axis)
    const height = canvasHeight(doc.aspect)
    return found
      .map((l, i) => ({ l, x: round(l.x + shifts[i].x / DESIGN_WIDTH), y: round(l.y + shifts[i].y / height) }))
      .filter(({ l, x, y }) => x !== l.x || y !== l.y)
      .map(({ l, x, y }): Op => ({ op: 'layer.update', slideId: slide.id, layerId: l.id, patch: { x, y } }))
  }
  const layer = slide.layers.find((l) => l.id === op.layerId)
  if (!layer) return 'layer_not_found'
  if (op.op === 'layer.repeat') return repeatLayerOps(doc, slide.id, layer)
  if (op.op === 'layer.copy') {
    const to = op.toSlideId ?? slide.id
    if (!findContainer(doc, to)) return 'slide_not_found'
    const { layer: pasted } = pasteLayerFromClipboard(toClipboard(layer, slide.id, op.cut ? 'cut' : 'copy'), to, { aspect: doc.aspect })
    return [...(op.cut ? [{ op: 'layer.remove', slideId: slide.id, layerId: layer.id } as const] : []), { op: 'layer.add', slideId: to, layer: pasted }]
  }
  if (layer.type !== 'html') return 'not_html_layer'
  const html = op.op === 'html.setText' ? setHtmlTextSlot(layer.html, op.index, op.text) : replaceHtmlColor(layer.html, op.from, op.to)
  if (html === null || (op.op === 'html.setColor' && html === layer.html)) return op.op === 'html.setText' ? 'bad_html_slot' : 'bad_html_color'
  return [{ op: 'layer.update', slideId: slide.id, layerId: layer.id, patch: { html } }]
}

/** The batch as core Ops: each high-level op resolved against the document the earlier ops leave. */
export function expandBoardOps(doc: CarouselDoc, ops: readonly (Op | HighOp)[]): Expanded {
  const out: Op[] = []
  let current = doc
  for (const [index, op] of ops.entries()) {
    const resolved = isHigh(op) ? resolve(current, op) : [op]
    if (typeof resolved === 'string') return { ok: false, error: resolved, index }
    const applied = applyAll(current, resolved)
    if ('error' in applied) return { ok: false, error: 'invalid_op', index, reason: applied.error }
    current = applied.doc
    out.push(...resolved)
  }
  return { ok: true, ops: out, layerIds: out.flatMap((o) => (o.op === 'layer.add' ? [o.layer.id] : [])) }
}

/** An earlier try of this batch that landed: its revision and the layers it added. */
export async function landedBatch(carouselId: string, batchId: string) {
  const row = await db
    .select({ revision: carouselRevision.revision, ops: carouselRevision.ops })
    .from(carouselRevision)
    .where(and(eq(carouselRevision.carouselId, carouselId), eq(carouselRevision.batchId, batchId)))
    .get()
  return row && { revision: row.revision, layerIds: row.ops.flatMap((o) => (o.op === 'layer.add' ? [o.layer.id] : [])) }
}

/** What an agent reads of an html layer: its words by slot index and its solid colors, for html.setText and html.setColor. */
export const htmlSlots = (html: string) => ({ texts: extractHtmlTextSlots(html).map((s) => s.text), colors: extractHtmlColors(html).map((c) => c.hex) })
