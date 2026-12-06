// Slides as rows (docs/design/carousel-boards.md, "Editing"): a carousel's document is each slot's selected slide, in
// slot position order, with each slot's other slides as its alternates. Readers get that assembled CarouselDoc. A write
// applies ops to it and writes back only the rows that changed, in the same D1 batch as the revision.
import { and, asc, eq, inArray, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { allSlides, newId, type Aspect, type CarouselDoc, type Slide } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { carousel, carouselSlide, carouselSlot } from '#/server/db/schema'

/** Where each slide of a stored document sits: its slot, that slot's position, and its own place among the alternates. */
export type Placement = ReadonlyMap<string, { slotId: string; position: number; order: number }>

/** A carousel's document as it is stored. */
export type Stored = { doc: CarouselDoc; placement: Placement }

type SlideRow = { slotId: string; position: number; slideId: string; selected: boolean; order: number; content: Slide['layers'] }

/** The document from the carousel's title and shape and its slides, or null before it has any. */
export function assemble(carousel: { title: string; aspect: Aspect }, rows: readonly SlideRow[]): Stored | null {
  const slots = new Map<string, SlideRow[]>()
  for (const row of [...rows].sort((a, b) => a.position - b.position || a.order - b.order)) slots.set(row.slotId, [...(slots.get(row.slotId) ?? []), row])
  const slides: Slide[] = []
  const alternates: Record<string, Slide[]> = {}
  for (const members of slots.values()) {
    const chosen = members.find((m) => m.selected)
    if (!chosen) continue
    slides.push({ id: chosen.slideId, layers: chosen.content })
    const rest = members.filter((m) => m !== chosen)
    if (rest.length) alternates[chosen.slideId] = rest.map((m) => ({ id: m.slideId, layers: m.content }))
  }
  if (slides.length === 0) return null
  return {
    doc: { v: 1, title: carousel.title, aspect: carousel.aspect, slides, ...(Object.keys(alternates).length ? { alternates } : {}) },
    placement: new Map(rows.map((r) => [r.slideId, { slotId: r.slotId, position: r.position, order: r.order }])),
  }
}

const slideRows = (where: SQL) =>
  db
    .select({
      carouselId: carouselSlot.carouselId,
      slotId: sql<string>`${carouselSlot.id}`.as('slot_id'),
      position: carouselSlot.position,
      slideId: sql<string>`${carouselSlide.id}`.as('slide_id'),
      selected: carouselSlide.selected,
      order: sql<number>`${carouselSlide.position}`.as('slide_position'),
      content: carouselSlide.content,
    })
    .from(carouselSlot)
    .innerJoin(carouselSlide, and(eq(carouselSlide.carouselId, carouselSlot.carouselId), eq(carouselSlide.slotId, carouselSlot.id)))
    .where(where)
    .orderBy(asc(carouselSlot.position))

/**
 * The query for a carousel's slides, selected or not. Run it in one `db.batch` with the read of the carousel row, so the
 * title and shape come from the same moment as the slides, then `assemble` the two. In a D1 batch, Drizzle maps each
 * row by column name, so the two `id` and the two `position` columns need their own names.
 */
export const slideRowsOf = (carouselId: string) => slideRows(eq(carouselSlot.carouselId, carouselId))

/** The slides of every carousel on a board, each row with its carousel, to group and `assemble`. */
export const boardSlideRowsOf = (boardId: string) =>
  slideRows(inArray(carouselSlot.carouselId, db.select({ id: carousel.id }).from(carousel).where(eq(carousel.boardId, boardId))))

/** What a slide row changes to. */
type SlideSet = { slotId?: string; selected?: boolean; position?: number; content?: Slide['layers'] }

/** The rows that turn the stored document into `after`. */
export type SlideChanges = {
  slots: {
    /** Slots to delete, with any slides left in them. */
    remove: string[]
    add: { slotId: string; position: number }[]
    move: { slotId: string; position: number }[]
  }
  slides: {
    remove: string[]
    add: { slotId: string; slideId: string; selected: boolean; position: number; layers: Slide['layers'] }[]
    update: { slideId: string; set: SlideSet }[]
  }
}

/** The longest run of `values`, in order, that strictly rises: the slots a reorder can leave where they are. */
function longestRising(values: readonly number[]) {
  const best = values.map(() => 1)
  const prev = values.map(() => -1)
  for (let i = 0; i < values.length; i++) {
    for (let j = 0; j < i; j++) {
      if (values[j] < values[i] && best[j] + 1 > best[i]) {
        best[i] = best[j] + 1
        prev[i] = j
      }
    }
  }
  const kept = new Set<number>()
  for (let i = best.indexOf(Math.max(0, ...best)); i >= 0; i = prev[i]) kept.add(i)
  return kept
}

/**
 * The row changes from `before` to `after`. A slot of `after` keeps the stored slot of its slides, so selecting or
 * promoting an alternate rewrites flags, not slots. A new or moved slot goes between its neighbors, so a move rewrites
 * one row; the slots in order around it keep their positions. When two positions get too close to split, every slot
 * is renumbered.
 */
export function slideChanges(before: Stored | null, after: CarouselDoc, slotId: () => string = () => newId('st')): SlideChanges {
  const placement: Placement = before?.placement ?? new Map()
  const old = new Map(before ? allSlides(before.doc).map((s) => [s.id, s]) : [])
  const wasSelected = new Set(before?.doc.slides.map((s) => s.id))
  const slotPosition = new Map([...placement.values()].map((p) => [p.slotId, p.position]))
  // Each slot of `after` with the stored slot of its first slide that no earlier slot took, or none for a new one.
  const claimed = new Set<string>()
  const slots = after.slides.map((s) => {
    const members = [s, ...(after.alternates?.[s.id] ?? [])]
    const stored = members.map((m) => placement.get(m.id)?.slotId).find((id) => id !== undefined && !claimed.has(id))
    if (stored) claimed.add(stored)
    return { stored, members }
  })

  const keptIndexes = slots.flatMap((s, i) => (s.stored ? [i] : []))
  const rising = longestRising(keptIndexes.map((i) => slotPosition.get(slots[i].stored!)!))
  const stays = new Set([...rising].map((k) => keptIndexes[k]))
  const positions: number[] = []
  let renumber = false
  for (const [i, slot] of slots.entries()) {
    if (stays.has(i)) {
      positions.push(slotPosition.get(slot.stored!)!)
      continue
    }
    const lo = positions.at(-1)
    const nextStay = slots.findIndex((_, j) => j > i && stays.has(j))
    const hi = nextStay < 0 ? undefined : slotPosition.get(slots[nextStay].stored!)!
    const position = lo === undefined ? (hi === undefined ? 1 : hi - 1) : hi === undefined ? lo + 1 : (lo + hi) / 2
    if ((lo !== undefined && !(position > lo)) || (hi !== undefined && !(position < hi))) renumber = true
    positions.push(position)
  }
  if (renumber) positions.splice(0, positions.length, ...slots.map((_, i) => i + 1))

  const changes: SlideChanges = { slots: { remove: [], add: [], move: [] }, slides: { remove: [], add: [], update: [] } }
  for (const id of slotPosition.keys()) if (!claimed.has(id)) changes.slots.remove.push(id)
  const present = new Set(allSlides(after).map((s) => s.id))
  // A removed slot takes its slides with it.
  for (const [id, at] of placement) if (!present.has(id) && claimed.has(at.slotId)) changes.slides.remove.push(id)
  for (const [i, { stored, members }] of slots.entries()) {
    const id = stored ?? slotId()
    if (!stored) changes.slots.add.push({ slotId: id, position: positions[i] })
    else if (slotPosition.get(stored) !== positions[i]) changes.slots.move.push({ slotId: stored, position: positions[i] })
    for (const [k, slide] of members.entries()) {
      // The selected slide comes first, then the alternates from 0. A selected slide keeps the place it had.
      const selected = k === 0
      const at = placement.get(slide.id)
      if (!at) {
        changes.slides.add.push({ slotId: id, slideId: slide.id, selected, position: Math.max(0, k - 1), layers: slide.layers })
        continue
      }
      const set: SlideSet = {}
      if (at.slotId !== id) set.slotId = id
      if (wasSelected.has(slide.id) !== selected) set.selected = selected
      else if (selected && set.slotId) {
        // A selected slide that changes slots leaves its old one first, so another slide may be selected there.
        changes.slides.update.push({ slideId: slide.id, set: { selected: false } })
        set.selected = true
      }
      if (!selected && at.order !== k - 1) set.position = k - 1
      if (JSON.stringify(old.get(slide.id)?.layers) !== JSON.stringify(slide.layers)) set.content = slide.layers
      if (Object.keys(set).length) changes.slides.update.push({ slideId: slide.id, set })
    }
  }
  return changes
}

/**
 * The statements that write `changes` to a carousel, for its revision's batch. A slot is in place before a slide goes
 * into it. A slot holds one selected slide at a time (carousel_slide_selected_unique), so a slide stops being selected,
 * or is deleted, before another in its slot becomes selected. A slot goes last, once every slide that stays has left it.
 */
export function slideWrites(carouselId: string, { slots, slides }: SlideChanges) {
  const now = new Date()
  const update = ({ slideId, set }: SlideChanges['slides']['update'][number]) =>
    db
      .update(carouselSlide)
      .set({ ...set, ...(set.content ? { updatedAt: now } : {}) })
      .where(and(eq(carouselSlide.carouselId, carouselId), eq(carouselSlide.id, slideId)))
  return [
    ...slots.add.map((a) => db.insert(carouselSlot).values({ carouselId, id: a.slotId, position: a.position })),
    ...slides.update.filter((u) => u.set.selected === false).map(update),
    ...(slides.remove.length ? [db.delete(carouselSlide).where(and(eq(carouselSlide.carouselId, carouselId), inArray(carouselSlide.id, slides.remove)))] : []),
    ...slides.update.filter((u) => u.set.selected !== false).map(update),
    ...slides.add.map((a) => db.insert(carouselSlide).values({ id: a.slideId, carouselId, slotId: a.slotId, selected: a.selected, position: a.position, content: a.layers })),
    ...(slots.remove.length ? [db.delete(carouselSlot).where(and(eq(carouselSlot.carouselId, carouselId), inArray(carouselSlot.id, slots.remove)))] : []),
    ...slots.move.map((m) => db.update(carouselSlot).set({ position: m.position }).where(and(eq(carouselSlot.carouselId, carouselId), eq(carouselSlot.id, m.slotId)))),
  ]
}

/** Slide ids from `ids` that a slide row already uses. Slide ids are global, so a new slide may not take one. */
export async function takenSlideIds(ids: readonly string[]) {
  if (ids.length === 0) return new Set<string>()
  const rows = await db.select({ id: carouselSlide.id }).from(carouselSlide).where(inArray(carouselSlide.id, [...ids]))
  return new Set(rows.map((r) => r.id))
}

/** The slides `after` adds to the stored document, alternates included: the ones a write would insert. */
export const addedSlideIds = (stored: Stored | null, after: CarouselDoc) => allSlides(after).flatMap((s) => (stored?.placement.has(s.id) ? [] : [s.id]))

const selectedSlides = (carouselId: SQLWrapper) =>
  sql`from ${carouselSlot} t join ${carouselSlide} s on s.carousel_id = t.carousel_id and s.slot_id = t.id and s.selected = 1 where t.carousel_id = ${carouselId}`

/** A carousel's first slide and shape as JSON text, for CoverSlide to parse, or null before it has slides. */
export const coverOf = (carouselId: SQLWrapper, aspect: SQLWrapper) =>
  sql<string | null>`(select json_object('aspect', ${aspect}, 'slide', json_object('id', s.id, 'layers', json(s.content))) ${selectedSlides(carouselId)} order by t.position limit 1)`

/** How many slides a carousel has, or null before it has any. */
export const slideCountOf = (carouselId: SQLWrapper) => sql<number | null>`(select nullif(count(*), 0) ${selectedSlides(carouselId)})`
