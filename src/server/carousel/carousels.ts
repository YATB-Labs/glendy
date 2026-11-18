// Carousel documents (docs/design/carousel-editor.md, "Server operations"): reads, op batches, undo and redo. Every
// write is a guarded update of `carousel.revision` plus a carousel_revision row, in one D1 batch.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { CarouselError, CarouselStatus } from '#/lib/carousel'
import { applyAll, CarouselDoc, docBytes, MAX_DOC_BYTES, Op, type InvalidOpReason } from '#/lib/carousel-doc'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, carousel, carouselPhoto, carouselRevision, videoConversion, type ACTOR_VIAS } from '#/server/db/schema'
import { cursor, cursorOf, decode } from './conversions'

type Actor = { userId: string }
type ActorVia = (typeof ACTOR_VIAS)[number]

export type CarouselView = {
  id: string
  conversionId: string
  brandId: string
  status: CarouselStatus
  attempt: number
  errorCode: CarouselError | null
  title: string
  revision: number
  model: string | null
  createdAt: Date
  updatedAt: Date
}

const VIEW = {
  id: carousel.id,
  conversionId: carousel.conversionId,
  brandId: carousel.brandId,
  status: carousel.status,
  attempt: carousel.attempt,
  errorCode: carousel.errorCode,
  title: carousel.title,
  revision: carousel.revision,
  model: carousel.model,
  createdAt: carousel.createdAt,
  updatedAt: carousel.updatedAt,
}

/** The actor's carousel with its document, or undefined when it is missing or someone else's. */
const owned = (actor: Actor, carouselId: string) =>
  db
    .select({ ...VIEW, doc: carousel.doc })
    .from(carousel)
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(carousel.id, carouselId), eq(brand.ownerUserId, actor.userId)))
    .get()

type Row = NonNullable<Awaited<ReturnType<typeof owned>>>

export const getCarouselInput = z.object({ carouselId: z.string().min(1) })

/** One carousel with its document: null while generating or after a failed draft. */
export async function getCarousel(
  actor: Actor,
  input: z.infer<typeof getCarouselInput>,
): Promise<{ ok: true; carousel: CarouselView; doc: CarouselDoc | null } | { ok: false; error: 'not_found' }> {
  const row = await owned(actor, input.carouselId)
  if (!row) return { ok: false, error: 'not_found' }
  const { doc, ...view } = row
  return { ok: true, carousel: view, doc }
}

export const listCarouselsInput = z.object({
  /** One conversion's carousels. Without it, the brand's. */
  conversionId: z.string().min(1).optional(),
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
  before: cursor.optional(),
  limit: z.number().int().min(1).max(100).default(30),
})

/** Carousels newest first, without their documents. */
export async function listCarousels(
  actor: Actor,
  input: z.input<typeof listCarouselsInput>,
): Promise<{ ok: true; carousels: CarouselView[]; next: string | null } | { ok: false; error: 'not_found' }> {
  const { conversionId, brandId, before: after, limit } = listCarouselsInput.parse(input)
  const before = after ? decode(after) : undefined
  const scope = conversionId
    ? await db
        .select({ brandId: videoConversion.brandId })
        .from(videoConversion)
        .innerJoin(brand, eq(brand.id, videoConversion.brandId))
        .where(and(eq(videoConversion.id, conversionId), eq(brand.ownerUserId, actor.userId)))
        .get()
    : await ownedBrand(actor.userId, brandId).then((b) => b && { brandId: b.id })
  if (!scope) return { ok: false, error: 'not_found' }
  const rows = await db
    .select(VIEW)
    .from(carousel)
    .where(
      and(
        eq(carousel.brandId, scope.brandId),
        conversionId ? eq(carousel.conversionId, conversionId) : undefined,
        before ? or(lt(carousel.createdAt, before.at), and(eq(carousel.createdAt, before.at), lt(carousel.id, before.id))) : undefined,
      ),
    )
    .orderBy(desc(carousel.createdAt), desc(carousel.id))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return { ok: true, carousels: page, next: rows.length > limit && last ? cursorOf(last.createdAt, last.id) : null }
}

type Edited = { ok: true; revision: number; doc: CarouselDoc }
type Write = { batchId: string; ops: Op[]; inverse: Op[]; undoes: number | null; doc: CarouselDoc }

/** Writes revision `row.revision + 1`. False when another write got there first; the caller reloads and tries again. */
async function commit(row: Row, userId: string, via: ActorVia, write: Write) {
  const revision = row.revision + 1
  const { batchId, ops, inverse, undoes, doc } = write
  try {
    await db.batch([
      // Fails on the primary key when another write took this revision, or on the batch id when this batch landed.
      db.insert(carouselRevision).values({ carouselId: row.id, revision, batchId, actorVia: via, actorUserId: userId, ops, inverse, undoes }),
      db
        .update(carousel)
        .set({ doc, title: doc.title, revision })
        .where(and(eq(carousel.id, row.id), eq(carousel.revision, row.revision))),
    ])
    return true
  } catch (error) {
    const now = await db.select({ revision: carousel.revision }).from(carousel).where(eq(carousel.id, row.id)).get()
    if (now && now.revision !== row.revision) return false
    throw error
  }
}

