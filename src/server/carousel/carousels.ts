// Carousel documents (docs/design/carousel-editor.md, "Server operations"): reads, op batches, undo and redo. Every
// write is a guarded update of `carousel.revision` plus a carousel_revision row, in one D1 batch.
import { env } from 'cloudflare:workers'
import { and, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql, type SQLWrapper } from 'drizzle-orm'
import { z } from 'zod'
import { GLENDY_ACTOR, type LiveActor, type McpClientInfo } from '#/lib/agent-actor'
import { Day } from '#/lib/calendar'
import type { CarouselError, CarouselProgress, CarouselStatus } from '#/lib/carousel'
import { Aspect, applyAll, aspectRatio, CarouselDoc, DEFAULT_CROP, newId, Op, opsConflict, photoRefs, Slide, slidePhotos, type InvalidOpReason, type Layer, type PhotoLayer } from '#/lib/carousel-doc'
import { ownedBrand, memberOf } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, brandMember, brandAsset, carousel, carouselExport, carouselRevision, photoEdit, post, publishPost, videoConversion, type ACTOR_VIAS } from '#/server/db/schema'
import { uuidFrom } from '#/lib/uuid'
import { instanceId, stopIfRunning } from '#/server/workflows'
import { cursor, cursorOf, decode } from './cursor'
import { sanitizeHtml } from './html'
import { carouselPrefix, deleteAll, photosPrefix } from './keys'
import { closeCarouselLive, notifyCarousel } from './live-room'
import { snapToFrame } from './media'
import { usePhotoForCarousel as copyUploadPhoto } from './library-photos'
import { conversionPhotos, framePhotos, sourceVideo } from './photos'

export type ActorVia = (typeof ACTOR_VIAS)[number]
export type Actor = { userId: string; via?: ActorVia; runId?: string; client?: McpClientInfo; liveActor?: LiveActor }

/** Resolves the live pointer identity for a revision committed by `actor` via `via`. */
export function liveActorOf(actor: Actor, via: ActorVia): LiveActor {
  if (actor.liveActor) return actor.liveActor
  if (via === 'mcp' || via === 'api') {
    return {
      kind: 'mcp',
      clientName: actor.client?.name ?? via.toUpperCase(),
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
  /** What an unfinished draft of the built-in agent Glendy once had holds, until it is opened. Else null. */
  progress: CarouselProgress | null
  /** The calendar day it is planned for, until it is posted or scheduled. */
  plannedDay: Day | null
  /** The video project whose thumbnails its slides are. Null for every other carousel. */
  videoProjectId: string | null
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
  videoProjectId: carousel.videoId,
  createdAt: carousel.createdAt,
  updatedAt: carousel.updatedAt,
}

const ownedById = (actor: Actor, carouselId: string) =>
  db
    .select({ ...VIEW, doc: carousel.doc })
    .from(carousel)
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(carousel.id, carouselId), memberOf(actor)))
    .get()

/** Carousel ids of one conversion that the actor owns, oldest first. */
const ownedCarouselIdsOfConversion = async (actor: Actor, conversionId: string) =>
  (
    await db
      .select({ id: carousel.id })
      .from(carousel)
      .innerJoin(brand, eq(brand.id, carousel.brandId))
      .where(and(eq(carousel.conversionId, conversionId), memberOf(actor)))
      .orderBy(carousel.createdAt, carousel.id)
  ).map((row) => row.id)

const conversionOwned = async (actor: Actor, conversionId: string) =>
  Boolean(
    (
      await db
        .select({ id: videoConversion.id })
        .from(videoConversion)
        .innerJoin(brand, eq(brand.id, videoConversion.brandId))
        .where(and(eq(videoConversion.id, conversionId), memberOf(actor)))
        .get()
    ) ?? (await ownedCarouselIdsOfConversion(actor, conversionId)).length,
  )

export type CarouselMiss =
  | { ok: false; error: 'not_found' }
  | { ok: false; error: 'conversion_id'; conversionId: string; carouselIds: string[]; message: string }

/** When `carouselId` is not a carousel, say so if it is instead a conversion the actor owns. */
export async function missingCarousel(actor: Actor, carouselId: string): Promise<CarouselMiss> {
  const carouselIds = await ownedCarouselIdsOfConversion(actor, carouselId)
  if (carouselIds.length === 1) return { ok: false, error: 'not_found' }
  if (carouselIds.length > 1 || (await conversionOwned(actor, carouselId))) {
    const listed = carouselIds.length ? carouselIds.join(', ') : 'none yet'
    return {
      ok: false,
      error: 'conversion_id',
      conversionId: carouselId,
      carouselIds,
      message: `That id is a conversionId, not a carouselId. Its carouselIds: ${listed}. Call get_carousel with one of those, or list_carousels with conversionId.`,
    }
  }
  return { ok: false, error: 'not_found' }
}

