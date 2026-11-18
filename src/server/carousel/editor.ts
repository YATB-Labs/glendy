// What the carousel editor opens with (docs/design/carousel-editor.md, "The editor"): the carousel, its siblings, and
// the source video it is cut from, in one read.
import { z } from 'zod'
import { getCarousel, listCarousels } from './carousels'
import { getConversion } from './conversions'

type Actor = { userId: string }

export const getCarouselEditorInput = z.object({ conversionId: z.string().min(1), carouselId: z.string().min(1) })

/**
 * The carousel with its document, the conversion's other carousels, its post, and the source: the video's URL and
 * length, the transcript lines and the storyboard sheets.
 */
export async function getCarouselEditor(actor: Actor, input: z.infer<typeof getCarouselEditorInput>) {
  const { conversionId, carouselId } = input
  const [result, conversion, list] = await Promise.all([
    getCarousel(actor, { carouselId }),
    getConversion(actor, { conversionId }),
    listCarousels(actor, { conversionId, limit: 100 }),
  ])
  if (!result.ok || result.carousel.conversionId !== conversionId || !conversion.ok) return { ok: false, error: 'not_found' } as const
  const video = conversion.assets.find((a) => a.role === 'video' && a.ordinal === 0)
  // Before the file is probed, the post's length, or else just past the last slide's moment.
  const photoTimes = result.doc?.slides.map((s) => s.photo.timeMs ?? 0) ?? []
  return {
    ok: true as const,
    carousel: result.carousel,
    doc: result.doc,
    carousels: list.ok ? list.carousels : [],
    post: conversion.conversion.post,
    source: {
      conversionId,
      videoUrl: video ? `/api/conversions/${conversionId}/assets/${video.id}` : null,
      durationMs: video?.durationMs ?? conversion.conversion.post.durationMs ?? Math.max(1000, ...photoTimes.map((t) => t + 1000)),
      transcript: (conversion.transcript?.segments ?? []).map(({ startMs, endMs, text }) => ({ startMs, endMs, text })),
      sheets: conversion.sheets,
    },
  }
}
