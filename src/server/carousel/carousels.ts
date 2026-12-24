// Carousel documents (docs/design/carousel-editor.md, "Server operations"): reads, op batches, undo and redo. Every
// write is a guarded update of `carousel.revision` plus a carousel_revision row, in one D1 batch.
import { env } from 'cloudflare:workers'
import { and, desc, eq, gt, gte, inArray, lt, lte, or, sql, type SQLWrapper } from 'drizzle-orm'
import { z } from 'zod'
import { GLENDY_ACTOR, type LiveActor, type McpClientInfo } from '#/lib/agent-actor'
import { Day } from '#/lib/calendar'
import { carouselRequest, MAX_REQUEST_CHARS, type BuildingSlide, type CarouselError, type CarouselProgress, type CarouselStatus, type SlideStatus } from '#/lib/carousel'
import { Aspect, applyAll, ASPECT_RATIO, CarouselDoc, DEFAULT_CROP, docBytes, MAX_DOC_BYTES, newId, Op, opsConflict, photoRefs, Slide, slidePhotos, type InvalidOpReason, type Layer, type PhotoLayer } from '#/lib/carousel-doc'
import { hostedAiEnabled } from '#/server/billing/flags'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, brandAsset, carousel, carouselConversation, carouselExport, carouselRevision, photoEdit, post, publishPost, videoConversion, type ACTOR_VIAS } from '#/server/db/schema'
import { uuidFrom } from '#/lib/takes'
import { instanceId, startOnce, stopIfRunning } from '#/server/workflows'
import { attemptRunning, draftConversationId, openDraftConversation } from './conversations'
import { cursor, cursorOf, decode } from './cursor'
import { sanitizeHtml } from './html'
import { carouselPrefix, deleteAll } from './keys'
import { closeCarouselLive, notifyCarousel } from './live-room'
import { snapToFrame } from './media'
import { usePhotoForCarousel as copyUploadPhoto } from './library-photos'
import { conversionPhotos, framePhotos, sourceVideo } from './photos'

export type ActorVia = (typeof ACTOR_VIAS)[number]
export type Actor = { userId: string; via?: ActorVia; runId?: string; client?: McpClientInfo; liveActor?: LiveActor }

/** Resolves the live pointer identity for a revision committed by `actor` via `via`. */
export function liveActorOf(actor: Actor, via: ActorVia): LiveActor {
  if (actor.liveActor) return actor.liveActor
  if (via === 'mcp') {
    return {
      kind: 'mcp',
      clientName: actor.client?.name ?? 'MCP',
      ...(actor.client?.version && { clientVersion: actor.client.version }),
      ...(actor.client?.model && { model: actor.client.model }),
    }
  }
  if (via === 'system') return GLENDY_ACTOR
  return { kind: 'web' }
}

/** Unique slide/frame ids touched by a batch of ops, so clients can attribute concurrent revisions to their own actors. */
export function touchedFrameIds(ops: readonly Op[]): string[] {
  const ids = new Set<string>()
  for (const op of ops) {
    switch (op.op) {
      case 'slide.add':
      case 'pool.add':
        ids.add(op.slide.id)
        break
      case 'slide.replace':
      case 'slide.setBackground':
      case 'slide.link':
      case 'slide.unlink':
      case 'slide.move':
      case 'frame.place':
      case 'layer.add':
      case 'layer.update':
      case 'layer.remove':
      case 'layer.move':
        ids.add(op.slideId)
        break
      default:
        break
    }
  }
  return [...ids]
}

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
  /** The calendar day it is planned for, until it is posted or scheduled. */
  plannedDay: Day | null
  createdAt: Date
  updatedAt: Date
}

/** The carousel has a post, scheduled ones included. `${carousel}.id`, as a bare column would mean the subquery's own. */
const hasPost = sql`exists (select 1 from ${carouselExport} x join ${publishPost} p on p.carousel_export_id = x.id where x.carousel_id = ${carousel}.id)`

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
  plannedDay: sql<Day | null>`case when ${carousel}.planned_day is not null and not ${hasPost} then ${carousel}.planned_day end`,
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
  /** Only carousels whose title holds these words, case ignored. */
  query: z.string().trim().max(120).optional(),
  /** Also return each carousel's first `previews` slides, for a list that shows a few. */
  previews: z.number().int().min(0).max(4).default(0),
  /** Only carousels planned for a day from `from` to `to`, both included, and not posted or scheduled yet. */
  planned: z.object({ from: Day, to: Day }).optional(),
  before: cursor.optional(),
  limit: z.number().int().min(1).max(100).default(30),
})

