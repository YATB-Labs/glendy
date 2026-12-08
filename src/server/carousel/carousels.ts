// Carousel documents (docs/design/carousel-editor.md, "Server operations"): reads, op batches, undo and redo. Every
// write is a guarded update of `carousel.revision` plus a carousel_revision row, in one D1 batch.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, lt, or, sql, type SQLWrapper } from 'drizzle-orm'
import { z } from 'zod'
import { carouselRequest, MAX_REQUEST_CHARS, type BuildingSlide, type CarouselError, type CarouselProgress, type CarouselStatus, type SlideStatus } from '#/lib/carousel'
import { Aspect, applyAll, CarouselDoc, docBytes, MAX_DOC_BYTES, Op, photoRefs, Slide, type InvalidOpReason, type Layer } from '#/lib/carousel-doc'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, carousel, carouselPhoto, carouselRevision, photoEdit, videoConversion, type ACTOR_VIAS } from '#/server/db/schema'
import { instanceId, startOnce, stopIfRunning } from '#/server/workflows'
import { attemptRunning, openDraftConversation } from './conversations'
import { cursor, cursorOf, decode } from './cursor'
import { sanitizeHtml } from './html'
import { carouselPrefix, deleteAll } from './keys'
import { snapToFrame } from './media'
import { framePhotos, sourceVideo } from './photos'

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
  /** How far the draft has come while it is generating, else null. */
  progress: CarouselProgress | null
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
  progress: carousel.progress,
  createdAt: carousel.createdAt,
  updatedAt: carousel.updatedAt,
}

/** The actor's carousel with its document, or undefined when it is missing or someone else's. */
export const owned = (actor: Actor, carouselId: string) =>
  db
    .select({ ...VIEW, doc: carousel.doc })
    .from(carousel)
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(carousel.id, carouselId), eq(brand.ownerUserId, actor.userId)))
    .get()

type Row = NonNullable<Awaited<ReturnType<typeof owned>>>
type Draft = Row & { doc: CarouselDoc }

/** The actor's carousel while it is a draft, with its document. */
export async function ownedDraft(actor: Actor, carouselId: string) {
  const row = await owned(actor, carouselId)
  if (!row) return { ok: false, error: 'not_found' } as const
  const { doc } = row
  if (row.status !== 'draft' || !doc) return { ok: false, error: 'not_draft' } as const
  return { ok: true, row: { ...row, doc } satisfies Draft } as const
}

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

/** A carousel's first slide, which lists show as its cover. */
export const CoverSlide = z.object({ aspect: Aspect, slide: Slide })
/** The cover of the carousel document `doc` as JSON text, for CoverSlide to parse. */
export const coverJson = (doc: SQLWrapper) => sql<string | null>`json_object('aspect', json_extract(${doc}, '$.aspect'), 'slide', json(json_extract(${doc}, '$.slides[0]')))`
/** A carousel in a list: its first slide and how many it has, both null until its draft is written. Lists leave out the progress. */
export type CarouselListItem = Omit<CarouselView, 'progress'> & { cover: z.infer<typeof CoverSlide> | null; slideCount: number | null }

const { progress: _progress, ...LIST_VIEW } = VIEW

/** Carousels newest first, each with its cover slide instead of its document. */
export async function listCarousels(
  actor: Actor,
  input: z.input<typeof listCarouselsInput>,
): Promise<{ ok: true; carousels: CarouselListItem[]; next: string | null } | { ok: false; error: 'not_found' }> {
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
    .select({
      ...LIST_VIEW,
      cover: sql<string | null>`case when ${carousel.doc} is null then null else ${coverJson(carousel.doc)} end`,
      slideCount: sql<number | null>`json_array_length(${carousel.doc}, '$.slides')`,
    })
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
  const carousels = page.map(({ cover, ...row }) => ({ ...row, cover: cover ? CoverSlide.parse(JSON.parse(cover)) : null }))
  return { ok: true, carousels, next: rows.length > limit && last ? cursorOf(last.createdAt, last.id) : null }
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
  plan: (row: Draft) => Promise<Write | { done: true } | Failure>,
  via: ActorVia = 'web',
): Promise<Edited | Failure | { ok: false; error: 'not_found' | 'not_draft' }> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const draft = await ownedDraft(actor, carouselId)
    if (!draft.ok) return draft
    const { row } = draft
    const write = await plan(row)
    if ('done' in write) return { ok: true, revision: row.revision, doc: row.doc }
    if ('ok' in write) return write
    if (await commit(row, actor.userId, via, write)) return { ok: true, revision: row.revision + 1, doc: write.doc }
  }
  throw new Error(`carousel ${carouselId}: lost the write race ${ATTEMPTS} times`)
}

