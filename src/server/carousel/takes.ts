// Slide takes (docs/design/slide-takes.md): the creator asks Glendy about one slide, Glendy plans takes (other designs
// of the slide) and writes each one, and the creator puts one in the carousel. A take_request row is one ask on one slide
// and its answer. An ask from the editor's chat is a carousel_ask row and its own conversation: Glendy answers it with a
// tool loop over the editor's tools (./ask-agent.ts), and gives each slide it makes versions of a take_request. The chat and the rounds are read from these rows. The CAROUSEL_ASK Workflow plans an ask from the
// editor, the TAKE_REQUEST Workflow plans an ask on a slide, and one TAKE Workflow instance writes each attempt of a take
// (./take-workflows.ts).
import { parsePartialJSON, type TextPart } from '@tanstack/ai'
import { env } from 'cloudflare:workers'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { ASK_QUESTIONS } from '#/lib/questions'
import { MAX_TAKE_PARENTS, type TakeError, type TakeRequestStatus } from '#/lib/carousel'
import { EXPORT_SIZE, Id, newId, type CarouselDoc, type Slide } from '#/lib/carousel-doc'
import { clampPlan, roundNumbers, roundsOf, sha256, slideHash, takeWork, type AskPlan, type ChatView, type RoundPlan, type SlideTakes, type TakeView, type TurnView } from '#/lib/takes'
import { db } from '#/server/db/client'
import { brand, carousel, carouselAsk, carouselConversation, carouselMessage, carouselStyle, slideTake, takeRequest } from '#/server/db/schema'
import { listBrandAssets } from '#/server/library/assets'
import { brandStyles, styleSnapshot } from '#/server/styles/styles'
import { instanceId, startOnce } from '#/server/workflows'
import { AiFailure, askDraftModel, askTool, CHAT_LOOP, DRAFT_MODEL, type ToolContent } from './ai'
import { styleAnswer, styleReferences } from './analysis'
import { screenshotPages } from './browser'
import { askContext, askConversationId, askRequest, MakeVersionsInput, matchStyle, MAX_ASK_TURNS, RESTYLE_WAIT_MS, RestyleInput, restyleDirection } from './ask-agent'
import { applyCarouselOps, owned, ownedDraft, sanitizeSlide } from './carousels'
import { conversationMessages, draftConversationId, getCarouselConversation, note, saveMessage, toolCalls, type StoredImage, type StoredMessage, type ToolCall } from './conversations'
import { GetStyleInput, styleParts } from './draft-agent'
import { notAsked, openQuestions, questionsOf } from './questions'
import { takeImageKey } from './keys'
import { takeRenderUrl } from './render'
import { type PhotoChoices, buildTake, CHECK_TOOL, checkContent, PLAN_SYSTEM, PLAN_TOOL, planContent, streamedLayers, WRITE_SYSTEM, WRITE_TOOL, writeContent, type TakeLayers } from './take-agent'
import { throttledSaves } from './throttle'
import { agentView, resolvePhotos, runTool, transcriptOf } from './tools'
import { ensureCurrentTake, OLDEST_ROW } from './versions'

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


const requestsOf = (carouselId: string) => db.select().from(takeRequest).where(eq(takeRequest.carouselId, carouselId)).orderBy(asc(takeRequest.createdAt), OLDEST_ROW)
const asksOf = (carouselId: string) => db.select().from(carouselAsk).where(eq(carouselAsk.carouselId, carouselId)).orderBy(asc(carouselAsk.createdAt), OLDEST_ROW)

/** What the creator and Glendy said so far, oldest first, leaving out `except` and asks still planning. */
async function chatHistory(carouselId: string, except: string) {
  const [requests, asks] = await Promise.all([requestsOf(carouselId), asksOf(carouselId)])
  return [...asks, ...requests.filter((r) => r.askId === null)]
    .filter((r) => r.id !== except && r.status !== 'planning')
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((r) => ({ text: r.text, reply: r.plan?.reply ?? null }))
}

const inUse = (takes: { id: string; status: string; hash: string | null }[], hash: string) => takes.filter((t) => t.status === 'ready' && t.hash === hash).at(-1)?.id ?? null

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
 * until its chat is not busy. With nothing selected, the slide as it is in the carousel is the take to start from.
 */
