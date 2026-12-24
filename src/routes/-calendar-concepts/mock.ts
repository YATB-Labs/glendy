// Made-up data for the mockups on /dev/calendar-concepts: no real account, person or post. Covers are drawn in code.
import type { Day } from '#/lib/calendar'
import type { BlockReason } from '#/lib/carousel'
import type { ConvertiblePost } from '#/server/carousel/conversions'
import type { PostView } from '#/server/publish/posts'
import type { AccountList } from '#/server/social/accounts'
import type { Platform } from '#/server/social/types'

/** Fixed, so every visit and screenshot shows the same month. */
export const TODAY: Day = '2027-01-12'
export const BRAND_ID = 'mock-brand'

const HANDLE: Record<Platform, string> = { tiktok: 'pantry.club', instagram: 'pantryclub', facebook: 'Pantry Club' }
const PLATFORMS: Platform[] = ['tiktok', 'instagram', 'facebook']

export const ACCOUNTS = PLATFORMS.map((platform) => ({
  accountId: `mock-${platform}`,
  platform,
  handle: platform === 'facebook' ? null : HANDLE[platform],
  displayName: HANDLE[platform],
  avatarUrl: null,
})) as AccountList['accounts']

export type MockCover = { hook: string; tone: string }
const TONES = [
  'from-amber-300 to-rose-400',
  'from-emerald-300 to-teal-600',
  'from-sky-300 to-indigo-500',
  'from-orange-300 to-red-500',
  'from-lime-300 to-emerald-600',
  'from-fuchsia-300 to-violet-500',
]

/** Each post's and video's cover, by id. */
export const COVERS: Record<string, MockCover> = {}
const cover = (id: string, hook: string, tone: number) => (COVERS[id] = { hook, tone: TONES[tone % TONES.length] })

function video(n: number, hook: string, caption: string, day: Day, seconds: number, extra: { platform?: Platform; blocked?: BlockReason; converted?: true } = {}): ConvertiblePost {
  const { platform = 'tiktok', blocked = null, converted } = extra
  const id = `mock-video-${n}`
  cover(id, hook, n)
  return {
    id,
    platform,
    accountId: `mock-${platform}` as ConvertiblePost['accountId'],
    accountName: HANDLE[platform],
    caption,
    mediaType: 'video',
    surface: platform === 'instagram' ? 'reel' : null,
    durationMs: seconds * 1000,
    permalink: `https://example.com/${id}`,
    postedAt: new Date(`${day}T17:00:00Z`),
    hasCover: false,
    blocked,
    conversionId: converted ? `mock-conversion-${n}` : null,
  }
}

export const VIDEOS: ConvertiblePost[] = [
  video(0, '5 pantry staples I never skip', '5 pantry staples I never skip', '2027-01-10', 48),
  video(1, 'Meal prep in 20 minutes', 'Meal prep in 20 minutes flat', '2027-01-08', 62, { platform: 'instagram' }),
  video(2, 'Stop storing herbs like this', 'Stop storing herbs like this', '2027-01-06', 35),
  video(3, 'The $4 dinner', 'The $4 dinner that feeds four', '2027-01-04', 71, { platform: 'instagram', converted: true }),
  video(4, 'Freezer rules', 'Freezer rules nobody told me', '2027-01-02', 54),
  video(5, 'Full kitchen reset', 'Full kitchen reset, start to finish', '2026-12-30', 1260, { blocked: 'too_long' }),
]

function post(n: number, hook: string, at: string, status: 'published' | 'scheduled', platforms: Platform[], mediaCount: number): PostView {
  const id = `mock-post-${n}`
  cover(id, hook, n + 1)
  const time = new Date(at)
  return {
    id,
    brandId: BRAND_ID,
    source: mediaCount > 1 ? 'carousel' : 'upload',
    carouselExportId: null,
    carouselId: null,
    conversionId: null,
    caption: hook,
    scheduledAt: status === 'scheduled' ? time : null,
    createdAt: time,
    updatedAt: time,
    status,
    mediaCount,
    cover: { mediaId: null, kind: mediaCount > 1 ? 'image' : 'video', exportId: null },
    accounts: platforms.map((platform) => ({
      jobId: `${id}-${platform}`,
      accountId: `mock-${platform}` as PostView['accounts'][number]['accountId'],
      platform,
      accountName: HANDLE[platform],
      avatarUrl: null,
      status,
      format: null,
      permalink: null,
      errorCode: null,
    })),
  }
}

export const POSTS: PostView[] = [
  post(0, 'Freezer rules', '2027-01-02T12:00', 'published', ['tiktok'], 1),
  post(1, 'The $4 dinner', '2027-01-04T12:00', 'published', ['instagram'], 1),
  post(2, 'Stop storing herbs', '2027-01-06T12:00', 'published', ['tiktok', 'instagram'], 1),
  post(3, 'Meal prep, 7 slides', '2027-01-08T09:30', 'published', ['instagram', 'facebook'], 7),
  post(4, '5 pantry staples', '2027-01-10T12:00', 'published', ['tiktok'], 1),
  post(5, 'Soup season', '2027-01-13T09:00', 'scheduled', ['instagram'], 6),
  post(6, 'Lunchbox ideas', '2027-01-15T12:00', 'scheduled', ['tiktok', 'instagram'], 1),
  post(7, 'Spice drawer tour', '2027-01-20T18:00', 'scheduled', ['tiktok'], 1),
]

export const STYLES = [
  { id: 'mock-style-1', title: 'Bold recipe cards', detail: '6 slides · Big type, one idea per slide' },
  { id: 'mock-style-2', title: 'Soft notebook', detail: '4 slides · Paper texture, handwritten notes' },
]

/** What the hand-off prompt needs to carry the day today: schedule_post already takes scheduledAt. */
export const datedPrompt = (prompt: string, day: Day | null) =>
  day ? `${prompt}\n\nI planned this carousel for ${day}. Once I approve the slides, ask me for a caption, the accounts and a time, then schedule_post with scheduledAt on that day.` : prompt

// The reviewer's bar and notes, not the product's words.
export const CONCEPTS = [
  { id: 1, name: '1 · Menu on the day', note: 'Press + on a day, or + New at the top. The day travels to the board and pre-fills the Share sheet.' },
  { id: 2, name: '2 · Side sheet', note: 'Press New carousel at the top. A video conversion starts without leaving the calendar.' },
  { id: 3, name: '3 · Drag onto a day', note: 'Drag a tile onto a day, or press a tile and then a day. Drag a planned carousel to move it.' },
] as const
export type ConceptId = (typeof CONCEPTS)[number]['id']
export const REVIEW = {
  bar: 'Mockup, made-up data. Nothing is saved.',
  agent: 'Glendy agent',
  on: 'On',
  off: 'Off (production)',
  composer: 'The composer opens here, as it does today.',
  board: 'The real carousel board opens here.',
}
