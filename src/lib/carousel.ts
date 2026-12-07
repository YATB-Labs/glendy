// Video-to-carousel vocabulary shared by the operations (server) and the carousel pages (client).
// Design: docs/design/video-to-carousel.md and docs/design/carousel-boards.md.
import { ASPECT_RATIO, type Aspect, type Slide } from '#/lib/carousel-doc'
import type {
  ASSET_ROLES,
  CAROUSEL_EXPORT_STATUSES,
  CAROUSEL_STATUSES,
  PHOTO_EDIT_STATUSES,
  POST_MEDIA_TYPES,
  POST_PROCESS_STATUSES,
  TASK_KINDS,
  TASK_STATUSES,
  TURN_STATUSES,
} from '#/server/db/schema'

/** A board source as clients see it: its post's processing stage, ready, or failed. */
export type SourceStatus = 'queued' | 'downloading' | 'transcribing' | 'storyboarding' | 'ready' | 'failed'
export type PostProcessStatus = (typeof POST_PROCESS_STATUSES)[number]
export type CarouselStatus = (typeof CAROUSEL_STATUSES)[number]
export type TurnStatus = (typeof TURN_STATUSES)[number]
export type TaskStatus = (typeof TASK_STATUSES)[number]
export type TaskKind = (typeof TASK_KINDS)[number]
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
export const DRAFT_TOOLS = ['list_styles', 'get_style', 'set_outline', 'write_slide', 'render_slide', 'render_carousel', 'view_frame', 'delete_slide', 'move_slide', 'finish'] as const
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
/**
 * What a creator asks Glendy for: one carousel in one of their styles or none, or one in each of several styles, from
 * `videos` source videos (none on a board started from scratch). Glendy starts a carousel per style, and each finds its
 * style by name with its tools.
 */
export function carouselRequest(styleTitles: readonly string[], videos = 1) {
  const turn = videos === 0 ? 'Make' : videos === 1 ? 'Turn this video into' : 'Turn these videos into'
  if (styleTitles.length > 1) return `${turn} Instagram carousels, one in each of my styles: ${styleTitles.map((t) => `"${t}"`).join(', ')}.`
  return `${turn} an Instagram carousel${styleTitles.length ? ` in my style, ${styleTitles[0]}` : ''}.`
}

/** A board started from scratch: the creator's words, then what they ask for in the styles they picked. */
export const scratchRequest = (words: string, styleTitles: readonly string[]) => `${words.trim()}\n\n${carouselRequest(styleTitles, 0)}`

/**
 * The step a turn starts with, written by the server rather than the model (docs/design/carousel-boards.md, "Sources"):
 * one call per source, which has it processed and waits for it.
 */
export const PROCESS_SOURCE = 'process_source'
/** Glendy's tool on a board that starts a task drafting a new carousel (docs/design/carousel-boards.md, "Board tools"). */
export const CREATE_CAROUSEL = 'create_carousel'
/** Glendy's tool on a board that starts a task editing one of its carousels. */
export const EDIT_CAROUSEL = 'edit_carousel'
/** Glendy's tool on a board that starts a task adding versions of a slide as its alternates. */
export const VARY_SLIDE = 'vary_slide'
/** The tools an edit task uses (src/server/carousel/edit-agent.ts): apply_ops saves a change, and finish ends the edit. */
export const EDIT_TOOLS = ['apply_ops', 'finish'] as const
export type EditTool = (typeof EDIT_TOOLS)[number]
/** A step a chat shows: one of a task's tool calls, a source being processed, or a carousel Glendy started or edited. */
export type ChatTool = DraftTool | EditTool | typeof PROCESS_SOURCE | typeof CREATE_CAROUSEL | typeof EDIT_CAROUSEL | typeof VARY_SLIDE
/**
 * Where one of Glendy's tool calls is: `writing` while the model streams its input, `queued` once written until the
 * Workflow runs it, `running`, then `done` or `failed`.
 */
export type StepStatus = 'writing' | 'queued' | 'running' | 'done' | 'failed'
/**
 * What a message shows: words, or one of Glendy's tool calls as a step, such as "Writing slide 3" or "Wrote the
 * outline: 6 slides", with its label for its status. `detail` is what a fix fixed.
 */
export type ConversationPart =
  | { type: 'text'; text: string }
  | {
      type: 'step'
      id: string
      tool: ChatTool
      label: string
      status: StepStatus
      detail: string | null
      /** For a step that processes a source: the source's stage while it runs, and why it failed. */
      source?: { status: SourceStatus; errorCode: SourceError | null }
      /** For a step that started a carousel: the carousel, while it is on the board. */
      carouselId?: string
    }
/**
 * One message of a conversation as a client shows it. The reply Glendy is writing or running now is the last one and
 * has `thinking`, true while the model has said nothing since it started or last thought. A creator's message that
 * tags carousels or slides has `tags`, each as it shows on a chip: "Title" or "Title › Slide 3".
 */