type InvalidOp = { ok: false; error: 'invalid_op'; index: number; reason: InvalidOpReason }

const landed = (carouselId: string, batchId: string) =>
  db
    .select({ revision: carouselRevision.revision })
    .from(carouselRevision)
    .where(and(eq(carouselRevision.carouselId, carouselId), eq(carouselRevision.batchId, batchId)))
    .get()

type PhotoRef = { index: number; photoId: string; timeMs?: number | null } | { index: number; photoId: null }

/** The photos an op's layers show. A photo layer's moment is checked; an html layer's is not, as it shows a photo, not a moment. */
const layerPhotos = (index: number, layers: readonly Layer[]): PhotoRef[] =>
  layers.flatMap((l) =>
    l.type === 'html' ? photoRefs(l.html).map((photoId) => ({ index, photoId })) : l.type === 'photo' ? [{ index, photoId: l.photoId, timeMs: l.timeMs }] : [],
  )

const photosOf = (op: Op, index: number): PhotoRef[] => {
  switch (op.op) {
    case 'slide.setPhoto':
      return op.photoId === null ? [] : [{ index, photoId: op.photoId, timeMs: op.timeMs }]
    case 'slide.add':
    case 'slide.replace':
      return [...(op.slide.photo ? [{ index, photoId: op.slide.photo.photoId, timeMs: op.slide.photo.timeMs }] : []), ...layerPhotos(index, op.slide.layers)]
    case 'layer.add':
      return layerPhotos(index, [op.layer])
    case 'layer.update': {
      const { patch } = op
      if (!('photoId' in patch) && !('timeMs' in patch)) return []
      // One without the other can't be checked against the photo's row.
      return patch.photoId !== undefined && patch.timeMs !== undefined ? [{ index, photoId: patch.photoId, timeMs: patch.timeMs }] : [{ index, photoId: null }]
    }
    default:
      return []
  }
}

