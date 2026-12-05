// Where video to carousel keeps its files in R2. Each owner's files share one prefix, so a cleanup is one deleteAll, and
// everything a board owns is under its prefix (docs/design/carousel-boards.md, "R2").
import { env } from 'cloudflare:workers'

type Board = { brandId: string; boardId: string }
type Carousel = Board & { carouselId: string }
type Export = Carousel & { id: string }

export const boardPrefix = (b: Board) => `brands/${b.brandId}/boards/${b.boardId}/`

/** A board's photos: frames cut from its sources, and their edits. */
export const photoKey = (b: Board, photoId: string) => `${boardPrefix(b)}photos/${photoId}.jpg`

/** Everything a carousel owns: its exports, and the renders Glendy checked its draft with. */
export const carouselPrefix = (c: Carousel) => `${boardPrefix(c)}carousels/${c.carouselId}/`

/** One export: the document it renders, a JPEG per slide, and the zip of them. */
export const exportPrefix = (e: Export) => `${carouselPrefix(e)}exports/${e.id}/`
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
export const draftRenderKey = (c: Carousel, attempt: number, callId: string) => `${carouselPrefix(c)}drafts/${attempt}/${callId}.jpg`
