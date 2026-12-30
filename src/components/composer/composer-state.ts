// The composer's state (docs: the content calendar spec, "composer"): the files in order, the carousel shape, which
// accounts are turned off, the shared caption and cover, and each account's own caption, cover and settings. What each account gets is
// derived from it on every render with the shared rules (whatAccountGets), never stored, so an account that can't take
// the files greys out and keeps its pick and its overrides: fix the files and it comes back as it was.
import type { PlainKey } from '#/i18n/translate'
import type { MediaKind } from '#/lib/publish'
import { captionLength, captionProblem, whatAccountGets, type CaptionProblem, type MediaFacts, type PostFormat, type TargetReason } from '#/lib/publish-rules'
import type { Cover, Trial } from '#/lib/meta-publish'
import type { PublishTarget } from '#/server/publish/jobs'
import type { Platform } from '#/server/social/types'
import type { PostDetail } from '#/server/publish/posts'

export const SHAPES = ['4:5', '1:1'] as const
export type Shape = (typeof SHAPES)[number]
/** The size a photo is cropped to for a carousel: Instagram crops every slide to the first one's shape. */
export const SHAPE_SIZE: Record<Shape, readonly [number, number]> = { '4:5': [1080, 1350], '1:1': [1080, 1080] }

export type Item = {
  key: string
  kind: MediaKind
  /** The picked file, while it uploads and for a crop at Post time. A Post again's files have none. */
  file: File | null
  /** A preview to show: the converted photo, the video's poster, or the server's copy. */
  previewUrl: string | null
  /** What the rules read, once the browser has read the file. */
  facts: MediaFacts | null
  progress: number
  mediaId: string | null
  failed: 'too_large' | 'upload' | null
  /** The cropped copy uploaded for each shape, so a retried Post doesn't crop and upload again. */
  crops: Partial<Record<Shape, string>>
}

/** An account's own choices. A caption or cover of undefined uses the shared one; settings (TikTok's and YouTube's) are
 *  null until complete; a trial (Instagram's) is on when set. */
export type AccountDraft = { caption?: string; settings?: unknown | null; cover?: Cover; trial?: Trial }

export type ComposerState = {
  items: Item[]
  shape: Shape
  /** The accounts turned off. Every other account is picked. */
  off: string[]
  /** 'all', or the account whose tab is open. */
  tab: string
  caption: string
  /** The shared cover of a single video; null for its first frame. */
  cover: Cover | null
  /** Local datetime-local value ("YYYY-MM-DDTHH:MM") when scheduling, or null to post immediately. */
  scheduledAt: string | null
  accounts: Partial<Record<string, AccountDraft>>
}

export type ComposerAction =
  | { type: 'add'; items: Item[] }
  | { type: 'read'; key: string; previewUrl: string | null; facts: MediaFacts }
  | { type: 'progress'; key: string; progress: number }
  | { type: 'uploaded'; key: string; mediaId: string }
  | { type: 'failed'; key: string; failed: NonNullable<Item['failed']> }
  | { type: 'cropped'; key: string; shape: Shape; mediaId: string }
  | { type: 'remove'; key: string }
  | { type: 'move'; key: string; to: number }
  | { type: 'shape'; shape: Shape }
  | { type: 'toggle'; accountId: string }
  | { type: 'off'; off: string[] }
  | { type: 'tab'; tab: string }
  | { type: 'caption'; caption: string }
  /** undefined: Use shared. */
  | { type: 'accountCaption'; accountId: string; caption: string | undefined }
  | { type: 'settings'; accountId: string; settings: unknown | null }
  | { type: 'cover'; cover: Cover | null }
  /** undefined: Use shared. */
  | { type: 'accountCover'; accountId: string; cover: Cover | undefined }
  /** undefined: off. */
  | { type: 'trial'; accountId: string; trial: Trial | undefined }
  | { type: 'schedule'; scheduledAt: string | null }

export const emptyComposer = (scheduledAt: string | null = null): ComposerState => ({
  items: [],
  shape: '4:5',
  off: [],
  tab: 'all',
  caption: '',
  cover: null,
  scheduledAt,
  accounts: {},
})

/** Parses the composer's local schedule string into a valid future Date, or null when posting now / invalid. */
export function parseSchedule(scheduledAt: string | null, now = Date.now()): Date | null {
  if (!scheduledAt) return null
  const date = new Date(scheduledAt)
  return Number.isFinite(date.getTime()) && date.getTime() > now ? date : null
}

/** A Post again: the post's files, its shared caption, and each account's own caption where it had one. Which accounts
 *  are picked waits for the brand's accounts (pickOnly). TikTok's settings are asked for again, as its guidelines want, and so
 *  are YouTube's. */