/** The first op that names a photo outside the conversion, or a photo with another moment than its row records. */
async function photoProblem(conversionId: string, ops: readonly Op[]): Promise<InvalidOp | null> {
  const refs = ops.flatMap(photosOf)
  if (refs.length === 0) return null
  const ids = [...new Set(refs.flatMap((r) => (r.photoId === null ? [] : [r.photoId])))]
  const rows = ids.length
    ? await db
        .select({ id: carouselPhoto.id, timeMs: carouselPhoto.timeMs })
        .from(carouselPhoto)
        .where(and(eq(carouselPhoto.conversionId, conversionId), inArray(carouselPhoto.id, ids)))
    : []
  const timeOf = new Map(rows.map((r) => [r.id, r.timeMs]))
  for (const ref of refs) {
    if (ref.photoId === null) return { ok: false, error: 'invalid_op', index: ref.index, reason: 'invalid_value' }
    if (!timeOf.has(ref.photoId)) return { ok: false, error: 'invalid_op', index: ref.index, reason: 'photo_not_found' }
    if ('timeMs' in ref && timeOf.get(ref.photoId) !== ref.timeMs) return { ok: false, error: 'invalid_op', index: ref.index, reason: 'invalid_value' }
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
  const parsed = applyCarouselOpsInput.parse(input)
  const { carouselId, batchId } = parsed
  const ops = parsed.ops.map(sanitizeOp)
  return edit<InvalidOp>(actor, carouselId, async (row) => {
    // Already applied: the latest document includes it.
    if (await landed(row.id, batchId)) return { done: true }
    // Report the first bad op: a photo problem only counts if every op before it applies.
    const photo = await photoProblem(row.conversionId, ops)
    const applied = applyAll(row.doc, photo ? ops.slice(0, photo.index) : ops)
    if ('error' in applied) return { ok: false, error: 'invalid_op', index: applied.index, reason: applied.error }
    if (photo) return photo
    return { batchId, ops, inverse: applied.inverse, undoes: null, doc: applied.doc }
  })
}

const sanitizeLayer = (layer: Layer): Layer => (layer.type === 'html' ? { ...layer, html: sanitizeHtml(layer.html) } : layer)

/** The slide with its html layers cut down to what an html layer may hold (./html.ts). */
export const sanitizeSlide = (slide: Slide): Slide => ({ ...slide, layers: slide.layers.map(sanitizeLayer) })

/** The op with any html layer it adds sanitized. */
export const sanitizeOp = (op: Op): Op =>
  op.op === 'layer.add' ? { ...op, layer: sanitizeLayer(op.layer) } : op.op === 'slide.add' || op.op === 'slide.replace' ? { ...op, slide: sanitizeSlide(op.slide) } : op

type History = { revision: number; actorUserId: string; via: ActorVia; undoes: number | null; opCount: number }[]

/**
 * The actor's undo and redo stacks, replayed from the log. An edit pushes onto undo and clears redo. A revision that
 * undoes something on the redo stack is a redo and goes back onto undo; any other is an undo and goes onto redo. A
 * revision with no ops is never a target: the draft, a duplicate's start, and the marker a conflicting undo leaves.
 * Glendy's own writes (`system`, such as a finished Remove captions) are on no one's stacks; they undo by revision.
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
    if (r.actorUserId !== userId || r.via === 'system') continue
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
      via: carouselRevision.actorVia,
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
async function revert(row: Draft, target: number): Promise<Write & { conflict: boolean }> {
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
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const { row } = draft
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
  await stopRuns([row.id])
  // Files first: a failure leaves the row, so a retry finds what is left.
  await deleteAll(carouselPrefix(row.brandId, row.id))
  await db.delete(carousel).where(eq(carousel.id, row.id))
  return { ok: true }
}

/**
 * Stops the draft and Remove captions runs of carousels about to be deleted. A run that slips past this fails on the
 * deleted rows' foreign keys, and a photo it stored goes with the failed insert (framePhotos, saveEditedPhoto).
 */
export async function stopRuns(carouselIds: string[]) {
  if (carouselIds.length === 0) return
  const [drafts, edits] = await Promise.all([
    db.select({ id: carousel.id, attempt: carousel.attempt }).from(carousel).where(and(inArray(carousel.id, carouselIds), eq(carousel.status, 'generating'))),
    db.select({ id: photoEdit.id }).from(photoEdit).where(and(inArray(photoEdit.carouselId, carouselIds), eq(photoEdit.status, 'working'))),
  ])
  await Promise.all([
    ...drafts.map((c) => stopIfRunning(env.CAROUSEL, instanceId(c.id, c.attempt))),
    ...edits.map((e) => stopIfRunning(env.PHOTO_EDIT, instanceId(e.id, 1))),
  ])
}

export const generateCarouselInput = z.union([
  z.object({
    conversionId: z.string().min(1),
    aspect: Aspect.optional(),
    /** The client's id for this request, which becomes the carousel's id: a retry returns the same carousel. */
    requestId: z.uuid().optional(),
    /**
     * What the creator asks Glendy for, the draft conversation's first message, such as "Turn this video into an
     * Instagram carousel in my style, Cozy.". Glendy finds a style it names with its tools. Absent is the message the
     * conversion started with, or the default request.
     */
    message: z.string().trim().min(1).max(MAX_REQUEST_CHARS).optional(),
  }),
  /** Retries a failed draft under a new attempt. */
  z.object({ carouselId: z.string().min(1) }),
])

/**
 * Starts writing a new carousel for a prepared conversion, or retries a failed one. The draft is written by the
 * CAROUSEL Workflow; poll getCarousel until its status leaves `generating`.
 */
export async function generateCarousel(
  actor: Actor,
  input: z.infer<typeof generateCarouselInput>,
): Promise<{ ok: true; carousel: CarouselView } | { ok: false; error: 'not_found' | 'not_ready' }> {
  let id: string
  // shortcut: a retry writes 4:5 whatever the first attempt asked, until a version can ask for another aspect.
  let aspect: Aspect | undefined
  if ('carouselId' in input) {
    const row = await owned(actor, input.carouselId)
    if (!row) return { ok: false, error: 'not_found' }
    id = row.id
    // Only one of two concurrent retries matches.
    await db
      .update(carousel)
      .set({ status: 'generating', attempt: sql`${carousel.attempt} + 1`, errorCode: null, errorDetail: null, progress: null })
      .where(and(eq(carousel.id, id), eq(carousel.status, 'failed')))
  } else {
    const conversion = await db
      .select({ brandId: videoConversion.brandId, status: videoConversion.status, message: videoConversion.message })
      .from(videoConversion)
      .innerJoin(brand, eq(brand.id, videoConversion.brandId))
      .where(and(eq(videoConversion.id, input.conversionId), eq(brand.ownerUserId, actor.userId)))
      .get()
    if (!conversion) return { ok: false, error: 'not_found' }
    if (conversion.status !== 'ready') return { ok: false, error: 'not_ready' }
    id = input.requestId ?? crypto.randomUUID()
    aspect = input.aspect
    await db.batch(newCarouselWrites({ id, conversionId: input.conversionId, brandId: conversion.brandId, userId: actor.userId }, input.message ?? conversion.message ?? carouselRequest(null)))
  }
  // The conversion check also keeps a request id that names another conversion's carousel from reaching it.
  const view = await db
    .select(VIEW)
    .from(carousel)
    .where(and(eq(carousel.id, id), 'conversionId' in input ? eq(carousel.conversionId, input.conversionId) : undefined))
    .get()
  if (!view) return { ok: false, error: 'not_found' }
  // Also starts an instance a crashed earlier call saved but never started; a running one is found, not doubled.
  if (view.status === 'generating') await startCarouselWorkflow({ carouselId: id, attempt: view.attempt, aspect })
  return { ok: true, carousel: view }
}

/**
 * The writes that save a new carousel waiting for its draft, with its draft conversation opened on the creator's
 * `request`, for one batch. Writing them again changes nothing.
 */
export const newCarouselWrites = (c: { id: string; conversionId: string; brandId: string; userId: string }, request: string) =>
  [
    db.insert(carousel).values({ id: c.id, conversionId: c.conversionId, brandId: c.brandId, createdByUserId: c.userId, status: 'generating' }).onConflictDoNothing(),
    ...openDraftConversation(c.id, c.userId, request),
  ] as const

/** A conversion's first carousel, the one Convert saved, or undefined when it has none. */
export const firstCarousel = (conversionId: string) =>
  db.select({ id: carousel.id, status: carousel.status, attempt: carousel.attempt }).from(carousel).where(eq(carousel.conversionId, conversionId)).orderBy(carousel.createdAt).get()

export type CarouselParams = { carouselId: string; attempt: number; aspect?: Aspect }

const startCarouselWorkflow = (params: CarouselParams) => startOnce(env.CAROUSEL, instanceId(params.carouselId, params.attempt), params)

/**
 * The CONVERT Workflow's last step: starts writing the conversion's first carousel, which convertPost saved at
 * Convert. It makes one as the creator only when none is left, as after a crash before that save. Idempotent, so a
 * rerun step finds the carousel instead of making a second one.
 */
export async function startFirstCarousel(conversionId: string) {
  const first = await firstCarousel(conversionId)
  if (first?.status === 'generating') return startCarouselWorkflow({ carouselId: first.id, attempt: first.attempt })
  if (first) return
  const conversion = await db
    .select({ userId: videoConversion.createdByUserId })
    .from(videoConversion)
    .where(eq(videoConversion.id, conversionId))
    .get()
  if (conversion) await generateCarousel({ userId: conversion.userId }, { conversionId })
}

type FrameFailure = { ok: false; error: 'not_found' | 'not_draft' | 'out_of_range' | 'frame_failed' }

/** The frame at a moment of the draft's video, cut or reused, as a photo id and the moment it snapped to. */
async function frameAt(row: Draft, at: number): Promise<{ ok: true; photoId: string; timeMs: number } | FrameFailure> {
  const video = await sourceVideo(row.conversionId)
  if (!video?.durationMs) return { ok: false, error: 'frame_failed' }
  if (!(at >= 0 && at < video.durationMs)) return { ok: false, error: 'out_of_range' }
  const timeMs = Math.floor(snapToFrame(at, video.fps))
  let photoId: string | undefined
  try {
    const photos = await framePhotos({ conversionId: row.conversionId, brandId: row.brandId, sourceKey: video.key }, [timeMs])
    photoId = photos.get(timeMs)
  } catch (error) {
    console.error('Frame cut failed', { carouselId: row.id, timeMs, error: String(error) })
  }
  return photoId ? { ok: true, photoId, timeMs } : { ok: false, error: 'frame_failed' }
}

export const cutFrameInput = z.object({
  carouselId: z.string().min(1),
  /** The moment of the video, in ms. Glendy snaps it to the start of the frame on screen then. */
  timeMs: z.number(),
})

/**
 * The frame at a moment of the video as one of the carousel's photos, cut or reused, without changing the document:
 * for a photo layer, which the client then fills with a layer.add or layer.update naming the photo id and `timeMs`.
 */
export async function cutFrame(actor: Actor, input: z.infer<typeof cutFrameInput>): Promise<{ ok: true; photoId: string; timeMs: number } | FrameFailure> {
  const draft = await ownedDraft(actor, input.carouselId)
  return draft.ok ? frameAt(draft.row, input.timeMs) : draft
}

export const captureFrameInput = cutFrameInput.extend({ slideId: z.string().min(1) })

/** Saves the frame at a moment of the video as a slide's photo: cuts it, or reuses the stored one, in one revision. */
export async function captureFrame(
  actor: Actor,
  input: z.infer<typeof captureFrameInput>,
): Promise<{ ok: true; photoId: string; revision: number; doc: CarouselDoc } | FrameFailure | InvalidOp> {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const { row } = draft
  if (!row.doc.slides.some((s) => s.id === input.slideId)) return { ok: false, error: 'not_found' }
  const frame = await frameAt(row, input.timeMs)
  if (!frame.ok) return frame
  const { photoId, timeMs } = frame
  const set = await setSlidePhoto(actor, row.id, { slideId: input.slideId, photoId, timeMs, batchId: crypto.randomUUID(), via: 'web' })
  if (set.ok) return { ...set, photoId }
  return set.error === 'moved' ? { ok: false, error: 'not_found' } : set
}

/**
 * Puts a photo on a slide as one revision by the brand's owner, made by Glendy, only while the slide still shows
 * `fromPhotoId`, for the PHOTO_EDIT Workflow. True when the photo is on the slide. `batchId` makes a retry apply once.
 */
export async function setPhotoIfShowing(input: { carouselId: string; slideId: string; fromPhotoId: string; photoId: string; timeMs: number | null; batchId: string }) {
  const owner = await db.select({ userId: brand.ownerUserId }).from(carousel).innerJoin(brand, eq(brand.id, carousel.brandId)).where(eq(carousel.id, input.carouselId)).get()
  if (!owner) return false
  const { carouselId, fromPhotoId, ...photo } = input
  return (await setSlidePhoto(owner, carouselId, { ...photo, onlyIfShowing: fromPhotoId, via: 'system' })).ok
}

/** One slide.setPhoto as its own revision, for a photo the caller just made, so it needs no photo check. */
function setSlidePhoto(
  actor: Actor,
  carouselId: string,
  p: { slideId: string; photoId: string; timeMs: number | null; batchId: string; onlyIfShowing?: string; via: ActorVia },
) {
  return edit<InvalidOp | { ok: false; error: 'moved' }>(
    actor,
    carouselId,
    async (row) => {
      if (await landed(row.id, p.batchId)) return { done: true }
      if (p.onlyIfShowing && row.doc.slides.find((s) => s.id === p.slideId)?.photo?.photoId !== p.onlyIfShowing) return { ok: false, error: 'moved' }
      const ops: Op[] = [{ op: 'slide.setPhoto', slideId: p.slideId, photoId: p.photoId, timeMs: p.timeMs }]
      const applied = applyAll(row.doc, ops)
      if ('error' in applied) return { ok: false, error: 'invalid_op', index: applied.index, reason: applied.error }
      return { batchId: p.batchId, ops, inverse: applied.inverse, undoes: null, doc: applied.doc }
    },
    p.via,
  )
}

// Row reads and writes for the CAROUSEL Workflow.

/** The carousel as the Workflow needs it, or null when this attempt is stale, finished, or deleted. */
export async function carouselForRun(carouselId: string, attempt: number) {
  const row = await db.select({ conversionId: carousel.conversionId, brandId: carousel.brandId }).from(carousel).where(attemptRunning(carouselId, attempt)).get()
  if (!row) return null
  const video = await sourceVideo(row.conversionId)
  if (!video?.durationMs) throw new Error(`conversion ${row.conversionId} has no probed video`)
  return { conversionId: row.conversionId, brandId: row.brandId, sourceKey: video.key, assetId: video.assetId, durationMs: video.durationMs, fps: video.fps }
}

/** Ends this attempt as failed. Never touches a draft or a newer attempt. */
export async function failCarousel(carouselId: string, attempt: number, errorCode: CarouselError, errorDetail: string | null) {
  await db
    .update(carousel)
    .set({ status: 'failed', errorCode, errorDetail, progress: null })
    .where(attemptRunning(carouselId, attempt))
}

/** Replaces this attempt's progress. A stale or finished attempt changes nothing, so a retried step converges. */
export async function saveProgress(carouselId: string, attempt: number, progress: CarouselProgress) {
  await db.update(carousel).set({ progress }).where(attemptRunning(carouselId, attempt))
}

/**
 * Sets single entries of this attempt's progress (slides and statuses by index, and `building`) in one statement and
 * leaves the rest as it stands, so writers of different slides never undo each other. An index must already exist:
 * the outline gives every planned slide its place.
 */
export async function patchProgress(
  carouselId: string,
  attempt: number,
  patch: { slides?: Record<number, Slide | null>; slideStatus?: Record<number, SlideStatus>; building?: BuildingSlide[] },
) {
  const entries = [
    ...Object.entries(patch.slides ?? {}).map(([i, value]) => [`$.slides[${Number(i)}]`, value] as const),
    ...Object.entries(patch.slideStatus ?? {}).map(([i, value]) => [`$.slideStatus[${Number(i)}]`, value] as const),
    ...(patch.building === undefined ? [] : [['$.building', patch.building] as const]),
  ]
  if (entries.length === 0) return
  const pairs = sql.join(entries.map(([path, value]) => sql`${path}, json(${JSON.stringify(value)})`), sql`, `)
  await db.update(carousel).set({ progress: sql`json_set(${carousel.progress}, ${pairs})` }).where(attemptRunning(carouselId, attempt))
}

/**
 * Saves the generated draft as revision 1, written by the `system` actor. False when this attempt is stale or the
 * draft is already saved, so a retried Workflow step writes once.
 */
export async function writeDraft(carouselId: string, attempt: number, draft: { doc: CarouselDoc; model: string }) {
  const doc = CarouselDoc.parse(draft.doc)
  if (docBytes(doc) > MAX_DOC_BYTES) throw new Error(`carousel ${carouselId}: the draft is ${docBytes(doc)} bytes`)
  const row = await db.select({ userId: carousel.createdByUserId }).from(carousel).where(attemptRunning(carouselId, attempt)).get()
  if (!row) return false
  await db.batch([
    db.insert(carouselRevision).values({ carouselId, revision: 1, batchId: `draft-${attempt}`, actorVia: 'system', actorUserId: row.userId, ops: [], inverse: [] }),
    db
      .update(carousel)
      .set({ status: 'draft', doc, title: doc.title, revision: 1, model: draft.model, errorCode: null, errorDetail: null, progress: null })
      .where(attemptRunning(carouselId, attempt)),
  ])
  return true
}