/** A carousel's first slide, which lists show as its cover. */
export const CoverSlide = z.object({ aspect: Aspect, slide: Slide })
/** The cover of the carousel document `doc` as JSON text, for CoverSlide to parse. */
export const coverJson = (doc: SQLWrapper) =>
  sql<string | null>`case when json_array_length(${doc}, '$.slides') > 0 then json_object('aspect', json_extract(${doc}, '$.aspect'), 'slide', json(json_extract(${doc}, '$.slides[0]'))) else null end`
/** A carousel in a list: its first slide and how many it has, both null until its draft is written. Lists leave out the progress. */
export type CarouselListItem = Omit<CarouselView, 'progress'> & { cover: z.infer<typeof CoverSlide> | null; slideCount: number | null; previews?: Slide[] }

const { progress: _progress, ...LIST_VIEW } = VIEW

/** Carousels newest first, each with its cover slide instead of its document. */
export async function listCarousels(
  actor: Actor,
  input: z.input<typeof listCarouselsInput>,
): Promise<{ ok: true; carousels: CarouselListItem[]; next: string | null } | { ok: false; error: 'not_found' }> {
  const { conversionId, brandId, query, previews, planned, before: after, limit } = listCarouselsInput.parse(input)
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
      previews: previews
        ? sql<string | null>`(select json_group_array(json(value)) from json_each(${carousel.doc}, '$.slides') where key < ${previews})`
        : sql<null>`null`,
    })
    .from(carousel)
    .where(
      and(
        eq(carousel.brandId, scope.brandId),
        conversionId ? eq(carousel.conversionId, conversionId) : undefined,
        query ? sql`instr(lower(${carousel.title}), lower(${query})) > 0` : undefined,
        planned ? and(gte(carousel.plannedDay, planned.from), lte(carousel.plannedDay, planned.to), sql`not ${hasPost}`) : undefined,
        before ? or(lt(carousel.createdAt, before.at), and(eq(carousel.createdAt, before.at), lt(carousel.id, before.id))) : undefined,
      ),
    )
    .orderBy(desc(carousel.createdAt), desc(carousel.id))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  const carousels = page.map(({ cover, previews: shown, ...row }) => ({
    ...row,
    cover: cover ? CoverSlide.parse(JSON.parse(cover)) : null,
    ...(previews ? { previews: shown ? z.array(Slide).parse(JSON.parse(shown)) : [] } : {}),
  }))
  return { ok: true, carousels, next: rows.length > limit && last ? cursorOf(last.createdAt, last.id) : null }
}

type Edited = { ok: true; revision: number; doc: CarouselDoc }
type Write = { batchId: string; ops: Op[]; inverse: Op[]; undoes: number | null; doc: CarouselDoc }

