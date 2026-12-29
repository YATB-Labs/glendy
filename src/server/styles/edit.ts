// One call that makes every edit the style screen makes: words, reference images, inspiration carousels and carousels
// made in Glendy. Each step calls the operation the web app calls, and each is idempotent, so a retried call is safe.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { MAX_CAROUSELS, MAX_IMAGES, MAX_INSTRUCTIONS, MAX_TITLE, type StyleError } from '#/lib/styles'
import { uuidFrom } from '#/lib/uuid'
import { brandAssetFile } from '#/server/library/assets'
import { addInspirationCarousel, removeInspirationCarousel, retryInspirationCarousel } from './inspiration'
import { removeMadeCarousel, saveCarouselToStyles } from './made-carousels'
import { addStyleImage, getStyle, ownedStyle, removeStyleImage, reorderStyleImages, type StyleView, type TooLong, updateStyle } from './styles'

type Actor = { userId: string }

const id = z.string().min(1)

export const editStyleInput = z.object({
  styleId: id.describe('The style, by id (from list_styles).'),
  title: z.string().max(MAX_TITLE).optional().describe(`A new title. Omit to keep it. At most ${MAX_TITLE} characters.`),
  instructions: z.string().max(MAX_INSTRUCTIONS).optional().describe(`New instructions, replacing the old. Omit to keep them. At most ${MAX_INSTRUCTIONS} characters.`),
  addUploadIds: z.array(id).max(MAX_IMAGES).default([]).describe('Uploads to add as reference images, at the end (ids "as_…" from list_uploads or finalize_media_upload; JPEG, PNG or WebP). An upload the style already has is not added twice.'),
  removeImageIds: z.array(id).max(MAX_IMAGES).default([]).describe("Reference images to delete from the style, by id (get_style().style.images[].id). The image's file is deleted with it; the upload it came from stays."),
  imageOrder: z.array(id).max(MAX_IMAGES).optional().describe("Every image id of the style, after this call's adds and removes, in the new order, cover first."),
  addInspirationUrls: z.array(z.string().trim().min(1).max(2048)).max(MAX_CAROUSELS).default([]).describe('Links to public TikTok or Instagram carousel posts to learn from. Glendy downloads each in the background; get_style shows its state.'),
  removeInspirationPostIds: z.array(id).max(MAX_CAROUSELS).default([]).describe('Inspiration carousels to unlink, by postId (get_style().style.inspirationCarousels[].postId).'),
  retryInspirationPostIds: z.array(id).max(MAX_CAROUSELS).default([]).describe('Inspiration carousels whose download failed, by postId, to download again.'),
  addCarousels: z
    .array(z.object({ carouselId: id.describe('A draft carousel of the same brand.'), slides: z.array(z.number().int().min(1)).min(1).optional().describe('Slide numbers as get_carousel shows them. Omit for every slide.') }))
    .max(MAX_CAROUSELS)
    .default([])
    .describe('Carousels made in Glendy to save into the style, or to save other slides of. Glendy exports each that has no export yet.'),
  removeCarouselIds: z.array(id).max(MAX_CAROUSELS).default([]).describe('Carousels made in Glendy to take out of the style. The carousel itself stays.'),
})

/** A step that did not apply. The rest of the call still did. */
export type EditFailure = { field: 'addUploadIds' | 'imageOrder' | 'addInspirationUrls' | 'retryInspirationPostIds' | 'addCarousels'; id: string | null; error: StyleError | 'conversion_id' }

export async function editStyle(
  actor: Actor,
  input: z.infer<typeof editStyleInput>,
): Promise<{ ok: true; style: StyleView; failed: EditFailure[] } | { ok: false; error: 'not_found' } | TooLong> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  if (!owned) return { ok: false, error: 'not_found' }
  const styleId = owned.id
  if (input.title !== undefined || input.instructions !== undefined) {
    const saved = await updateStyle(actor, { styleId, title: input.title, instructions: input.instructions })
    if (!saved.ok) return saved
  }
  const failed: EditFailure[] = []

  for (const imageId of input.removeImageIds) await removeStyleImage(actor, { styleId, imageId })
  for (const postId of input.removeInspirationPostIds) await removeInspirationCarousel(actor, { styleId, postId })
  for (const carouselId of input.removeCarouselIds) await removeMadeCarousel(actor, { styleId, carouselId })

  for (const uploadId of input.addUploadIds) {
    const added = await addUploadImage(actor, owned, uploadId)
    if (!added.ok) failed.push({ field: 'addUploadIds', id: uploadId, error: added.error })
  }
  for (const url of input.addInspirationUrls) {
    const added = await addInspirationCarousel(actor, { styleId, url })
    if (!added.ok) failed.push({ field: 'addInspirationUrls', id: url, error: added.error })
  }
  for (const postId of input.retryInspirationPostIds) {
    const retried = await retryInspirationCarousel(actor, { styleId, postId })
    if (!retried.ok) failed.push({ field: 'retryInspirationPostIds', id: postId, error: retried.error })
  }
  for (const { carouselId, slides } of input.addCarousels) {
    // get_carousel numbers the Final Carousel from 1; the export, and so the style, counts its slides from 0.
    const saved = await saveCarouselToStyles(actor, { carouselId, slides: slides?.map((n) => n - 1), add: [{ kind: 'existing', styleId }], remove: [] })
    const error = saved.ok ? saved.results.flatMap((r) => ('error' in r ? [r.error] : []))[0] : saved.error
    if (error) failed.push({ field: 'addCarousels', id: carouselId, error })
  }

  if (input.imageOrder) {
    const ordered = await reorderStyleImages(actor, { styleId, imageIds: input.imageOrder })
    if (!ordered.ok) failed.push({ field: 'imageOrder', id: null, error: ordered.error })
  }
  const style = await getStyle(actor, { styleId })
  return style.ok ? { ok: true, style: style.style, failed } : style
}

/** Copies an upload of the style's brand into the style as a reference image. Its id comes from the pair, so a retry, or the same upload again, is one image. */
async function addUploadImage(actor: Actor, style: { id: string; brandId: string }, uploadId: string) {
  const file = await brandAssetFile(actor, { brandId: style.brandId, assetId: uploadId })
  if (!file.ok) return file
  const object = await env.MEDIA.get(file.key)
  if (!object) return { ok: false, error: 'not_found' } as const
  return addStyleImage(actor, {
    styleId: style.id,
    imageId: await uuidFrom(`style-image:${style.id}:${uploadId}`),
    fileName: uploadId,
    contentType: file.contentType,
    bytes: new Uint8Array(await object.arrayBuffer()),
  })
}
