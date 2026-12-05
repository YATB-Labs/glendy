// Slides as rows (docs/design/carousel-boards.md, "Editing"): a carousel's document is each slot's selected slide, in
// slot position order. Readers get that assembled CarouselDoc. A write applies ops to it and writes back only the rows
// that changed, in the same D1 batch as the revision.
import { and, asc, eq, inArray, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { newId, type Aspect, type CarouselDoc, type Slide } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { carousel, carouselSlide, carouselSlot } from '#/server/db/schema'

/** Where each slide of a stored document sits: its slot and that slot's position. */
export type Placement = ReadonlyMap<string, { slotId: string; position: number }>

/** A carousel's document as it is stored. */
export type Stored = { doc: CarouselDoc; placement: Placement }

type SlideRow = { slotId: string; position: number; slideId: string; content: Slide['layers'] }

/** The document from the carousel's title and shape and its selected slides, or null before it has any. */
export function assemble(carousel: { title: string; aspect: Aspect }, rows: readonly SlideRow[]): Stored | null {
  if (rows.length === 0) return null
  const sorted = [...rows].sort((a, b) => a.position - b.position)
  return {
    doc: { v: 1, title: carousel.title, aspect: carousel.aspect, slides: sorted.map((r) => ({ id: r.slideId, layers: r.content })) },
    placement: new Map(sorted.map((r) => [r.slideId, { slotId: r.slotId, position: r.position }])),
  }
}

const selectedSlideRows = (where: SQL) =>
  db
    .select({
      carouselId: carouselSlot.carouselId,
      slotId: sql<string>`${carouselSlot.id}`.as('slot_id'),
      position: carouselSlot.position,
      slideId: sql<string>`${carouselSlide.id}`.as('slide_id'),
      content: carouselSlide.content,
    })
    .from(carouselSlot)
    .innerJoin(carouselSlide, and(eq(carouselSlide.carouselId, carouselSlot.carouselId), eq(carouselSlide.slotId, carouselSlot.id), eq(carouselSlide.selected, true)))
    .where(where)
    .orderBy(asc(carouselSlot.position))

/**
 * The query for a carousel's selected slides. Run it in one `db.batch` with the read of the carousel row, so the title
 * and shape come from the same moment as the slides, then `assemble` the two. In a D1 batch, Drizzle maps each row by
 * column name, so the two `id` columns need their own names.
 */
export const slideRowsOf = (carouselId: string) => selectedSlideRows(eq(carouselSlot.carouselId, carouselId))

/** The selected slides of every carousel on a board, each row with its carousel, to group and `assemble`. */
export const boardSlideRowsOf = (boardId: string) =>
  selectedSlideRows(inArray(carouselSlot.carouselId, db.select({ id: carousel.id }).from(carousel).where(eq(carousel.boardId, boardId))))

/** The rows that turn the stored document into `after`. */
export type SlideChanges = {
  /** Slots to delete, with their slides. */
  remove: string[]
  add: { slotId: string; slideId: string; position: number; layers: Slide['layers'] }[]
  move: { slotId: string; position: number }[]
  update: { slideId: string; layers: Slide['layers'] }[]
}

/** The longest run of `values`, in order, that strictly rises: the slides a reorder can leave where they are. */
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
 * The row changes from `before` to `after`. A new or moved slide's slot goes between its neighbors, so a move rewrites
 * one row; the slots in order around it keep their positions. When two positions get too close to split, every slot
 * is renumbered.
 */
export function slideChanges(before: Stored | null, after: CarouselDoc, slotId: () => string = () => newId('st')): SlideChanges {
  const placement: Placement = before?.placement ?? new Map()
  const old = new Map(before?.doc.slides.map((s) => [s.id, s]))
  const keptIndexes = after.slides.flatMap((s, i) => (placement.has(s.id) ? [i] : []))
  const rising = longestRising(keptIndexes.map((i) => placement.get(after.slides[i].id)!.position))
  const stays = new Set([...rising].map((k) => keptIndexes[k]))

  const positions: number[] = []
  let renumber = false
  for (const [i, slide] of after.slides.entries()) {
    if (stays.has(i)) {
      positions.push(placement.get(slide.id)!.position)
      continue
    }
    const lo = positions.at(-1)
    const nextStay = after.slides.findIndex((_, j) => j > i && stays.has(j))
    const hi = nextStay < 0 ? undefined : placement.get(after.slides[nextStay].id)!.position
    const position = lo === undefined ? (hi === undefined ? 1 : hi - 1) : hi === undefined ? lo + 1 : (lo + hi) / 2
    if ((lo !== undefined && !(position > lo)) || (hi !== undefined && !(position < hi))) renumber = true
    positions.push(position)
  }
  if (renumber) positions.splice(0, positions.length, ...after.slides.map((_, i) => i + 1))

  const changes: SlideChanges = { remove: [], add: [], move: [], update: [] }
  const present = new Set(after.slides.map((s) => s.id))
  for (const [id, { slotId: removed }] of placement) if (!present.has(id)) changes.remove.push(removed)
  for (const [i, slide] of after.slides.entries()) {
    const at = placement.get(slide.id)
    if (!at) {
      changes.add.push({ slotId: slotId(), slideId: slide.id, position: positions[i], layers: slide.layers })
      continue
    }
    if (at.position !== positions[i]) changes.move.push({ slotId: at.slotId, position: positions[i] })
    if (JSON.stringify(old.get(slide.id)?.layers) !== JSON.stringify(slide.layers)) changes.update.push({ slideId: slide.id, layers: slide.layers })
  }
  return changes
}

/** The statements that write `changes` to a carousel, for its revision's batch. Slots go first, so a slide's slot exists. */
export function slideWrites(carouselId: string, changes: SlideChanges) {
  const now = new Date()
  return [
    ...(changes.remove.length ? [db.delete(carouselSlot).where(and(eq(carouselSlot.carouselId, carouselId), inArray(carouselSlot.id, changes.remove)))] : []),
    ...changes.add.map((a) => db.insert(carouselSlot).values({ carouselId, id: a.slotId, position: a.position })),
    ...changes.add.map((a) => db.insert(carouselSlide).values({ id: a.slideId, carouselId, slotId: a.slotId, content: a.layers })),
    ...changes.move.map((m) => db.update(carouselSlot).set({ position: m.position }).where(and(eq(carouselSlot.carouselId, carouselId), eq(carouselSlot.id, m.slotId)))),
    ...changes.update.map((u) =>
      db.update(carouselSlide).set({ content: u.layers, updatedAt: now }).where(and(eq(carouselSlide.carouselId, carouselId), eq(carouselSlide.id, u.slideId))),
    ),
  ]
}

/** Slide ids from `ids` that a slide row already uses. Slide ids are global, so a new slide may not take one. */
export async function takenSlideIds(ids: readonly string[]) {
  if (ids.length === 0) return new Set<string>()
  const rows = await db.select({ id: carouselSlide.id }).from(carouselSlide).where(inArray(carouselSlide.id, [...ids]))
  return new Set(rows.map((r) => r.id))
}

/** The slides `after` adds to the stored document: the ones a write would insert. */
export const addedSlideIds = (stored: Stored | null, after: CarouselDoc) => after.slides.flatMap((s) => (stored?.placement.has(s.id) ? [] : [s.id]))

const selectedSlides = (carouselId: SQLWrapper) =>
  sql`from ${carouselSlot} t join ${carouselSlide} s on s.carousel_id = t.carousel_id and s.slot_id = t.id and s.selected = 1 where t.carousel_id = ${carouselId}`

/** A carousel's first slide and shape as JSON text, for CoverSlide to parse, or null before it has slides. */
export const coverOf = (carouselId: SQLWrapper, aspect: SQLWrapper) =>
  sql<string | null>`(select json_object('aspect', ${aspect}, 'slide', json_object('id', s.id, 'layers', json(s.content))) ${selectedSlides(carouselId)} order by t.position limit 1)`

/** How many slides a carousel has, or null before it has any. */
export const slideCountOf = (carouselId: SQLWrapper) => sql<number | null>`(select nullif(count(*), 0) ${selectedSlides(carouselId)})`