export function fromPost(post: PostDetail): ComposerState {
  // The post's photos were cropped to its shape, so a square first photo means a 1:1 carousel.
  const photo = post.media.find((file) => file.kind === 'image')
  return {
    ...emptyComposer(),
    shape: photo?.width && photo.width === photo.height ? '1:1' : '4:5',
    items: post.media.map((file) => ({
      key: file.id,
      kind: file.kind,
      file: null,
      previewUrl: `/api/media/${file.id}/${file.kind === 'video' ? 'poster' : 'file'}`,
      facts: file,
      progress: 1,
      mediaId: file.id,
      failed: null,
      crops: {},
    })),
    caption: post.caption,
    accounts: Object.fromEntries(post.accounts.filter((a) => a.caption !== post.caption).map((a) => [a.accountId, { caption: a.caption }])),
  }
}

/** The accounts to turn off so that only `on` is picked. */
export const pickOnly = (targets: PublishTarget[], on: string[]) => targets.map((t) => t.accountId).filter((id) => !on.includes(id))

const patchItem = (state: ComposerState, key: string, patch: Partial<Item>) => ({
  ...state,
  items: state.items.map((item) => (item.key === key ? { ...item, ...patch } : item)),
})

const patchAccount = (state: ComposerState, accountId: string, patch: AccountDraft) => ({
  ...state,
  accounts: { ...state.accounts, [accountId]: { ...state.accounts[accountId], ...patch } },
})

export function composerReducer(state: ComposerState, action: ComposerAction): ComposerState {
  switch (action.type) {
    case 'add':
      return { ...state, items: [...state.items, ...action.items] }
    case 'read':
      return patchItem(state, action.key, { previewUrl: action.previewUrl, facts: action.facts })
    case 'progress':
      return patchItem(state, action.key, { progress: action.progress })
    case 'uploaded':
      return patchItem(state, action.key, { mediaId: action.mediaId, progress: 1 })
    case 'failed':
      return patchItem(state, action.key, { failed: action.failed })
    case 'cropped': {
      const item = state.items.find((i) => i.key === action.key)
      return item ? patchItem(state, action.key, { crops: { ...item.crops, [action.shape]: action.mediaId } }) : state
    }
    case 'remove':
      return { ...state, items: state.items.filter((item) => item.key !== action.key) }
    case 'move': {
      const item = state.items.find((i) => i.key === action.key)
      if (!item) return state
      const rest = state.items.filter((i) => i !== item)
      const to = Math.max(0, Math.min(rest.length, action.to))
      return { ...state, items: [...rest.slice(0, to), item, ...rest.slice(to)] }
    }
    case 'shape':
      return { ...state, shape: action.shape }
    case 'toggle':
      return { ...state, off: state.off.includes(action.accountId) ? state.off.filter((id) => id !== action.accountId) : [...state.off, action.accountId] }
    case 'off':
      return { ...state, off: action.off }
    case 'tab':
      return { ...state, tab: action.tab }
    case 'caption':
      return { ...state, caption: action.caption }
    case 'accountCaption':
      return patchAccount(state, action.accountId, { caption: action.caption })
    case 'settings':
      return patchAccount(state, action.accountId, { settings: action.settings })
    case 'cover':
      return { ...state, cover: action.cover }
    case 'accountCover':
      return patchAccount(state, action.accountId, { cover: action.cover })
    case 'trial':
      return patchAccount(state, action.accountId, { trial: action.trial })
    case 'schedule':
      return { ...state, scheduledAt: action.scheduledAt }
  }
}

const igRatioOk = ({ width, height }: MediaFacts) => !width || !height || (width / height >= 0.8 && width / height <= 1.91)

/** Whether the shape switch shows: a carousel with photos, or one photo Instagram would refuse as it is. */
export function hasShape(items: readonly Pick<Item, 'kind' | 'facts'>[]) {
  if (items.length > 1) return items.some((i) => i.kind === 'image')
  const [only] = items
  return only?.kind === 'image' && only.facts !== null && !igRatioOk(only.facts)
}

/** The shape a photo is cropped to at Post time, or null when it posts as it is (a video, or a photo already that size). */
export function cropOf(state: Pick<ComposerState, 'items' | 'shape'>, item: Pick<Item, 'kind' | 'facts'>): Shape | null {
  if (item.kind !== 'image' || !hasShape(state.items)) return null
  const [width, height] = SHAPE_SIZE[state.shape]
  return item.facts?.width === width && item.facts.height === height ? null : state.shape
}

/** The files as they will post, for the rules: a photo still being read counts as a photo of any size. */
export function mediaFacts(state: Pick<ComposerState, 'items' | 'shape'>): MediaFacts[] {
  return state.items.map((item) => {
    const facts = item.facts ?? { kind: item.kind, sizeBytes: 0, durationMs: null, width: null, height: null }
    const crop = cropOf(state, item)
    return crop ? { ...facts, width: SHAPE_SIZE[crop][0], height: SHAPE_SIZE[crop][1] } : facts
  })
}

/** Why an account can't take the post: what stops posting to it at all, or what its platform makes of the files. */
export type PostBlock = NonNullable<PublishTarget['blocked']> | TargetReason

