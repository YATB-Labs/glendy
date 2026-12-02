// What the carousel editor opens with (docs/design/carousel-editor.md, "The editor"): the carousel, the source video
// it is cut from, and Glendy's conversation that wrote it, in one read; and what it follows while the draft is written.
import { z } from 'zod'
import { getCarousel } from './carousels'
import { getConversion } from './conversions'
import { draftConversationId, getCarouselConversation } from './conversations'

type Actor = { userId: string }

export const getCarouselEditorInput = z.object({ conversionId: z.string().min(1), carouselId: z.string().min(1) })

/**
 * The carousel with its document, its post, how far the video's prep is (a first carousel is saved at Convert, before
 * the video is ready), the source (the video's URL and length, the transcript lines and the storyboard sheets), and
 * the conversation that wrote the draft, once it has started.
 */
export async function getCarouselEditor(actor: Actor, input: z.infer<typeof getCarouselEditorInput>) {
  const { conversionId, carouselId } = input
  const [result, conversion] = await Promise.all([getCarousel(actor, { carouselId }), getConversion(actor, { conversionId })])
  if (!result.ok || result.carousel.conversionId !== conversionId || !conversion.ok) return { ok: false, error: 'not_found' } as const
  const video = conversion.assets.find((a) => a.role === 'video' && a.ordinal === 0)
  const read = await getCarouselConversation(actor, { conversationId: draftConversationId(carouselId) })
  // Before the file is probed, the post's length, or else just past the last slide's moment.
  const photoTimes = result.doc?.slides.map((s) => s.photo?.timeMs ?? 0) ?? []
  return {
    ok: true as const,
    carousel: result.carousel,
    doc: result.doc,
    post: conversion.conversion.post,
    conversion: { status: conversion.conversion.status, errorCode: conversion.conversion.errorCode },
    conversation: read.ok ? { ...read.conversation, messages: read.messages } : null,
    source: {
      conversionId,
      videoUrl: video ? `/api/conversions/${conversionId}/assets/${video.id}` : null,
      durationMs: video?.durationMs ?? conversion.conversion.post.durationMs ?? Math.max(1000, ...photoTimes.map((t) => t + 1000)),
      transcript: (conversion.transcript?.segments ?? []).map(({ startMs, endMs, text }) => ({ startMs, endMs, text })),
      sheets: conversion.sheets,
    },
  }
}

export const getDraftLiveInput = z.object({ carouselId: z.string().min(1) })

/**
 * The carousel with its progress and the draft's conversation with Glendy's live reply, in one read, for a client
 * that follows the draft while it is written.
 */
export async function getDraftLive(actor: Actor, input: z.infer<typeof getDraftLiveInput>) {
  const [result, read] = await Promise.all([getCarousel(actor, input), getCarouselConversation(actor, { conversationId: draftConversationId(input.carouselId) })])
  if (!result.ok) return { ok: false, error: 'not_found' } as const
  return { ok: true as const, carousel: result.carousel, messages: read.ok ? read.messages : [] }
}
