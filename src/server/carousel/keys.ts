// Where video to carousel keeps its files in R2. Each owner's files share one prefix, so a cleanup is one deleteAll, and
// everything a board owns is under its prefix (docs/design/carousel-boards.md, "R2").
import { env } from 'cloudflare:workers'
import type { ImageType } from '#/lib/styles'

type Board = { brandId: string; boardId: string }
type Carousel = Board & { carouselId: string }
type Export = Carousel & { id: string }

export const boardPrefix = (b: Board) => `brands/${b.brandId}/boards/${b.boardId}/`

const EXTENSIONS: Record<ImageType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

/** A board's photos: frames cut from its sources and their edits, all JPEGs, and the creator's uploads in their own type. */
export const photoKey = (b: Board, photoId: string, type: ImageType = 'image/jpeg') => `${boardPrefix(b)}photos/${photoId}.${EXTENSIONS[type]}`

/** The content type of a photo stored at `key`, from its extension. */
export const photoContentType = (key: string): ImageType => (key.endsWith('.png') ? 'image/png' : key.endsWith('.webp') ? 'image/webp' : 'image/jpeg')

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