/** Writes revision `row.revision + 1`. False when another write got there first; the caller reloads and tries again. */
async function commit(row: Row, actor: Actor, via: ActorVia, write: Write) {
  const revision = row.revision + 1
  const { batchId, ops, inverse, undoes, doc } = write
  try {
    await db.batch([
      // Fails on the primary key when another write took this revision, or on the batch id when this batch landed.
      db.insert(carouselRevision).values({ carouselId: row.id, revision, batchId, actorVia: via, actorUserId: actor.userId, runId: via === 'system' ? null : (actor.runId ?? null), ops, inverse, undoes }),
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
  via: ActorVia = actor.via ?? 'web',
): Promise<Edited | Failure | { ok: false; error: 'not_found' | 'not_draft' }> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const draft = await ownedDraft(actor, carouselId)
    if (!draft.ok) return draft
    const { row } = draft
    const write = await plan(row)
    if ('done' in write) return { ok: true, revision: row.revision, doc: row.doc }
    if ('ok' in write) return write
    if (await commit(row, actor, via, write)) {
      const revision = row.revision + 1
      const frameIds = touchedFrameIds(write.ops)
      await notifyCarousel(carouselId, {
        type: 'doc',
        revision,
        batchId: write.batchId,
        actor: liveActorOf(actor, via),
        ...(frameIds.length > 0 && { frameIds }),
      })
      return { ok: true, revision, doc: write.doc }
    }
  }
  throw new Error(`carousel ${carouselId}: lost the write race ${ATTEMPTS} times`)
}

type InvalidOp = { ok: false; error: 'invalid_op'; index: number; reason: InvalidOpReason }
export type StaleRevision = { ok: false; error: 'stale_revision'; revision: number; doc: CarouselDoc }
const MAX_MERGE_GAP = 50

const landed = (carouselId: string, batchId: string) =>
  db
    .select({ revision: carouselRevision.revision })
    .from(carouselRevision)
    .where(and(eq(carouselRevision.carouselId, carouselId), eq(carouselRevision.batchId, batchId)))
    .get()

/** The frames a batch already added (a retry of the same batchId), with the revision it landed in. */
export async function landedFrames(carouselId: string, batchId: string) {
  const row = await db
    .select({ revision: carouselRevision.revision, ops: carouselRevision.ops })
    .from(carouselRevision)
    .where(and(eq(carouselRevision.carouselId, carouselId), eq(carouselRevision.batchId, batchId)))
    .get()
  if (!row) return null
  const frameIds = row.ops.flatMap((o) => (o.op === 'pool.add' || o.op === 'slide.add' ? [o.slide.id] : []))
  return { revision: row.revision, ...(frameIds.length ? { frameIds } : {}) }
}

/** The photos an op's layers show. */
const photosOf = (op: Op): string[] => {
  switch (op.op) {
    case 'slide.add':
    case 'pool.add':
    case 'slide.replace':
      return slidePhotos(op.slide)
    case 'layer.add':
      return op.layer.type === 'html' ? photoRefs(op.layer.html) : op.layer.type === 'photo' ? [op.layer.photoId] : []
    case 'layer.update':
      return [...(op.patch.photoId === undefined ? [] : [op.patch.photoId]), ...(op.patch.html === undefined ? [] : photoRefs(op.patch.html))]
    default:
      return []
  }
}

/** The first op that names a photo outside the conversion. */
async function photoProblem(conversionId: string, ops: readonly Op[]): Promise<InvalidOp | null> {
  const refs = ops.flatMap((op, index) => photosOf(op).map((photoId) => ({ index, photoId })))
  if (refs.length === 0) return null
  const rows = await conversionPhotos(conversionId, refs.map((r) => r.photoId))
  const found = new Set(rows.map((r) => r.id))
  const missing = refs.find((r) => !found.has(r.photoId))
  return missing ? { ok: false, error: 'invalid_op', index: missing.index, reason: 'photo_not_found' } : null
}

export const applyCarouselOpsInput = z.object({
  carouselId: z.string().min(1),
  /** The client's id for this batch. A retry with the same id applies once. */
  batchId: z.uuid(),
  /** The revision the client edited. When older than the server's, conflicting ops return `stale_revision`. */
  baseRevision: z.number().int().min(0).optional(),
  /** Revisions above `baseRevision` that this client wrote itself, excluded from conflict checks. */
  ownRevisions: z.array(z.number().int().min(1)).max(50).optional(),
  /** Require `baseRevision` to match the server's current revision exactly, with no disjoint-op merge. */
  strict: z.boolean().optional(),
  ops: z.array(Op).min(1).max(200),
})

/** Applies a batch of ops as one revision. Rejects with `stale_revision` when another writer changed overlapping targets since `baseRevision`. */
export async function applyCarouselOps(
  actor: Actor,
  input: z.input<typeof applyCarouselOpsInput>,
): Promise<Edited | { ok: false; error: 'not_found' | 'not_draft' } | InvalidOp | StaleRevision> {
  const parsed = applyCarouselOpsInput.parse(input)
  const { carouselId, batchId, baseRevision, strict } = parsed
  const own = parsed.ownRevisions?.length ? new Set(parsed.ownRevisions) : null
  const ops = parsed.ops.map(sanitizeOp)
  return edit<InvalidOp | StaleRevision>(actor, carouselId, async (row) => {
    // Already applied: the latest document includes it.
    if (await landed(row.id, batchId)) return { done: true }
    if (baseRevision !== undefined && baseRevision !== row.revision) {
      if (baseRevision > row.revision || strict || row.revision - baseRevision > MAX_MERGE_GAP) {
        return { ok: false, error: 'stale_revision', revision: row.revision, doc: row.doc }
      }
      const since = await db
        .select({ revision: carouselRevision.revision, ops: carouselRevision.ops })
        .from(carouselRevision)
        .where(and(eq(carouselRevision.carouselId, row.id), gt(carouselRevision.revision, baseRevision)))
        .orderBy(carouselRevision.revision)
      const intervening = since.flatMap((r) => (own?.has(r.revision) ? [] : r.ops))
      if (intervening.length > 0 && opsConflict(ops, intervening)) {
        return { ok: false, error: 'stale_revision', revision: row.revision, doc: row.doc }
      }
    }
    // Report the first bad op: a photo problem only counts if every op before it applies.
    const photo = await photoProblem(row.conversionId, ops)
    const applied = applyAll(row.doc, photo ? ops.slice(0, photo.index) : ops)
    if ('error' in applied) return { ok: false, error: 'invalid_op', index: applied.index, reason: applied.error }
    if (photo) return photo
    return { batchId, ops, inverse: applied.inverse, undoes: null, doc: applied.doc }
  })
}

/**
 * Plans and applies ops inside `edit()`'s conflict-retry loop so board positions computed from the current document
 * (such as auto-placed frames in `create_frame`) are recomputed against the latest revision when two writes race.
 */
export async function applyPlannedCarouselOps<T, Failure extends { ok: false }>(
  actor: Actor,
  carouselId: string,
  batchId: string,
  planOps: (doc: CarouselDoc) => { ok: true; ops: Op[]; meta: T } | Failure,
): Promise<(Edited & { meta: T | null }) | Failure | { ok: false; error: 'not_found' | 'not_draft' } | InvalidOp> {
  let meta: T | null = null
  const result = await edit<InvalidOp | Failure>(actor, carouselId, async (row) => {
    if (await landed(row.id, batchId)) {
      meta = null
      return { done: true }
    }
    const planned = planOps(row.doc)
    if (!planned.ok) return planned
    const ops = planned.ops.map(sanitizeOp)
    const photo = await photoProblem(row.conversionId, ops)
    const applied = applyAll(row.doc, photo ? ops.slice(0, photo.index) : ops)
    if ('error' in applied) return { ok: false, error: 'invalid_op', index: applied.index, reason: applied.error }
    if (photo) return photo
    meta = planned.meta
    return { batchId, ops, inverse: applied.inverse, undoes: null, doc: applied.doc }
  })
  return result.ok ? { ...result, meta } : result
}

const sanitizeLayer = (layer: Layer): Layer => (layer.type === 'html' ? { ...layer, html: sanitizeHtml(layer.html) } : layer)

/** The slide with its html layers cut down to what an html layer may hold (./html.ts). */
export const sanitizeSlide = (slide: Slide): Slide => ({ ...slide, layers: slide.layers.map(sanitizeLayer) })

/** The op with any html layer it adds or updates sanitized. */
export const sanitizeOp = (op: Op): Op =>
  op.op === 'layer.add'
    ? { ...op, layer: sanitizeLayer(op.layer) }
    : op.op === 'layer.update' && op.patch.html !== undefined
      ? { ...op, patch: { ...op.patch, html: sanitizeHtml(op.patch.html) } }
      : op.op === 'slide.add' || op.op === 'slide.replace' || op.op === 'pool.add'
        ? { ...op, slide: sanitizeSlide(op.slide) }
        : op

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
  baseRevision?: number,
): Promise<Edited | { ok: false; error: E | 'not_found' | 'not_draft' | 'conflict' } | StaleRevision> {
  let conflict = false
  const result = await edit<{ ok: false; error: E } | StaleRevision>(actor, carouselId, async (row) => {
    if (baseRevision !== undefined && row.revision !== baseRevision) {
      return { ok: false, error: 'stale_revision', revision: row.revision, doc: row.doc }
    }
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
  /** When set, rejects with `stale_revision` if the carousel moved past this revision before undo ran. */
  baseRevision: z.number().int().min(0).optional(),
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
    input.baseRevision,
  )
}

export const redoCarouselInput = z.object({
  carouselId: z.string().min(1),
  /** When set, rejects with `stale_revision` if the carousel moved past this revision before redo ran. */
  baseRevision: z.number().int().min(0).optional(),
})

/** Redoes the actor's newest undo by undoing it. */
export async function redoCarousel(actor: Actor, input: z.infer<typeof redoCarouselInput>) {
  return undoOrRedo(actor, input.carouselId, (history) => stacks(history, actor.userId).redo.at(-1), 'nothing_to_redo', input.baseRevision)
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

export const duplicateCarouselInput = z.object({
  carouselId: z.string().min(1),
  aspect: Aspect.optional(),
  title: z.string().trim().min(1).max(120).optional(),
  requestId: z.uuid().optional(),
})

/** A new draft with the same document (optionally at another aspect ratio). It shares the conversion's photos, so nothing is cut again. */
export async function duplicateCarousel(
  actor: Actor,
  input: z.infer<typeof duplicateCarouselInput>,
): Promise<{ ok: true; carousel: CarouselView } | { ok: false; error: 'not_found' | 'not_draft' }> {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const { row } = draft
  const id = input.requestId ?? crypto.randomUUID()
  const title = input.title ?? row.title
  const doc = input.aspect || input.title ? { ...row.doc, title, aspect: input.aspect ?? row.doc.aspect } : row.doc
  await db.batch([
    db
      .insert(carousel)
      .values({
        id,
        conversionId: row.conversionId,
        brandId: row.brandId,
        createdByUserId: actor.userId,
        status: 'draft',
        title,
        revision: 1,
        doc,
        model: row.model,
      })
      .onConflictDoNothing(),
    db
      .insert(carouselRevision)
      .values({ carouselId: id, revision: 1, batchId: `duplicate-${row.id}`, actorVia: actor.via ?? 'web', actorUserId: actor.userId, runId: actor.runId ?? null, ops: [], inverse: [] })
      .onConflictDoNothing(),
  ])
  const copy = await db
    .select(VIEW)
    .from(carousel)
    .where(and(eq(carousel.id, id), eq(carousel.brandId, row.brandId), eq(carousel.conversionId, row.conversionId)))
    .get()
  if (!copy) return { ok: false, error: 'not_found' }
  return { ok: true, carousel: copy }
}

export const planCarouselInput = z.object({
  carouselId: z.string().min(1),
  /** The local calendar day, or null to take it off the calendar. */
  day: Day.nullable(),
})

/** Plans a carousel for a calendar day, moves it to another, or takes it off the calendar. It posts nothing. */
export async function planCarousel(
  actor: Actor,
  input: z.infer<typeof planCarouselInput>,
): Promise<{ ok: true; carousel: CarouselView } | { ok: false; error: 'not_found' | 'already_posted' }> {
  const row = await owned(actor, input.carouselId)
  if (!row) return { ok: false, error: 'not_found' }
  // A posted carousel is on the calendar as its post, so it can't be planned as well.
  const [saved] = await db
    .update(carousel)
    .set({ plannedDay: input.day })
    .where(and(eq(carousel.id, row.id), input.day ? sql`not ${hasPost}` : undefined))
    .returning({ updatedAt: carousel.updatedAt })
  if (!saved) return { ok: false, error: 'already_posted' }
  const { doc: _doc, ...view } = row
  return { ok: true, carousel: { ...view, plannedDay: input.day, updatedAt: saved.updatedAt } }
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
  await closeCarouselLive(row.id)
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

export const createScratchCarouselInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
  title: z.string().trim().max(120).optional(),
  aspect: Aspect.default('4:5'),
  /** Idempotency key for double submits. */
  requestId: z.string().min(1).optional(),
  /** Uploads to start from, one slide each in this order, filled with the photo. */
  uploadIds: z.array(z.string().min(1)).min(1).optional(),
  /** The calendar day it is planned for. */
  plannedDay: Day.optional(),
})

/** A photo layer filling a whole slide. */
const fullBleed = (photoId: string, aspect: Aspect): PhotoLayer => ({
  id: newId('ly'),
  type: 'photo',
  x: 0,
  y: 0,
  w: 1,
  h: 1 / ASPECT_RATIO[aspect],
  rotation: 0,
  opacity: 1,
  photoId,
  crop: DEFAULT_CROP,
})

/**
 * The writes that save a blank draft carousel for a conversion: revision 1 with one empty slide, its revision row and
 * its draft conversation, for one batch. Writing them again changes nothing.
 */
export const blankCarouselWrites = (c: { id: string; conversionId: string; brandId: string; userId: string; via: ActorVia; runId?: string; title: string; aspect: Aspect; plannedDay?: Day }) =>
  [
    db
      .insert(carousel)
      .values({
        id: c.id,
        conversionId: c.conversionId,
        brandId: c.brandId,
        createdByUserId: c.userId,
        status: 'draft',
        title: c.title,
        plannedDay: c.plannedDay,
        revision: 1,
        doc: { v: 1, title: c.title, aspect: c.aspect, slides: [{ id: newId('sl'), layers: [] }] } satisfies CarouselDoc,
      })
      .onConflictDoNothing(),
    db
      .insert(carouselRevision)
      .values({ carouselId: c.id, revision: 1, batchId: `scratch-${c.id}`, actorVia: c.via, actorUserId: c.userId, runId: c.runId ?? null, ops: [], inverse: [] })
      .onConflictDoNothing(),
    db
      .insert(carouselConversation)
      .values({ id: draftConversationId(c.id), carouselId: c.id, title: 'New carousel', createdByUserId: c.userId })
      .onConflictDoNothing(),
  ] as const

/**
 * Creates a blank carousel directly in draft state with no source video and no starting prompt, so the creator opens
 * straight onto an empty freeform board and can build manually or prompt Glendy from scratch. With `uploadIds`, its
 * slides start as one full-bleed photo per upload; every upload is checked before anything is written.
 */
export async function createScratchCarousel(
  actor: Actor,
  input: z.input<typeof createScratchCarouselInput>,
): Promise<{ ok: true; conversionId: string; carousel: CarouselView } | { ok: false; error: 'not_found' | 'upload_not_found' }> {
  const { brandId, title: rawTitle, aspect, requestId, uploadIds, plannedDay } = createScratchCarouselInput.parse(input)
  const mine = await ownedBrand(actor.userId, brandId)
  if (!mine) return { ok: false, error: 'not_found' }
  if (uploadIds) {
    const wanted = new Set(uploadIds)
    const usable = await db
      .select({ id: brandAsset.id })
      .from(brandAsset)
      .where(and(inArray(brandAsset.id, [...wanted]), eq(brandAsset.brandId, mine.id), eq(brandAsset.kind, 'photo'), eq(brandAsset.status, 'ready')))
    if (usable.length !== wanted.size) return { ok: false, error: 'upload_not_found' }
  }
  const id = requestId ?? crypto.randomUUID()
  const conversionId = `sc_${id}`
  const postId = `sp_${id}`
  const title = rawTitle || 'Untitled carousel'
  const now = new Date()
  await db.batch([
    db
      .insert(post)
      .values({
        id: postId,
        platform: 'instagram',
        socialAccountId: null,
        platformPostId: `scratch:${conversionId}`,
        permalink: '',
        caption: title,
      })
      .onConflictDoNothing(),
    db
      .insert(videoConversion)
      .values({
        id: conversionId,
        brandId: mine.id,
        postId,
        createdByUserId: actor.userId,
        status: 'ready',
        finishedAt: now,
      })
      .onConflictDoNothing(),
    ...blankCarouselWrites({ id, conversionId, brandId: mine.id, userId: actor.userId, via: actor.via ?? 'web', runId: actor.runId, title, aspect, plannedDay }),
  ])
  if (uploadIds) {
    const placed = await placeUploads(actor, id, aspect, uploadIds)
    if (!placed) return { ok: false, error: 'upload_not_found' }
  }
  const view = await db
    .select(VIEW)
    .from(carousel)
    .where(and(eq(carousel.id, id), eq(carousel.brandId, mine.id)))
    .get()
  if (!view) return { ok: false, error: 'not_found' }
  return { ok: true, conversionId: view.conversionId, carousel: view }
}

/** Copies each upload into the carousel's photos and lays them out as slides, in one batch that a retry applies once. */
async function placeUploads(actor: Actor, carouselId: string, aspect: Aspect, uploadIds: string[]) {
  const photoIds: string[] = []
  for (const assetId of uploadIds) {
    const copy = await copyUploadPhoto(actor, { carouselId, assetId })
    if (!copy.ok) return false
    photoIds.push(copy.photoId)
  }
  const row = await owned(actor, carouselId)
  const first = row?.doc?.slides[0]
  if (!first) return false
  const rest = photoIds.slice(1).map((photoId) => ({ id: newId('sl'), layers: [fullBleed(photoId, aspect)] }))
  const edited = await applyCarouselOps(actor, {
    carouselId,
    batchId: await uuidFrom(`${carouselId}.uploads`),
    ops: [
      { op: 'layer.add', slideId: first.id, layer: fullBleed(photoIds[0], aspect) },
      ...rest.map((slide, i) => ({ op: 'slide.add' as const, after: i === 0 ? first.id : rest[i - 1].id, slide })),
    ],
  })
  if (!edited.ok) throw new Error(`carousel ${carouselId}: placing the uploads failed: ${edited.error}`)
  return true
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
    /** The calendar day it is planned for. */
    plannedDay: Day.optional(),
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
    await db.batch(newCarouselWrites({ id, conversionId: input.conversionId, brandId: conversion.brandId, userId: actor.userId, plannedDay: input.plannedDay }, input.message ?? conversion.message ?? carouselRequest(null)))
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
export const newCarouselWrites = (c: { id: string; conversionId: string; brandId: string; userId: string; plannedDay?: Day }, request: string) =>
  [
    db.insert(carousel).values({ id: c.id, conversionId: c.conversionId, brandId: c.brandId, createdByUserId: c.userId, status: 'generating', plannedDay: c.plannedDay }).onConflictDoNothing(),
    ...openDraftConversation(c.id, c.userId, request),
  ] as const

/** A conversion's first carousel, the one Convert saved, or undefined when it has none. */
export const firstCarousel = (conversionId: string) =>
  db.select({ id: carousel.id, status: carousel.status, attempt: carousel.attempt }).from(carousel).where(eq(carousel.conversionId, conversionId)).orderBy(carousel.createdAt).get()

export type CarouselParams = { carouselId: string; attempt: number; aspect?: Aspect }

const startCarouselWorkflow = (params: CarouselParams) => startOnce(env.CAROUSEL, instanceId(params.carouselId, params.attempt), params)

/**
 * The CONVERT Workflow's last step: starts writing the conversion's first carousel, which convertPost saved at
 * Convert. With hosted AI off it does nothing: the creator's own agent designs the board. It makes one as the creator only when none is left, as after a crash before that save. Idempotent, so a
 * rerun step finds the carousel instead of making a second one.
 */
export async function startFirstCarousel(conversionId: string) {
  if (!hostedAiEnabled()) return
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
type FrameCut = { ok: true; photoId: string; timeMs: number } | { ok: false; error: 'out_of_range' | 'frame_failed' }

/** The frame at a moment of the carousel's video, cut or reused, as a photo id and the moment it snapped to. */
export async function frameAt(row: Pick<Row, 'id' | 'conversionId' | 'brandId'>, at: number): Promise<FrameCut> {
  return (await framesAt(row, [at]))[0]
}

/** The frames at several moments of the carousel's video, in order, cut in one pass. Each moment fails on its own. */
async function framesAt(row: Pick<Row, 'id' | 'conversionId' | 'brandId'>, ats: number[]): Promise<FrameCut[]> {
  const video = await sourceVideo(row.conversionId)
  const durationMs = video?.durationMs
  if (!video || !durationMs) return ats.map(() => ({ ok: false, error: 'frame_failed' }))
  const snapped = ats.map((at) => (at >= 0 && at < durationMs ? Math.floor(snapToFrame(at, video.fps)) : null))
  const wanted = snapped.filter((t) => t !== null)
  let photos = new Map<number, string>()
  try {
    if (wanted.length) photos = await framePhotos({ conversionId: row.conversionId, brandId: row.brandId, sourceKey: video.key }, wanted)
  } catch (error) {
    console.error('Frame cut failed', { carouselId: row.id, timesMs: wanted, error: String(error) })
  }
  return snapped.map((timeMs) => {
    if (timeMs === null) return { ok: false, error: 'out_of_range' }
    const photoId = photos.get(timeMs)
    return photoId ? { ok: true, photoId, timeMs } : { ok: false, error: 'frame_failed' }
  })
}

export const MAX_FRAME_CUTS = 20

export const cutFrameInput = z.object({
  carouselId: z.string().min(1),
  /** The moment of the video, in ms. Glendy snaps it to the start of the frame on screen then. */
  timeMs: z.number(),
})

export const cutFramesInput = z.object({
  carouselId: z.string().min(1),
  timesMs: z.array(z.number()).min(1).max(MAX_FRAME_CUTS),
})

/**
 * The frame at a moment of the video as one of the carousel's photos, cut or reused, without changing the document:
 * the client then puts it in a photo layer with a layer.add or layer.update. The photo's row keeps the moment.
 */
export async function cutFrame(actor: Actor, input: z.infer<typeof cutFrameInput>): Promise<FrameCut | FrameFailure> {
  const draft = await ownedDraft(actor, input.carouselId)
  return draft.ok ? frameAt(draft.row, input.timeMs) : draft
}

/**
 * cutFrame for several moments at once, with one result per moment in the order given. Fails as a whole only when the
 * carousel is not the actor's draft, or when no moment could be cut (then `error` is the first moment's).
 */
export async function cutFrames(
  actor: Actor,
  input: z.infer<typeof cutFramesInput>,
): Promise<{ ok: true; frames: FrameCut[] } | FrameFailure | (FrameFailure & { frames: FrameCut[] })> {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const frames = await framesAt(draft.row, input.timesMs)
  const failed = frames.find((f) => !f.ok)
  if (failed && !frames.some((f) => f.ok)) return { ok: false, error: failed.error, frames }
  return { ok: true, frames }
}

/**
 * Puts a photo in a photo layer as one revision by the brand's owner, made by Glendy, only while the layer still shows
 * `fromPhotoId`, for the PHOTO_EDIT Workflow. True when the photo is in the layer. `batchId` makes a retry apply once.
 */
export async function setLayerPhotoIfShowing(input: { carouselId: string; slideId: string; layerId: string; fromPhotoId: string; photoId: string; batchId: string }) {
  const owner = await db.select({ userId: brand.ownerUserId }).from(carousel).innerJoin(brand, eq(brand.id, carousel.brandId)).where(eq(carousel.id, input.carouselId)).get()
  if (!owner) return false
  const { carouselId, slideId, layerId, fromPhotoId, photoId, batchId } = input
  const result = await edit<InvalidOp | { ok: false; error: 'moved' }>(
    owner,
    carouselId,
    async (row) => {
      if (await landed(row.id, batchId)) return { done: true }
      const layer = row.doc.slides.find((s) => s.id === slideId)?.layers.find((l) => l.id === layerId)
      if (layer?.type !== 'photo' || layer.photoId !== fromPhotoId) return { ok: false, error: 'moved' }
      const ops: Op[] = [{ op: 'layer.update', slideId, layerId, patch: { photoId } }]
      const applied = applyAll(row.doc, ops)
      if ('error' in applied) return { ok: false, error: 'invalid_op', index: applied.index, reason: applied.error }
      return { batchId, ops, inverse: applied.inverse, undoes: null, doc: applied.doc }
    },
    'system',
  )
  return result.ok
}

// Row reads and writes for the CAROUSEL Workflow.

/** The carousel as the Workflow needs it, or null when this attempt is stale, finished, or deleted. */
export async function carouselForRun(carouselId: string, attempt: number) {
  const row = await db
    .select({
      conversionId: carousel.conversionId,
      brandId: carousel.brandId,
      userId: brand.ownerUserId,
      brandColors: brand.colors,
      brandFonts: brand.fonts,
    })
    .from(carousel)
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(attemptRunning(carouselId, attempt))
    .get()
  if (!row) return null
  const video = await sourceVideo(row.conversionId)
  if (!video?.durationMs) throw new Error(`conversion ${row.conversionId} has no probed video`)
  return {
    conversionId: row.conversionId,
    brandId: row.brandId,
    userId: row.userId,
    brandKit: { colors: row.brandColors, fonts: row.brandFonts },
    sourceKey: video.key,
    assetId: video.assetId,
    durationMs: video.durationMs,
    fps: video.fps,
  }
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
  await notifyCarousel(carouselId, { type: 'doc', revision: 1, batchId: `draft-${attempt}` })
  return true
}
