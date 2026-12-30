// A video's thumbnails and cover photos. Each is a slide of an ordinary carousel board tied to the video: a video has any
// number of boards, and a board any number of thumbnails. getVideo lists them, and the carousel operations change them.
import { z } from 'zod'
import { Aspect, ASPECT_HINT } from '#/lib/carousel-doc'
import { createScratchCarousel } from '#/server/carousel/carousels'
import { touch } from './files'
import { ownedVideo, videoIdInput, type VideoActor } from './videos'

export const createVideoThumbnailInput = videoIdInput.extend({
  aspect: Aspect.describe(`The size, which the creator picks: "16:9" is horizontal, for a thumbnail, and "9:16" vertical, for a cover photo. Ask if they haven't said. Any other: ${ASPECT_HINT}.`),
  title: z.string().trim().min(1).max(120).describe('A short name that tells this board from the video\'s others, such as "Cabin close-ups". It is the heading above its thumbnails on the video\'s page.'),
  requestId: z.uuid().optional().describe('Optional UUID. Send the same one when you retry, so no second board is made.'),
})

/** Makes a blank board for thumbnails of the video. A retry with the same `requestId` returns the first one. */
export async function createVideoThumbnail(actor: VideoActor, { videoId, ...board }: z.infer<typeof createVideoThumbnailInput>) {
  const owned = actor.onlyVideoId ? undefined : await ownedVideo(actor, videoId)
  if (!owned) return { ok: false, error: 'not_found' } as const
  const made = await createScratchCarousel(actor, { ...board, brandId: owned.brandId }, videoId)
  if (made.ok) await touch(videoId)
  return made
}
