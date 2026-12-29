// Carousels made in Glendy and saved into styles. A link names the carousel, not a revision: a style shows the carousel's
// newest ready export (made-carousel-view.ts), so it follows each Download with no new save. Nothing is copied.
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { MAX_CAROUSELS, type StyleError } from '#/lib/styles'
import { db } from '#/server/db/client'
import { carouselExport, carouselStyle, carouselStyleCarousel } from '#/server/db/schema'
import { exportCarousel } from '#/server/carousel/exports'
import { owned, ownedDraft } from '#/server/carousel/carousels'
import { madeCarousels, type MadeCarouselView } from './made-carousel-view'
import { createStyle, ownedStyle, touch } from './styles'

export { madeCarousels, type MadeCarouselView } from './made-carousel-view'

type Actor = { userId: string }

// shortcut: 50 targets, the most styles a brand keeps; no brand has more to pick from.
const MAX_TARGETS = 50

export const saveCarouselToStylesInput = z.object({
  carouselId: z.string().min(1),
  /** The slides to keep, 0-based. Omitted: every slide. */
  slides: z.array(z.number().int().min(0)).min(1).optional(),
  /** Styles to save the carousel into. Saving into one that holds it again replaces its slides. */
  add: z
    .array(
      z.discriminatedUnion('kind', [
        // The id is made by the client, so a double submit is one style.
        z.object({ kind: z.literal('new'), styleId: z.uuid(), title: z.string() }),
        z.object({ kind: z.literal('existing'), styleId: z.string().min(1) }),
      ]),
    )
    .max(MAX_TARGETS)
    .default([]),
  /** Styles to take the carousel out of. */
  remove: z.array(z.string().min(1)).max(MAX_TARGETS).default([]),
})

export type StyleOutcome =
  | { styleId: string; title: string; outcome: 'saved'; carousel: MadeCarouselView }
  | { styleId: string; title: string; outcome: 'removed' }
  | { styleId: string; title: string; error: StyleError }

/**
 * Saves a carousel the actor made into several styles, new or the brand's, and takes it out of others, in one call. Each
 * style succeeds or fails on its own; only a problem with the carousel fails the call. Saving starts the carousel's export
 * only when it has none ready or drawing (none yet, or only failed ones), and returns without waiting for it to draw.
 * Repeating a call changes nothing more: a new style is made once by its client id, and a style holds a carousel once.
 */
export async function saveCarouselToStyles(
  actor: Actor,
  input: z.infer<typeof saveCarouselToStylesInput>,
): Promise<{ ok: true; results: StyleOutcome[] } | { ok: false; error: Extract<StyleError, 'not_found' | 'not_draft' | 'bad_slides'> | 'conversion_id' }> {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const { row } = draft
  const picked = input.slides && [...new Set(input.slides)].sort((a, b) => a - b)
  const count = row.doc.slides.length
  if (picked?.some((n) => n >= count)) return { ok: false, error: 'bad_slides' }
  const ordinals = picked && picked.length < count ? picked : null

  const saved: { styleId: string; title: string }[] = []
  const results: StyleOutcome[] = []
  for (const target of input.add) {
    let style: { id: string; title: string }
    if (target.kind === 'new') {
      const made = await createStyle(actor, { brandId: row.brandId, id: target.styleId, title: target.title })
      if (!made.ok) {
        results.push({ styleId: target.styleId, title: target.title, error: made.error })
        continue
      }
      style = made.style
    } else {
      const owned = await ownedStyle(actor.userId, target.styleId)
      if (owned?.brandId !== row.brandId) {
        results.push({ styleId: target.styleId, title: '', error: 'not_found' })
        continue
      }
      style = owned
    }
    if (await link(actor, style.id, row.id, ordinals)) saved.push({ styleId: style.id, title: style.title })
    else results.push({ styleId: style.id, title: style.title, error: 'too_many_carousels' })
  }
  // The export starts after the links, so a style never waits on it.
  if (saved.length > 0 && !(await db.select({ id: carouselExport.id }).from(carouselExport).where(and(eq(carouselExport.carouselId, row.id), inArray(carouselExport.status, ['ready', 'rendering']))).get())) {
    await exportCarousel(actor, { carouselId: row.id })
  }
  for (const { styleId, title } of saved) {
    const [carousel] = await madeCarousels(styleId, row.id)
    results.push({ styleId, title, outcome: 'saved', carousel })
  }

  for (const styleId of input.remove.filter((id) => !input.add.some((t) => t.styleId === id))) {
    const owned = await ownedStyle(actor.userId, styleId)
    if (!owned) {
      results.push({ styleId, title: '', error: 'not_found' })
      continue
    }
    await removeLink(owned.id, row.id)
    results.push({ styleId, title: owned.title, outcome: 'removed' })
  }
  return { ok: true, results }
}

