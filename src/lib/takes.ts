// Slide takes (docs/design/slide-takes.md): the views the focus room draws and the pure rules behind them. No db, no env.
import { MAX_TAKES_PER_PARENT, MAX_TAKES_PER_ROUND, type TakeError, type TakeOrigin, type TakeRequestStatus, type TakeStatus } from './carousel'
import type { Aspect, Slide } from './carousel-doc'

export type TakeView = {
  id: string
  /** Null only for an original: a root of the tree. */
  parentId: string | null
  /** Null only for an original. */
  requestId: string | null
  origin: TakeOrigin
  name: string
  status: TakeStatus
  attempt: number
  errorCode: TakeError | null
  /** Null until ready. */
  slide: Slide | null
  createdAt: Date
}

/** One ask as the chat shows it. It is a round once it has takes. */
export type TurnView = {
  requestId: string
  slideId: string
  text: string
  parentTakeIds: string[]
  status: TakeRequestStatus
  /** Glendy's words. Null while planning or when failed. */
  reply: string | null
  errorCode: TakeError | null
  createdAt: Date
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
  /** Every slide, for the strip. */
  strip: { slideId: string; slide: Slide }[]
  slideId: string
  /** Every take of this slide, oldest first. The tree is `parentId`. */
  takes: TakeView[]
  /** This slide's rounds, newest first. */
  rounds: RoundView[]
  /** The whole carousel's chat, oldest first, every slide's asks included. */
  turns: TurnView[]
  /** The take that equals the slide as it is in the carousel; null after a hand edit no take matches. */
  inUseTakeId: string | null
  /** Photo URLs for every photo a take or a strip slide shows. */
  photos: Record<string, string>
  /** True while a request is planning or a take is writing: keep polling. */
  busy: boolean
}

/** Glendy's answer to an ask: what it says, and the takes to write from each parent. */
export type RoundPlan = { reply: string; groups: { parentId: string; takes: { name: string; direction: string }[] }[] }

/** What the plan tool returned: parents are the 1-based numbers the model was shown. */
export type RawPlan = { reply: string; groups: { parent: number; takes: { name: string; direction: string }[] }[] }

const NAME_CHARS = 40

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
    const takes = group.takes.map((t) => ({ name: t.name.trim().slice(0, NAME_CHARS) || 'Take', direction: t.direction.trim() }))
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

/** Children of each take, in the order given. Roots are under `null`. The Tree view draws this top-down. */
export function childrenOf(takes: readonly TakeView[]): Map<string | null, TakeView[]> {
  const children = new Map<string | null, TakeView[]>()
  for (const take of takes) children.set(take.parentId, [...(children.get(take.parentId) ?? []), take])
  return children
}

/** The ids from a root down to `takeId`, both ends included: the blue path. Empty when `takeId` is null or unknown. */
export function pathTo(takes: readonly TakeView[], takeId: string | null): string[] {
  const byId = new Map(takes.map((t) => [t.id, t]))
  const path: string[] = []
  for (let at = takeId === null ? undefined : byId.get(takeId); at && !path.includes(at.id); at = at.parentId === null ? undefined : byId.get(at.parentId)) path.unshift(at.id)
  return path
}

/**
 * This slide's rounds, newest first: the asks that have takes, numbered by age so a chat-only turn takes no number.
 * A group's takes keep their order in the plan.
 */
export function roundsOf(slideId: string, turns: readonly TurnView[], takes: readonly TakeView[]): RoundView[] {
  const rounds = turns
    .filter((turn) => turn.slideId === slideId && takes.some((t) => t.requestId === turn.requestId))
    .map((turn, index): RoundView => {
      const made = takes.filter((t) => t.requestId === turn.requestId)
      const groups = turn.parentTakeIds
        .map((parentId) => ({ parentId, takeIds: made.filter((t) => t.parentId === parentId).map((t) => t.id) }))
        .filter((g) => g.takeIds.length > 0)
      return { requestId: turn.requestId, number: index + 1, text: turn.text, createdAt: turn.createdAt, groups }
    })
  return rounds.reverse()
}

const sortedJson = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortedJson)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sortedJson(v)]))
      : value

/** JSON with every object's keys in order, so equal values give equal text. */
export const canonicalJson = (value: unknown) => JSON.stringify(sortedJson(value))

/** What "in use" and "already saved" compare: the slide's photo and layers, not its id. */
export async function slideHash(slide: Slide): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson({ photo: slide.photo, layers: slide.layers }))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('')
}
