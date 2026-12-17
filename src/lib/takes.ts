// Slide takes (docs/design/slide-takes.md): the views the focus room draws and the pure rules behind them. No db, no env.
import { MAX_TAKES_PER_PARENT, MAX_TAKES_PER_ROUND, type ConversationMessageView, type TakeError, type TakeOrigin, type TakeRequestStatus, type TakeStatus } from './carousel'
import type { Aspect, Slide } from './carousel-doc'
import type { QuestionsView } from './questions'

export type TakeView = {
  id: string
  parentId: string | null
  requestId: string | null
  origin: TakeOrigin
  name: string
  status: TakeStatus
  attempt: number
  errorCode: TakeError | null
  slide: Slide | null
  /** The layers the model has written so far, while `doing` is writing. */
  preview: Slide | null
  /** What Glendy is doing on the take, or null unless it is being written. */
  doing: TakeWork | null
  createdAt: Date
}

/** Writing the take's layers, then checking a render of the saved slide. */
export type TakeWork = 'writing' | 'checking'

export const takeWork = (take: { status: TakeStatus; slide: Slide | null }): TakeWork | null => (take.status !== 'writing' ? null : take.slide ? 'checking' : 'writing')

/**
 * A slide Glendy works on from the chat: the first of its takes being written, as far as it has come (the saved slide
 * once checking, else the layers written so far), or no take yet while its round plans.
 */
export type SlideWork = { slideId: string; takeId: string | null; slide: Slide | null; doing: TakeWork }

/** One ask on one slide (a take_request). It is a round once it has takes. */
export type SlideAsk = { requestId: string; slideId: string; text: string; parentTakeIds: string[]; createdAt: Date }

/** A version under the ask that made it in the chat. `slide` is set once it is ready. */
export type ChatTake = { id: string; slideId: string; name: string; status: TakeStatus; slide: Slide | null; inUse: boolean }

/** What an ask became on one slide. `number` is its round on that slide, null while it has no takes. */
export type AskRound = { requestId: string; slideId: string; number: number | null; takes: ChatTake[] }

/** One ask as the chat shows it: from a slide's room, or from the editor, which Glendy sends to the slides it names. */
export type TurnView = {
  /** The take_request id for an ask in a room, the carousel_ask id for one from the editor. */
  id: string
  /** The client's id for the ask, which it sent with it. */
  requestKey: string
  /** The slide a room's ask is about; null for an ask from the editor. */
  slideId: string | null
  text: string
  parentTakeIds: string[]
  status: TakeRequestStatus
  reply: string | null
  errorCode: TakeError | null
  createdAt: Date
  /** One per slide the ask went to, in order. Empty while an ask from the editor plans, and when Glendy only answered. */
  rounds: AskRound[]
}

/** The carousel's one chat with Glendy, the same in the editor and in every slide's room. */
export type ChatView = {
  /** The conversation that wrote the draft. */
  messages: ConversationMessageView[]
  /** Every ask since, oldest first. */
  turns: TurnView[]
  /** The slides with an ask planning or a take being written, in the carousel's order. */
  writing: SlideWork[]
  /** Every set of questions Glendy asked, oldest first. Only the newest can be waiting for an answer. */
  questions: QuestionsView[]
  /** True while anything plans or writes, except an ask waiting for answers: keep polling. */
  busy: boolean
}

/** An ask the creator sent that the chat may not have yet. `error` is the code its send failed with, null while it is on its way. */
export type SentAsk = Pick<TurnView, 'requestKey' | 'slideId' | 'text' | 'parentTakeIds' | 'createdAt'> & { error: string | null }

/** A turn as the chat draws it: one the server has, or a sent ask it doesn't have yet, with `sendError` when sending it failed. */
export type ShownTurn = TurnView & { sendError?: string }

/** The chat's turns, then each sent ask the server doesn't have yet as a planning turn, or a failed one with its error. */
export function withSent(turns: readonly TurnView[], sent: readonly SentAsk[]): ShownTurn[] {
  const have = new Set(turns.map((t) => t.requestKey))
  const unsent = sent
    .filter((a) => !have.has(a.requestKey))
    .map(({ error, ...a }): ShownTurn => ({
      ...a,
      id: a.requestKey,
      status: error ? 'failed' : 'planning',
      reply: null,
      errorCode: null,
      rounds: [],
      ...(error && { sendError: error }),
    }))
  return [...turns, ...unsent]
}

export type RoundView = {
  requestId: string
  /** 1 for the slide's first round. Dense: a chat-only turn takes no number. */
  number: number
  text: string
  createdAt: Date
  /** One group per parent, in the order the creator selected them. Empty groups are dropped. */
  groups: { parentId: string; takeIds: string[] }[]
}

export type SlideTakes = {
  carousel: { id: string; conversionId: string; aspect: Aspect; revision: number }
  strip: { slideId: string; slide: Slide }[]
  slideId: string
  /** Every take of this slide, oldest first. The tree is `parentId`. */
  takes: TakeView[]
  /** This slide's rounds, newest first. */
  rounds: RoundView[]
  chat: ChatView
  /** The take that equals the slide as it is in the carousel; null after a hand edit no take matches. */
  inUseTakeId: string | null
}

