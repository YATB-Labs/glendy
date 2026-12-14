// A slide's versions as an agent makes and uses them (docs/design/slide-takes.md, "Agents work in versions"): an agent
// never changes the carousel's slides. Each change it makes is saved as a new version of the slide, a ready take in a
// round of its own, from the slide as it is or from another version. useTake is the one way a version reaches the
// carousel, as one revision the creator can undo. The creator's editor and the takes Workflows use the same takes.
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { applyAll, type CarouselDoc, type Op, type Slide } from '#/lib/carousel-doc'
import { sha256, slideHash, takeName } from '#/lib/takes'
import { db } from '#/server/db/client'
import { brand, carousel, slideTake, takeRequest } from '#/server/db/schema'
import { applyCarouselOps, ownedDraft } from './carousels'

type Actor = { userId: string }
type DraftRow = Extract<Awaited<ReturnType<typeof ownedDraft>>, { ok: true }>['row']

/** Ties on createdAt break by insert order. */
export const OLDEST_ROW = sql`rowid`
// The take name's length, as clampPlan keeps it.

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

/** Which version a change starts from, what it is called, and where it shows in the chat. */
export type VersionOf = {
  carouselId: string
  slideId: string
  /** A ready version of the slide to change, or null for the slide as it is in the carousel. */
  fromTakeId: string | null
  name: string
  /** What was asked: the creator's words in the chat, or the version's name. */
  text: string
  /** The chat ask it answers, so it shows under that turn. */
  askId: string | null
  /** The same key again returns the same version. */
  key: string
}

export type VersionResult = { ok: true; takeId: string; slideId: string; parentTakeId: string } | { ok: false; error: string }

/**
 * Saves the change `ops` makes to a slide as a new ready version, a take in a round of its own, and leaves the carousel
 * as it is. `ops` gets the document with the slide as the version it starts from, and returns the ops to apply to it,
 * which may touch only that slide, or an error code.
 */
export async function saveVersion(actor: Actor, v: VersionOf, ops: (doc: CarouselDoc, row: DraftRow) => Promise<{ ops: Op[] } | { error: string }>): Promise<VersionResult> {
  const draft = await ownedDraft(actor, v.carouselId)
  if (!draft.ok) return draft
  const current = draft.row.doc.slides.find((s) => s.id === v.slideId)
  if (!current) return { ok: false, error: 'slide_not_found' }
  const requestId = `tr_${(await sha256(`${v.carouselId}.version.${v.key}`)).slice(0, 20)}`
  const takeId = requestId.replace(/^tr_/, 'tk_')
  const saved = await db.select({ parentTakeId: slideTake.parentTakeId }).from(slideTake).where(eq(slideTake.id, takeId)).get()
  if (saved?.parentTakeId) return { ok: true, takeId, slideId: v.slideId, parentTakeId: saved.parentTakeId }

  let base = current
  let parentTakeId: string
  if (v.fromTakeId) {
    const from = await db
      .select({ status: slideTake.status, slide: slideTake.slide })
      .from(slideTake)
      .where(and(eq(slideTake.id, v.fromTakeId), eq(slideTake.carouselId, v.carouselId), eq(slideTake.slideId, v.slideId)))
      .get()
    if (!from) return { ok: false, error: 'take_not_found' }
    if (from.status !== 'ready' || !from.slide) return { ok: false, error: 'take_not_ready' }
    base = from.slide
    parentTakeId = v.fromTakeId
  } else parentTakeId = await ensureCurrentTake(v.carouselId, current)

  const doc = { ...draft.row.doc, slides: draft.row.doc.slides.map((s) => (s.id === v.slideId ? base : s)) }
  const made = await ops(doc, draft.row)
  if ('error' in made) return { ok: false, error: made.error }
  if (made.ops.some((op) => !('slideId' in op) || op.slideId !== v.slideId || op.op.startsWith('slide.'))) return { ok: false, error: 'not_one_slide' }
  const applied = applyAll(doc, made.ops)
  if ('error' in applied) return { ok: false, error: applied.error }
  const slide = applied.doc.slides.find((s) => s.id === v.slideId) as Slide
  const name = takeName(v.name)
  await db.batch([
    db
      .insert(takeRequest)
      .values({
        id: requestId,
        carouselId: v.carouselId,
        slideId: v.slideId,
        askId: v.askId,
        requestKey: `version.${v.key}`,
        text: v.text,
        parentTakeIds: [parentTakeId],
        status: 'planned',
        plan: { reply: '', groups: [{ parentId: parentTakeId, takes: [{ name, direction: v.text }] }] },
        createdByUserId: actor.userId,
      })
      .onConflictDoNothing(),
    db
      .insert(slideTake)
      .values({ id: takeId, carouselId: v.carouselId, slideId: v.slideId, requestId, parentTakeId, ordinal: 0, origin: 'generated', name, direction: v.text, status: 'ready', slide, contentHash: await slideHash(slide) })
      .onConflictDoNothing(),
  ])
  return { ok: true, takeId, slideId: v.slideId, parentTakeId }
}

/** A take of a carousel the actor owns, with that carousel's status. */
const ownedTakes = (actor: Actor, takeIds: string[]) =>
  db
    .select({ id: slideTake.id, carouselId: slideTake.carouselId, slideId: slideTake.slideId, status: slideTake.status, slide: slideTake.slide })
    .from(slideTake)
    .innerJoin(carousel, eq(carousel.id, slideTake.carouselId))
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(inArray(slideTake.id, takeIds), eq(brand.ownerUserId, actor.userId)))

export const useTakeInput = z.object({ takeIds: z.array(z.string().min(1)).min(1).max(50), batchId: z.uuid() })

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
  const result = await applyCarouselOps(actor, { carouselId: takes[0].carouselId, batchId: input.batchId, ops })
  return result.ok ? ({ ok: true, revision: result.revision, doc: result.doc } as const) : result
}

/** The carousel each take belongs to, when the actor owns them all and they share one, else null. */
export async function takesCarousel(actor: Actor, takeIds: string[]) {
  const takes = await ownedTakes(actor, takeIds)
  const carousels = new Set(takes.map((t) => t.carouselId))
  return takes.length === new Set(takeIds).size && carousels.size === 1 ? takes[0].carouselId : null
}

/** Every version of a slide, oldest first, and which one the carousel uses now. */
export async function listVersions(actor: Actor, input: { carouselId: string; slideId: string }) {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const current = draft.row.doc.slides.find((s) => s.id === input.slideId)
  if (!current) return { ok: false, error: 'slide_not_found' } as const
  const [hash, takes] = await Promise.all([
    slideHash(current),
    db
      .select({ takeId: slideTake.id, name: slideTake.name, origin: slideTake.origin, status: slideTake.status, parentTakeId: slideTake.parentTakeId, asked: takeRequest.text, hash: slideTake.contentHash })
      .from(slideTake)
      .leftJoin(takeRequest, eq(takeRequest.id, slideTake.requestId))
      .where(and(eq(slideTake.carouselId, input.carouselId), eq(slideTake.slideId, input.slideId)))
      .orderBy(asc(slideTake.createdAt), sql`${slideTake}.rowid`),
  ])
  const inUse = takes.filter((t) => t.status === 'ready' && t.hash === hash).at(-1)?.takeId ?? null
  return { ok: true, versions: takes.map(({ hash: _hash, ...t }) => ({ ...t, inUse: t.takeId === inUse })) } as const
}
