// What the carousel editor opens with (docs/design/carousel-editor.md, "The editor"): the carousel, the source video
// it is cut from, and Glendy's conversation that wrote it, in one read; and what it follows while the draft is written.
import { z } from 'zod'
import { EMPTY_BRAND_KIT } from '#/lib/brand-kit'
import type { QuestionsView } from '#/lib/questions'
import { getBrandKit } from '#/server/brands'
import { getCarousel } from './carousels'
import { conversionStatus, getConversion } from './conversions'
import { draftConversationId, getCarouselConversation } from './conversations'
import { listCarouselPhotos } from './library-photos'
import { questionsOf } from './questions'

type Actor = { userId: string }

export const getCarouselEditorInput = z.object({ conversionId: z.string().min(1), carouselId: z.string().min(1) })

/**
 * The carousel with its document, its post, how far the video's prep is (a first carousel is saved at Convert, before
 * the video is ready), the source (the video's URL and length, the transcript lines and the storyboard sheets), and
 * the messages of the conversation that wrote the draft, empty before it starts, and the photos its layers can
 * show, each with its video moment or upload name.
 */
export async function getCarouselEditor(actor: Actor, input: z.infer<typeof getCarouselEditorInput>) {
  const { conversionId, carouselId } = input
  const [result, conversion, read, photos] = await Promise.all([
    getCarousel(actor, { carouselId }),
    getConversion(actor, { conversionId }),
    getCarouselConversation(actor, { conversationId: draftConversationId(carouselId) }),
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
    messages: read.ok ? read.messages : [],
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

export const getDraftLiveInput = z.object({ conversionId: z.string().min(1), carouselId: z.string().min(1) })

/**
 * The carousel with its progress, the draft's conversation with Glendy's live reply, and how far the video's prep is,
 * in one read, for a client that follows the draft while the video is prepped and the draft is written.
 */
export async function getDraftLive(actor: Actor, input: z.infer<typeof getDraftLiveInput>) {
  const [result, read, conversion, asked] = await Promise.all([
    getCarousel(actor, input),
    getCarouselConversation(actor, { conversationId: draftConversationId(input.carouselId) }),
    conversionStatus(actor, input.conversionId),
    questionsOf(input.carouselId),
  ])
  if (!result.ok || result.carousel.conversionId !== input.conversionId || !conversion) return { ok: false, error: 'not_found' } as const
  // The questions of this attempt at the draft, after the owner check above.
  const questions: QuestionsView[] = asked.flatMap(({ attempt, ...q }) => (q.askId === null && attempt === result.carousel.attempt ? [q] : []))
  return { ok: true as const, carousel: result.carousel, conversion, messages: read.ok ? read.messages : [], questions }
}
