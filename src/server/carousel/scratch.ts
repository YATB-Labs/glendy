import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { scratchStyleRequest } from '#/lib/carousel'
import { Aspect } from '#/lib/carousel-doc'
import { hostedAiEnabled } from '#/server/billing/flags'
import { hasWalletFunds } from '#/server/billing/wallet'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { carousel } from '#/server/db/schema'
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
})

/**
 * Starts a scratch carousel from one of the brand's styles and queues Glendy's first ask on the new board.
 * Checks wallet funds before writing so an empty wallet never leaves an unwanted blank carousel behind.
 */
export async function createStyledScratchCarousel(
  actor: Actor,
  input: z.input<typeof createStyledScratchCarouselInput>,
): Promise<
  | { ok: true; conversionId: string; carousel: CarouselView; askId: string }
  | { ok: false; error: 'not_found' | 'style_empty' | 'insufficient_funds' | 'upload_not_found' | 'hosted_ai_disabled' }
> {
  const { brandId, styleId, topic, title: rawTitle, aspect, requestId, uploadIds } = createStyledScratchCarouselInput.parse(input)
  if (!hostedAiEnabled()) return { ok: false, error: 'hosted_ai_disabled' }
  const owned = await ownedBrand(actor.userId, brandId)
  if (!owned) return { ok: false, error: 'not_found' }

  const style = await styleSnapshot(owned.id, styleId)
  if (!style) return { ok: false, error: 'not_found' }
  if (!style.instructions.trim() && style.references.length === 0) return { ok: false, error: 'style_empty' }

  const id = requestId ?? crypto.randomUUID()
  const existing = requestId
    ? await db
        .select({ id: carousel.id })
        .from(carousel)
        .where(and(eq(carousel.id, id), eq(carousel.brandId, owned.id)))
        .get()
    : undefined

  if (!existing && !(await hasWalletFunds(actor))) return { ok: false, error: 'insufficient_funds' }

  const cleanTopic = topic || undefined
  const title = rawTitle || (cleanTopic ? cleanTopic.slice(0, 120) : style.title.slice(0, 120))
  const created = await createScratchCarousel(actor, { brandId: owned.id, title, aspect, requestId: id, uploadIds })
  if (!created.ok) return created

  const asked = await askGlendy(actor, {
    carouselId: created.carousel.id,
    requestKey: id,
    text: scratchStyleRequest(style.title, cleanTopic),
  })
  if (!asked.ok) {
    if (asked.error === 'insufficient_funds' || asked.error === 'hosted_ai_disabled') return { ok: false, error: asked.error }
    return { ok: false, error: 'not_found' }
  }

  return { ok: true, conversionId: created.conversionId, carousel: created.carousel, askId: asked.askId }
}
