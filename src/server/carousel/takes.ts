// Slide takes (docs/design/slide-takes.md): the creator asks Glendy about one slide, Glendy plans takes (other designs
// of the slide) and writes each one, and the creator puts one in the carousel. A take_request row is one ask and its
// answer; the chat and the rounds are both read from these rows. The TAKE_REQUEST Workflow plans an ask, and one TAKE
// Workflow instance writes each attempt of a take (./take-workflows.ts).
import { parsePartialJSON } from '@tanstack/ai'
import { env } from 'cloudflare:workers'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { MAX_TAKE_PARENTS, type TakeError } from '#/lib/carousel'
import { EXPORT_SIZE, Id, newId, type Slide } from '#/lib/carousel-doc'
import { clampPlan, roundsOf, sha256, slideHash, takeWork, type RoundPlan, type SlideTakes, type TakeView, type TurnView } from '#/lib/takes'
import { db } from '#/server/db/client'
import { brand, carousel, slideTake, takeRequest } from '#/server/db/schema'
import { instanceId, startOnce } from '#/server/workflows'
import { AiFailure, askTool, DRAFT_MODEL } from './ai'
import { screenshotPages } from './browser'
import { applyCarouselOps, owned, ownedDraft, sanitizeSlide } from './carousels'
import { takeImageKey } from './keys'
import { takeRenderUrl } from './render'
import { buildTake, CHECK_TOOL, checkContent, PLAN_SYSTEM, PLAN_TOOL, planContent, streamedLayers, WRITE_SYSTEM, WRITE_TOOL, writeContent, type TakeLayers } from './take-agent'
import { throttledSaves } from './throttle'

type Actor = { userId: string }

const TAKE_VIEW = {
  id: slideTake.id,
  parentId: slideTake.parentTakeId,
  requestId: slideTake.requestId,
  origin: slideTake.origin,
  name: slideTake.name,
  status: slideTake.status,
  attempt: slideTake.attempt,
  errorCode: slideTake.errorCode,
  slide: slideTake.slide,
  preview: slideTake.preview,
  createdAt: slideTake.createdAt,
}

const takeView = <T extends Omit<TakeView, 'doing'>>(take: T) => ({ ...take, doing: takeWork(take) })

const turnView = (r: typeof takeRequest.$inferSelect): TurnView => ({
  requestId: r.id,
  slideId: r.slideId,
  text: r.text,
  parentTakeIds: r.parentTakeIds,
  status: r.status,
  reply: r.plan?.reply ?? null,
  errorCode: r.errorCode,
  createdAt: r.createdAt,
})

const OLDEST_ROW = sql`rowid`

const requestsOf = (carouselId: string) => db.select().from(takeRequest).where(eq(takeRequest.carouselId, carouselId)).orderBy(asc(takeRequest.createdAt), OLDEST_ROW)

const inUse = (takes: { id: string; status: string; hash: string | null }[], hash: string) => takes.filter((t) => t.status === 'ready' && t.hash === hash).at(-1)?.id ?? null

async function ensureCurrentTake(carouselId: string, slide: Slide) {
  const hash = await slideHash(slide)
  const saved = await db
    .select({ id: slideTake.id, status: slideTake.status, hash: slideTake.contentHash })
    .from(slideTake)
    .where(and(eq(slideTake.carouselId, carouselId), eq(slideTake.slideId, slide.id), eq(slideTake.contentHash, hash)))
    .orderBy(asc(slideTake.createdAt), OLDEST_ROW)
  const found = inUse(saved, hash)
  if (found) return found
  const id = `tk_${(await sha256(`${carouselId}.${slide.id}.${hash}`)).slice(0, 20)}`
  await db
    .insert(slideTake)
    .values({ id, carouselId, slideId: slide.id, ordinal: 0, origin: 'original', name: 'Original', status: 'ready', slide, contentHash: hash })
    .onConflictDoNothing()
  return id
}

export const askForTakesInput = z.object({
  carouselId: z.string().min(1),
  slideId: Id,
  /** The client's id for this ask. The same key again returns the first request. */
  requestKey: z.uuid(),
  text: z.string().trim().min(1).max(1000),
  /** The selected takes to start from, in order. Empty means the slide as it is in the carousel. */
  parentTakeIds: z.array(z.string().min(1)).max(MAX_TAKE_PARENTS).default([]),
})