/** The actor's carousel with its document, or undefined when it is missing or someone else's. A conversionId that maps to exactly one owned carousel resolves to that carousel. */
export async function owned(actor: Actor, carouselId: string) {
  const row = await ownedById(actor, carouselId)
  if (row) return row
  const ids = await ownedCarouselIdsOfConversion(actor, carouselId)
  return ids.length === 1 ? ownedById(actor, ids[0]) : undefined
}

type Row = NonNullable<Awaited<ReturnType<typeof owned>>>
type Draft = Row & { doc: CarouselDoc }

/** The actor's carousel while it is a draft, with its document. */
export async function ownedDraft(actor: Actor, carouselId: string) {
  const row = await owned(actor, carouselId)
  if (!row) return missingCarousel(actor, carouselId)
  const { doc } = row
  if (row.status !== 'draft' || !doc) return { ok: false, error: 'not_draft' } as const
  return { ok: true, row: { ...row, doc } satisfies Draft } as const
}

export const getCarouselInput = z.object({ carouselId: z.string().min(1) })

/** One carousel with its document. Opening one the built-in agent never finished makes it a draft first. */
export async function getCarousel(
  actor: Actor,
  input: z.infer<typeof getCarouselInput>,
): Promise<{ ok: true; carousel: CarouselView; doc: CarouselDoc } | CarouselMiss> {
  const found = await owned(actor, input.carouselId)
  if (found && !found.doc) await finishDraft(actor, found)
  const row = found?.doc ? found : await owned(actor, input.carouselId)
  if (!row?.doc) return missingCarousel(actor, input.carouselId)
  const { doc, ...view } = row
  return { ok: true, carousel: view, doc }
}

/**
 * Glendy once had a built-in agent that wrote drafts, and a carousel it left pending or failed has no document. This
 * saves one as revision 1: the slides the agent had written, or one empty slide. Opening it twice at once saves one.
 */
async function finishDraft(actor: Actor, row: Row) {
  const title = row.title || row.progress?.plan?.title || 'Untitled carousel'
  const aspect = row.progress?.aspect ?? '4:5'
  const written = (row.progress?.slides ?? []).flatMap((slide) => (slide ? [sanitizeSlide(slide)] : []))
  const saved = CarouselDoc.safeParse({ v: 1, title, aspect, slides: written })
  const doc: CarouselDoc = written.length > 0 && saved.success ? saved.data : { v: 1, title, aspect, slides: [{ id: newId('sl'), layers: [] }] }
  await db.batch([
    db
      .insert(carouselRevision)
      .values({ carouselId: row.id, revision: 1, batchId: `draft-${row.attempt}`, actorVia: 'system', actorUserId: actor.userId, ops: [], inverse: [] })
      .onConflictDoNothing(),
    db
      .update(carousel)
      .set({ status: 'draft', doc, title, revision: 1, errorCode: null, errorDetail: null, progress: null })
      .where(and(eq(carousel.id, row.id), isNull(carousel.doc))),
  ])
}

