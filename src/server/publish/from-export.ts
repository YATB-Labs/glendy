// A finished carousel export's slides as media, so a carousel posts like any other files: through signed URLs, the
// publishers' checks and the PUBLISH Workflow, with nothing special for where the pictures came from.
import { env } from 'cloudflare:workers'
import { inArray } from 'drizzle-orm'
import { z } from 'zod'
import { exportSlides } from '#/server/carousel/exports'
import { db } from '#/server/db/client'
import { media } from '#/server/db/schema'
import type { Actor } from '#/server/social/connect'
import { exportMediaId, MEDIA_VIEW, mediaKey, type MediaView } from './media'

export const mediaFromExportInput = z.object({
  exportId: z.string().min(1),
  /** The export's slides to post, in the order they post. 0 is the first slide, as in /api/exports/{id}/images/{ordinal}. */
  ordinals: z
    .array(z.number().int().min(0))
    .min(1)
    .max(35)
    .refine((ordinals) => new Set(ordinals).size === ordinals.length, { message: 'duplicate' }),
})

export type MediaFromExportResult = { ok: true; media: MediaView[] } | { ok: false; error: 'not_found' }

/**
 * Copies the chosen slides of a ready export the actor owns into the brand's media (JPEGs, ready to post) and
 * returns them in the order asked for. Idempotent: a slide's media id is fixed by the export and its ordinal, so
 * asking again returns the same rows and copies nothing.
 */
export async function mediaFromExport(actor: Actor, input: z.infer<typeof mediaFromExportInput>): Promise<MediaFromExportResult> {
  const found = await exportSlides(actor, input)
  if (!found.ok) return found
  const { brandId, title, slides } = found
  const idOf = (ordinal: number) => exportMediaId(input.exportId, ordinal)

  // A row exists only after its bytes do, so a slide with a row needs no copy.
  const have = new Set(
    (await db.select({ id: media.id }).from(media).where(inArray(media.id, slides.map((s) => idOf(s.ordinal))))).map((m) => m.id),
  )
  const added: (typeof media.$inferInsert)[] = []
  for (const slide of slides.filter((s) => !have.has(idOf(s.ordinal)))) {
    const object = await env.MEDIA.get(slide.key)
    if (!object) return { ok: false, error: 'not_found' }
    const jpeg = await object.arrayBuffer()
    await env.MEDIA.put(mediaKey(brandId, idOf(slide.ordinal)), jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
    added.push({
      id: idOf(slide.ordinal),
      brandId,
      uploadedByUserId: actor.userId,
      kind: 'image',
      status: 'ready',
      fileName: `${title}-${String(slide.ordinal + 1).padStart(2, '0')}.jpg`,
      contentType: 'image/jpeg',
      sizeBytes: jpeg.byteLength,
      width: slide.width,
      height: slide.height,
    })
  }
  // One statement per row: D1 allows 100 bound parameters in a statement, and 20 rows would pass it.
  const [first, ...rest] = added.map((row) => db.insert(media).values(row).onConflictDoNothing())
  if (first) await db.batch([first, ...rest])

  const rows = await db.select(MEDIA_VIEW).from(media).where(inArray(media.id, slides.map((s) => idOf(s.ordinal))))
  const posts = slides.flatMap((s) => rows.find((row) => row.id === idOf(s.ordinal)) ?? [])
  return posts.length === slides.length ? { ok: true, media: posts } : { ok: false, error: 'not_found' }
}
