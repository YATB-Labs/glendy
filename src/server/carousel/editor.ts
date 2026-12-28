// What the carousel editor opens with (docs/design/carousel-editor.md, "The editor"): the carousel, the source video
// it is cut from, and the photos its layers can show, in one read.
import { z } from 'zod'
import { EMPTY_BRAND_KIT } from '#/lib/brand-kit'
import { getBrandKit } from '#/server/brands'
import { getCarousel } from './carousels'
import { getConversion } from './conversions'
import { listCarouselPhotos } from './library-photos'

type Actor = { userId: string }

export const getCarouselEditorInput = z.object({ conversionId: z.string().min(1), carouselId: z.string().min(1) })

/**
 * The carousel with its document, its post, how far the video's prep is (a carousel is saved at Convert, before the
 * video is ready), the source (the video's URL and length, the transcript lines and the storyboard sheets), and the
 * photos its layers can show, each with its video moment or upload name.
 */
export async function getCarouselEditor(actor: Actor, input: z.infer<typeof getCarouselEditorInput>) {
  const { conversionId, carouselId } = input
  const [result, conversion, photos] = await Promise.all([
    getCarousel(actor, { carouselId }),
    getConversion(actor, { conversionId }),
    listCarouselPhotos(actor, { carouselId }),
  ])
  if (!result.ok || result.carousel.conversionId !== conversionId || !conversion.ok) return { ok: false, error: 'not_found' } as const
  const kit = await getBrandKit(actor, { brandId: result.carousel.brandId })
  const video = conversion.assets.find((a) => a.role === 'video' && a.ordinal === 0)
  const shown = photos.ok ? photos.photos : []
  return {
    ok: true as const,
    carousel: result.carousel,
    doc: result.doc,
    brandKit: kit.ok ? { colors: kit.colors, fonts: kit.fonts } : EMPTY_BRAND_KIT,
    post: conversion.conversion.post,
    conversion: { status: conversion.conversion.status, errorCode: conversion.conversion.errorCode },
    photos: shown,
    source: {
      conversionId,
      videoUrl: video ? `/api/conversions/${conversionId}/assets/${video.id}` : null,
      // Before the file is probed, the post's length, or else just past the latest photo's moment.
      durationMs: video?.durationMs ?? conversion.conversion.post.durationMs ?? Math.max(1000, ...shown.map((p) => (p.timeMs ?? 0) + 1000)),
      transcript: (conversion.transcript?.segments ?? []).map(({ startMs, endMs, text }) => ({ startMs, endMs, text })),
      sheets: conversion.sheets,
    },
  }
}