export const listCarouselsInput = z.object({
  /** One conversion's carousels. Without it, the brand's. */
  conversionId: z.string().min(1).optional(),
  /** Defaults to the actor's active brand. */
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

/** Carousels newest first, each with its cover slide instead of its document. A video's thumbnails are only in the list of their own conversion. */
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
        .where(and(eq(videoConversion.id, conversionId), memberOf(actor)))
        .get()
    : await ownedBrand(actor, brandId).then((b) => b && { brandId: b.id })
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
        conversionId ? eq(carousel.conversionId, conversionId) : isNull(carousel.videoId),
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
): Promise<Edited | Failure | { ok: false; error: 'not_draft' } | CarouselMiss> {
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
      await notifyCarousel(row.id, {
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
): Promise<Edited | { ok: false; error: 'not_draft' } | CarouselMiss | InvalidOp | StaleRevision> {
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
): Promise<(Edited & { meta: T | null }) | Failure | { ok: false; error: 'not_draft' } | CarouselMiss | InvalidOp> {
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
const sanitizeSlide = (slide: Slide): Slide => ({ ...slide, layers: slide.layers.map(sanitizeLayer) })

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
): Promise<Edited | { ok: false; error: E | 'not_found' | 'conversion_id' | 'not_draft' | 'conflict' } | StaleRevision> {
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
): Promise<{ ok: true; revisions: RevisionView[]; next: number | null } | CarouselMiss> {
  const { carouselId, before, limit } = listCarouselRevisionsInput.parse(input)
  const row = await owned(actor, carouselId)
  if (!row) return missingCarousel(actor, carouselId)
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
    .where(and(eq(carouselRevision.carouselId, row.id), before ? lt(carouselRevision.revision, before) : undefined))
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
): Promise<{ ok: true; carousel: CarouselView } | { ok: false; error: 'not_draft' } | CarouselMiss> {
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
        videoId: row.videoProjectId,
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
): Promise<{ ok: true; carousel: CarouselView } | { ok: false; error: 'already_posted' | 'video_thumbnail' } | CarouselMiss> {
  const row = await owned(actor, input.carouselId)
  if (!row) return missingCarousel(actor, input.carouselId)
  // The calendar leaves out a video's thumbnails, so a plan for them would show nowhere.
  if (row.videoProjectId && input.day) return { ok: false, error: 'video_thumbnail' }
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
  // The conversion a video's thumbnails were made with goes with the last of them, or it would show up on the Carousels page, empty.
  const conversionToo = row.videoProjectId && !(await db.select({ id: carousel.id }).from(carousel).where(and(eq(carousel.conversionId, row.conversionId), ne(carousel.id, row.id))).get())
  if (conversionToo) {
    await deleteAll(photosPrefix(row.brandId, row.conversionId))
    await db.delete(videoConversion).where(eq(videoConversion.id, row.conversionId))
  } else await db.delete(carousel).where(eq(carousel.id, row.id))
  await closeCarouselLive(row.id)
  return { ok: true }
}

/**
 * Stops the Remove captions runs of carousels about to be deleted. A run that slips past this fails on the
 * deleted rows' foreign keys, and a photo it stored goes with the failed insert (framePhotos, saveEditedPhoto).
 */
export async function stopRuns(carouselIds: string[]) {
  if (carouselIds.length === 0) return
  const edits = await db.select({ id: photoEdit.id }).from(photoEdit).where(and(inArray(photoEdit.carouselId, carouselIds), eq(photoEdit.status, 'working')))
  await Promise.all(edits.map((e) => stopIfRunning(env.PHOTO_EDIT, instanceId(e.id, 1))))
}

export const createScratchCarouselInput = z.object({
  /** Defaults to the actor's active brand. */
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
  h: 1 / aspectRatio(aspect),
  rotation: 0,
  opacity: 1,
  photoId,
  crop: DEFAULT_CROP,
})

/**
 * The writes that save a blank draft carousel for a conversion: revision 1 with one empty slide and its revision row,
 * for one batch. Writing them again changes nothing.
 */
export const blankCarouselWrites = (c: { id: string; conversionId: string; brandId: string; userId: string; via: ActorVia; runId?: string; title: string; aspect: Aspect; plannedDay?: Day; videoId?: string }) =>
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
        videoId: c.videoId,
        revision: 1,
        doc: { v: 1, title: c.title, aspect: c.aspect, slides: [{ id: newId('sl'), layers: [] }] } satisfies CarouselDoc,
      })
      .onConflictDoNothing(),
    db
      .insert(carouselRevision)
      .values({ carouselId: c.id, revision: 1, batchId: `scratch-${c.id}`, actorVia: c.via, actorUserId: c.userId, runId: c.runId ?? null, ops: [], inverse: [] })
      .onConflictDoNothing(),
  ] as const

/**
 * Creates a blank carousel directly in draft state with no source video and no starting prompt, so the creator opens
 * straight onto an empty freeform board. With `uploadIds`, its
 * slides start as one full-bleed photo per upload; every upload is checked before anything is written. `videoId` makes it
 * the thumbnails of a video, which the caller has checked (createVideoThumbnail).
 */
export async function createScratchCarousel(
  actor: Actor,
  input: z.input<typeof createScratchCarouselInput>,
  videoId?: string,
): Promise<{ ok: true; conversionId: string; carousel: CarouselView } | { ok: false; error: 'not_found' | 'upload_not_found' }> {
  const { brandId, title: rawTitle, aspect, requestId, uploadIds, plannedDay } = createScratchCarouselInput.parse(input)
  const mine = await ownedBrand(actor, brandId)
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
    ...blankCarouselWrites({ id, conversionId, brandId: mine.id, userId: actor.userId, via: actor.via ?? 'web', runId: actor.runId, title, aspect, plannedDay, videoId }),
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

type FrameFailure = { ok: false; error: 'not_found' | 'conversion_id' | 'not_draft' | 'out_of_range' | 'frame_failed' }
type FrameCut = { ok: true; photoId: string; timeMs: number } | { ok: false; error: 'out_of_range' | 'frame_failed' }

/** The frame at a moment of the carousel's video, cut or reused, as a photo id and the moment it snapped to. */
async function frameAt(row: Pick<Row, 'id' | 'conversionId' | 'brandId'>, at: number): Promise<FrameCut> {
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
 * Puts a photo in a photo layer as one revision by an owner of the brand, made by Glendy, only while the layer still shows
 * `fromPhotoId`, for the PHOTO_EDIT Workflow. True when the photo is in the layer. `batchId` makes a retry apply once.
 */
export async function setLayerPhotoIfShowing(input: { carouselId: string; slideId: string; layerId: string; fromPhotoId: string; photoId: string; batchId: string }) {
  const owner = await db.select({ userId: brandMember.userId }).from(carousel).innerJoin(brandMember, eq(brandMember.brandId, carousel.brandId)).where(and(eq(carousel.id, input.carouselId), eq(brandMember.role, 'owner'))).limit(1).get()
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