const ATTEMPTS = 5

/**
 * Loads the latest draft, lets `plan` decide the write against it, and commits it, retrying from the top when another
 * write won the race. Two writers on one carousel are rare, so a few attempts are enough.
 */
async function edit<Failure extends { ok: false }>(
  actor: Actor,
  carouselId: string,
  plan: (row: Row & { doc: CarouselDoc }) => Promise<Write | { done: true } | Failure>,
): Promise<Edited | Failure | { ok: false; error: 'not_found' | 'not_draft' }> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const row = await owned(actor, carouselId)
    if (!row) return { ok: false, error: 'not_found' }
    const { doc } = row
    if (row.status !== 'draft' || !doc) return { ok: false, error: 'not_draft' }
    const write = await plan({ ...row, doc })
    if ('done' in write) return { ok: true, revision: row.revision, doc }
    if ('ok' in write) return write
    if (await commit(row, actor.userId, 'web', write)) return { ok: true, revision: row.revision + 1, doc: write.doc }
  }
  throw new Error(`carousel ${carouselId}: lost the write race ${ATTEMPTS} times`)
}

type InvalidOp = { ok: false; error: 'invalid_op'; index: number; reason: InvalidOpReason }

/** The first op that names a photo outside the conversion, or with another moment than its row records. */
async function photoProblem(conversionId: string, ops: readonly Op[]): Promise<InvalidOp | null> {
  const refs = ops.flatMap((op, index) =>
    op.op === 'slide.setPhoto' ? [{ index, photoId: op.photoId, timeMs: op.timeMs }] : op.op === 'slide.add' ? [{ index, ...op.slide.photo }] : [],
  )
  if (refs.length === 0) return null
  const rows = await db
    .select({ id: carouselPhoto.id, timeMs: carouselPhoto.timeMs })
    .from(carouselPhoto)
    .where(and(eq(carouselPhoto.conversionId, conversionId), inArray(carouselPhoto.id, [...new Set(refs.map((r) => r.photoId))])))
  const timeOf = new Map(rows.map((r) => [r.id, r.timeMs]))
  for (const ref of refs) {
    if (!timeOf.has(ref.photoId)) return { ok: false, error: 'invalid_op', index: ref.index, reason: 'photo_not_found' }
    if (timeOf.get(ref.photoId) !== ref.timeMs) return { ok: false, error: 'invalid_op', index: ref.index, reason: 'invalid_value' }
  }
  return null
}

export const applyCarouselOpsInput = z.object({
  carouselId: z.string().min(1),
  /** The client's id for this batch. A retry with the same id applies once. */
  batchId: z.uuid(),
  /** The revision the client edited. Informational: ops name ids, so the server applies them to the latest document. */
  baseRevision: z.number().int().min(0).optional(),
  ops: z.array(Op).min(1).max(200),
})

/** Applies a batch of ops as one revision, on top of whatever the latest document is. */
export async function applyCarouselOps(
  actor: Actor,
  input: z.input<typeof applyCarouselOpsInput>,
): Promise<Edited | { ok: false; error: 'not_found' | 'not_draft' } | InvalidOp> {
  const { carouselId, batchId, ops } = applyCarouselOpsInput.parse(input)
  return edit<InvalidOp>(actor, carouselId, async (row) => {
    const landed = await db
      .select({ revision: carouselRevision.revision })
      .from(carouselRevision)
      .where(and(eq(carouselRevision.carouselId, row.id), eq(carouselRevision.batchId, batchId)))
      .get()
    // Already applied: the latest document includes it.
    if (landed) return { done: true }
    // Report the first bad op: a photo problem only counts if every op before it applies.
    const photo = await photoProblem(row.conversionId, ops)
    const applied = applyAll(row.doc, photo ? ops.slice(0, photo.index) : ops)
    if ('error' in applied) return { ok: false, error: 'invalid_op', index: applied.index, reason: applied.error }
    if (photo) return photo
    return { batchId, ops, inverse: applied.inverse, undoes: null, doc: applied.doc }
  })
}

type History = { revision: number; actorUserId: string; undoes: number | null; opCount: number }[]

/**
 * The actor's undo and redo stacks, replayed from the log. An edit pushes onto undo and clears redo. A revision that
 * undoes something on the redo stack is a redo and goes back onto undo; any other is an undo and goes onto redo. A
 * revision with no ops is never a target: the draft, a duplicate's start, and the marker a conflicting undo leaves.
 */