/** Glendy's answer to an ask from the editor: its last words, and the slides it started versions of. */
export type AskPlan = { reply: string; slides: { slideId: string; takes: { name: string; direction: string }[] }[] }

/** Glendy's answer to an ask: what it says, and the takes to write from each parent. */
export type RoundPlan = { reply: string; groups: { parentId: string; takes: { name: string; direction: string }[] }[] }

/** What the plan tool returned: parents are the 1-based numbers the model was shown. */
export type RawPlan = { reply: string; groups: { parent: number; takes: { name: string; direction: string }[] }[] }

const NAME_CHARS = 40

/** A take's name as shown on its card: trimmed, at most 40 characters, "Version" when empty. */
export const takeName = (name: string) => name.trim().slice(0, NAME_CHARS) || 'Version'

/**
 * Bounds a plan: drops groups of unknown parents, merges groups of one parent, keeps 1 to 6 takes a parent and 12 a
 * round (parents in order, so the last ones go first). Null when the model named takes and none survive. No takes at
 * all is a plan: Glendy answered and made none.
 */
export function clampPlan(raw: RawPlan, parentIds: readonly string[]): RoundPlan | null {
  const merged = new Map<string, { name: string; direction: string }[]>()
  for (const group of raw.groups) {
    const parentId = parentIds[group.parent - 1]
    if (parentId === undefined) continue
    const takes = group.takes.map((t) => ({ name: takeName(t.name), direction: t.direction.trim() }))
    merged.set(parentId, [...(merged.get(parentId) ?? []), ...takes])
  }
  let room = MAX_TAKES_PER_ROUND
  const groups: RoundPlan['groups'] = []
  for (const [parentId, takes] of merged) {
    const kept = takes.slice(0, Math.min(MAX_TAKES_PER_PARENT, room))
    if (kept.length === 0) continue
    groups.push({ parentId, takes: kept })
    room -= kept.length
  }
  if (raw.groups.some((g) => g.takes.length > 0) && groups.length === 0) return null
  return { reply: raw.reply.trim(), groups }
}

/** Children of each take, in the order given. Roots are under `null`. */
export function childrenOf(takes: readonly TakeView[]): Map<string | null, TakeView[]> {
  const children = new Map<string | null, TakeView[]>()
  for (const take of takes) children.set(take.parentId, [...(children.get(take.parentId) ?? []), take])
  return children
}

/** The ids from a root down to `takeId`, both ends included. Empty when `takeId` is null or unknown. */
export function pathTo(takes: readonly TakeView[], takeId: string | null): string[] {
  const byId = new Map(takes.map((t) => [t.id, t]))
  const path: string[] = []
  for (let at = takeId === null ? undefined : byId.get(takeId); at && !path.includes(at.id); at = at.parentId === null ? undefined : byId.get(at.parentId)) path.unshift(at.id)
  return path
}

/** Each ask's round number on its slide: its place among that slide's asks with takes, by age. */
export function roundNumbers(asks: readonly Pick<SlideAsk, 'requestId' | 'slideId'>[], takes: readonly { requestId: string | null }[]): Map<string, number> {
  const made = new Set(takes.map((t) => t.requestId))
  const counts = new Map<string, number>()
  const numbers = new Map<string, number>()
  for (const ask of asks) {
    if (!made.has(ask.requestId)) continue
    const n = (counts.get(ask.slideId) ?? 0) + 1
    counts.set(ask.slideId, n)
    numbers.set(ask.requestId, n)
  }
  return numbers
}

/**
 * This slide's rounds, newest first: the asks that have takes, numbered by age so a chat-only turn takes no number.
 * A group's takes keep their order in the plan.
 */
export function roundsOf(slideId: string, asks: readonly SlideAsk[], takes: readonly TakeView[]): RoundView[] {
  const numbers = roundNumbers(asks, takes)
  return asks
    .filter((ask) => ask.slideId === slideId && numbers.has(ask.requestId))
    .map((ask): RoundView => {
      const made = takes.filter((t) => t.requestId === ask.requestId)
      const groups = ask.parentTakeIds
        .map((parentId) => ({ parentId, takeIds: made.filter((t) => t.parentId === parentId).map((t) => t.id) }))
        .filter((g) => g.takeIds.length > 0)
      return { requestId: ask.requestId, number: numbers.get(ask.requestId)!, text: ask.text, createdAt: ask.createdAt, groups }
    })
    .reverse()
}

const sortedJson = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortedJson)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sortedJson(v)]))
      : value

/** JSON with every object's keys in order, so equal values give equal text. */
export const canonicalJson = (value: unknown) => JSON.stringify(sortedJson(value))

/** The SHA-256 of `text`, in hex. */
export const sha256 = async (text: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, '0')).join('')

/** What "in use" and "already saved" compare: the slide's layers, not its id. */
/** A uuid made from `seed`, the same every time, for an id a retried call sends again. */
export const uuidFrom = async (seed: string) => {
  const h = await sha256(seed)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

export const slideHash = (slide: Slide) => sha256(canonicalJson({ layers: slide.layers }))