/**
 * The creator says something to Glendy about one slide. Saves the ask and starts Glendy's answer; poll getSlideTakes
 * until it is not busy. With nothing selected, the slide as it is in the carousel is the take to start from.
 */
export async function askForTakes(
  actor: Actor,
  input: z.input<typeof askForTakesInput>,
): Promise<{ ok: true; request: TurnView } | { ok: false; error: 'not_found' | 'not_draft' | 'take_not_ready' }> {
  const { carouselId, slideId, requestKey, text, parentTakeIds } = askForTakesInput.parse(input)
  const draft = await ownedDraft(actor, carouselId)
  if (!draft.ok) return draft
  const slide = draft.row.doc.slides.find((s) => s.id === slideId)
  if (!slide) return { ok: false, error: 'not_found' }
  const byKey = () => db.select().from(takeRequest).where(and(eq(takeRequest.carouselId, carouselId), eq(takeRequest.requestKey, requestKey))).get()
  let request = await byKey()
  if (!request) {
    const unique = [...new Set(parentTakeIds)]
    if (unique.length) {
      const parents = await db
        .select({ status: slideTake.status })
        .from(slideTake)
        .where(and(eq(slideTake.carouselId, carouselId), eq(slideTake.slideId, slideId), inArray(slideTake.id, unique)))
      if (parents.length < unique.length) return { ok: false, error: 'not_found' }
      if (parents.some((p) => p.status !== 'ready')) return { ok: false, error: 'take_not_ready' }
    }
    const parents = unique.length ? unique : [await ensureCurrentTake(carouselId, slide)]
    await db
      .insert(takeRequest)
      .values({ id: newId('tr'), carouselId, slideId, requestKey, text, parentTakeIds: parents, status: 'planning', model: DRAFT_MODEL, createdByUserId: actor.userId })
      .onConflictDoNothing()
    request = await byKey()
    if (!request) throw new Error(`take request ${requestKey} was not saved`)
  }
  if (request.status === 'planning') await startOnce(env.TAKE_REQUEST, request.id, { requestId: request.id })
  return { ok: true, request: turnView(request) }
}

export const getSlideTakesInput = z.object({ carouselId: z.string().min(1), slideId: Id })

/** Everything the focus room shows for one slide: the carousel's chat, the slide's takes and rounds, and which take is in use. */
export async function getSlideTakes(actor: Actor, input: z.infer<typeof getSlideTakesInput>): Promise<({ ok: true } & SlideTakes) | { ok: false; error: 'not_found' }> {
  const row = await owned(actor, input.carouselId)
  const slide = row?.doc?.slides.find((s) => s.id === input.slideId)
  if (!row?.doc || !slide) return { ok: false, error: 'not_found' }
  const [takeRows, requests, hash] = await Promise.all([
    db
      .select({ ...TAKE_VIEW, hash: slideTake.contentHash })
      .from(slideTake)
      .where(and(eq(slideTake.carouselId, row.id), eq(slideTake.slideId, slide.id)))
      .orderBy(asc(slideTake.createdAt), OLDEST_ROW),
    requestsOf(row.id),
    slideHash(slide),
  ])
  const takes: TakeView[] = takeRows.map(({ hash: _hash, ...t }) => takeView(t))
  const turns = requests.map(turnView)
  return {
    ok: true,
    carousel: { id: row.id, conversionId: row.conversionId, aspect: row.doc.aspect, revision: row.revision },
    strip: row.doc.slides.map((s) => ({ slideId: s.id, slide: s })),
    slideId: slide.id,
    takes,
    rounds: roundsOf(slide.id, turns, takes),
    turns,
    inUseTakeId: inUse(takeRows, hash),
    busy: turns.some((t) => t.status === 'planning') || takes.some((t) => t.status === 'writing'),
  }
}

const ownedTake = (actor: Actor, takeId: string) =>
  db
    .select({ ...TAKE_VIEW, carouselId: slideTake.carouselId, slideId: slideTake.slideId, carouselStatus: carousel.status })
    .from(slideTake)
    .innerJoin(carousel, eq(carousel.id, slideTake.carouselId))
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(slideTake.id, takeId), eq(brand.ownerUserId, actor.userId)))
    .get()