export async function askForTakes(
  actor: Actor,
  input: z.input<typeof askForTakesInput>,
): Promise<{ ok: true; requestId: string; parentTakeIds: string[] } | { ok: false; error: 'not_found' | 'not_draft' | 'take_not_ready' }> {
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
  return { ok: true, requestId: request.id, parentTakeIds: request.parentTakeIds }
}

export const askGlendyInput = z.object({
  carouselId: z.string().min(1),
  /** The client's id for this ask. The same key again returns the first ask. */
  requestKey: z.uuid(),
  text: z.string().trim().min(1).max(1000),
})

/**
 * The creator says something to Glendy in the editor's chat, with no slide open. Saves the ask and starts Glendy's
 * answer, which works out the slides it means and starts a round on each. `slideIds` is empty until then: poll
 * getCarouselChat for the turn with this id, and open the first of its rounds' slides.
 */
export async function askGlendy(
  actor: Actor,
  input: z.input<typeof askGlendyInput>,
): Promise<{ ok: true; askId: string; status: TakeRequestStatus; slideIds: string[] } | { ok: false; error: 'not_found' | 'not_draft' }> {
  const { carouselId, requestKey, text } = askGlendyInput.parse(input)
  const draft = await ownedDraft(actor, carouselId)
  if (!draft.ok) return draft
  const byKey = () => db.select().from(carouselAsk).where(and(eq(carouselAsk.carouselId, carouselId), eq(carouselAsk.requestKey, requestKey))).get()
  let ask = await byKey()
  if (!ask) {
    await db
      .insert(carouselAsk)
      .values({ id: newId('ca'), carouselId, requestKey, text, status: 'planning', model: DRAFT_MODEL, createdByUserId: actor.userId })
      .onConflictDoNothing()
    ask = await byKey()
    if (!ask) throw new Error(`ask ${requestKey} was not saved`)
  }
  if (ask.status === 'planning') await startOnce(env.CAROUSEL_ASK, ask.id, { askId: ask.id })
  return { ok: true, askId: ask.id, status: ask.status, slideIds: ask.plan?.slides.map((s) => s.slideId) ?? [] }
}

/** The carousel's chat, and every take of it with its slide id and hash. */
async function readChat(actor: Actor, carouselId: string, doc: CarouselDoc) {
  const [takeRows, requests, asks, conversation, hashes, asked] = await Promise.all([
    db
      .select({ ...TAKE_VIEW, slideId: slideTake.slideId, hash: slideTake.contentHash })
      .from(slideTake)
      .where(eq(slideTake.carouselId, carouselId))
      .orderBy(asc(slideTake.createdAt), OLDEST_ROW),
    requestsOf(carouselId),
    asksOf(carouselId),
    getCarouselConversation(actor, { conversationId: draftConversationId(carouselId) }),
    Promise.all(doc.slides.map(slideHash)),
    questionsOf(carouselId),
  ])
  const planning = new Set(asks.flatMap((a) => (a.status === 'planning' ? [a.id] : [])))
  // Questions whose ask is over, or the draft's once it is written, wait for nothing: no answer came.
  const questions = asked.map(({ attempt: _attempt, ...q }) => (q.status === 'waiting' && !(q.askId && planning.has(q.askId)) ? { ...q, status: 'expired' as const } : q))
  const asking = new Set(questions.flatMap((q) => (q.status === 'waiting' && q.askId ? [q.askId] : [])))
  const inUseIds = new Set(doc.slides.map((s, i) => inUse(takeRows.filter((t) => t.slideId === s.id), hashes[i])))
  const slideAsks = requests.map((r) => ({ requestId: r.id, slideId: r.slideId, text: r.text, parentTakeIds: r.parentTakeIds, createdAt: r.createdAt }))
  const numbers = roundNumbers(slideAsks, takeRows)
  const roundOf = (r: (typeof requests)[number]) => ({
    requestId: r.id,
    slideId: r.slideId,
    number: numbers.get(r.id) ?? null,
    takes: takeRows
      .filter((t) => t.requestId === r.id)
      .map((t) => ({ id: t.id, slideId: t.slideId, name: t.name, status: t.status, slide: t.status === 'ready' ? t.slide : null, inUse: inUseIds.has(t.id) })),
  })
  const turn = (r: (typeof requests)[number] | (typeof asks)[number], slideId: string | null, rounds: TurnView['rounds']): TurnView => ({
    id: r.id,
    slideId,
    text: r.text,
    parentTakeIds: 'parentTakeIds' in r ? r.parentTakeIds : [],
    status: r.status,
    reply: r.plan?.reply ?? null,
    errorCode: r.errorCode,
    createdAt: r.createdAt,
    rounds,
  })
  const turns = [
    ...asks.map((a) => turn(a, null, requests.filter((r) => r.askId === a.id).map(roundOf))),
    ...requests.filter((r) => r.askId === null).map((r) => turn(r, r.slideId, [roundOf(r)])),
  ].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  const writing = new Set([...requests.filter((r) => r.status === 'planning').map((r) => r.slideId), ...takeRows.filter((t) => t.status === 'writing').map((t) => t.slideId)])
  const chat: ChatView = {
    messages: conversation.ok ? conversation.messages : [],
    turns,
    writing: doc.slides.flatMap((s) => (writing.has(s.id) ? [s.id] : [])),
    questions,
    busy: [...planning].some((id) => !asking.has(id)) || writing.size > 0,
  }
  return { chat, takeRows, slideAsks, hashes }
}

