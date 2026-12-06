// Tags on a creator's message (docs/design/carousel-boards.md, "Tags"): the carousels and slides they tagged with @,
// resolved to ids when the message is sent and checked against the board. Glendy reads them as a line on the message,
// written from the board as it is when Glendy answers, and the chat shows them as chips.
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { slideTagLabel } from '#/lib/board-tags'
import { db } from '#/server/db/client'
import { carousel, carouselSlide, carouselSlot } from '#/server/db/schema'
import type { ChatRefs, StoredMessage } from './chat'

/** What the creator tagged: every drafted carousel (`all`), carousels, and slides, by id. */
export const MessageRefs = z.object({
  all: z.boolean().optional(),
  carouselIds: z.array(z.string().min(1)).max(100).optional(),
  slideIds: z.array(z.string().min(1)).max(200).optional(),
})

/**
 * What a tag can name on a board: each carousel, oldest first, and each slide with its carousel and its slot's place in
 * it. An alternate also has its number among its slot's alternates, from 1.
 */
export type BoardTags = {
  carousels: Map<string, { title: string; drafted: boolean }>
  slides: Map<string, { carouselId: string; index: number; alternate?: number }>
}

/** The board's carousels and their slides, for tags. Reads no slide's content. */
export async function boardTags(boardId: string): Promise<BoardTags> {
  const onBoard = db.select({ id: carousel.id }).from(carousel).where(eq(carousel.boardId, boardId))
  const [carousels, slides] = await Promise.all([
    db.select({ id: carousel.id, title: carousel.title, status: carousel.status }).from(carousel).where(eq(carousel.boardId, boardId)).orderBy(asc(carousel.createdAt), asc(carousel.id)),
    db
      .select({ slideId: carouselSlide.id, carouselId: carouselSlot.carouselId, selected: carouselSlide.selected })
      .from(carouselSlot)
      .innerJoin(carouselSlide, and(eq(carouselSlide.carouselId, carouselSlot.carouselId), eq(carouselSlide.slotId, carouselSlot.id)))
      .where(inArray(carouselSlot.carouselId, onBoard))
      .orderBy(asc(carouselSlot.carouselId), asc(carouselSlot.position), asc(carouselSlot.id), desc(carouselSlide.selected), asc(carouselSlide.position)),
  ])
  // Slots come in order, each with its selected slide first and then its alternates, so counting as they come numbers both.
  const slots = new Map<string, number>()
  let alternate = 0
  return {
    carousels: new Map(carousels.map((c) => [c.id, { title: c.title || 'Untitled', drafted: c.status === 'draft' }])),
    slides: new Map(
      slides.map((s) => {
        if (s.selected) {
          slots.set(s.carouselId, (slots.get(s.carouselId) ?? -1) + 1)
          alternate = 0
        }
        const index = slots.get(s.carouselId) ?? 0
        return [s.slideId, s.selected ? { carouselId: s.carouselId, index } : { carouselId: s.carouselId, index, alternate: ++alternate }]
      }),
    ),
  }
}

/**
 * The tags as ids: `all` becomes every drafted carousel. Null when one names a carousel or slide that isn't on the
 * board, and undefined when there are none.
 */
export function resolveRefs(tags: BoardTags, refs: z.infer<typeof MessageRefs>): ChatRefs | null | undefined {
  const all = refs.all ? [...tags.carousels].flatMap(([id, c]) => (c.drafted ? [id] : [])) : []
  const carouselIds = [...new Set([...all, ...(refs.carouselIds ?? [])])]
  const slideIds = [...new Set(refs.slideIds ?? [])]
  if (carouselIds.some((id) => !tags.carousels.has(id)) || slideIds.some((id) => !tags.slides.has(id))) return null
  return carouselIds.length || slideIds.length ? { carouselIds, slideIds, sourceIds: [] } : undefined
}

/** Each tag as what it names now: a carousel, or a slide of one. One deleted since is left out. */
function tagged(refs: ChatRefs, tags: BoardTags) {
  const carousels = refs.carouselIds.flatMap((id) => {
    const c = tags.carousels.get(id)
    return c ? [{ id, title: c.title }] : []
  })
  const slides = refs.slideIds.flatMap((id) => {
    const s = tags.slides.get(id)
    const c = s && tags.carousels.get(s.carouselId)
    return s && c ? [{ id, carouselId: s.carouselId, title: c.title, number: s.index + 1, alternate: s.alternate }] : []
  })
  return { carousels, slides }
}

/** The chips a message shows: "Title", or a slide's (slideTagLabel). */
export function tagLabels(refs: ChatRefs, tags: BoardTags) {
  const { carousels, slides } = tagged(refs, tags)
  return [...carousels.map((c) => c.title), ...slides.map((s) => slideTagLabel(s.title, s.number, s.alternate))]
}

/** The line Glendy reads with a message: what it tags, with each one's id for its tools. Null when it tags nothing still on the board. */
export function taggedLine(refs: ChatRefs, tags: BoardTags) {
  const { carousels, slides } = tagged(refs, tags)
  const named = [
    ...carousels.map((c) => `carousel "${c.title}" (id ${c.id})`),
    ...slides.map((s) => `${s.alternate ? `alternate ${s.alternate} of ` : ''}slide ${s.number} of "${s.title}" (slide id ${s.id}, carousel id ${s.carouselId})`),
  ]
  return named.length ? `Tagged: ${named.join('; ')}` : null
}

/** The rows with each creator message's tags as a line before its words, for the model. Nothing is stored. */
export function withTags<T extends StoredMessage & { refs?: ChatRefs | null }>(rows: T[], tags: BoardTags): T[] {
  return rows.map((row) => {
    const line = row.refs ? taggedLine(row.refs, tags) : null
    if (!line) return row
    const at = row.content.findIndex((m) => m.role === 'user')
    if (at < 0) return row
    const message = row.content[at]
    const words = typeof message.content === 'string' ? [{ type: 'text' as const, content: message.content }] : (message.content ?? [])
    const content = row.content.map((m, i) => (i === at ? { ...message, content: [{ type: 'text' as const, content: line }, ...words] } : m))
    return { ...row, content }
  })
}