function stacks(history: History, userId: string) {
  const undone = new Set(history.flatMap((r) => (r.undoes === null ? [] : [r.undoes])))
  const undo: number[] = []
  const redo: number[] = []
  const take = (list: number[], revision: number) => {
    const at = list.indexOf(revision)
    if (at >= 0) list.splice(at, 1)
    return at >= 0
  }
  for (const r of history) {
    if (r.actorUserId !== userId) continue
    if (r.undoes === null) {
      if (r.opCount > 0) {
        undo.push(r.revision)
        redo.length = 0
      }
    } else if (take(redo, r.undoes)) {
      if (r.opCount > 0) undo.push(r.revision)
    } else {
      take(undo, r.undoes)
      if (r.opCount > 0) redo.push(r.revision)
    }
  }
  // Another actor may have undone one of these by revision, as with "Glendy changed 3 slides · Undo".
  return { undo: undo.filter((r) => !undone.has(r)), redo: redo.filter((r) => !undone.has(r)) }
}

const historyOf = (carouselId: string): Promise<History> =>
  db
    .select({
      revision: carouselRevision.revision,
      actorUserId: carouselRevision.actorUserId,
      undoes: carouselRevision.undoes,
      opCount: sql<number>`json_array_length(${carouselRevision.ops})`,
    })
    .from(carouselRevision)
    .where(eq(carouselRevision.carouselId, carouselId))
    .orderBy(carouselRevision.revision)

/**
 * Applies revision `target`'s inverse as a new revision that undoes it. When the inverse no longer applies, it writes
 * a marker with no ops instead, so the stack moves past `target`, and reports a conflict.
 */
async function revert(row: Row & { doc: CarouselDoc }, target: number): Promise<Write & { conflict: boolean }> {
  const stored = await db
    .select({ inverse: carouselRevision.inverse })
    .from(carouselRevision)
    .where(and(eq(carouselRevision.carouselId, row.id), eq(carouselRevision.revision, target)))
    .get()
  const applied = applyAll(row.doc, stored?.inverse ?? [])
  // The batch id makes two concurrent reverts of one revision land once.
  const batchId = `undoes-${target}`
  if ('error' in applied) return { batchId, ops: [], inverse: [], undoes: target, doc: row.doc, conflict: true }
  return { batchId, ops: stored?.inverse ?? [], inverse: applied.inverse, undoes: target, doc: applied.doc, conflict: false }
}

async function undoOrRedo<E extends string>(
  actor: Actor,
  carouselId: string,
  pick: (history: History) => number | undefined,
  nothing: E,
): Promise<Edited | { ok: false; error: E | 'not_found' | 'not_draft' | 'conflict' }> {
  let conflict = false
  const result = await edit<{ ok: false; error: E }>(actor, carouselId, async (row) => {
    const target = pick(await historyOf(row.id))
    if (target === undefined) return { ok: false, error: nothing }
    const write = await revert(row, target)
    conflict = write.conflict
    return write
  })
  return result.ok && conflict ? { ok: false, error: 'conflict' } : result
}

export const undoCarouselInput = z.object({
  carouselId: z.string().min(1),
  /** Undo this exact revision, such as an agent's run. Without it, the actor's newest change that is not undone. */
  revision: z.number().int().min(1).optional(),
})

/** Undoes a change as a new revision. History is never rewritten. */
export async function undoCarousel(actor: Actor, input: z.infer<typeof undoCarouselInput>) {
  return undoOrRedo(
    actor,
    input.carouselId,
    (history) => {
      if (input.revision === undefined) return stacks(history, actor.userId).undo.at(-1)
      const target = history.find((r) => r.revision === input.revision)
      return target && target.opCount > 0 && !history.some((r) => r.undoes === target.revision) ? target.revision : undefined
    },
    'nothing_to_undo',
  )
}

export const redoCarouselInput = z.object({ carouselId: z.string().min(1) })

/** Redoes the actor's newest undo by undoing it. */
export async function redoCarousel(actor: Actor, input: z.infer<typeof redoCarouselInput>) {
  return undoOrRedo(actor, input.carouselId, (history) => stacks(history, actor.userId).redo.at(-1), 'nothing_to_redo')
}

export const listCarouselRevisionsInput = z.object({
  carouselId: z.string().min(1),
  /** Revisions older than this one. */
  before: z.number().int().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(50),
})

export type RevisionView = {
  revision: number
  actor: { userId: string; via: ActorVia; runId: string | null }
  opCount: number
  undoes: number | null
  createdAt: Date
}

