// Carousel documents (docs/design/carousel-editor.md, "Server operations"): reads, op batches, undo and redo. Every
// write is a guarded update of `carousel.revision` plus a carousel_revision row and the slide rows it changed
// (./slides.ts), in one D1 batch.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, lt, ne, or, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { z } from 'zod'
import { type BuildingSlide, type CarouselError, type CarouselProgress, type CarouselStatus, type SlideStatus } from '#/lib/carousel'
import { Aspect, allSlides, applyAll, CarouselDoc, docBytes, fullBleedImage, Id, layerPhotos, MAX_DOC_BYTES, MAX_SLIDES, newId, Op, Slide, slidePhoto, type InvalidOpReason, type Layer } from '#/lib/carousel-doc'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { board, brand, carousel, carouselExport, carouselRevision, carouselSlide, glendyTask, photo, photoEdit, type ACTOR_VIAS } from '#/server/db/schema'
import { instanceId, stopIfRunning } from '#/server/workflows'
import { cancelTasks } from './tasks'
import { cursor, cursorOf, decode } from './cursor'
import { sanitizeHtml } from './html'
import { carouselPrefix, deleteAll } from './keys'
import { snapToFrame } from './media'
import { framePhotos, sourceVideo } from './photos'
import { addedSlideIds, assemble, boardSlideRowsOf, coverOf, slideChanges, slideCountOf, slideRowsOf, slideWrites, takenSlideIds, type Stored } from './slides'

type Actor = { userId: string }
type ActorVia = (typeof ACTOR_VIAS)[number]

