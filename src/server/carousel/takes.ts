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
import { clampPlan, roundNumbers, roundsOf, sha256, slideHash, takeWork, uuidFrom, type AskPlan, type ChatView, type RoundPlan, type SlideTakes, type SlideWork, type TakeView, type TurnView } from '#/lib/takes'
import { captureServerException } from '#/server/posthog'
import { chargeAiCall } from '#/server/billing/ai-charges'
import { hostedAiEnabled } from '#/server/billing/flags'
import { GLENDY_ACTOR } from '#/lib/agent-actor'
import { hasWalletFunds } from '#/server/billing/wallet'
import { db } from '#/server/db/client'
import { brand, carousel, carouselAsk, carouselConversation, carouselMessage, slideTake, takeRequest } from '#/server/db/schema'
import { listBrandAssets } from '#/server/library/assets'
import { instanceId, startOnce } from '#/server/workflows'
import { AiFailure, askDraftModel, askToolWithUsage, CHAT_LOOP, DRAFT_MODEL } from './ai'
import { readImages, styleAnswer } from './analysis'
import { screenshotPages } from './browser'
import { askConversationId, askOpening, askRequest, MakeVersionsInput, MAX_ASK_TURNS, READS_ANY_CAROUSEL } from './ask-agent'
import { owned, ownedDraft, sanitizeSlide } from './carousels'
import { notifyCarousel } from './live-room'
import { conversationMessages, draftConversationId, getCarouselConversation, note, saveMessage, toolCalls, type StoredImage, type StoredMessage, type ToolCall } from './conversations'
import { notAsked, openQuestions, questionsOf } from './questions'
import { askImageKey, takeImageKey } from './keys'
import { takeRenderUrl } from './render'
import { type PhotoChoices, buildTake, CHECK_TOOL, checkContent, PLAN_SYSTEM, PLAN_TOOL, planContent, streamedLayers, WRITE_SYSTEM, WRITE_TOOL, writeContent, type TakeLayers } from './take-agent'
import { throttledSaves } from './throttle'
import { isImageResult, resolvePhotos, runTool, transcriptOf } from './tools'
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
): Promise<{ ok: true; requestId: string; parentTakeIds: string[] } | { ok: false; error: 'not_found' | 'not_draft' | 'take_not_ready' | 'insufficient_funds' | 'hosted_ai_disabled' }> {
  const { carouselId, slideId, requestKey, text, parentTakeIds } = askForTakesInput.parse(input)
  if (!hostedAiEnabled()) return { ok: false, error: 'hosted_ai_disabled' }
  const draft = await ownedDraft(actor, carouselId)
  if (!draft.ok) return draft
  const slide = draft.row.doc.slides.find((s) => s.id === slideId)
  if (!slide) return { ok: false, error: 'not_found' }
  const byKey = () => db.select().from(takeRequest).where(and(eq(takeRequest.carouselId, carouselId), eq(takeRequest.requestKey, requestKey))).get()
  let request = await byKey()
  if (!request) {
    if (!(await hasWalletFunds(actor))) return { ok: false, error: 'insufficient_funds' }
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
    await notifyCarousel(carouselId, { type: 'chat' })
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
): Promise<{ ok: true; askId: string; status: TakeRequestStatus; slideIds: string[] } | { ok: false; error: 'not_found' | 'not_draft' | 'insufficient_funds' | 'hosted_ai_disabled' }> {
  const { carouselId, requestKey, text } = askGlendyInput.parse(input)
  if (!hostedAiEnabled()) return { ok: false, error: 'hosted_ai_disabled' }
  const draft = await ownedDraft(actor, carouselId)
  if (!draft.ok) return draft
  const byKey = () => db.select().from(carouselAsk).where(and(eq(carouselAsk.carouselId, carouselId), eq(carouselAsk.requestKey, requestKey))).get()
  let ask = await byKey()
  if (!ask) {
    if (!(await hasWalletFunds(actor))) return { ok: false, error: 'insufficient_funds' }
    await db
      .insert(carouselAsk)
      .values({ id: newId('ca'), carouselId, requestKey, text, status: 'planning', model: DRAFT_MODEL, createdByUserId: actor.userId })
      .onConflictDoNothing()
    ask = await byKey()
    if (!ask) throw new Error(`ask ${requestKey} was not saved`)
    await notifyCarousel(carouselId, { type: 'chat' })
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
    requestKey: r.requestKey,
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
  const planningSlides = new Set(requests.filter((r) => r.status === 'planning').map((r) => r.slideId))
  const writing = doc.slides.flatMap((s): SlideWork[] => {
    const take = takeRows.find((t) => t.slideId === s.id && t.status === 'writing')
    if (take) return [{ slideId: s.id, takeId: take.id, slide: take.slide ?? take.preview, doing: takeWork(take) ?? 'writing' }]
    return planningSlides.has(s.id) ? [{ slideId: s.id, takeId: null, slide: null, doing: 'writing' }] : []
  })
  const chat: ChatView = {
    messages: conversation.ok ? conversation.messages : [],
    turns,
    writing,
    questions,
    busy: [...planning].some((id) => !asking.has(id)) || planningSlides.size > 0 || takeRows.some((t) => t.status === 'writing'),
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
): Promise<{ ok: true; take: TakeView } | { ok: false; error: 'not_found' | 'not_draft' | 'not_failed' | 'insufficient_funds' | 'hosted_ai_disabled' }> {
  if (!hostedAiEnabled()) return { ok: false, error: 'hosted_ai_disabled' }
  const take = await ownedTake(actor, input.takeId)
  if (!take) return { ok: false, error: 'not_found' }
  if (take.carouselStatus !== 'draft') return { ok: false, error: 'not_draft' }
  if (take.status === 'ready') return { ok: false, error: 'not_failed' }
  if (take.status === 'failed') {
    if (!(await hasWalletFunds(actor))) return { ok: false, error: 'insufficient_funds' }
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

/** The ask as its Workflow needs it, or null unless it is planning on a drafted carousel. */
export async function askForRun(askId: string) {
  const ask = await db.select().from(carouselAsk).where(eq(carouselAsk.id, askId)).get()
  if (ask?.status !== 'planning') return null
  const row = await db.select({ doc: carousel.doc, brandId: carousel.brandId }).from(carousel).where(eq(carousel.id, ask.carouselId)).get()
  if (!row?.doc) return null
  return { id: ask.id, carouselId: ask.carouselId, brandId: row.brandId, requestKey: ask.requestKey, userId: ask.createdByUserId, text: ask.text, askedAt: ask.createdAt }
}

type AskRun = NonNullable<Awaited<ReturnType<typeof askForRun>>>

/** Opens the ask's conversation with the chat before it and the creator's words as message 0. Again, it changes nothing. */
export async function openAsk(run: AskRun) {
  const id = askConversationId(run.id)
  const opening = askOpening(await chatHistory(run.carouselId, run.id), run.askedAt, run.text)
  await db.batch([
    db.insert(carouselConversation).values({ id, carouselId: run.carouselId, title: run.text.slice(0, 80), createdByUserId: run.userId }).onConflictDoNothing(),
    db
      .insert(carouselMessage)
      .values({ id: crypto.randomUUID(), conversationId: id, seq: 0, role: 'user', content: [{ role: 'user', content: opening }] })
      .onConflictDoNothing(),
  ])
}

const invalidInput = (error: z.ZodError) => ({ ok: false, error: 'invalid_input', issues: error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) })
const slidesNow = async (carouselId: string) => (await db.select({ doc: carousel.doc }).from(carousel).where(eq(carousel.id, carouselId)).get())?.doc?.slides ?? []

/**
 * Starts a round on each slide, from the slide as it is now: the Original as in askForTakes and a take_request with
 * the ask's id, its takes planned already. Ids come from the ask and the call, so a
 * retry starts each once.
 */
async function startRounds(run: AskRun, callId: string, rounds: { slide: Slide; takes: { name: string; direction: string }[] }[]) {
  const rows = await Promise.all(
    rounds.map(async ({ slide, takes }) => {
      const parentId = await ensureCurrentTake(run.carouselId, slide)
      return {
        id: `tr_${(await sha256(`${run.id}.${callId}.${slide.id}`)).slice(0, 20)}`,
        carouselId: run.carouselId,
        slideId: slide.id,
        askId: run.id,
        requestKey: `${run.requestKey}.${callId}.${slide.id}`,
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
  await notifyCarousel(run.carouselId, { type: 'chat' })
  await startRequests(rows.map((r) => r.id))
  return rows.map((r) => r.id)
}

/** make_versions: a round of the versions the call names on each slide it names. */
async function makeVersions(run: AskRun, callId: string, raw: unknown) {
  const parsed = MakeVersionsInput.safeParse(raw)
  if (!parsed.success) return invalidInput(parsed.error)
  const slides = await slidesNow(run.carouselId)
  const plan = clampPlan({ reply: '', groups: parsed.data.slides.map((s) => ({ parent: s.slide, takes: s.takes })) }, slides.map((s) => s.id))
  if (!plan?.groups.length) return { ok: false, error: 'slide_not_found' }
  const requestIds = await startRounds(run, callId, plan.groups.map((g) => ({ slide: slides.find((s) => s.id === g.parentId) as Slide, takes: g.takes })))
  return {
    ok: true,
    slides: plan.groups.map((g, at) => ({ slideId: g.parentId, versions: g.takes.map((t, i) => ({ takeId: planTakeId(requestIds[at], 0, i), name: t.name })) })),
  }
}

type ChatResult = { content: (TextPart | StoredImage)[]; error?: string }

/** A tool's result as the model reads it: its JSON, and an error when it failed. */
const answered = (result: unknown): ChatResult => {
  const text = JSON.stringify(result)
  return { content: [{ type: 'text', content: text }], ...((result as { ok?: unknown } | null)?.ok === false && { error: text }) }
}

/** Runs one of the chat's tool calls as the creator, on the ask's carousel. */
async function runChatCall(run: AskRun, call: ToolCall, calls: ToolCall[]): Promise<ChatResult> {
  if (call.name === 'make_versions') return answered(await makeVersions(run, call.id, call.input))
  if (call.name === 'list_styles') {
    const answer = await styleAnswer(run.brandId)
    return answer.ok ? { content: answer.content } : { content: [{ type: 'text', content: answer.text }], error: answer.text }
  }
  if (call.name === ASK_QUESTIONS) return answered({ ok: false, error: notAsked(call, calls) })
  const input = (typeof call.input === 'object' && call.input !== null ? call.input : {}) as Record<string, unknown>
  const actor = { userId: run.userId, liveActor: GLENDY_ACTOR }
  // A read may name another carousel of the brand; every write goes to the open carousel.
  const elsewhere = READS_ANY_CAROUSEL.has(call.name) && typeof input.carouselId === 'string' && input.carouselId !== run.carouselId ? input.carouselId : null
  if (elsewhere && (await owned(actor, elsewhere))?.brandId !== run.brandId) return answered({ ok: false, error: 'not_found' })
  const result = await runTool(actor, call.name, { ...input, carouselId: elsewhere ?? run.carouselId, batchId: await uuidFrom(`${run.id}.${call.id}`) }, { askId: run.id, text: run.text })
  if (!isImageResult(result)) return answered(result)
  // Images are kept in R2 and replayed from there on each later turn.
  const images = await Promise.all(
    result.images.map(async (image, i): Promise<StoredImage> => {
      const key = askImageKey(run.brandId, run.carouselId, run.id, call.id, i)
      await env.MEDIA.put(key, image.bytes, { httpMetadata: { contentType: image.mimeType } })
      return { type: 'image', source: { type: 'r2', key, mimeType: image.mimeType } }
    }),
  )
  return { content: [...answered(result.result).content, ...images] }
}

/**
 * One turn of the ask's loop: asks the model unless the newest answer still has calls to run, runs them, and saves
 * each result as it comes, so a retried step runs no call twice. `done` once Glendy answers without calling a tool.
 */
export async function askTurn(run: AskRun, turn: number): Promise<{ done: boolean; waiting?: string }> {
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
    // Allow turn 1 (pre-flight gated at start) to finish even if it dips below $0; stop cleanly between turns once depleted.
    if (turn > 1 && !(await hasWalletFunds({ userId: run.userId }))) return { done: true }
    const shown = await readImages(history)
    const reply = await askDraftModel(askRequest(run.id, history, (key) => shown.get(key)), undefined, CHAT_LOOP)
    console.log('Ask turn', { askId: run.id, turn, finish: reply.finishReason, usage: reply.usage })
    await chargeAiCall({
      userId: run.userId,
      carouselId: run.carouselId,
      idempotencyKey: `ai:ask:${run.id}:${last.seq + 1}`,
      referenceId: run.id,
      operation: 'ask_turn',
      model: DRAFT_MODEL,
      usage: reply.aiUsage,
      gatewayLogId: reply.gatewayLogId,
    })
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
    // A tool that throws answers the model with an error, as an MCP client sees it, rather than failing the ask.
    const result = await runChatCall(run, call, calls).catch((error: unknown) => {
      captureServerException(error, 'workflow', { tool: call.name })
      console.error('Ask tool failed', { askId: run.id, tool: call.name, detail: String(error).slice(0, 500) })
      return answered({ ok: false, error: 'tool_failed' })
    })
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
  await notifyCarousel(run.carouselId, { type: 'chat' })
}

export async function startRequests(requestIds: string[]) {
  await Promise.all(requestIds.map((requestId) => startOnce(env.TAKE_REQUEST, requestId, { requestId })))
}

/** Ends a planning ask from the editor as failed. */
export async function failAsk(askId: string, code: TakeError) {
  const updated = await db
    .update(carouselAsk)
    .set({ status: 'failed', errorCode: code })
    .where(and(eq(carouselAsk.id, askId), eq(carouselAsk.status, 'planning')))
    .returning({ carouselId: carouselAsk.carouselId })
  if (updated[0]) await notifyCarousel(updated[0].carouselId, { type: 'chat' })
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
  const { value: raw, usage, gatewayLogId } = await askToolWithUsage({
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
  await chargeAiCall({
    userId: run.userId,
    carouselId: run.carouselId,
    idempotencyKey: `ai:plan:${run.id}`,
    referenceId: run.id,
    operation: 'take_plan',
    model: DRAFT_MODEL,
    usage,
    gatewayLogId,
  })
  const plan = clampPlan(raw, ordered.map((p) => p.id))
  if (!plan) throw new AiFailure('takes_failed', `the plan named no take to start from: ${JSON.stringify(raw).slice(0, 300)}`)
  await db.update(takeRequest).set({ plan }).where(and(eq(takeRequest.id, run.id), eq(takeRequest.status, 'planning')))
  await notifyCarousel(run.carouselId, { type: 'chat' })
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
  await notifyCarousel(run.carouselId, { type: 'chat' })
  return rows.map((r) => r.id)
}

export async function startTakes(takeIds: string[]) {
  await Promise.all(takeIds.map((takeId) => startOnce(env.TAKE, instanceId(takeId, 1), { takeId, attempt: 1 })))
}

/** Ends a planning request as failed. */
export async function failRequest(requestId: string, code: TakeError) {
  const updated = await db
    .update(takeRequest)
    .set({ status: 'failed', errorCode: code })
    .where(and(eq(takeRequest.id, requestId), eq(takeRequest.status, 'planning')))
    .returning({ carouselId: takeRequest.carouselId })
  if (updated[0]) await notifyCarousel(updated[0].carouselId, { type: 'chat' })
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
    db.select({ text: takeRequest.text }).from(takeRequest).where(eq(takeRequest.id, take.requestId)).get(),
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

/**
 * Has the model write the take from its parent, saving the layers written so far as `preview` each time one is
 * complete. The slide replaces the preview in one write. A slide this attempt already saved is kept instead of paying
 * again.
 */
export async function writeTakeSlide(run: TakeRun) {
  if (await savedSlide(run)) return
  const parentImage = await storedImage(takeImageKey(run.brandId, run.carouselId, run.parentId))
  const build = (layers: TakeLayers) => sanitizeSlide(buildTake(run.parent, layers, run.aspect, `${run.takeId}${run.attempt}w`))
  const unsaved = and(writing(run.takeId, run.attempt), isNull(slideTake.slide))
  const previews = throttledSaves(
    (preview: Slide) =>
      db
        .update(slideTake)
        .set({ preview })
        .where(unsaved)
        .then(
          () => notifyCarousel(run.carouselId, { type: 'chat' }),
          (error: unknown) => console.error('Take preview save failed', { takeId: run.takeId, error: String(error) }),
        ),
    0,
  )
  const {
    value: { layers },
    usage,
    gatewayLogId,
  } = await askToolWithUsage({
    model: DRAFT_MODEL,
    ...WRITE_TOOL,
    system: WRITE_SYSTEM,
    maxTokens: 16_000,
    failure: 'takes_failed',
    content: writeContent({ aspect: run.aspect, parent: run.parent, parentImage, ask: run.ask, name: run.name, direction: run.direction, siblings: run.siblings }),
    onArgs: (json) =>
      previews.check(true, () => {
        const value = build(streamedLayers(parsePartialJSON(json)))
        return { value, key: String(value.layers.length) }
      }),
  }).finally(previews.done)
  await chargeAiCall({
    userId: run.userId,
    carouselId: run.carouselId,
    idempotencyKey: `ai:take-write:${run.takeId}:${run.attempt}`,
    referenceId: run.takeId,
    operation: 'take_write',
    model: DRAFT_MODEL,
    usage,
    gatewayLogId,
  })
  const slide = sanitizeSlide(buildTake(run.parent, layers, run.aspect, `${run.takeId}${run.attempt}w`, await takePhotos(run, layers)))
  if (slide.layers.length === 0) throw new AiFailure('takes_failed', 'the take has no layers')
  await db.update(slideTake).set({ slide, preview: null }).where(unsaved)
  await notifyCarousel(run.carouselId, { type: 'chat' })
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
  const {
    value: { layers },
    usage,
    gatewayLogId,
  } = await askToolWithUsage({ model: DRAFT_MODEL, ...CHECK_TOOL, maxTokens: 16_000, failure: 'takes_failed', content: checkContent(run.aspect, written, render) })
  await chargeAiCall({
    userId: run.userId,
    carouselId: run.carouselId,
    idempotencyKey: `ai:take-check:${run.takeId}:${run.attempt}`,
    referenceId: run.takeId,
    operation: 'take_check',
    model: DRAFT_MODEL,
    usage,
    gatewayLogId,
  })
  const fixed = layers?.length ? sanitizeSlide(buildTake(written, layers, run.aspect, `${run.takeId}${run.attempt}c`, await takePhotos(run, layers))) : null
  if (!fixed?.layers.length) return false
  await db.update(slideTake).set({ slide: fixed }).where(writing(run.takeId, run.attempt))
  await notifyCarousel(run.carouselId, { type: 'chat' })
  return true
}

/** Marks the take ready with its hash. 'skipped' when the attempt is stale or another run finished it. */
export async function finishTake(run: TakeRun): Promise<'ready' | 'skipped'> {
  const slide = await savedSlide(run)
  if (!slide) return 'skipped'
  await db.update(slideTake).set({ status: 'ready', contentHash: await slideHash(slide) }).where(writing(run.takeId, run.attempt))
  await notifyCarousel(run.carouselId, { type: 'chat' })
  return 'ready'
}

/** Ends a writing attempt as failed. */
export async function failTake(takeId: string, attempt: number, code: TakeError) {
  const updated = await db
    .update(slideTake)
    .set({ status: 'failed', errorCode: code, preview: null })
    .where(writing(takeId, attempt))
    .returning({ carouselId: slideTake.carouselId })
  if (updated[0]) await notifyCarousel(updated[0].carouselId, { type: 'chat' })
}