/** The edit log, newest first. */
export async function listCarouselRevisions(
  actor: Actor,
  input: z.input<typeof listCarouselRevisionsInput>,
): Promise<{ ok: true; revisions: RevisionView[]; next: number | null } | { ok: false; error: 'not_found' }> {
  const { carouselId, before, limit } = listCarouselRevisionsInput.parse(input)
  if (!(await owned(actor, carouselId))) return { ok: false, error: 'not_found' }
  const rows = await db
    .select({
      revision: carouselRevision.revision,
      userId: carouselRevision.actorUserId,
      via: carouselRevision.actorVia,
      runId: carouselRevision.runId,
      opCount: sql<number>`json_array_length(${carouselRevision.ops})`,
      undoes: carouselRevision.undoes,
      createdAt: carouselRevision.createdAt,
    })
    .from(carouselRevision)
    .where(and(eq(carouselRevision.carouselId, carouselId), before ? lt(carouselRevision.revision, before) : undefined))
    .orderBy(desc(carouselRevision.revision))
    .limit(limit + 1)
  const page = rows.slice(0, limit).map(({ userId, via, runId, ...r }) => ({ ...r, actor: { userId, via, runId } }))
  return { ok: true, revisions: page, next: rows.length > limit ? (page.at(-1)?.revision ?? null) : null }
}

export const duplicateCarouselInput = z.object({ carouselId: z.string().min(1) })

/** A new draft with the same document. It shares the conversion's photos, so nothing is cut again. */
export async function duplicateCarousel(
  actor: Actor,
  input: z.infer<typeof duplicateCarouselInput>,
): Promise<{ ok: true; carousel: CarouselView } | { ok: false; error: 'not_found' | 'not_draft' }> {
  const row = await owned(actor, input.carouselId)
  if (!row) return { ok: false, error: 'not_found' }
  if (row.status !== 'draft' || !row.doc) return { ok: false, error: 'not_draft' }
  const id = crypto.randomUUID()
  await db.batch([
    db.insert(carousel).values({
      id,
      conversionId: row.conversionId,
      brandId: row.brandId,
      createdByUserId: actor.userId,
      status: 'draft',
      title: row.title,
      revision: 1,
      doc: row.doc,
      model: row.model,
    }),
    db.insert(carouselRevision).values({ carouselId: id, revision: 1, batchId: `duplicate-${row.id}`, actorVia: 'web', actorUserId: actor.userId, ops: [], inverse: [] }),
  ])
  const copy = await db.select(VIEW).from(carousel).where(eq(carousel.id, id)).get()
  if (!copy) throw new Error(`carousel ${id} vanished after insert`)
  return { ok: true, carousel: copy }
}

export const deleteCarouselInput = z.object({ carouselId: z.string().min(1) })

/** Deletes a carousel, its revisions, edits and exports, and its export files. Idempotent, like deleteConversion. */
export async function deleteCarousel(actor: Actor, input: z.infer<typeof deleteCarouselInput>): Promise<{ ok: true }> {
  const row = await owned(actor, input.carouselId)
  if (!row) return { ok: true }
  // Files first: a failure leaves the row, so a retry finds what is left.
  const prefix = `brands/${row.brandId}/carousels/${row.id}/`
  let page: string | undefined
  do {
    const listed = await env.MEDIA.list({ prefix, cursor: page })
    if (listed.objects.length) await env.MEDIA.delete(listed.objects.map((o) => o.key))
    page = listed.truncated ? listed.cursor : undefined
  } while (page)
  await db.delete(carousel).where(eq(carousel.id, row.id))
  return { ok: true }
}

// Row writes for the CAROUSEL Workflow.

/**
 * Saves the generated draft as revision 1, written by the `system` actor. False when this attempt is stale or the
 * draft is already saved, so a retried Workflow step writes once.
 */
export async function writeDraft(carouselId: string, attempt: number, draft: { doc: CarouselDoc; model: string }) {
  const doc = CarouselDoc.parse(draft.doc)
  if (docBytes(doc) > MAX_DOC_BYTES) throw new Error(`carousel ${carouselId}: the draft is ${docBytes(doc)} bytes`)
  const row = await db
    .select({ status: carousel.status, attempt: carousel.attempt, userId: carousel.createdByUserId })
    .from(carousel)
    .where(eq(carousel.id, carouselId))
    .get()
  if (!row || row.status !== 'generating' || row.attempt !== attempt) return false
  await db.batch([
    db.insert(carouselRevision).values({ carouselId, revision: 1, batchId: `draft-${attempt}`, actorVia: 'system', actorUserId: row.userId, ops: [], inverse: [] }),
    db
      .update(carousel)
      .set({ status: 'draft', doc, title: doc.title, revision: 1, model: draft.model, errorCode: null, errorDetail: null })
      .where(and(eq(carousel.id, carouselId), eq(carousel.status, 'generating'), eq(carousel.attempt, attempt))),
  ])
  return true
}