export const retryTakeInput = z.object({ takeId: z.string().min(1) })

/** Writes a failed take again, as a new attempt. A take already writing again is returned as it is. */
export async function retryTake(
  actor: Actor,
  input: z.infer<typeof retryTakeInput>,
): Promise<{ ok: true; take: TakeView } | { ok: false; error: 'not_found' | 'not_draft' | 'not_failed' }> {
  const take = await ownedTake(actor, input.takeId)
  if (!take) return { ok: false, error: 'not_found' }
  if (take.carouselStatus !== 'draft') return { ok: false, error: 'not_draft' }
  if (take.status === 'ready') return { ok: false, error: 'not_failed' }
  if (take.status === 'failed') {
    await db
      .update(slideTake)
      .set({ status: 'writing', attempt: take.attempt + 1, slide: null, preview: null, contentHash: null, errorCode: null })
      .where(and(eq(slideTake.id, take.id), eq(slideTake.status, 'failed'), eq(slideTake.attempt, take.attempt)))
  }
  const now = await ownedTake(actor, input.takeId)
  if (!now) return { ok: false, error: 'not_found' }
  if (now.status === 'writing') await startOnce(env.TAKE, instanceId(now.id, now.attempt), { takeId: now.id, attempt: now.attempt })
  const { carouselId: _c, slideId: _s, carouselStatus: _st, ...view } = now
  return { ok: true, take: takeView(view) }
}

export const useTakeInput = z.object({ takeId: z.string().min(1), batchId: z.uuid() })

/** Puts a ready take in the carousel in place of its slide, as one revision by the actor that undoCarousel reverts. */
export async function useTake(actor: Actor, input: z.infer<typeof useTakeInput>) {
  const take = await ownedTake(actor, input.takeId)
  if (!take) return { ok: false, error: 'not_found' } as const
  if (take.status !== 'ready' || !take.slide) return { ok: false, error: 'take_not_ready' } as const
  const result = await applyCarouselOps(actor, { carouselId: take.carouselId, batchId: input.batchId, ops: [{ op: 'slide.replace', slideId: take.slideId, slide: take.slide }] })
  return result.ok ? ({ ok: true, revision: result.revision } as const) : result
}

export type TakeRequestParams = { requestId: string }
export type TakeParams = { takeId: string; attempt: number }

/** The request as its Workflow needs it, with its carousel's place for the slide, or null unless it is planning. */
export async function requestForRun(requestId: string) {
  const request = await db.select().from(takeRequest).where(eq(takeRequest.id, requestId)).get()
  if (request?.status !== 'planning') return null
  const row = await db.select({ doc: carousel.doc }).from(carousel).where(eq(carousel.id, request.carouselId)).get()
  const at = row?.doc?.slides.findIndex((s) => s.id === request.slideId) ?? -1
  if (!row?.doc || at < 0) return null
  return { id: request.id, carouselId: request.carouselId, slideId: request.slideId, text: request.text, parentTakeIds: request.parentTakeIds, slideNumber: at + 1, slideCount: row.doc.slides.length }
}

type RequestRun = NonNullable<Awaited<ReturnType<typeof requestForRun>>>

/**
 * Glendy's answer to the ask: its words and the takes to write. The model is paid per call, so a stored plan is
 * returned instead of asking again.
 */
