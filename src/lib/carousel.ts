// Video-to-carousel vocabulary shared by the operations (server) and the carousel pages (client).
// Design: docs/design/video-to-carousel.md.
import type { Aspect, Slide } from '#/lib/carousel-doc'
import type { ASSET_ROLES, CAROUSEL_EXPORT_STATUSES, CAROUSEL_STATUSES, PHOTO_EDIT_STATUSES, POST_MEDIA_TYPES, POST_PROCESS_STATUSES } from '#/server/db/schema'

/** A conversion as clients see it: its own queued, ready or failed, with the post's stage while it waits. */
export type ConversionStatus = 'queued' | 'downloading' | 'transcribing' | 'storyboarding' | 'ready' | 'failed'
export type PostProcessStatus = (typeof POST_PROCESS_STATUSES)[number]
export type CarouselStatus = (typeof CAROUSEL_STATUSES)[number]
export type PhotoEditStatus = (typeof PHOTO_EDIT_STATUSES)[number]
export type ExportStatus = (typeof CAROUSEL_EXPORT_STATUSES)[number]
export type AssetRole = (typeof ASSET_ROLES)[number]
type PostMediaType = (typeof POST_MEDIA_TYPES)[number]

/** The look every slide of a draft shares, which Glendy decides before it designs a slide. */
export type DraftLook = { displayFont: string; bodyFont: string; colors: string[]; notes: string }
/** A draft's outline: its title, its look, and what each slide says, in order. */
export type DraftPlan = { title: string; look: DraftLook; slides: { idea: string; needsPerson: boolean }[] }

/**
 * How far a draft has come while it is generating (docs/design/carousel-editor.md, "How the draft is written"): what
 * Glendy read, the outline it wrote, each slide as it stands by index (null until written), and the slide it is
 * working on. Null before the first step and after.
 */
export type CarouselProgress = {
  phase: 'reading' | 'designing' | 'saving'
  aspect: Aspect
  facts: { durationMs: number; words: number } | null
  plan: DraftPlan | null
  slides: (Slide | null)[]
  working: number | null
}

/** The tools Glendy uses while it writes the draft (src/server/carousel/draft-agent.ts). */
export const DRAFT_TOOLS = ['list_styles', 'get_style', 'set_outline', 'write_slide', 'render_slide', 'view_frame', 'delete_slide', 'move_slide', 'finish'] as const
export type DraftTool = (typeof DRAFT_TOOLS)[number]

/** The longest message a creator can start a draft with. */
export const MAX_REQUEST_CHARS = 2000
/** What a creator asks Glendy for, naming one of their styles or none. Glendy finds a named style with its tools. */
export const carouselRequest = (styleTitle: string | null) => `Turn this video into an Instagram carousel${styleTitle ? ` in my style, ${styleTitle}` : ''}.`

/** A carousel conversation as a client lists it (docs/design/carousel-editor.md, "Conversations"). */
export type ConversationView = { id: string; carouselId: string; title: string; createdAt: Date; updatedAt: Date }
/** What a message shows: words, or one of Glendy's steps, such as "Checked slide 2", with the slide it was on. */
export type ConversationPart = { type: 'text'; text: string } | { type: 'activity'; tool: DraftTool; label: string; slideIndex: number | null }
export type ConversationMessageView = { seq: number; role: 'user' | 'assistant'; createdAt: Date; parts: ConversationPart[] }

export const isFinal = (status: ConversionStatus) => status === 'ready' || status === 'failed'

/** What a conversion takes on: 30 transcription chunks and 113 storyboard sheets at most, on a standard-1 container. */
export const MAX_VIDEO_MINUTES = 30
export const MAX_VIDEO_MS = MAX_VIDEO_MINUTES * 60_000
export const MAX_VIDEO_GB = 1
export const MAX_VIDEO_BYTES = MAX_VIDEO_GB * 1024 ** 3

/** Why a post can't be converted. */
export const BLOCK_REASONS = ['already_carousel', 'photo', 'no_video', 'too_long'] as const
export type BlockReason = (typeof BLOCK_REASONS)[number]

export function blockReason(mediaType: PostMediaType | null, durationMs: number | null): BlockReason | null {
  if (mediaType === 'carousel') return 'already_carousel'
  if (mediaType === 'image') return 'photo'
  if (mediaType !== 'video') return 'no_video'
  return durationMs !== null && durationMs > MAX_VIDEO_MS ? 'too_long' : null
}

/** Why processing a post failed: the scrape, a download, or the video's analysis. */
export const POST_ERRORS = [
  'post_unavailable',
  'too_long',
  'too_large',
  'scrape_failed',
  'download_failed',
  'transcribe_failed',
  'storyboard_failed',
  'unknown',
] as const
export type PostError = (typeof POST_ERRORS)[number]

/** Why a conversion failed: its post's processing failed, or the post is not a video. */
export const CONVERSION_ERRORS = [...POST_ERRORS, 'not_a_video'] as const
export type ConversionError = (typeof CONVERSION_ERRORS)[number]

/** Why a carousel draft failed (docs/design/carousel-editor.md, "States and failures"). */
export const CAROUSEL_ERRORS = ['script_failed', 'frames_failed', 'not_ready', 'unknown'] as const
export type CarouselError = (typeof CAROUSEL_ERRORS)[number]

/** Why Remove captions failed: the image model didn't finish. */
export const PHOTO_EDIT_ERRORS = ['edit_failed'] as const
export type PhotoEditError = (typeof PHOTO_EDIT_ERRORS)[number]

/** Why an export failed: a slide didn't render in the browser, or something else on Glendy's side. */
export const EXPORT_ERRORS = ['render_failed', 'unknown'] as const
export type ExportError = (typeof EXPORT_ERRORS)[number]
