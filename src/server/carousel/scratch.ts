import { z } from 'zod'
import { scratchStyleRequest } from '#/lib/carousel'
import { Aspect } from '#/lib/carousel-doc'
import { hostedAiEnabled } from '#/server/billing/flags'
import { ownedBrand } from '#/server/brands'
import { styleSnapshot } from '#/server/styles/styles'
import { createScratchCarousel, createScratchCarouselInput, type Actor, type CarouselView } from './carousels'
import { askGlendy } from './takes'

export const createStyledScratchCarouselInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
  styleId: z.string().min(1),
  topic: z.string().trim().max(500).optional(),
  title: z.string().trim().max(120).optional(),
  aspect: Aspect.default('4:5'),
  /** UUID idempotency key so retries return the same carousel and ask. */
  requestId: z.uuid().optional(),
  uploadIds: createScratchCarouselInput.shape.uploadIds,
  plannedDay: createScratchCarouselInput.shape.plannedDay,
})

/** Starts a scratch carousel from one of the brand's styles and queues Glendy's first ask on the new board. */
export async function createStyledScratchCarousel(
  actor: Actor,
  input: z.input<typeof createStyledScratchCarouselInput>,
): Promise<
  | { ok: true; conversionId: string; carousel: CarouselView; askId: string }
  | { ok: false; error: 'not_found' | 'style_empty' | 'upload_not_found' | 'hosted_ai_disabled' }
> {
  const { brandId, styleId, topic, title: rawTitle, aspect, requestId, uploadIds, plannedDay } = createStyledScratchCarouselInput.parse(input)
  if (!hostedAiEnabled()) return { ok: false, error: 'hosted_ai_disabled' }
  const owned = await ownedBrand(actor.userId, brandId)
  if (!owned) return { ok: false, error: 'not_found' }

  const style = await styleSnapshot(owned.id, styleId)
  if (!style) return { ok: false, error: 'not_found' }
  if (!style.instructions.trim() && style.references.length === 0) return { ok: false, error: 'style_empty' }

  const id = requestId ?? crypto.randomUUID()
  const cleanTopic = topic || undefined
  const title = rawTitle || (cleanTopic ? cleanTopic.slice(0, 120) : style.title.slice(0, 120))
  const created = await createScratchCarousel(actor, { brandId: owned.id, title, aspect, requestId: id, uploadIds, plannedDay })
  if (!created.ok) return created

  const asked = await askGlendy(actor, {
    carouselId: created.carousel.id,
    requestKey: id,
    text: scratchStyleRequest(style.title, cleanTopic),
  })
  if (!asked.ok) {
    if (asked.error === 'hosted_ai_disabled') return { ok: false, error: asked.error }
    return { ok: false, error: 'not_found' }
  }

  return { ok: true, conversionId: created.conversionId, carousel: created.carousel, askId: asked.askId }
}