export async function planRequest(run: RequestRun): Promise<RoundPlan> {
  const stored = await db.select({ plan: takeRequest.plan }).from(takeRequest).where(eq(takeRequest.id, run.id)).get()
  if (stored?.plan) return stored.plan
  const [parents, earlier] = await Promise.all([
    db.select({ id: slideTake.id, name: slideTake.name, slide: slideTake.slide }).from(slideTake).where(inArray(slideTake.id, run.parentTakeIds)),
    requestsOf(run.carouselId),
  ])
  const ordered = run.parentTakeIds.flatMap((id) => parents.find((p) => p.id === id && p.slide) ?? [])
  const raw = await askTool({
    model: DRAFT_MODEL,
    ...PLAN_TOOL,
    system: PLAN_SYSTEM,
    maxTokens: 2000,
    failure: 'takes_failed',
    content: planContent({
      turns: earlier.filter((r) => r.id !== run.id && r.status !== 'planning').map((r) => ({ text: r.text, reply: r.plan?.reply ?? null })),
      slideNumber: run.slideNumber,
      slideCount: run.slideCount,
      parents: ordered.map((p) => ({ name: p.name, slide: p.slide as Slide })),
      ask: run.text,
    }),
  })
  const plan = clampPlan(raw, ordered.map((p) => p.id))
  if (!plan) throw new AiFailure('takes_failed', `the plan named no take to start from: ${JSON.stringify(raw).slice(0, 300)}`)
  await db.update(takeRequest).set({ plan }).where(and(eq(takeRequest.id, run.id), eq(takeRequest.status, 'planning')))
  return plan
}

const planTakeId = (requestId: string, g: number, i: number) => `${requestId.replace(/^tr_/, 'tk_')}${g}x${i}`

/** Saves a row for each planned take, writing, and marks the request planned. Returns the take ids. */
export async function commitPlan(run: RequestRun, plan: RoundPlan): Promise<string[]> {
  const rows = plan.groups.flatMap((group, g) =>
    group.takes.map((t, i) => ({
      id: planTakeId(run.id, g, i),
      carouselId: run.carouselId,
      slideId: run.slideId,
      requestId: run.id,
      parentTakeId: group.parentId,
      ordinal: i,
      origin: 'generated' as const,
      name: t.name,
      direction: t.direction,
      status: 'writing' as const,
      model: DRAFT_MODEL,
    })),
  )
  await db.batch([
    db.update(takeRequest).set({ status: 'planned' }).where(and(eq(takeRequest.id, run.id), eq(takeRequest.status, 'planning'))),
    ...rows.map((r) => db.insert(slideTake).values(r).onConflictDoNothing()),
  ])
  return rows.map((r) => r.id)
}

export async function startTakes(takeIds: string[]) {
  await Promise.all(takeIds.map((takeId) => startOnce(env.TAKE, instanceId(takeId, 1), { takeId, attempt: 1 })))
}

/** Ends a planning request as failed. */
export async function failRequest(requestId: string, code: TakeError) {
  await db.update(takeRequest).set({ status: 'failed', errorCode: code }).where(and(eq(takeRequest.id, requestId), eq(takeRequest.status, 'planning')))
}

const writing = (takeId: string, attempt: number) => and(eq(slideTake.id, takeId), eq(slideTake.attempt, attempt), eq(slideTake.status, 'writing'))

/** The take as its Workflow needs it, or null unless it is writing at this attempt. */
export async function takeForRun(takeId: string, attempt: number) {
  const take = await db
    .select({ carouselId: slideTake.carouselId, brandId: carousel.brandId, doc: carousel.doc, parentId: slideTake.parentTakeId, requestId: slideTake.requestId, name: slideTake.name, direction: slideTake.direction })
    .from(slideTake)
    .innerJoin(carousel, eq(carousel.id, slideTake.carouselId))
    .where(writing(takeId, attempt))
    .get()
  if (!take?.doc || !take.parentId || !take.requestId) return null
  const [parent, request, siblings] = await Promise.all([
    db.select({ slide: slideTake.slide }).from(slideTake).where(eq(slideTake.id, take.parentId)).get(),
    db.select({ text: takeRequest.text }).from(takeRequest).where(eq(takeRequest.id, take.requestId)).get(),
    db.select({ id: slideTake.id, name: slideTake.name }).from(slideTake).where(eq(slideTake.requestId, take.requestId)),
  ])
  if (!parent?.slide || !request) return null
  return {
    takeId,
    attempt,
    carouselId: take.carouselId,
    brandId: take.brandId,
    aspect: take.doc.aspect,
    parentId: take.parentId,
    parent: parent.slide,
    ask: request.text,
    name: take.name,
    direction: take.direction ?? '',
    siblings: siblings.filter((s) => s.id !== takeId).map((s) => s.name),
  }
}

type TakeRun = NonNullable<Awaited<ReturnType<typeof takeForRun>>>