/** Links the carousel into the style, or updates the slides of a link that exists. False when the style is full. */
async function link(actor: Actor, styleId: string, carouselId: string, ordinals: number[] | null) {
  const linkCount = sql<number>`(select count(*) from ${carouselStyleCarousel} where ${carouselStyleCarousel.styleId} = ${styleId})`
  const linked = sql`exists (select 1 from ${carouselStyleCarousel} where ${carouselStyleCarousel.styleId} = ${styleId} and ${carouselStyleCarousel.carouselId} = ${carouselId})`
  await db.batch([
    db
      .insert(carouselStyleCarousel)
      .select(
        db
          .select({
            styleId: carouselStyle.id,
            carouselId: sql`${carouselId}`.as('carousel_id'),
            slideOrdinals: sql`${ordinals && JSON.stringify(ordinals)}`.as('slide_ordinals'),
            addedByUserId: sql`${actor.userId}`.as('added_by_user_id'),
            createdAt: sql`(unixepoch() * 1000)`.as('created_at'),
          })
          .from(carouselStyle)
          // The limit is checked in the insert, so two concurrent adds can't pass it together; an update is never refused.
          .where(and(eq(carouselStyle.id, styleId), sql`(${linkCount} < ${MAX_CAROUSELS} or ${linked})`)),
      )
      .onConflictDoUpdate({ target: [carouselStyleCarousel.styleId, carouselStyleCarousel.carouselId], set: { slideOrdinals: sql`excluded.slide_ordinals` } }),
    touch(styleId),
  ])
  return (await db.select({ id: carouselStyleCarousel.carouselId }).from(carouselStyleCarousel).where(and(eq(carouselStyleCarousel.styleId, styleId), eq(carouselStyleCarousel.carouselId, carouselId))).get()) !== undefined
}

const removeLink = (styleId: string, carouselId: string) =>
  db.batch([db.delete(carouselStyleCarousel).where(and(eq(carouselStyleCarousel.styleId, styleId), eq(carouselStyleCarousel.carouselId, carouselId))), touch(styleId)])

export const removeMadeCarouselInput = z.object({ styleId: z.string().min(1), carouselId: z.string().min(1) })

/** Takes a carousel out of a style. The carousel and its export stay. Idempotent. */
export async function removeMadeCarousel(actor: Actor, input: z.infer<typeof removeMadeCarouselInput>): Promise<{ ok: true }> {
  const style = await ownedStyle(actor.userId, input.styleId)
  const row = await owned(actor, input.carouselId)
  if (style && row) await removeLink(style.id, row.id)
  return { ok: true }
}

export const carouselStyleLinksInput = z.object({ carouselId: z.string().min(1) })

export type CarouselStyleLink = { styleId: string; addedAt: Date; /** The saved slides, 0-based; null is every slide. */ slideOrdinals: number[] | null }

/** The styles of the actor's brand that hold this carousel, with when it was added and which slides, oldest first. */
export async function carouselStyleLinks(
  actor: Actor,
  input: z.infer<typeof carouselStyleLinksInput>,
): Promise<{ ok: true; links: CarouselStyleLink[] } | { ok: false; error: 'not_found' | 'conversion_id' | 'not_draft' }> {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const links = await db
    .select({ styleId: carouselStyleCarousel.styleId, addedAt: carouselStyleCarousel.createdAt, slideOrdinals: carouselStyleCarousel.slideOrdinals })
    .from(carouselStyleCarousel)
    .innerJoin(carouselStyle, eq(carouselStyle.id, carouselStyleCarousel.styleId))
    .where(and(eq(carouselStyleCarousel.carouselId, draft.row.id), eq(carouselStyle.brandId, draft.row.brandId)))
    .orderBy(asc(carouselStyleCarousel.createdAt), asc(carouselStyleCarousel.styleId))
  return { ok: true, links }
}
