// Headless single-frame preview operation: renders one board frame or Final Carousel slide via the
// existing export render route and returns a half-scale JPEG so MCP clients (and future agents) can
// inspect what they are building without exporting the whole carousel.
import { z } from 'zod'
import { BOARD_ID, EXPORT_SIZE, finalSlots, Id, type Aspect, type Slide } from '#/lib/carousel-doc'
import { screenshotPages } from './browser'
import { ownedDraft, type Actor } from './carousels'
import { frameRenderUrl } from './render'

export const PREVIEW_SCALE = 0.5
export const PREVIEW_QUALITY = 80

export const previewFrameInput = z
  .object({
    carouselId: z.string().min(1).describe('The carousel id.'),
    frameId: Id.optional().describe('Board frame id (from get_carousel slides[].id or frames[].id). Provide either frameId or slide, not both.'),
    slide: z.number().int().min(1).optional().describe('1-based Final Carousel slide number (from get_carousel slides[].number). Provide either frameId or slide, not both.'),
  })
  .refine((i) => (i.frameId !== undefined) !== (i.slide !== undefined), {
    message: 'Provide exactly one of frameId or slide.',
  })

export type PreviewFrameInput = z.infer<typeof previewFrameInput>

export type PreviewFrameResult =
  | {
      ok: true
      carouselId: string
      frameId: string
      slide: number | null
      revision: number
      aspect: Aspect
      width: number
      height: number
      mimeType: 'image/jpeg'
      data: Uint8Array
    }
  | {
      ok: false
      error: 'not_found' | 'not_draft' | 'empty_slot' | 'render_failed' | 'conversion_id'
      conversionId?: string
      carouselIds?: string[]
      message?: string
    }

/** Renders one saved board frame or Final Carousel slide at half export resolution as a JPEG. */
export async function previewFrame(actor: Actor, input: PreviewFrameInput): Promise<PreviewFrameResult> {
  const owned = await ownedDraft(actor, input.carouselId)
  if (!owned.ok) return owned
  const { row } = owned
  const { doc } = row
  const slots = finalSlots(doc)

  let frame: Slide | undefined
  let slideNumber: number | null

  if (input.slide !== undefined) {
    if (input.slide < 1 || input.slide > slots.length) return { ok: false, error: 'not_found' }
    const slotId = slots[input.slide - 1]
    if (slotId === null) return { ok: false, error: 'empty_slot' }
    frame = doc.slides.find((s) => s.id === slotId)
    if (!frame) return { ok: false, error: 'not_found' }
    slideNumber = input.slide
  } else {
    const frameId = input.frameId
    if (!frameId || frameId === BOARD_ID) return { ok: false, error: 'not_found' }
    frame = [...doc.slides, ...(doc.board?.pool ?? [])].find((s) => s.id === frameId)
    if (!frame) return { ok: false, error: 'not_found' }
    const slotIndex = slots.indexOf(frame.id)
    slideNumber = slotIndex >= 0 ? slotIndex + 1 : null
  }

  const [exportWidth, exportHeight] = EXPORT_SIZE[doc.aspect]
  try {
    const url = await frameRenderUrl(row.id, frame.id)
    const [data] = await screenshotPages([url], { width: exportWidth, height: exportHeight }, { scale: PREVIEW_SCALE, quality: PREVIEW_QUALITY })
    if (!data) return { ok: false, error: 'render_failed' }
    return {
      ok: true,
      carouselId: row.id,
      frameId: frame.id,
      slide: slideNumber,
      revision: row.revision,
      aspect: doc.aspect,
      width: Math.round(exportWidth * PREVIEW_SCALE),
      height: Math.round(exportHeight * PREVIEW_SCALE),
      mimeType: 'image/jpeg',
      data,
    }
  } catch (error) {
    console.error('get_frame render failed', { carouselId: row.id, frameId: frame.id, error: String(error) })
    return { ok: false, error: 'render_failed' }
  }
}