export type Choice = {
  target: PublishTarget
  /** What the account gets of the files; null until there are files, or when it can't be posted to at all. */
  format: PostFormat | null
  captionMax: number
  block: PostBlock | null
  /** Picked, and able to take the files: it gets a job. */
  active: boolean
  caption: string
  /** The caption's length as the platform counts it. */
  captionLength: number
  ownCaption: boolean
  /** A single video's cover, the account's own or the shared one; null for the first frame. TikTok takes only a frame. */
  cover: Cover | null
  ownCover: boolean
  /** Instagram's trial reel, for a single video. */
  trial: Trial | null
  /** Anything of its own: the tab's blue dot. */
  customized: boolean
  /** What it needs before Post: its settings, or another caption. */
  needs: 'settings' | CaptionProblem | null
  /** TikTok's or YouTube's settings form; null until complete. */
  settings: unknown | null
}

/** A cover the video can have: a frame within it, or on every platform but TikTok an image. */
const coverFits = (cover: Cover | null | undefined, platform: Platform, video: MediaFacts) =>
  cover && (cover.kind === 'frame' ? cover.ms < (video.durationMs ?? 0) : platform !== 'tiktok') ? cover : null

/** The platforms whose own settings form must be complete before Post. */
export const hasSettings = (platform: Platform): platform is 'tiktok' | 'youtube' => platform === 'tiktok' || platform === 'youtube'

/** Facebook and YouTube take a cover only as an image, so the composer cuts a chosen frame to a JPEG. */
export const coverAsJpeg = (platform: Platform) => platform === 'facebook' || platform === 'youtube'

/** Each account as the chips and tabs show it, and what Post sends. */
export function choicesFor(targets: PublishTarget[], state: ComposerState, media: readonly MediaFacts[]): Choice[] {
  return targets.map((target) => {
    const id = target.accountId
    const draft = state.accounts[id]
    const gets = media.length && !target.blocked ? whatAccountGets(target.platform, media) : null
    const block = target.blocked ?? (gets && !gets.ok ? gets.reason : null)
    const format = gets?.ok ? gets.format : null
    const captionMax = gets?.ok ? gets.captionMax : 2200
    const caption = draft?.caption ?? state.caption
    const settings = hasSettings(target.platform) ? (draft?.settings ?? null) : {}
    // A shared image leaves TikTok on its frame.
    const video = media.length === 1 && media[0].kind === 'video' ? media[0] : null
    const ownCover = video ? coverFits(draft?.cover, target.platform, video) : null
    const cover = video ? (ownCover ?? coverFits(state.cover, target.platform, video)) : null
    const trial = video && target.platform === 'instagram' ? (draft?.trial ?? null) : null
    return {
      target,
      format,
      captionMax,
      block,
      active: block === null && !state.off.includes(id),
      caption,
      captionLength: captionLength(target.platform, caption),
      ownCaption: draft?.caption !== undefined,
      cover,
      ownCover: ownCover !== null,
      trial,
      customized: draft?.caption !== undefined || ownCover !== null || trial !== null,
      needs: settings === null ? 'settings' : captionProblem(target.platform, caption, captionMax),
      settings,
    }
  })
}

/** The tab to show: the one picked while its account is still active, else All. */
export const shownTab = (state: ComposerState, choices: Choice[]) => (choices.some((c) => c.active && c.target.accountId === state.tab) ? state.tab : 'all')

/** An account's settings as its publisher takes them. `frameJpegs`: the JPEG cut from each frame (coverAsJpeg). */
function settingsOf({ target, cover, trial, settings }: Choice, frameJpegs: Partial<Record<number, string>>) {
  switch (target.platform) {
    case 'youtube':
    case 'facebook': {
      // No JPEG when cutting the frame failed: the video keeps the platform's own cover.
      const mediaId = cover?.kind === 'frame' ? frameJpegs[cover.ms] : cover?.mediaId
      return { ...(settings as object), ...(mediaId ? { cover: { kind: 'image', mediaId } } : {}) }
    }
    case 'tiktok':
      return cover ? { ...(settings as object), cover } : settings
    case 'instagram':
      return { ...(cover ? { cover } : {}), ...(trial ? { trial } : {}) }
  }
}

/** What one Post sends for each active account: its own caption only where it has one. */
export const postTargets = (choices: Choice[], jobIds: Record<string, string>, frameJpegs: Partial<Record<number, string>> = {}) =>
  choices
    .filter((c) => c.active)
    .map((c) => ({
      accountId: c.target.accountId,
      jobId: (jobIds[c.target.accountId] ??= crypto.randomUUID()),
      ...(c.ownCaption ? { caption: c.caption } : {}),
      settings: settingsOf(c, frameJpegs),
    }))

export const FORMAT_LABEL = {
  photo: 'publishing.formatPhoto',
  carousel: 'publishing.formatCarousel',
  reel: 'publishing.formatReel',
  video: 'publishing.formatVideo',
  photo_post: 'publishing.formatPhotoPost',
  multi_photo: 'publishing.formatMultiPhoto',
  short: 'publishing.formatShort',
} as const satisfies Record<PostFormat, PlainKey>

/** An upload's problem, for its tile and the line under the strip. */
export const UPLOAD_ERROR = {
  too_large: 'publishing.composerTooLarge',
  upload: 'publishing.composerUploadFailed',
} as const satisfies Record<NonNullable<Item['failed']>, PlainKey>
