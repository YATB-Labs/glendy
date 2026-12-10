// Carousels made in Glendy and saved into a style. A link names the carousel and the revision saved; the slides are that
// revision's export (src/server/carousel/exports.ts), so nothing is copied and the state is derived from the export.
import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { MAX_CAROUSELS, type StyleError } from '#/lib/styles'
import { db } from '#/server/db/client'
import { carouselStyle, carouselStyleCarousel } from '#/server/db/schema'
import { exportCarousel } from '#/server/carousel/exports'
import { ownedDraft } from '#/server/carousel/carousels'
import { madeCarousels, type MadeCarouselView } from './made-carousel-view'
import { createStyle, ownedStyle, touch } from './styles'

export { madeCarousels, type MadeCarouselView } from './made-carousel-view'

type Actor = { userId: string }

export const saveCarouselToStyleInput = z.object({
  carouselId: z.string().min(1),
  /** Defaults to the latest. */
  revision: z.number().int().min(1).optional(),
  /** The slides to keep, 0-based. Omitted: every slide. */
  slides: z.array(z.number().int().min(0)).min(1).optional(),
  target: z.discriminatedUnion('kind', [
    // The id is made by the client, so a double submit is one style.
    z.object({ kind: z.literal('new'), styleId: z.uuid(), title: z.string() }),
    z.object({ kind: z.literal('existing'), styleId: z.string().min(1) }),
  ]),
})

type SaveError = Extract<StyleError, 'not_found' | 'not_draft' | 'too_many_styles' | 'too_long' | 'too_many_carousels' | 'bad_slides'>

/**
 * Saves a carousel the actor made into a style: new, or one of the carousel's brand. Starts the carousel's export, or
 * reuses the one for that revision, and returns at once without waiting for it to draw. Saving the same carousel into
 * the same style again replaces the revision and slides, so it is also the retry of a failed export.
 */
export async function saveCarouselToStyle(
  actor: Actor,
  input: z.infer<typeof saveCarouselToStyleInput>,
): Promise<{ ok: true; styleId: string; carousel: MadeCarouselView; created: boolean } | { ok: false; error: SaveError }> {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const { row } = draft
  const picked = input.slides && [...new Set(input.slides)].sort((a, b) => a - b)
  const count = row.doc.slides.length
  if (picked?.some((n) => n >= count)) return { ok: false, error: 'bad_slides' }
  const ordinals = picked && picked.length < count ? picked : null

  let styleId: string
  if (input.target.kind === 'new') {
    const made = await createStyle(actor, { brandId: row.brandId, id: input.target.styleId, title: input.target.title })
    if (!made.ok) return made
    styleId = made.style.id
  } else {
    const owned = await ownedStyle(actor.userId, input.target.styleId)
    if (owned?.brandId !== row.brandId) return { ok: false, error: 'not_found' }
    styleId = owned.id
  }

  const link = and(eq(carouselStyleCarousel.styleId, styleId), eq(carouselStyleCarousel.carouselId, row.id))
  const [before, [{ n }]] = await Promise.all([
    db.select({ carouselId: carouselStyleCarousel.carouselId }).from(carouselStyleCarousel).where(link).get(),
    db.select({ n: sql<number>`count(*)` }).from(carouselStyleCarousel).where(eq(carouselStyleCarousel.styleId, styleId)),
  ])
  if (!before && n >= MAX_CAROUSELS) return { ok: false, error: 'too_many_carousels' }

  const started = await exportCarousel(actor, { carouselId: row.id, revision: input.revision })
  if (!started.ok) return started

  const linkCount = sql<number>`(select count(*) from ${carouselStyleCarousel} where ${carouselStyleCarousel.styleId} = ${styleId})`
  const linked = sql`exists (select 1 from ${carouselStyleCarousel} where ${carouselStyleCarousel.styleId} = ${styleId} and ${carouselStyleCarousel.carouselId} = ${row.id})`
  await db.batch([
    db
      .insert(carouselStyleCarousel)
      .select(
        db
          .select({
            styleId: carouselStyle.id,
            carouselId: sql`${row.id}`.as('carousel_id'),
            revision: sql`${started.export.revision}`.as('revision'),
            slideOrdinals: sql`${ordinals && JSON.stringify(ordinals)}`.as('slide_ordinals'),
            addedByUserId: sql`${actor.userId}`.as('added_by_user_id'),
            createdAt: sql`(unixepoch() * 1000)`.as('created_at'),
          })
          .from(carouselStyle)
          // The limit is checked in the insert, so two concurrent adds can't pass it together; an update is never refused.
          .where(and(eq(carouselStyle.id, styleId), sql`(${linkCount} < ${MAX_CAROUSELS} or ${linked})`)),
      )
      .onConflictDoUpdate({
        target: [carouselStyleCarousel.styleId, carouselStyleCarousel.carouselId],
        set: { revision: sql`excluded.revision`, slideOrdinals: sql`excluded.slide_ordinals` },
      }),
    touch(styleId),
  ])
  const [saved] = await madeCarousels(styleId, row.id)
  return saved ? { ok: true, styleId, carousel: saved, created: !before } : { ok: false, error: 'too_many_carousels' }
}

export const removeMadeCarouselInput = z.object({ styleId: z.string().min(1), carouselId: z.string().min(1) })

/** Takes a carousel out of a style. The carousel and its export stay. Idempotent. */
export async function removeMadeCarousel(actor: Actor, input: z.infer<typeof removeMadeCarouselInput>): Promise<{ ok: true }> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  if (!owned) return { ok: true }
  await db.batch([
    db.delete(carouselStyleCarousel).where(and(eq(carouselStyleCarousel.styleId, owned.id), eq(carouselStyleCarousel.carouselId, input.carouselId))),
    touch(owned.id),
  ])
  return { ok: true }
}
