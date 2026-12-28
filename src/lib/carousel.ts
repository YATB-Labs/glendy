// Video-to-carousel vocabulary shared by the operations (server) and the carousel pages (client).
// Design: docs/design/video-to-carousel.md.
import { ASPECT_RATIO, type Aspect, type Slide } from '#/lib/carousel-doc'
import type { ASSET_ROLES, CAROUSEL_EXPORT_STATUSES, CAROUSEL_STATUSES, PHOTO_EDIT_STATUSES, POST_MEDIA_TYPES, POST_PROCESS_STATUSES, TAKE_ORIGINS, TAKE_REQUEST_STATUSES, TAKE_STATUSES } from '#/server/db/schema'
import type { Platform } from '#/server/social/types'

/** A conversion as clients see it: its own queued, ready or failed, with the post's stage while it waits. */
export type ConversionStatus = 'queued' | 'downloading' | 'transcribing' | 'storyboarding' | 'ready' | 'failed'
export type PostProcessStatus = (typeof POST_PROCESS_STATUSES)[number]
export type CarouselStatus = (typeof CAROUSEL_STATUSES)[number]
export type PhotoEditStatus = (typeof PHOTO_EDIT_STATUSES)[number]
export type ExportStatus = (typeof CAROUSEL_EXPORT_STATUSES)[number]
export type AssetRole = (typeof ASSET_ROLES)[number]
type PostMediaType = (typeof POST_MEDIA_TYPES)[number]

/**
 * The look every slide of a draft shares, as design tokens a designer can follow without seeing the other slides:
 * fonts, a type scale and a margin in px at the 1080 px canvas, a hex color per role, and short rules.
 */
export type DraftLook = {
  displayFont: string
  bodyFont: string
  sizes: { headline: number; subhead: number; body: number; label: number }
  colors: { background: string; text: string; muted: string; accent: string; highlight: string }
  margin: number
  background: string
  decoration: string
}
/** One slide of the outline: what it says, how it is laid out ("big number", "list") and its exact lines. */
export type DraftOutlineSlide = { idea: string; layout: string; content: string[] }
/** A draft's outline: its title, its look, and each slide, in order. */
export type DraftPlan = { title: string; look: DraftLook; slides: DraftOutlineSlide[] }

/**
 * Where a draft's slide is: `queued` until it is written, `designing` once written, `checking` once rendered, and
 * `done` once Glendy turns to another slide or the whole carousel, or saves the draft.
 */
export type SlideStatus = 'queued' | 'designing' | 'checking' | 'done'
export const isActive = (status: SlideStatus | undefined) => status === 'designing' || status === 'checking'
/** The statuses once Glendy turns to slide `index` (or to none): the slide it left is done. */
export const turnTo = (status: readonly SlideStatus[], index: number | null, to: SlideStatus) => status.map((s, i) => (i === index ? to : isActive(s) ? 'done' : s))

/**
 * A slide Glendy is writing in the answer that is streaming: the layers of its write_slide call that are complete so
 * far, built as the call builds them, so its slide and layer ids are the ones the write saves.
 */
export type BuildingSlide = { index: number; slide: Slide }

/**
 * How far a draft has come while it is generating (docs/design/carousel-editor.md, "How the draft is written"): the
 * outline Glendy wrote (null while it still reads the video), each slide as it stands by index (null until written)
 * with its status, and the slides the answer in flight is writing, the last one the slide Glendy is on. Null before
 * the first step and after. A slide and its status are written alone, so writers of different slides never undo each other.
 */
export type CarouselProgress = {
  aspect: Aspect
  plan: DraftPlan | null
  slides: (Slide | null)[]
  slideStatus: SlideStatus[]
  /** A preview, absent or empty between answers: each slide's write replaces its entry. */
  building?: BuildingSlide[]
}

/** Each slide's status as the creator sees it: the slide Glendy is writing now is designing, and the one it left is done. */
export function liveStatus({ slideStatus, building }: Pick<CarouselProgress, 'slideStatus' | 'building'>): SlideStatus[] {
  const at = building?.at(-1)?.index
  if (at === undefined) return slideStatus
  return turnTo(Array.from({ length: Math.max(slideStatus.length, at + 1) }, (_, i) => slideStatus[i] ?? 'queued'), at, 'designing')
}