export const getCarouselChatInput = z.object({ carouselId: z.string().min(1) })

/** The carousel's chat with Glendy: the conversation that wrote the draft, then every ask since and what came of it. */
export async function getCarouselChat(actor: Actor, input: z.infer<typeof getCarouselChatInput>): Promise<{ ok: true; chat: ChatView } | { ok: false; error: 'not_found' }> {
  const row = await owned(actor, input.carouselId)
  if (!row?.doc) return { ok: false, error: 'not_found' }
  return { ok: true, chat: (await readChat(actor, row.id, row.doc)).chat }
}

export const getSlideTakesInput = z.object({ carouselId: z.string().min(1), slideId: Id })

/** Everything the focus room shows for one slide: the carousel's chat, the slide's takes and rounds, and which take is in use. */
export async function getSlideTakes(actor: Actor, input: z.infer<typeof getSlideTakesInput>): Promise<({ ok: true } & SlideTakes) | { ok: false; error: 'not_found' }> {
  const row = await owned(actor, input.carouselId)
  const at = row?.doc?.slides.findIndex((s) => s.id === input.slideId) ?? -1
  if (!row?.doc || at < 0) return { ok: false, error: 'not_found' }
  const slide = row.doc.slides[at]
  const { chat, takeRows, slideAsks, hashes } = await readChat(actor, row.id, row.doc)
  const mine = takeRows.filter((t) => t.slideId === slide.id)
  const takes: TakeView[] = mine.map(({ hash: _hash, slideId: _slideId, ...t }) => takeView(t))
  return {
    ok: true,
    carousel: { id: row.id, conversionId: row.conversionId, aspect: row.doc.aspect, revision: row.revision },
    strip: row.doc.slides.map((s) => ({ slideId: s.id, slide: s })),
    slideId: slide.id,
    takes,
    rounds: roundsOf(slide.id, slideAsks, takes),
    chat,
    inUseTakeId: inUse(mine, hashes[at]),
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

/** The transcript and the newest uploads, for Glendy to pick photos from. */
async function photoChoices(actor: Actor, c: { conversionId: string; brandId: string }): Promise<PhotoChoices> {
  const [lines, uploads] = await Promise.all([transcriptOf(c.conversionId), listBrandAssets(actor, { brandId: c.brandId, kind: 'photo', limit: 30 })])
  return { lines, uploads: uploads.ok ? uploads.assets.map((a) => ({ uploadId: a.id, name: a.name })) : [] }
}

export type CarouselAskParams = { askId: string }

/** The ask as its Workflow needs it, with the carousel's slides, or null unless it is planning. */
export async function askForRun(askId: string) {
  const ask = await db.select().from(carouselAsk).where(eq(carouselAsk.id, askId)).get()
  if (ask?.status !== 'planning') return null
  const row = await db.select({ doc: carousel.doc, conversionId: carousel.conversionId, brandId: carousel.brandId }).from(carousel).where(eq(carousel.id, ask.carouselId)).get()
  if (!row?.doc) return null
  return { id: ask.id, carouselId: ask.carouselId, conversionId: row.conversionId, brandId: row.brandId, requestKey: ask.requestKey, userId: ask.createdByUserId, text: ask.text, doc: row.doc }
}

type AskRun = NonNullable<Awaited<ReturnType<typeof askForRun>>>

/** The fresh context of each turn of the loop: the chat so far, the carousel as it is now, the transcript and the uploads. */
async function contextOf(run: AskRun) {
  const c = { id: run.carouselId, conversionId: run.conversionId, brandId: run.brandId }
  const row = await db.select({ doc: carousel.doc }).from(carousel).where(eq(carousel.id, run.carouselId)).get()
  const doc = row?.doc ?? run.doc
  const [turns, view, photos] = await Promise.all([chatHistory(run.carouselId, run.id), agentView(c, doc), photoChoices({ userId: run.userId }, c)])
  return askContext({ turns, slides: doc.slides, view, photos })
}

/** Opens the ask's conversation with the creator's words as message 0. Again, it changes nothing. */
export async function openAsk(run: AskRun) {
  const id = askConversationId(run.id)
  await db.batch([
    db.insert(carouselConversation).values({ id, carouselId: run.carouselId, title: run.text.slice(0, 80), createdByUserId: run.userId }).onConflictDoNothing(),
    db
      .insert(carouselMessage)
      .values({ id: crypto.randomUUID(), conversationId: id, seq: 0, role: 'user', content: [{ role: 'user', content: [{ type: 'text', content: run.text }] }] })
      .onConflictDoNothing(),
  ])
}

/** A uuid made from `seed`, the same every time, for a batch id a retried step sends again. */
const uuidFrom = async (seed: string) => {
  const h = await sha256(seed)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

const invalidInput = (error: z.ZodError) => ({ ok: false, error: 'invalid_input', issues: error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) })
const slidesNow = async (carouselId: string) => (await db.select({ doc: carousel.doc }).from(carousel).where(eq(carousel.id, carouselId)).get())?.doc?.slides ?? []
const roundKey = (run: AskRun, callId: string) => `${run.requestKey}.${callId}.`

/**
 * Starts a round on each slide, from the slide as it is now: the Original as in askForTakes and a take_request with
 * the ask's id, its takes planned already, and the style it is written in. Ids come from the ask and the call, so a
 * retry starts each once.
 */
async function startRounds(run: AskRun, callId: string, rounds: { slide: Slide; takes: { name: string; direction: string }[] }[], styleId: string | null = null) {
  const rows = await Promise.all(
    rounds.map(async ({ slide, takes }) => {
      const parentId = await ensureCurrentTake(run.carouselId, slide)
      return {
        id: `tr_${(await sha256(`${run.id}.${callId}.${slide.id}`)).slice(0, 20)}`,
        carouselId: run.carouselId,
        slideId: slide.id,
        askId: run.id,
        styleId,
        requestKey: `${roundKey(run, callId)}${slide.id}`,
        text: run.text,
        parentTakeIds: [parentId],
        status: 'planning' as const,
        plan: { reply: '', groups: [{ parentId, takes }] },
        model: DRAFT_MODEL,
        createdByUserId: run.userId,
      }
    }),
  )
  const [first, ...rest] = rows.map((r) => db.insert(takeRequest).values(r).onConflictDoNothing())
  await db.batch([first, ...rest])
  await startRequests(rows.map((r) => r.id))
}

/** make_versions: a round of the versions the call names on each slide it names. */
async function makeVersions(run: AskRun, callId: string, raw: unknown) {
  const parsed = MakeVersionsInput.safeParse(raw)
  if (!parsed.success) return invalidInput(parsed.error)
  const slides = await slidesNow(run.carouselId)
  const plan = clampPlan({ reply: '', groups: parsed.data.slides.map((s) => ({ parent: s.slide, takes: s.takes })) }, slides.map((s) => s.id))
  if (!plan?.groups.length) return { ok: false, error: 'slide_not_found' }
  await startRounds(run, callId, plan.groups.map((g) => ({ slide: slides.find((s) => s.id === g.parentId) as Slide, takes: g.takes })))
  return { ok: true, slides: plan.groups.map((g) => ({ slideId: g.parentId, versions: g.takes.map((t) => t.name) })) }
}

/** What restyle_carousel answers while its versions are written: the Workflow waits and runs the call again. */
export const RESTYLING = Symbol('restyling')

/**
 * restyle_carousel: one version of every slide in the creator's style, then each ready one in the carousel, all as one
 * revision. The first call starts a round on each slide. Each call after it answers RESTYLING while a take is writing,
 * up to RESTYLE_WAIT_MS, then puts in every version that is ready, unless its slide changed meanwhile. Ids and the
 * batch come from the ask and the call, so a retried step applies it once.
 */
async function restyle(run: AskRun, callId: string, raw: unknown) {
  const parsed = RestyleInput.safeParse(raw)
  if (!parsed.success) return invalidInput(parsed.error)
  const started = (await db.select().from(takeRequest).where(eq(takeRequest.askId, run.id))).filter((r) => r.requestKey.startsWith(roundKey(run, callId)))
  if (started.length === 0) {
    const match = matchStyle(await brandStyles(run.brandId), parsed.data.style)
    if (!match.ok) return match
    const slides = await slidesNow(run.carouselId)
    if (slides.length === 0) return { ok: false, error: 'slide_not_found' }
    await startRounds(run, callId, slides.map((slide) => ({ slide, takes: [{ name: match.style.title, direction: restyleDirection(match.style.title) }] })), match.style.id)
    return RESTYLING
  }
  const [takes, parents, style] = await Promise.all([
    db.select({ requestId: slideTake.requestId, status: slideTake.status, slide: slideTake.slide, hash: slideTake.contentHash }).from(slideTake).where(inArray(slideTake.requestId, started.map((r) => r.id))),
    db.select({ id: slideTake.id, hash: slideTake.contentHash }).from(slideTake).where(inArray(slideTake.id, started.map((r) => r.parentTakeIds[0]))),
    db.select({ title: carouselStyle.title }).from(carouselStyle).where(eq(carouselStyle.id, started[0].styleId ?? '')).get(),
  ])
  // A step that died after saving the rounds may not have started them all.
  await startRequests(started.flatMap((r) => (r.status === 'planning' ? [r.id] : [])))
  const slides = await slidesNow(run.carouselId)
  // A slide deleted meanwhile is never written, so it holds nothing up.
  const live = started.filter((r) => slides.some((s) => s.id === r.slideId))
  const writing = live.some((r) => r.status === 'planning' || takes.some((t) => t.requestId === r.id && t.status === 'writing'))
  if (writing && Date.now() - Math.min(...started.map((r) => r.createdAt.getTime())) < RESTYLE_WAIT_MS) return RESTYLING
  const hashes = await Promise.all(slides.map(slideHash))
  const outcomes = started.map((r) => {
    const at = slides.findIndex((s) => s.id === r.slideId)
    const take = takes.find((t) => t.requestId === r.id && t.status === 'ready')
    const parentHash = parents.find((p) => p.id === r.parentTakeIds[0])?.hash
    if (at < 0) return { number: null, use: null }
    if (!take?.slide) return { number: at + 1, use: null, ...(r.status === 'planning' || takes.some((t) => t.requestId === r.id && t.status === 'writing') ? { unfinished: true } : { failed: true }) }
    // A slide the creator changed meanwhile keeps their change; one that already shows the version is a retry.
    if (hashes[at] !== parentHash && hashes[at] !== take.hash) return { number: at + 1, use: null, changed: true }
    return { number: at + 1, use: take.slide }
  })
  const ops = outcomes.flatMap((o) => (o.use ? [{ op: 'slide.replace' as const, slideId: o.use.id, slide: o.use }] : []))
  const numbers = (pick: (o: (typeof outcomes)[number]) => unknown) => outcomes.flatMap((o) => (o.number !== null && pick(o) ? [o.number] : [])).sort((a, b) => a - b)
  const result = { style: style?.title ?? parsed.data.style, restyled: numbers((o) => o.use), failed: numbers((o) => 'failed' in o), unfinished: numbers((o) => 'unfinished' in o), changed: numbers((o) => 'changed' in o) }
  if (ops.length === 0) return { ok: false, error: 'restyle_failed', ...result }
  const applied = await applyCarouselOps({ userId: run.userId }, { carouselId: run.carouselId, batchId: await uuidFrom(`${run.id}.${callId}.use`), ops })
  return applied.ok ? { ok: true, ...result, revision: applied.revision } : applied
}

type ChatResult = { content: (TextPart | StoredImage)[]; error?: string }

/** A tool's result as the model reads it: its JSON, and an error when it failed. */
const answered = (result: unknown): ChatResult => {
  const text = JSON.stringify(result)
  return { content: [{ type: 'text', content: text }], ...((result as { ok?: unknown } | null)?.ok === false && { error: text }) }
}

/** Runs one of the chat's tool calls as the creator, on the ask's carousel. */
async function runChatCall(run: AskRun, call: ToolCall, calls: ToolCall[]): Promise<ChatResult | typeof RESTYLING> {
  if (call.name === 'make_versions') return answered(await makeVersions(run, call.id, call.input))
  if (call.name === 'restyle_carousel') {
    const result = await restyle(run, call.id, call.input)
    return result === RESTYLING ? result : answered(result)
  }
  if (call.name === 'list_styles' || call.name === 'get_style') {
    const input = GetStyleInput.safeParse(call.input)
    if (call.name === 'get_style' && !input.success) return answered(invalidInput(input.error))
    const answer = await styleAnswer(run.brandId, call.name === 'get_style' ? input.data?.styleId : undefined)
    return answer.ok ? { content: answer.content } : { content: [{ type: 'text', content: answer.text }], error: answer.text }
  }
  if (call.name === ASK_QUESTIONS) return answered({ ok: false, error: notAsked(call, calls) })
  const input = typeof call.input === 'object' && call.input !== null ? call.input : {}
  return answered(await runTool({ userId: run.userId }, call.name, { ...input, carouselId: run.carouselId, batchId: await uuidFrom(`${run.id}.${call.id}`) }, { askId: run.id, text: run.text }))
}

/**
 * One turn of the ask's loop: asks the model unless the newest answer still has calls to run, runs them, and saves
 * each result as it comes, so a retried step runs no call twice. `done` once Glendy answers without calling a tool,
 * `restyling` while a restyle's versions are written: run the turn again later and it goes on from that call.
 */
export async function askTurn(run: AskRun, turn: number): Promise<{ done: boolean; waiting?: string; restyling?: boolean }> {
  const conversationId = askConversationId(run.id)
  const history = await conversationMessages(conversationId)
  const last = history.at(-1)
  if (!last) return { done: true }
  // The newest answer, unless every call in it has its result saved after it.
  const previous = history.at(-2)
  let results = last.role === 'user' ? last.content : []
  let answer: StoredMessage | undefined =
    last.role === 'assistant' ? last : previous?.role === 'assistant' && toolCalls(previous).some((c) => !results.some((r) => r.toolCallId === c.id)) ? previous : undefined
  if (!answer) {
    const reply = await askDraftModel(askRequest(run.id, await contextOf(run), history), undefined, CHAT_LOOP)
    console.log('Ask turn', { askId: run.id, turn, finish: reply.finishReason, usage: reply.usage })
    if (reply.finishReason === 'content_filter') throw new AiFailure('takes_failed', 'the model declined to answer')
    if (reply.finishReason === 'length') {
      await saveMessage(conversationId, { seq: last.seq + 1, role: 'user', content: [note('Your answer was cut off at the length limit, so none of it was kept. Answer again, shorter.')] })
      return { done: false }
    }
    answer = { seq: last.seq + 1, role: 'assistant', content: reply.messages }
    await saveMessage(conversationId, answer)
    results = []
  }
  const { seq } = answer
  const calls = toolCalls(answer)
  if (calls.length === 0) return { done: true }
  const waiting = await openQuestions({ carouselId: run.carouselId, conversationId, seq, askId: run.id, attempt: null }, calls)
  if (waiting) return { done: false, waiting }
  for (const call of calls) {
    if (results.some((r) => r.toolCallId === call.id)) continue
    const result = await runChatCall(run, call, calls)
    if (result === RESTYLING) return { done: false, restyling: true }
    results = [...results, { role: 'tool', toolCallId: call.id, ...result }]
    if (turn === MAX_ASK_TURNS - 1 && call === calls.at(-1)) results.push(note('This is your last turn: answer the creator now, without tools.'))
    await saveMessage(conversationId, { seq: seq + 1, role: 'user', content: results })
  }
  return { done: false }
}

/** Ends the ask: Glendy's last words are its reply, and its slides are the ones it made versions of. */
export async function finishAsk(run: AskRun) {
  const [history, requests] = await Promise.all([
    conversationMessages(askConversationId(run.id)),
    db.select({ slideId: takeRequest.slideId, plan: takeRequest.plan }).from(takeRequest).where(eq(takeRequest.askId, run.id)).orderBy(asc(takeRequest.createdAt), OLDEST_ROW),
  ])
  const said = history.flatMap((r) => (r.role === 'assistant' ? r.content.flatMap((m) => (typeof m.content === 'string' && m.content.trim() ? [m.content.trim()] : [])) : []))
  const plan: AskPlan = { reply: said.at(-1) ?? '', slides: requests.map((r) => ({ slideId: r.slideId, takes: r.plan?.groups[0]?.takes ?? [] })) }
  await db.update(carouselAsk).set({ status: 'planned', plan }).where(and(eq(carouselAsk.id, run.id), eq(carouselAsk.status, 'planning')))
}

export async function startRequests(requestIds: string[]) {
  await Promise.all(requestIds.map((requestId) => startOnce(env.TAKE_REQUEST, requestId, { requestId })))
}

/** Ends a planning ask from the editor as failed. */
export async function failAsk(askId: string, code: TakeError) {
  await db.update(carouselAsk).set({ status: 'failed', errorCode: code }).where(and(eq(carouselAsk.id, askId), eq(carouselAsk.status, 'planning')))
}

export type TakeRequestParams = { requestId: string }
export type TakeParams = { takeId: string; attempt: number }

/** The request as its Workflow needs it, with its carousel's place for the slide, or null unless it is planning. */
export async function requestForRun(requestId: string) {
  const request = await db.select().from(takeRequest).where(eq(takeRequest.id, requestId)).get()
  if (request?.status !== 'planning') return null
  const row = await db.select({ doc: carousel.doc, conversionId: carousel.conversionId, brandId: carousel.brandId }).from(carousel).where(eq(carousel.id, request.carouselId)).get()
  const at = row?.doc?.slides.findIndex((s) => s.id === request.slideId) ?? -1
  if (!row?.doc || at < 0) return null
  return {
    id: request.id,
    carouselId: request.carouselId,
    conversionId: row.conversionId,
    brandId: row.brandId,
    userId: request.createdByUserId,
    slideId: request.slideId,
    text: request.text,
    parentTakeIds: request.parentTakeIds,
    slideNumber: at + 1,
    slideCount: row.doc.slides.length,
  }
}

type RequestRun = NonNullable<Awaited<ReturnType<typeof requestForRun>>>

/**
 * Glendy's answer to the ask: its words and the takes to write. The model is paid per call, so a stored plan is
 * returned instead of asking again.
 */
export async function planRequest(run: RequestRun): Promise<RoundPlan> {
  const stored = await db.select({ plan: takeRequest.plan }).from(takeRequest).where(eq(takeRequest.id, run.id)).get()
  if (stored?.plan) return stored.plan
  const [parents, earlier, photos] = await Promise.all([
    db.select({ id: slideTake.id, name: slideTake.name, slide: slideTake.slide }).from(slideTake).where(inArray(slideTake.id, run.parentTakeIds)),
    chatHistory(run.carouselId, run.id),
    photoChoices({ userId: run.userId }, run),
  ])
  const ordered = run.parentTakeIds.flatMap((id) => {
    const parent = parents.find((p) => p.id === id)
    return parent?.slide ? [{ ...parent, slide: parent.slide }] : []
  })
  const raw = await askTool({
    model: DRAFT_MODEL,
    ...PLAN_TOOL,
    system: PLAN_SYSTEM,
    maxTokens: 2000,
    failure: 'takes_failed',
    content: planContent({
      turns: earlier,
      slideNumber: run.slideNumber,
      slideCount: run.slideCount,
      parents: ordered,
      ask: run.text,
      photos,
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
    .select({
      carouselId: slideTake.carouselId,
      brandId: carousel.brandId,
      conversionId: carousel.conversionId,
      userId: brand.ownerUserId,
      doc: carousel.doc,
      parentId: slideTake.parentTakeId,
      requestId: slideTake.requestId,
      name: slideTake.name,
      direction: slideTake.direction,
    })
    .from(slideTake)
    .innerJoin(carousel, eq(carousel.id, slideTake.carouselId))
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(writing(takeId, attempt))
    .get()
  if (!take?.doc || !take.parentId || !take.requestId) return null
  const [parent, request, siblings] = await Promise.all([
    db.select({ slide: slideTake.slide }).from(slideTake).where(eq(slideTake.id, take.parentId)).get(),
    db.select({ text: takeRequest.text, styleId: takeRequest.styleId }).from(takeRequest).where(eq(takeRequest.id, take.requestId)).get(),
    db.select({ id: slideTake.id, name: slideTake.name }).from(slideTake).where(eq(slideTake.requestId, take.requestId)),
  ])
  if (!parent?.slide || !request) return null
  return {
    takeId,
    attempt,
    carouselId: take.carouselId,
    brandId: take.brandId,
    conversionId: take.conversionId,
    userId: take.userId,
    aspect: take.doc.aspect,
    parentId: take.parentId,
    parent: parent.slide,
    ask: request.text,
    styleId: request.styleId,
    name: take.name,
    direction: take.direction ?? '',
    siblings: siblings.filter((s) => s.id !== takeId).map((s) => s.name),
  }
}

type TakeRun = NonNullable<Awaited<ReturnType<typeof takeForRun>>>

const savedSlide = async (run: TakeRun) => (await db.select({ slide: slideTake.slide }).from(slideTake).where(writing(run.takeId, run.attempt)).get())?.slide ?? null

/** The photos the take's layers name, looked up for buildTake. */
const takePhotos = (run: TakeRun, layers: TakeLayers) => resolvePhotos({ userId: run.userId }, { id: run.carouselId, conversionId: run.conversionId, brandId: run.brandId }, layers.flatMap((l) => (l.photo ? [l.photo] : [])))

const storedImage = async (key: string) => {
  const object = await env.MEDIA.get(key)
  return object ? new Uint8Array(await object.arrayBuffer()) : null
}

/** The style a restyle writes in, as get_style shows it, with each reference image read from R2. Null when it is gone. */
async function styleContent(brandId: string, styleId: string): Promise<ToolContent[] | null> {
  const style = await styleSnapshot(brandId, styleId)
  if (!style) return null
  const parts = await Promise.all(
    // shortcut: the first 4 references go to each slide's writer, uncached; send more, or cache them, if restyles look off-style.
    styleParts(style, (await styleReferences(style)).slice(0, 4)).map(async (p): Promise<ToolContent[]> => {
      if (p.type === 'text') return [{ type: 'text', text: p.content }]
      const bytes = await storedImage(p.source.key)
      return bytes ? [{ type: 'image', source: { type: 'base64', media_type: p.source.mimeType, data: Buffer.from(bytes).toString('base64') } }] : []
    }),
  )
  return parts.flat()
}

/**
 * Has the model write the take from its parent, saving the layers written so far as `preview` each time one is
 * complete. The slide replaces the preview in one write. A slide this attempt already saved is kept instead of paying
 * again.
 */
export async function writeTakeSlide(run: TakeRun) {
  if (await savedSlide(run)) return
  const [parentImage, style] = await Promise.all([storedImage(takeImageKey(run.brandId, run.carouselId, run.parentId)), run.styleId ? styleContent(run.brandId, run.styleId) : null])
  if (run.styleId && !style) throw new AiFailure('takes_failed', `the style ${run.styleId} is gone`)
  const build = (layers: TakeLayers) => sanitizeSlide(buildTake(run.parent, layers, run.aspect, `${run.takeId}${run.attempt}w`))
  const unsaved = and(writing(run.takeId, run.attempt), isNull(slideTake.slide))
  const previews = throttledSaves(
    (preview: Slide) =>
      db.update(slideTake).set({ preview }).where(unsaved).then(
        () => undefined,
        (error: unknown) => console.error('Take preview save failed', { takeId: run.takeId, error: String(error) }),
      ),
    0,
  )
  const { layers } = await askTool({
    model: DRAFT_MODEL,
    ...WRITE_TOOL,
    system: WRITE_SYSTEM,
    maxTokens: 16_000,
    failure: 'takes_failed',
    content: writeContent({ aspect: run.aspect, parent: run.parent, parentImage, style, ask: run.ask, name: run.name, direction: run.direction, siblings: run.siblings }),
    onArgs: (json) =>
      previews.check(true, () => {
        const value = build(streamedLayers(parsePartialJSON(json)))
        return { value, key: String(value.layers.length) }
      }),
  }).finally(previews.done)
  const slide = sanitizeSlide(buildTake(run.parent, layers, run.aspect, `${run.takeId}${run.attempt}w`, await takePhotos(run, layers)))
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
  const fixed = layers?.length ? sanitizeSlide(buildTake(written, layers, run.aspect, `${run.takeId}${run.attempt}c`, await takePhotos(run, layers))) : null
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