export type ConversationMessageView = { seq: number; role: 'user' | 'assistant'; createdAt: Date; parts: ConversationPart[]; thinking?: boolean; tags?: string[] }

export const isFinal = (status: SourceStatus) => status === 'ready' || status === 'failed'

/** What a source video can be: 30 transcription chunks and 113 storyboard sheets at most, on a standard-1 container. */
export const MAX_VIDEO_MINUTES = 30
export const MAX_VIDEO_MS = MAX_VIDEO_MINUTES * 60_000
export const MAX_VIDEO_GB = 1
export const MAX_VIDEO_BYTES = MAX_VIDEO_GB * 1024 ** 3

/** Why a post can't be a board's source. */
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

/** Why a source failed: its post's processing failed, or the post is not a video. */
export const SOURCE_ERRORS = [...POST_ERRORS, 'not_a_video'] as const
export type SourceError = (typeof SOURCE_ERRORS)[number]

/**
 * Why a carousel draft failed (docs/design/carousel-editor.md, "States and failures"): its source failed while the
 * draft waited for it, or the draft itself failed. `context_too_large` is a request past the model's limits: the
 * board's sources together are more than the model reads at once (docs/design/carousel-boards.md, "Sources").
 */
export const CAROUSEL_ERRORS = [...SOURCE_ERRORS, 'script_failed', 'frames_failed', 'context_too_large'] as const
export type CarouselError = (typeof CAROUSEL_ERRORS)[number]

/** Why a turn or a task failed: a source failed, a draft failed, or its carousel was deleted while it ran. */
export const TURN_ERRORS = [...CAROUSEL_ERRORS, 'cancelled'] as const
export type TurnError = (typeof TURN_ERRORS)[number]

/** A turn as a client shows it: where Glendy's answer to one message is. */
export type TurnView = { id: string; status: TurnStatus; attempt: number; errorCode: TurnError | null; createdAt: Date; finishedAt: Date | null }

/** Whether a turn has not reached Glendy's answer yet: it waits to start, or for its board's sources. */
export const isTurnBeforeDraft = (turn: Pick<TurnView, 'status'>) => turn.status === 'queued' || turn.status === 'waiting_for_sources'

/** Whether a turn is under way: before Glendy's answer, or answering and waiting for the tasks it started. */
export const isTurnActive = (turn: Pick<TurnView, 'status'>) => isTurnBeforeDraft(turn) || turn.status === 'running'

/**
 * The sources added since the board's last turn ended, which the next message's turn processes; none while a turn is
 * under way. A board takes a source only while no turn runs, so these are the ones no turn has seen.
 */
export function unsentSources<S extends { createdAt: Date }>(sources: S[], turns: Pick<TurnView, 'status' | 'finishedAt'>[]): S[] {
  if (turns.some(isTurnActive)) return []
  const ended = Math.max(0, ...turns.map((t) => (t.finishedAt ? new Date(t.finishedAt).getTime() : 0)))
  return sources.filter((s) => new Date(s.createdAt).getTime() >= ended)
}

/** What a create task drafts: Glendy's brief, the style it follows by title, and the carousel's shape. */
export type CreateTaskInput = { brief: string; style: string | null; aspect: Aspect | null }
/** What an edit task changes: the carousel, and Glendy's brief naming what to change. */
export type EditTaskInput = { carouselId: string; brief: string }
/** What a vary task makes: `count` versions of one selected slide of a carousel, as its alternates, as the brief asks. */
export type VaryTaskInput = { carouselId: string; slideId: string; count: number; brief: string }
/** A task's input, which it keeps: its tool call's input. */
export type TaskInput = CreateTaskInput | EditTaskInput | VaryTaskInput

/** A task as a client shows it: the carousel it works on, and where it is. */
export type TaskView = {
  id: string
  turnId: string
  kind: TaskKind
  carouselId: string | null
  status: TaskStatus
  attempt: number
  errorCode: TurnError | null
  createdAt: Date
  finishedAt: Date | null
}

/** Whether a task is under way: queued behind its turn's running tasks, or running. */
export const isTaskActive = (task: Pick<TaskView, 'status'>) => task.status === 'queued' || task.status === 'running'

/** Why Remove captions failed: the image model didn't finish. */
export const PHOTO_EDIT_ERRORS = ['edit_failed'] as const
export type PhotoEditError = (typeof PHOTO_EDIT_ERRORS)[number]

/** Why an export failed: a slide didn't render in the browser, or something else on Glendy's side. */
export const EXPORT_ERRORS = ['render_failed', 'unknown'] as const
export type ExportError = (typeof EXPORT_ERRORS)[number]

/** The most videos a board has, so a create's batch stays under D1's limits. */
export const MAX_BOARD_SOURCES = 20
