// Video-to-carousel vocabulary shared by the operations (server) and the carousel pages (client).
// Design: docs/design/video-to-carousel.md.
import { ASPECT_RATIO, type Aspect, type Slide } from '#/lib/carousel-doc'
import type { ASSET_ROLES, CAROUSEL_EXPORT_STATUSES, CAROUSEL_STATUSES, PHOTO_EDIT_STATUSES, POST_MEDIA_TYPES, POST_PROCESS_STATUSES } from '#/server/db/schema'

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
/** One slide of the outline: what it says, how it is laid out ("big number", "list"), its exact lines, and whether the creator is on it. */
export type DraftOutlineSlide = { idea: string; layout: string; content: string[]; needsPerson: boolean }
/** A draft's outline: its title, its look, and each slide, in order. */
export type DraftPlan = { title: string; look: DraftLook; slides: DraftOutlineSlide[] }

/**
 * Where a draft's slide is: `queued` until it is written, `designing` once written, `checking` once rendered, and
 * `done` once Glendy turns to another slide or the whole carousel, or saves the draft. `failed` when its design was
 * given up.
 */
export type SlideStatus = 'queued' | 'designing' | 'checking' | 'done' | 'failed'
export const isActive = (status: SlideStatus | undefined) => status === 'designing' || status === 'checking'

/**
 * How far a draft has come while it is generating (docs/design/carousel-editor.md, "How the draft is written"): what
 * Glendy read, the outline it wrote, each slide as it stands by index (null until written) with its status, and the
 * slide written or rendered last. Null before the first step and after. A slide and its status are written alone, so
 * writers of different slides never undo each other.
 */
export type CarouselProgress = {
  phase: 'reading' | 'designing' | 'saving'
  aspect: Aspect
  facts: { durationMs: number; words: number } | null
  plan: DraftPlan | null
  slides: (Slide | null)[]
  slideStatus: SlideStatus[]
  latest: number | null
}

/**
 * The tools Glendy uses while it writes the draft (src/server/carousel/draft-agent.ts): the lead's, its two that hand
 * slides to slide designers in a parallel draft, and `done`, a slide designer's last call.
 */
export const DRAFT_TOOLS = [
  'list_styles',
  'get_style',
  'set_outline',
  'write_slide',
  'render_slide',
  'render_carousel',
  'view_frame',
  'delete_slide',
  'move_slide',
  'finish',
  'design_slides',
  'revise_slide',
  'done',
] as const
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

/**
 * A carousel conversation as a client sees it (docs/design/carousel-editor.md, "Conversations"). A slide thread, a
 * slide designer's run in a parallel draft, names its lead conversation and its slide; a lead has neither.
 */
export type ConversationView = { id: string; carouselId: string; title: string; parentId: string | null; slideIndex: number | null; createdAt: Date; updatedAt: Date }
/** A lead conversation as listed: with its slide threads, oldest first. */
export type ConversationListItem = ConversationView & { threads: ConversationView[] }
/**
 * One slide's steps in a lead conversation, folded into one row where the conversation first touches the slide. `key`
 * names the slide across deletes and moves; `slideIndex` is where it stands now, null once deleted. Its trail runs
 * oldest first, such as "designed", "checked", "fixed: callout overflowed"; only the latest fix keeps its note. In a
 * parallel draft, its slide designers' steps join the trail, and `threads` holds one thread per round with the
 * feedback that sent it back.
 */
export type SlideActivity = {
  type: 'slide'
  key: string
  slideIndex: number | null
  idea: string
  trail: string[]
  failed: boolean
  threads: { id: string; round: number; feedback: string | null }[]
}
/**
 * What a message shows: words, one of Glendy's steps, such as "Wrote the outline: 6 slides", or a slide's row. A slide
 * thread shows its steps one by one, such as "Checked the slide", with the slide it was on.
 */
export type ConversationPart = { type: 'text'; text: string } | { type: 'activity'; tool: DraftTool; label: string; slideIndex: number | null } | SlideActivity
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