/** The tools Glendy uses while it writes the draft (src/server/carousel/draft-agent.ts). */
export const DRAFT_TOOLS = ['list_styles', 'get_style', 'list_uploads', 'get_upload', 'set_outline', 'write_slide', 'render_slide', 'render_carousel', 'view_frame', 'delete_slide', 'move_slide', 'finish'] as const
export type DraftTool = (typeof DRAFT_TOOLS)[number]

/**
 * How render_carousel tiles a draft's written slides in one picture (the render route's sheet mode): up to 4 a row,
 * each 300 px wide under its index, so the model can compare them.
 */
export function contactSheet(aspect: Aspect, count: number) {
  const gap = 24
  const label = 36
  const columns = Math.min(Math.max(count, 1), 4)
  const tile = { width: 300, height: Math.round(300 / ASPECT_RATIO[aspect]) }
  return { columns, gap, label, tile, width: gap + columns * (tile.width + gap), height: gap + Math.ceil(count / 4) * (label + tile.height + gap) }
}

/** The longest message a creator can start a draft with. */
export const MAX_REQUEST_CHARS = 2000
/** What a creator asks Glendy for, naming one of their styles or none. Glendy finds a named style with its tools. */
export const carouselRequest = (styleTitle: string | null) => `Turn this video into an Instagram carousel${styleTitle ? ` in my style, ${styleTitle}` : ''}.`
/** What a creator asks Glendy for when starting a scratch carousel from a style, with an optional topic. */
export const scratchStyleRequest = (styleTitle: string, topic?: string) => {
  const clean = topic?.trim()
  return clean
    ? `Make an Instagram carousel in my style, ${styleTitle}, about ${clean}.`
    : `Make an Instagram carousel starter in my style, ${styleTitle}, with editable placeholder copy.`
}

/** A carousel conversation as a client lists it (docs/design/carousel-editor.md, "Conversations"). */
export type ConversationView = { id: string; carouselId: string; title: string; createdAt: Date; updatedAt: Date }
/**
 * Where one of Glendy's tool calls is: `writing` while the model streams its input, `queued` once written until the
 * Workflow runs it, `running`, then `done` or `failed`.
 */
export type StepStatus = 'writing' | 'queued' | 'running' | 'done' | 'failed'
/**
 * What a message shows: words, or one of Glendy's tool calls as a step, such as "Writing slide 3" or "Wrote the
 * outline: 6 slides", with its label for its status. `detail` is what a fix fixed.
 */
export type ConversationPart = { type: 'text'; text: string } | { type: 'step'; id: string; tool: DraftTool; label: string; status: StepStatus; detail: string | null }
/**
 * One message of a conversation as a client shows it. The reply Glendy is writing or running now is the last one and
 * has `thinking`, true while the model has said nothing since it started or last thought.
 */
export type ConversationMessageView = { seq: number; role: 'user' | 'assistant'; createdAt: Date; parts: ConversationPart[]; thinking?: boolean }

export const isFinal = (status: ConversionStatus) => status === 'ready' || status === 'failed'

/** What a conversion takes on: 30 transcription chunks and 113 storyboard sheets at most, on a standard-1 container. */
export const MAX_VIDEO_MINUTES = 30
export const MAX_VIDEO_MS = MAX_VIDEO_MINUTES * 60_000
export const MAX_VIDEO_GB = 1
export const MAX_VIDEO_BYTES = MAX_VIDEO_GB * 1024 ** 3

/** Why a post can't be converted. */
export const BLOCK_REASONS = ['already_carousel', 'photo', 'no_video', 'too_long', 'youtube'] as const
export type BlockReason = (typeof BLOCK_REASONS)[number]

export function blockReason(platform: Platform, mediaType: PostMediaType | null, durationMs: number | null): BlockReason | null {
  // YouTube's API policies forbid downloading its videos, which a conversion starts with.
  if (platform === 'youtube') return 'youtube'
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

/** Why a slide take or a request for takes failed: Glendy's model, or the render that checks a take. */
export const TAKE_ERRORS = ['takes_failed', 'render_failed'] as const
export type TakeError = (typeof TAKE_ERRORS)[number]
export type TakeRequestStatus = (typeof TAKE_REQUEST_STATUSES)[number]
export type TakeStatus = (typeof TAKE_STATUSES)[number]
export type TakeOrigin = (typeof TAKE_ORIGINS)[number]
export const MAX_TAKES_PER_PARENT = 6
export const MAX_TAKES_PER_ROUND = 12
export const MAX_TAKE_PARENTS = 4
