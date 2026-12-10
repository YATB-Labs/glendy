// The read side of a style's carousels made in Glendy, apart from the operations so that styles.ts can show them
// without importing the export machinery.
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { madeCarouselState, type MadeCarouselState } from '#/lib/styles'
import { db } from '#/server/db/client'
import { carousel, carouselExport, carouselExportImage, carouselStyleCarousel } from '#/server/db/schema'

/**
 * The export a style shows for a carousel (SQL, given the carousel id column): its newest ready one, else its newest of
 * any status, so a style follows each Download without a save, and a first or failed export still has a state.
 */
export const shownExportId = (carouselIdColumn: string) =>
  sql.raw(`coalesce(
    (select e.id from carousel_export e where e.carousel_id = ${carouselIdColumn} and e.status = 'ready' order by e.revision desc limit 1),
    (select e.id from carousel_export e where e.carousel_id = ${carouselIdColumn} order by e.revision desc limit 1))`)

export type MadeCarouselView = {
  carouselId: string
  /** The conversion the carousel belongs to, which its editor's route names. */
  conversionId: string
  title: string
  exportId: string | null
  state: MadeCarouselState
  /** The picked slides in order, once `ready`. */
  slides: { ordinal: number; url: string }[]
  addedAt: Date
}

/** The style's carousels made in Glendy, oldest first, or one of them, each as its shown export (shownExportId) draws. */
export async function madeCarousels(styleId: string, carouselId?: string): Promise<MadeCarouselView[]> {
  const rows = await db
    .select({
      carouselId: carouselStyleCarousel.carouselId,
      conversionId: carousel.conversionId,
      title: carousel.title,
      slideOrdinals: carouselStyleCarousel.slideOrdinals,
      addedAt: carouselStyleCarousel.createdAt,
      exportId: carouselExport.id,
      status: carouselExport.status,
    })
    .from(carouselStyleCarousel)
    .innerJoin(carousel, eq(carousel.id, carouselStyleCarousel.carouselId))
    .leftJoin(carouselExport, eq(carouselExport.id, shownExportId('carousel_style_carousel.carousel_id')))
    .where(and(eq(carouselStyleCarousel.styleId, styleId), carouselId ? eq(carouselStyleCarousel.carouselId, carouselId) : undefined))
    .orderBy(asc(carouselStyleCarousel.createdAt), asc(carouselStyleCarousel.carouselId))
  const readyIds = rows.flatMap((r) => (r.status === 'ready' && r.exportId ? [r.exportId] : []))
  const images = readyIds.length
    ? await db
        .select({ exportId: carouselExportImage.exportId, ordinal: carouselExportImage.ordinal })
        .from(carouselExportImage)
        .where(inArray(carouselExportImage.exportId, readyIds))
        .orderBy(asc(carouselExportImage.ordinal))
    : []
  return rows.map(({ slideOrdinals, status, ...row }) => {
    const state = madeCarouselState(status)
    return {
      ...row,
      state,
      slides:
        state === 'ready'
          ? images
              .filter((i) => i.exportId === row.exportId && (!slideOrdinals || slideOrdinals.includes(i.ordinal)))
              .map(({ ordinal }) => ({ ordinal, url: `/api/exports/${row.exportId}/images/${ordinal}` }))
          : [],
    }
  })
}