export type CarouselView = {
  id: string
  boardId: string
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
  boardId: carousel.boardId,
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

/** The actor's carousel with its document, null before its draft is saved, or undefined when it is missing or someone else's. */
export async function owned(actor: Actor, carouselId: string) {
  // One batch, so the carousel row and its slides come from the same revision.
  const [[row], slides] = await db.batch([
    db
      .select({ ...VIEW, aspect: carousel.aspect })
      .from(carousel)
      .innerJoin(brand, eq(brand.id, carousel.brandId))
      .where(and(eq(carousel.id, carouselId), eq(brand.ownerUserId, actor.userId)))
      .limit(1),
    slideRowsOf(carouselId),
  ])
  if (!row) return undefined
  const { aspect, ...view } = row
  const stored = assemble({ title: row.title, aspect }, slides)
  return { ...view, doc: stored?.doc ?? null, stored }
}

type Row = NonNullable<Awaited<ReturnType<typeof owned>>>
type Draft = Row & { doc: CarouselDoc; stored: Stored }

/** The actor's carousel while it is a draft, with its document. */
export async function ownedDraft(actor: Actor, carouselId: string) {
  const row = await owned(actor, carouselId)
  if (!row) return { ok: false, error: 'not_found' } as const
  const { stored } = row
  if (row.status !== 'draft' || !stored) return { ok: false, error: 'not_draft' } as const
  return { ok: true, row: { ...row, doc: stored.doc, stored } satisfies Draft } as const
}

export const getCarouselInput = z.object({ carouselId: z.string().min(1) })

/** One carousel with its document: null while generating or after a failed draft. */
export async function getCarousel(
  actor: Actor,
  input: z.infer<typeof getCarouselInput>,
): Promise<{ ok: true; carousel: CarouselView; doc: CarouselDoc | null } | { ok: false; error: 'not_found' }> {
  const row = await owned(actor, input.carouselId)
  if (!row) return { ok: false, error: 'not_found' }
  const { doc, stored: _stored, ...view } = row
  return { ok: true, carousel: view, doc }
}

export const listCarouselsInput = z.object({
  /** One board's carousels. Without it, the brand's. */
  boardId: z.string().min(1).optional(),
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
  before: cursor.optional(),
  limit: z.number().int().min(1).max(100).default(30),
})

/** A carousel's first slide, which lists show as its cover. JSON from coverOf (./slides.ts). */
export const CoverSlide = z.object({ aspect: Aspect, slide: Slide })
/** A carousel in a list: its first slide and how many it has, both null until its draft is written. Lists leave out the progress. */
export type CarouselListItem = Omit<CarouselView, 'progress'> & { cover: z.infer<typeof CoverSlide> | null; slideCount: number | null }

const { progress: _progress, ...LIST_VIEW } = VIEW

/** Carousels newest first, each with its cover slide instead of its document. */
export async function listCarousels(
  actor: Actor,
  input: z.input<typeof listCarouselsInput>,
): Promise<{ ok: true; carousels: CarouselListItem[]; next: string | null } | { ok: false; error: 'not_found' }> {
  const { boardId, brandId, before: after, limit } = listCarouselsInput.parse(input)
  const before = after ? decode(after) : undefined
  const scope = boardId
    ? await db
        .select({ brandId: board.brandId })
        .from(board)
        .innerJoin(brand, eq(brand.id, board.brandId))
        .where(and(eq(board.id, boardId), eq(brand.ownerUserId, actor.userId)))
        .get()
    : await ownedBrand(actor.userId, brandId).then((b) => b && { brandId: b.id })
  if (!scope) return { ok: false, error: 'not_found' }
  const rows = await db
    .select({
      ...LIST_VIEW,
      cover: coverOf(carousel.id, carousel.aspect),
      slideCount: slideCountOf(carousel.id),
    })
    .from(carousel)
    .where(
      and(
        eq(carousel.brandId, scope.brandId),
        boardId ? eq(carousel.boardId, boardId) : undefined,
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

export const getBoardCanvasInput = z.object({ boardId: z.string().min(1) })

/**
 * A carousel on the board's canvas: where the creator put it (null until moved), the slides they see, and each slide's
 * alternates by its id.
 */
export type CanvasCarousel = Pick<CarouselView, 'id' | 'title' | 'status'> & {
  aspect: Aspect
  x: number | null
  y: number | null
  slides: Slide[]
  alternates: Record<string, Slide[]>
}

/** Every carousel on a board, oldest first, with its spot on the canvas and its slides: none while generating or failed. */
export async function getBoardCanvas(
  actor: Actor,
  input: z.infer<typeof getBoardCanvasInput>,
): Promise<{ ok: true; brandId: string; carousels: CanvasCarousel[] } | { ok: false; error: 'not_found' }> {
  const mine = await db
    .select({ id: board.id, brandId: board.brandId })
    .from(board)
    .innerJoin(brand, eq(brand.id, board.brandId))
    .where(and(eq(board.id, input.boardId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!mine) return { ok: false, error: 'not_found' }
  // One batch, so each carousel's title and shape come from the same moment as its slides.
  const [rows, slideRows] = await db.batch([
    db
      .select({ id: carousel.id, title: carousel.title, status: carousel.status, aspect: carousel.aspect, x: carousel.boardX, y: carousel.boardY })
      .from(carousel)
      .where(eq(carousel.boardId, mine.id))
      .orderBy(carousel.createdAt, carousel.id),
    boardSlideRowsOf(mine.id),
  ])
  const carousels = rows.map((row) => {
    const doc = row.status === 'draft' ? assemble(row, slideRows.filter((s) => s.carouselId === row.id))?.doc : undefined
    return { ...row, slides: doc?.slides ?? [], alternates: doc?.alternates ?? {} }
  })
  return { ok: true, brandId: mine.brandId, carousels }
}

export const moveCarouselInput = z.object({ carouselId: z.string().min(1), x: z.number(), y: z.number() })

/** Puts a carousel at a spot on its board's canvas. Not an edit of its document: no revision. */
export async function moveCarousel(actor: Actor, input: z.infer<typeof moveCarouselInput>): Promise<{ ok: true } | { ok: false; error: 'not_found' }> {
  const moved = await db
    .update(carousel)
    .set({ boardX: input.x, boardY: input.y })
    .where(and(eq(carousel.id, input.carouselId), inArray(carousel.brandId, db.select({ id: brand.id }).from(brand).where(eq(brand.ownerUserId, actor.userId)))))
    .returning({ id: carousel.id })
  return moved.length ? { ok: true } : { ok: false, error: 'not_found' }
}

type Edited = { ok: true; revision: number; doc: CarouselDoc }
/** A revision to write. `taskId`: the Glendy task that wrote it, for an `agent` revision. */
type Write = { batchId: string; ops: Op[]; inverse: Op[]; undoes: number | null; doc: CarouselDoc; taskId?: string }

/**
 * Writes revision `row.revision + 1`, with the slide rows the new document changes. False when another write got there
 * first; the caller reloads and tries again.
 */
async function commit(row: Draft, userId: string, via: ActorVia, write: Write) {
  const revision = row.revision + 1
  const { batchId, ops, inverse, undoes, doc, taskId } = write
  const changes = slideChanges(row.stored, doc)
  try {
    await db.batch([
      // Fails on the primary key when another write took this revision, or on the batch id when this batch landed, and
      // the batch with it.
      db.insert(carouselRevision).values({ carouselId: row.id, revision, batchId, actorVia: via, actorUserId: userId, ops, inverse, undoes, taskId }),
      db
        .update(carousel)
        .set({ title: doc.title, aspect: doc.aspect, revision })
        .where(and(eq(carousel.id, row.id), eq(carousel.revision, row.revision))),
      ...slideWrites(row.id, changes),
    ])
    return true
  } catch (error) {
    const now = await db.select({ revision: carousel.revision }).from(carousel).where(eq(carousel.id, row.id)).get()
    if (now && now.revision !== row.revision) return false
    // Another carousel took a new slide's id after `plan` checked it. Planning again reports it.
    if ((await takenSlideIds(changes.slides.add.map((a) => a.slideId))).size > 0) return false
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

/** The first op that shows a photo from outside the board: in an image layer, an html layer's markup, or a patch. */
async function photoProblem(boardId: string, ops: readonly Op[]): Promise<InvalidOp | null> {
  const refs = ops.flatMap((op, index) => {
    const ids =
      op.op === 'slide.add' || op.op === 'slide.addAlternate' ? layerPhotos(op.slide.layers) : op.op === 'layer.add' ? layerPhotos([op.layer]) : op.op === 'layer.update' && op.patch.photoId ? [op.patch.photoId] : []
    return ids.map((photoId) => ({ index, photoId }))
  })
  if (refs.length === 0) return null
  // Every photo of the board, in one bind: a batch can name more photos than D1 binds in one query (100).
  const rows = await db.select({ id: photo.id }).from(photo).where(eq(photo.boardId, boardId))
  const known = new Set(rows.map((r) => r.id))
  const missing = refs.find((r) => !known.has(r.photoId))
  return missing ? { ok: false, error: 'invalid_op', index: missing.index, reason: 'photo_not_found' } : null
}

export const applyCarouselOpsInput = z.object({
  carouselId: z.string().min(1),
  /** The client's id for this batch. A retry with the same id applies once. */
  batchId: z.uuid(),
  /** The revision the client edited. Informational: ops name ids, so the server applies them to the latest document. */
  baseRevision: z.number().int().min(0).optional(),
  ops: z.array(Op).min(1).max(200),
})

type Applied = Edited | { ok: false; error: 'not_found' | 'not_draft' } | InvalidOp

/** Applies a batch of ops as one revision, on top of whatever the latest document is. */
export async function applyCarouselOps(actor: Actor, input: z.input<typeof applyCarouselOpsInput>): Promise<Applied> {
  const { carouselId, batchId, ops } = applyCarouselOpsInput.parse(input)
  return applyOps(actor, carouselId, { batchId, ops }, 'web')
}

/**
 * Applies a Glendy task's ops as one revision by the carousel's brand owner, made by the agent, so it sits in the
 * creator's undo stack like their own edits. It goes on top of the latest document, retrying when the creator's edit
 * lands first, and `batchId` makes a retry apply once.
 */
export async function applyAgentOps(input: { carouselId: string; taskId: string; batchId: string; ops: Op[] }): Promise<Applied> {
  const owner = await db.select({ userId: brand.ownerUserId }).from(carousel).innerJoin(brand, eq(brand.id, carousel.brandId)).where(eq(carousel.id, input.carouselId)).get()
  if (!owner) return { ok: false, error: 'not_found' }
  return applyOps(owner, input.carouselId, input, 'agent')
}

function applyOps(actor: Actor, carouselId: string, input: { batchId: string; ops: Op[]; taskId?: string }, via: ActorVia): Promise<Applied> {
  const { batchId, taskId } = input
  const ops = input.ops.map(sanitizeOp)
  return edit<InvalidOp>(actor, carouselId, async (row) => {
    // Already applied: the latest document includes it.
    if (await landed(row.id, batchId)) return { done: true }
    // Report the first bad op: a photo problem only counts if every op before it applies.
    const problem = await photoProblem(row.boardId, ops)
    const applied = applyAll(row.doc, problem ? ops.slice(0, problem.index) : ops)
    if ('error' in applied) return { ok: false, error: 'invalid_op', index: applied.index, reason: applied.error }
    if (problem) return problem
    // Slide ids are global, so a new slide may not take another carousel's.
    const taken = await takenSlideIds(addedSlideIds(row.stored, applied.doc))
    const index = ops.findIndex((op) => (op.op === 'slide.add' || op.op === 'slide.addAlternate') && taken.has(op.slide.id))
    if (index >= 0) return { ok: false, error: 'invalid_op', index, reason: 'id_taken' }
    return { batchId, ops, inverse: applied.inverse, undoes: null, doc: applied.doc, taskId }
  }, via)
}

const sanitizeLayer = (layer: Layer): Layer => (layer.type === 'html' ? { ...layer, html: sanitizeHtml(layer.html) } : layer)

/** The op with any html layer it adds cut down to what an html layer may hold (./html.ts). */
const sanitizeOp = (op: Op): Op =>
  op.op === 'layer.add'
    ? { ...op, layer: sanitizeLayer(op.layer) }
    : op.op === 'slide.add' || op.op === 'slide.addAlternate'
      ? { ...op, slide: { ...op.slide, layers: op.slide.layers.map(sanitizeLayer) } }
      : op

type History = { revision: number; actorUserId: string; via: ActorVia; undoes: number | null; opCount: number }[]

/**
 * The actor's undo and redo stacks, replayed from the log. An edit pushes onto undo and clears redo. A revision that
 * undoes something on the redo stack is a redo and goes back onto undo; any other is an undo and goes onto redo. A
 * revision with no ops is never a target: the draft, a duplicate's start, and the marker a conflicting undo leaves.
 * A Glendy task's edits (`agent`) are written as the creator's, so they are on the creator's stacks. Glendy's own
 * writes (`system`, such as a finished Remove captions) are on no one's stacks; they undo by revision.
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
  // A slide it brings back conflicts too when another carousel has since taken its id.
  if ('error' in applied || (await takenSlideIds(addedSlideIds(row.stored, applied.doc))).size > 0) {
    return { batchId, ops: [], inverse: [], undoes: target, doc: row.doc, conflict: true }
  }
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

/** A new draft with the same document, its slides under new ids. It shares the board's photos, so nothing is cut again. */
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
      boardId: row.boardId,
      brandId: row.brandId,
      createdByUserId: actor.userId,
      status: 'draft',
      title: row.doc.title,
      aspect: row.doc.aspect,
      revision: 1,
      model: row.model,
    }),
    db.insert(carouselRevision).values({ carouselId: id, revision: 1, batchId: `duplicate-${row.id}`, actorVia: 'web', actorUserId: actor.userId, ops: [], inverse: [] }),
    ...slideWrites(id, slideChanges(null, withNewSlideIds(row.doc))),
  ])
  const copy = await db.select(VIEW).from(carousel).where(eq(carousel.id, id)).get()
  if (!copy) throw new Error(`carousel ${id} vanished after insert`)
  return { ok: true, carousel: copy }
}

/** A copy of a slide under a new id, its layers under new ids too: a copy is never linked to the slide it came from. */
const copyOf = (slide: Slide): Slide => ({ id: newId('sl'), layers: slide.layers.map((l) => ({ ...l, id: newId('ly') })) })

export const STITCHED_TITLE = 'Stitched carousel'

export const stitchCarouselInput = z.object({
  /** The new carousel's id, made by the client, so a retry makes it once. */
  carouselId: z.uuid(),
  boardId: z.string().min(1),
  /** The slides to copy, in this order: any slide of the board's drafted carousels, an alternate included. */
  slideIds: z.array(Id).min(1).max(100),
})

/**
 * A new draft on the board made of copies of picked slides, in the order picked, titled "Stitched carousel". The canvas
 * places it like any new carousel. Its first revision has no ops, so there is nothing to undo, as with a duplicate.
 */
export async function stitchCarousel(
  actor: Actor,
  input: z.infer<typeof stitchCarouselInput>,
): Promise<{ ok: true; carouselId: string } | { ok: false; error: 'not_found' | 'aspect_mismatch' | 'too_many_slides' | 'too_large' | 'id_taken' }> {
  const { carouselId, boardId, slideIds } = input
  const made = async () => {
    const row = await db
      .select({ boardId: carousel.boardId, owner: brand.ownerUserId, batchId: carouselRevision.batchId })
      .from(carousel)
      .innerJoin(brand, eq(brand.id, carousel.brandId))
      .leftJoin(carouselRevision, and(eq(carouselRevision.carouselId, carousel.id), eq(carouselRevision.revision, 1)))
      .where(eq(carousel.id, carouselId))
      .get()
    if (!row) return null
    // Only a carousel this stitch made counts as made: another carousel with the id is taken.
    const mine = row.boardId === boardId && row.owner === actor.userId && row.batchId === 'stitch'
    return mine ? ({ ok: true, carouselId } as const) : ({ ok: false, error: 'id_taken' } as const)
  }
  const canvas = await getBoardCanvas(actor, { boardId })
  if (!canvas.ok) return canvas
  const retried = await made()
  if (retried) return retried
  if (slideIds.length > MAX_SLIDES) return { ok: false, error: 'too_many_slides' }
  const onBoard = new Map(canvas.carousels.flatMap((c) => c.slides.flatMap((s) => [s, ...(c.alternates[s.id] ?? [])]).map((s) => [s.id, { slide: s, aspect: c.aspect }])))
  const picks = slideIds.map((id) => onBoard.get(id))
  if (picks.some((p) => !p)) return { ok: false, error: 'not_found' }
  const found = picks.filter((p) => p !== undefined)
  const aspect = found[0].aspect
  if (found.some((p) => p.aspect !== aspect)) return { ok: false, error: 'aspect_mismatch' }
  const doc: CarouselDoc = { v: 1, title: STITCHED_TITLE, aspect, slides: found.map((p) => copyOf(p.slide)) }
  // Every later edit checks the size, so a carousel too big to edit is never made.
  if (docBytes(doc) > MAX_DOC_BYTES) return { ok: false, error: 'too_large' }
  try {
    await db.batch([
      db.insert(carousel).values({ id: carouselId, boardId, brandId: canvas.brandId, createdByUserId: actor.userId, status: 'draft', title: doc.title, aspect, revision: 1 }),
      db.insert(carouselRevision).values({ carouselId, revision: 1, batchId: 'stitch', actorVia: 'web', actorUserId: actor.userId, ops: [], inverse: [] }),
      ...slideWrites(carouselId, slideChanges(null, doc)),
    ])
  } catch (error) {
    // A double submit: the other request made it.
    const raced = await made()
    if (raced) return raced
    throw error
  }
  return { ok: true, carouselId }
}

export const copySlideToSlotInput = z.object({
  /** The slide to copy: any slide on the board, an alternate included. */
  fromSlideId: Id,
  /** Any slide of the slot to copy it into, on the same board. */
  toSlideId: Id,
  /** The client's id for this copy. A retry with the same id copies once. */
  batchId: z.uuid(),
})

/** The carousel a slide is in, or undefined. */
const carouselOfSlide = async (slideId: string) =>
  (await db.select({ carouselId: carouselSlide.carouselId }).from(carouselSlide).where(eq(carouselSlide.id, slideId)).get())?.carouselId

/**
 * Copies a slide, under new ids, into another slot as an unselected alternate: one `slide.addAlternate` revision on the
 * target carousel, which the editor's Undo takes back. Both carousels are drafts on one board of the actor's.
 */
export async function copySlideToSlot(
  actor: Actor,
  input: z.infer<typeof copySlideToSlotInput>,
): Promise<Applied | { ok: false; error: 'aspect_mismatch' | 'same_slot' }> {
  const { fromSlideId, toSlideId, batchId } = input
  const toId = await carouselOfSlide(toSlideId)
  if (!toId) return { ok: false, error: 'not_found' }
  const to = await ownedDraft(actor, toId)
  if (!to.ok) return to
  // A retry of a copy that landed, checked first: the source may have changed or gone since.
  if (await landed(toId, batchId)) return { ok: true, revision: to.row.revision, doc: to.row.doc }
  const fromId = await carouselOfSlide(fromSlideId)
  if (!fromId) return { ok: false, error: 'not_found' }
  const from = await ownedDraft(actor, fromId)
  if (!from.ok) return from
  if (from.row.boardId !== to.row.boardId) return { ok: false, error: 'not_found' }
  const slotOf = (doc: CarouselDoc, id: string) => doc.slides.find((s) => s.id === id || doc.alternates?.[s.id]?.some((a) => a.id === id))?.id
  const slide = allSlides(from.row.doc).find((s) => s.id === fromSlideId)
  const slot = slotOf(to.row.doc, toSlideId)
  if (!slide || !slot) return { ok: false, error: 'not_found' }
  if (fromId === toId && slotOf(from.row.doc, fromSlideId) === slot) return { ok: false, error: 'same_slot' }
  if (from.row.doc.aspect !== to.row.doc.aspect) return { ok: false, error: 'aspect_mismatch' }
  return applyOps(actor, toId, { batchId, ops: [{ op: 'slide.addAlternate', slideId: slot, slide: copyOf(slide) }] }, 'web')
}

export const deleteCarouselInput = z.object({ carouselId: z.string().min(1) })

/** Deletes a carousel, its revisions, edits and exports, and its export files. Idempotent, like deleteBoard. */
export async function deleteCarousel(actor: Actor, input: z.infer<typeof deleteCarouselInput>): Promise<{ ok: true }> {
  const row = await owned(actor, input.carouselId)
  if (!row) return { ok: true }
  await stopRuns([row.id])
  // Files first: a failure leaves the row, so a retry finds what is left.
  await deleteAll(carouselPrefix({ brandId: row.brandId, boardId: row.boardId, carouselId: row.id }))
  // A Try again that started its task meanwhile ends with the row.
  await db.batch([cancelTasks([row.id]), db.delete(carousel).where(eq(carousel.id, row.id))])
  return { ok: true }
}

// D1 binds at most 100 values to a statement.
const RUN_CHUNK = 90

/**
 * Stops the draft, Glendy edit, Remove captions and export runs of carousels about to be deleted, and ends their tasks as
 * cancelled, so their turns can end. A run that slips past this fails on the deleted rows' foreign keys, and a photo
 * it stored goes with the failed insert (framePhotos, saveEditedPhoto).
 */
export async function stopRuns(carouselIds: string[]) {
  for (let i = 0; i < carouselIds.length; i += RUN_CHUNK) {
    const ids = carouselIds.slice(i, i + RUN_CHUNK)
    const [drafts, glendyEdits, edits, exports] = await Promise.all([
      db.select({ id: carousel.id, attempt: carousel.attempt }).from(carousel).where(and(inArray(carousel.id, ids), eq(carousel.status, 'generating'))),
      db
        .select({ id: glendyTask.id, attempt: glendyTask.attempt })
        .from(glendyTask)
        .where(and(inArray(glendyTask.carouselId, ids), ne(glendyTask.kind, 'create'), eq(glendyTask.status, 'running'))),
      db.select({ id: photoEdit.id }).from(photoEdit).where(and(inArray(photoEdit.carouselId, ids), eq(photoEdit.status, 'working'))),
      db.select({ id: carouselExport.id }).from(carouselExport).where(and(inArray(carouselExport.carouselId, ids), eq(carouselExport.status, 'rendering'))),
    ])
    await Promise.all([
      ...drafts.map((c) => stopIfRunning(env.CAROUSEL, instanceId(c.id, c.attempt))),
      // Glendy's edits run on the same Workflow under the task's id.
      ...glendyEdits.map((t) => stopIfRunning(env.CAROUSEL, instanceId(t.id, t.attempt))),
      ...edits.map((e) => stopIfRunning(env.PHOTO_EDIT, instanceId(e.id, 1))),
      // An export's instance id is the export's id (startExport).
      ...exports.map((e) => stopIfRunning(env.EXPORT, e.id)),
    ])
    // The drafts fail with their tasks, so a delete that stops short leaves no draft waiting on a run that was stopped.
    await db.batch([
      db
        .update(carousel)
        .set({ status: 'failed', errorCode: 'unknown', errorDetail: 'its draft was stopped', progress: null })
        .where(and(inArray(carousel.id, ids), eq(carousel.status, 'generating'))),
      cancelTasks(ids),
    ])
  }
}

/** Matches the carousel while its draft attempt `attempt` runs, and nothing once that attempt is stale or finished. */
export const attemptRunning = (carouselId: string, attempt: number) => and(eq(carousel.id, carouselId), eq(carousel.status, 'generating'), eq(carousel.attempt, attempt))

export const captureFrameInput = z.object({
  carouselId: z.string().min(1),
  slideId: z.string().min(1),
  /** The moment of the video, in ms. Glendy snaps it to the start of the frame on screen then. */
  timeMs: z.number(),
})

/**
 * Saves the frame at a moment of the video as the slide's photo (its backmost image layer, or a new full-bleed one):
 * cuts it, or reuses the stored one, in one revision. Returns the moment the frame starts at.
 */
export async function captureFrame(
  actor: Actor,
  input: z.infer<typeof captureFrameInput>,
): Promise<
  | { ok: true; photoId: string; timeMs: number; revision: number; doc: CarouselDoc }
  | { ok: false; error: 'not_found' | 'not_draft' | 'out_of_range' | 'frame_failed' }
  | InvalidOp
> {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const { row } = draft
  if (!row.doc.slides.some((s) => s.id === input.slideId)) return { ok: false, error: 'not_found' }
  const video = await sourceVideo(row.boardId)
  if (!video?.durationMs) return { ok: false, error: 'frame_failed' }
  if (!(input.timeMs >= 0 && input.timeMs < video.durationMs)) return { ok: false, error: 'out_of_range' }
  const timeMs = Math.floor(snapToFrame(input.timeMs, video.fps))
  let photoId: string | undefined
  try {
    const photos = await framePhotos({ boardId: row.boardId, brandId: row.brandId, sourceId: video.sourceId, assetId: video.assetId, sourceKey: video.key }, [timeMs])
    photoId = photos.get(timeMs)
  } catch (error) {
    console.error('Frame cut failed', { carouselId: row.id, timeMs, error: String(error) })
  }
  if (!photoId) return { ok: false, error: 'frame_failed' }
  const set = await setSlidePhoto(actor, row.id, { slideId: input.slideId, photoId, batchId: crypto.randomUUID(), via: 'web' })
  if (set.ok) return { ...set, photoId, timeMs }
  return set.error === 'moved' ? { ok: false, error: 'not_found' } : set
}

/**
 * Puts a photo on a slide as one revision by the brand's owner, made by Glendy, only while the slide still shows
 * `fromPhotoId`, for the PHOTO_EDIT Workflow. True when the photo is on the slide. `batchId` makes a retry apply once.
 */
export async function setPhotoIfShowing(input: { carouselId: string; slideId: string; fromPhotoId: string; photoId: string; batchId: string }) {
  const owner = await db.select({ userId: brand.ownerUserId }).from(carousel).innerJoin(brand, eq(brand.id, carousel.brandId)).where(eq(carousel.id, input.carouselId)).get()
  if (!owner) return false
  const { carouselId, fromPhotoId, ...photo } = input
  return (await setSlidePhoto(owner, carouselId, { ...photo, onlyIfShowing: fromPhotoId, via: 'system' })).ok
}

/**
 * Shows a photo the caller just made as the slide's photo, as its own revision, so it needs no photo check: one
 * layer.update of its backmost image layer, or a layer.add of a full-bleed one at the back when it has none.
 */
function setSlidePhoto(
  actor: Actor,
  carouselId: string,
  p: { slideId: string; photoId: string; batchId: string; onlyIfShowing?: string; via: ActorVia },
) {
  return edit<InvalidOp | { ok: false; error: 'moved' }>(
    actor,
    carouselId,
    async (row) => {
      if (await landed(row.id, p.batchId)) return { done: true }
      const slide = row.doc.slides.find((s) => s.id === p.slideId)
      const photo = slide ? slidePhoto(slide) : null
      if (p.onlyIfShowing && photo?.photoId !== p.onlyIfShowing) return { ok: false, error: 'moved' }
      const ops: Op[] = [
        photo
          ? { op: 'layer.update', slideId: p.slideId, layerId: photo.id, patch: { photoId: p.photoId } }
          : { op: 'layer.add', slideId: p.slideId, layer: fullBleedImage(p.photoId, row.doc.aspect), index: 0 },
      ]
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
  const row = await db
    .select({ boardId: carousel.boardId, brandId: carousel.brandId, aspect: carousel.aspect })
    .from(carousel)
    .where(attemptRunning(carouselId, attempt))
    .get()
  return row ?? null
}

/** Ends this attempt as failed. Never touches a draft or a newer attempt. */
export const failCarousel = (carouselId: string, attempt: number, errorCode: CarouselError, errorDetail: string | null) =>
  db.update(carousel).set({ status: 'failed', errorCode, errorDetail, progress: null }).where(attemptRunning(carouselId, attempt))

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

/** The document with the slides `renew` picks, alternates included, under new ids, since slide ids are global. */
function withNewSlideIds(doc: CarouselDoc, renew: (id: string) => boolean = () => true): CarouselDoc {
  const renamed = (s: Slide) => (renew(s.id) ? { ...s, id: newId('sl') } : s)
  const slides = doc.slides.map(renamed)
  if (!doc.alternates) return { ...doc, slides }
  const alternates = Object.fromEntries(doc.slides.flatMap((s, i) => (doc.alternates?.[s.id] ? [[slides[i].id, doc.alternates[s.id].map(renamed)]] : [])))
  return { ...doc, slides, alternates }
}

/**
 * Saves the generated draft as revision 1, written by the `system` actor. False when this attempt is stale or the
 * draft is already saved, so a retried Workflow step writes once.
 */
export async function writeDraft(carouselId: string, attempt: number, draft: { doc: CarouselDoc; model: string }, also: BatchItem<'sqlite'>[] = []) {
  const parsed = CarouselDoc.parse(draft.doc)
  // The run names slides after its tool calls, which are only unique within it: renew a taken or repeated id.
  const taken = await takenSlideIds(allSlides(parsed).map((s) => s.id))
  const seen = new Set<string>()
  const doc = withNewSlideIds(parsed, (id) => {
    const repeated = seen.has(id)
    seen.add(id)
    return repeated || taken.has(id)
  })
  if (docBytes(doc) > MAX_DOC_BYTES) throw new Error(`carousel ${carouselId}: the draft is ${docBytes(doc)} bytes`)
  const row = await db.select({ userId: carousel.createdByUserId }).from(carousel).where(attemptRunning(carouselId, attempt)).get()
  if (!row) return false
  // Revision 1 is null, and fails the insert and the batch with it, unless this attempt is still running when the batch
  // runs. It fails on its primary key when the draft is already saved.
  const stillRunning = sql<number>`(${db.select({ one: sql`1` }).from(carousel).where(attemptRunning(carouselId, attempt))})`
  try {
    await db.batch([
      db.insert(carouselRevision).values({ carouselId, revision: stillRunning, batchId: `draft-${attempt}`, actorVia: 'system', actorUserId: row.userId, ops: [], inverse: [] }),
      db
        .update(carousel)
        .set({ status: 'draft', title: doc.title, aspect: doc.aspect, revision: 1, model: draft.model, errorCode: null, errorDetail: null, progress: null })
        .where(attemptRunning(carouselId, attempt)),
      ...slideWrites(carouselId, slideChanges(null, doc)),
      ...also,
    ])
  } catch (error) {
    if (!(await db.select({ id: carousel.id }).from(carousel).where(attemptRunning(carouselId, attempt)).get())) return false
    throw error
  }
  return true
}
