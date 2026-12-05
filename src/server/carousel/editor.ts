// What the carousel editor opens with (docs/design/carousel-editor.md, "The editor"): the carousel, the board's source
// video it is cut from, and Glendy's conversation that wrote it, in one read; and what it follows while the draft is written.
import { z } from 'zod'
import type { SourceError, SourceStatus } from '#/lib/carousel'
import { getBoard, getSource, type SourceView } from './boards'
import { getCarousel, type CarouselView } from './carousels'
import { boardPhotos } from './photos'
import { draftConversationId, getCarouselConversation } from './conversations'

type Actor = { userId: string }

/** The source's prep as the editor shows it. */
export type Prep = { status: SourceStatus; errorCode: SourceError | null }

/**
 * A failed source shows as queued while a draft is generating: its run has it processed again first (a retry), or
 * fails the draft with the source's error.
 */
const prepOf = (carousel: Pick<CarouselView, 'status'>, source: SourceView): Prep =>
  carousel.status === 'generating' && source.status === 'failed' ? { status: 'queued', errorCode: null } : { status: source.status, errorCode: source.errorCode }

export const getCarouselEditorInput = z.object({ boardId: z.string().min(1), carouselId: z.string().min(1) })

/**
 * The carousel with its document, the post of its board's source, how far that source's prep is (a first carousel is
 * saved at Convert, before the video is ready), the source (the video's URL and length, the transcript lines and the
 * storyboard sheets), the board's photos with the moment each shows, and the messages of the conversation that wrote
 * the draft, empty before it starts.
 */
export async function getCarouselEditor(actor: Actor, input: z.infer<typeof getCarouselEditorInput>) {
  const { boardId, carouselId } = input
  const [result, board, read] = await Promise.all([
    getCarousel(actor, { carouselId }),
    getBoard(actor, { boardId }),
    getCarouselConversation(actor, { conversationId: draftConversationId(carouselId) }),
  ])
  // A board has one source for now.
  const first = board.ok ? board.board.sources[0] : undefined
  if (!result.ok || result.carousel.boardId !== boardId || !first) return { ok: false, error: 'not_found' } as const
  const [source, photos] = await Promise.all([getSource(actor, { boardId, sourceId: first.id }), boardPhotos(boardId)])
  if (!source.ok) return { ok: false, error: 'not_found' } as const
  const video = source.assets.find((a) => a.role === 'video' && a.ordinal === 0)
  // Before the file is probed, the post's length, or else just past the latest moment a photo was cut at.
  const photoTimes = photos.map((p) => p.timeMs ?? 0)
  return {
    ok: true as const,
    carousel: result.carousel,
    doc: result.doc,
    post: first.post,
    prep: prepOf(result.carousel, first),
    messages: read.ok ? read.messages : [],
    photos,
    source: {
      boardId,
      sourceId: first.id,
      videoUrl: video ? `/api/boards/${boardId}/sources/${first.id}/assets/${video.id}` : null,
      durationMs: video?.durationMs ?? first.post.durationMs ?? Math.max(1000, ...photoTimes.map((t) => t + 1000)),
      transcript: (source.transcript?.segments ?? []).map(({ startMs, endMs, text }) => ({ startMs, endMs, text })),
      sheets: source.sheets,
    },
  }
}

export const getDraftLiveInput = z.object({ boardId: z.string().min(1), carouselId: z.string().min(1) })

/**
 * The carousel with its progress, the draft's conversation with Glendy's live reply, and how far its source's prep is,
 * in one read, for a client that follows the draft while the video is prepped and the draft is written.
 */
export async function getDraftLive(actor: Actor, input: z.infer<typeof getDraftLiveInput>) {
  const [result, read, board] = await Promise.all([
    getCarousel(actor, input),
    getCarouselConversation(actor, { conversationId: draftConversationId(input.carouselId) }),
    getBoard(actor, { boardId: input.boardId }),
  ])
  const first = board.ok ? board.board.sources[0] : undefined
  if (!result.ok || result.carousel.boardId !== input.boardId || !first) return { ok: false, error: 'not_found' } as const
  return { ok: true as const, carousel: result.carousel, prep: prepOf(result.carousel, first), messages: read.ok ? read.messages : [] }
}
