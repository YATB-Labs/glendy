// Slide takes helpers for the editor and takes Workflows: ensures an Original take exists for a slide and applies a
// selected take to the carousel as one undoable revision.
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { type Slide } from '#/lib/carousel-doc'
import { sha256, slideHash } from '#/lib/takes'
import { db } from '#/server/db/client'
import { brand, carousel, slideTake } from '#/server/db/schema'
import { applyCarouselOps, type Actor } from './carousels'

/** Ties on createdAt break by insert order. */
export const OLDEST_ROW = sql`rowid`

/** The take that holds the slide as it is in the carousel, saved as an Original when no take holds it yet. */
export async function ensureCurrentTake(carouselId: string, slide: Slide) {
  const hash = await slideHash(slide)
  const saved = await db
    .select({ id: slideTake.id, status: slideTake.status })
    .from(slideTake)
    .where(and(eq(slideTake.carouselId, carouselId), eq(slideTake.slideId, slide.id), eq(slideTake.contentHash, hash)))
    .orderBy(asc(slideTake.createdAt), OLDEST_ROW)
  const found = saved.filter((t) => t.status === 'ready').at(-1)?.id
  if (found) return found
  const id = `tk_${(await sha256(`${carouselId}.${slide.id}.${hash}`)).slice(0, 20)}`
  await db
    .insert(slideTake)
    .values({ id, carouselId, slideId: slide.id, ordinal: 0, origin: 'original', name: 'Original', status: 'ready', slide, contentHash: hash })
    .onConflictDoNothing()
  return id
}

/** A take of a carousel the actor owns, with that carousel's status. */
const ownedTakes = (actor: Actor, takeIds: string[]) =>
  db
    .select({ id: slideTake.id, carouselId: slideTake.carouselId, slideId: slideTake.slideId, status: slideTake.status, slide: slideTake.slide })
    .from(slideTake)
    .innerJoin(carousel, eq(carousel.id, slideTake.carouselId))
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(inArray(slideTake.id, takeIds), eq(brand.ownerUserId, actor.userId)))

export const useTakeInput = z.object({
  takeIds: z.array(z.string().min(1)).min(1).max(50),
  batchId: z.uuid(),
  baseRevision: z.number().int().min(0).optional(),
})

/**
 * Puts ready takes of one carousel in it, each in place of its slide, as one revision by the actor that undoCarousel
 * reverts. take_not_ready names the takes that are not ready, and changes nothing.
 */
export async function useTake(actor: Actor, input: z.infer<typeof useTakeInput>) {
  const ids = [...new Set(input.takeIds)]
  const found = await ownedTakes(actor, ids)
  const takes = ids.flatMap((id) => found.filter((t) => t.id === id))
  if (takes.length !== ids.length || new Set(takes.map((t) => t.carouselId)).size !== 1) return { ok: false, error: 'not_found' } as const
  const notReady = takes.filter((t) => t.status !== 'ready' || !t.slide).map((t) => t.id)
  if (notReady.length) return { ok: false, error: 'take_not_ready', takeIds: notReady } as const
  const ops = takes.map((t) => ({ op: 'slide.replace' as const, slideId: t.slideId, slide: t.slide as Slide }))
  const result = await applyCarouselOps(actor, { carouselId: takes[0].carouselId, batchId: input.batchId, baseRevision: input.baseRevision, ops })
  return result.ok ? ({ ok: true, revision: result.revision, doc: result.doc } as const) : result
}