const savedSlide = async (run: TakeRun) => (await db.select({ slide: slideTake.slide }).from(slideTake).where(writing(run.takeId, run.attempt)).get())?.slide ?? null

const storedImage = async (key: string) => {
  const object = await env.MEDIA.get(key)
  return object ? new Uint8Array(await object.arrayBuffer()) : null
}

// How often the layers written so far are saved while the model streams them, at most.
const PREVIEW_MS = 300

/**
 * Has the model write the take from its parent, saving the layers written so far as `preview` while it streams, at
 * most every PREVIEW_MS. The slide replaces the preview in one write. A slide this attempt already saved is kept
 * instead of paying again.
 */
export async function writeTakeSlide(run: TakeRun) {
  if (await savedSlide(run)) return
  const parentImage = await storedImage(takeImageKey(run.brandId, run.carouselId, run.parentId))
  const build = (layers: TakeLayers) => sanitizeSlide(buildTake(run.parent, layers, run.aspect, `${run.takeId}${run.attempt}w`))
  const unsaved = and(writing(run.takeId, run.attempt), isNull(slideTake.slide))
  // A failed save leaves the preview as it was; the write goes on.
  const previews = throttledSaves(
    (preview: Slide) =>
      db.update(slideTake).set({ preview }).where(unsaved).then(
        () => undefined,
        (error: unknown) => console.error('Take preview save failed', { takeId: run.takeId, error: String(error) }),
      ),
    PREVIEW_MS,
  )
  const { layers } = await askTool({
    model: DRAFT_MODEL,
    ...WRITE_TOOL,
    system: WRITE_SYSTEM,
    maxTokens: 16_000,
    failure: 'takes_failed',
    content: writeContent({ aspect: run.aspect, parent: run.parent, parentImage, ask: run.ask, name: run.name, direction: run.direction, siblings: run.siblings }),
    onArgs: (json) =>
      previews.check(false, () => {
        const value = build(streamedLayers(parsePartialJSON(json)))
        return { value, key: String(value.layers.length) }
      }),
  }).finally(previews.done)
  const slide = build(layers)
  if (slide.layers.length === 0) throw new AiFailure('takes_failed', 'the take has no layers')
  await db.update(slideTake).set({ slide, preview: null }).where(unsaved)
}

/** Screenshots the take as saved and stores the JPEG, for the check and for the next round's writer. */
export async function renderTake(run: TakeRun) {
  const [width, height] = EXPORT_SIZE[run.aspect]
  const [jpeg] = await screenshotPages([await takeRenderUrl(run.carouselId, run.takeId, run.attempt)], { width, height })
  await env.MEDIA.put(takeImageKey(run.brandId, run.carouselId, run.takeId), jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
}

/** One look at the render. True when the model rewrote the slide, which then needs rendering again. */
export async function checkTake(run: TakeRun): Promise<boolean> {
  const [written, render] = await Promise.all([savedSlide(run), storedImage(takeImageKey(run.brandId, run.carouselId, run.takeId))])
  if (!written || !render) return false
  const { layers } = await askTool({ model: DRAFT_MODEL, ...CHECK_TOOL, maxTokens: 16_000, failure: 'takes_failed', content: checkContent(run.aspect, written, render) })
  const fixed = layers?.length ? sanitizeSlide(buildTake(written, layers, run.aspect, `${run.takeId}${run.attempt}c`)) : null
  if (!fixed?.layers.length) return false
  await db.update(slideTake).set({ slide: fixed }).where(writing(run.takeId, run.attempt))
  return true
}

/** Marks the take ready with its hash. 'skipped' when the attempt is stale or another run finished it. */
export async function finishTake(run: TakeRun): Promise<'ready' | 'skipped'> {
  const slide = await savedSlide(run)
  if (!slide) return 'skipped'
  await db.update(slideTake).set({ status: 'ready', contentHash: await slideHash(slide) }).where(writing(run.takeId, run.attempt))
  return 'ready'
}

/** Ends a writing attempt as failed. */
export async function failTake(takeId: string, attempt: number, code: TakeError) {
  await db.update(slideTake).set({ status: 'failed', errorCode: code, preview: null }).where(writing(takeId, attempt))
}
