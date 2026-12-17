// Where video to carousel keeps its files in R2. Each owner's files share one prefix, so a cleanup is one deleteAll.
import { env } from 'cloudflare:workers'

type Export = { id: string; brandId: string; carouselId: string }

/** A conversion's slide photos: frames cut from its video, and their edits. */
export const photosPrefix = (brandId: string, conversionId: string) => `brands/${brandId}/conversions/${conversionId}/photos/`
export const photoKey = (brandId: string, conversionId: string, photoId: string) => `${photosPrefix(brandId, conversionId)}${photoId}.jpg`

/** Everything a carousel owns: its exports, and the renders Glendy checked its draft with. */
export const carouselPrefix = (brandId: string, carouselId: string) => `brands/${brandId}/carousels/${carouselId}/`

/** One export: the document it renders, a JPEG per slide, and the zip of them. */
export const exportPrefix = (e: Export) => `${carouselPrefix(e.brandId, e.carouselId)}exports/${e.id}/`
export const exportDocKey = (e: Export) => `${exportPrefix(e)}doc.json`
export const exportImageKey = (e: Export, ordinal: number) => `${exportPrefix(e)}${String(ordinal + 1).padStart(2, '0')}.jpg`
export const exportZipKey = (e: Export) => `${exportPrefix(e)}carousel.zip`

/** Deletes every R2 object under `prefix`. */
export async function deleteAll(prefix: string) {
  let page: string | undefined
  do {
    const listed = await env.MEDIA.list({ prefix, cursor: page })
    if (listed.objects.length) await env.MEDIA.delete(listed.objects.map((o) => o.key))
    page = listed.truncated ? listed.cursor : undefined
  } while (page)
}

/** A picture of a draft's slide that Glendy rendered to check it, kept with the conversation that shows it. */
export const draftRenderKey = (brandId: string, carouselId: string, attempt: number, callId: string) => `${carouselPrefix(brandId, carouselId)}drafts/${attempt}/${callId}.jpg`

/** The render of a slide take that Glendy checked it with, which the next round's writer sees as its parent. */
export const takeImageKey = (brandId: string, carouselId: string, takeId: string) => `${carouselPrefix(brandId, carouselId)}takes/${takeId}.jpg`

/** An image a board chat tool showed the model, such as a preview of a frame, kept with the conversation that replays it. */
export const askImageKey = (brandId: string, carouselId: string, askId: string, callId: string, index: number) => `${carouselPrefix(brandId, carouselId)}asks/${askId}/${callId}-${index}.jpg`
