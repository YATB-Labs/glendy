// Video projects: the operations on a project itself. Its files are in ./files.ts. Each operation takes the actor and
// goes through ownedVideo or videoBrand, which refuse as `not_found` while the video-editing flag is off for them.
import { and, desc, eq, getTableColumns, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { ownedBrand, memberOf } from '#/server/brands'
import { CoverSlide } from '#/server/carousel/carousels'
import { db } from '#/server/db/client'
import { brand, carousel, video, VIDEO_STATUSES, videoAccessRequest, videoAsset, videoDraft, videoShare } from '#/server/db/schema'
import { flagEnabledForUser } from '#/server/feature-flags'
import type { Actor } from '#/server/social/connect'
import { waiting } from './access-requests'

const NOT_FOUND = { ok: false, error: 'not_found' } as const

/** `onlyVideoId` is the one video a review key opens (./review.ts). To its holder, no other video or file exists. */
export type VideoActor = Actor & { onlyVideoId?: string }
export const mayOpen = (actor: VideoActor, videoId: string) => !actor.onlyVideoId || actor.onlyVideoId === videoId

const videoBrand = async (actor: VideoActor, brandId?: string) =>
  !actor.onlyVideoId && (await flagEnabledForUser('videoEditing', actor.userId)) ? ownedBrand(actor, brandId) : undefined

/** The video, if the actor owns its brand and the feature is on for them. */
export async function ownedVideo(actor: VideoActor, videoId: string) {
  if (!mayOpen(actor, videoId)) return undefined
  // A review key was made with the flag on, and its page asks every few seconds: a PostHog request each time is too many.
  if (!actor.onlyVideoId && !(await flagEnabledForUser('videoEditing', actor.userId))) return undefined
  return db
    .select(getTableColumns(video))
    .from(video)
    .innerJoin(brand, eq(brand.id, video.brandId))
    .where(and(eq(video.id, videoId), memberOf(actor.userId)))
    .get()
}

const brandId = z.string().min(1).optional().describe("Brand id. Omit to use the active brand.")
const title = z.string().trim().min(1).max(120)
const description = z
  .string()
  .trim()
  .max(2000)
  .nullable()
  .transform((text) => text || null)

/** The title in a URL: lowercase ASCII words joined by dashes. A title with none of those is "video". */
const slugOf = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-|-$/g, '') || 'video'

/** Omit `brandId` for the actor's active brand. A retry with the same `requestId` makes no second video: it saves its title and description to the first. */
export const createVideoInput = z.object({
  brandId,
  title,
  description: description.optional(),
  requestId: z.uuid().optional().describe('Optional UUID. Send the same one when you retry, so no second video is made.'),
})

export async function createVideo(actor: VideoActor, input: z.infer<typeof createVideoInput>) {
  const owned = await videoBrand(actor, input.brandId)
  if (!owned) return NOT_FOUND
  const id = input.requestId ?? crypto.randomUUID()
  const made = input.requestId && (await db.select({ id: video.id }).from(video).where(and(eq(video.id, id), eq(video.brandId, owned.id))).get())
  if (made) return updateVideo(actor, { videoId: id, title: input.title, description: input.description })
  const base = slugOf(input.title)
  // The brand's second "Launch day" gets a few characters of its id.
  for (const slug of [base, `${base}-${id.slice(0, 8)}`]) {
    const [created] = await db
      .insert(video)
      .values({ id, brandId: owned.id, slug, title: input.title, description: input.description ?? null })
      .onConflictDoNothing({ target: [video.brandId, video.slug] })
      .returning()
    if (created) return { ok: true, video: created } as const
  }
  throw new Error('No free slug for the video')
}

export const videoIdInput = z.object({ videoId: z.string().min(1).describe('Video id from list_videos.') })

export const updateVideoInput = videoIdInput.extend({
  title: title.optional(),
  description: description.optional(),
  status: z.enum(VIDEO_STATUSES).optional().describe('archived takes the video off the main list, and active brings it back.'),
})

/** Changes the fields given. The slug stays, so links keep working. */
export async function updateVideo(actor: VideoActor, { videoId, ...changes }: z.infer<typeof updateVideoInput>) {
  if (!(await ownedVideo(actor, videoId))) return NOT_FOUND
  const [updated] = await db.update(video).set({ ...changes, updatedAt: new Date() }).where(eq(video.id, videoId)).returning()
  return { ok: true, video: updated } as const
}

const VideoCover = z.object({ conversionId: z.string(), cover: CoverSlide })

export const listVideosInput = z.object({ brandId, status: z.enum(VIDEO_STATUSES).default('active') })

/** The brand's videos, the last one worked on first, each with its latest version, how many files it has, and its first thumbnail. */
export async function listVideos(actor: VideoActor, input: z.infer<typeof listVideosInput>) {
  const owned = await videoBrand(actor, input.brandId)
  if (!owned) return NOT_FOUND
  const rows = await db
    .select({
      ...getTableColumns(video),
      assetCount: sql<number>`(SELECT count(*) FROM video_asset a WHERE a.video_id = ${video.id} AND a.status = 'ready')`,
      draftId: videoDraft.id,
      versionNumber: videoDraft.versionNumber,
      posterKey: videoDraft.posterKey,
      // A blank slide is one still being designed.
      thumbnail: sql<string | null>`(SELECT json_object('conversionId', c.conversion_id, 'cover', json_object('aspect', json_extract(c.doc, '$.aspect'), 'slide', json(s.value))) FROM carousel c, json_each(c.doc, '$.slides') s WHERE c.video_id = ${video.id} AND json_array_length(s.value, '$.layers') > 0 ORDER BY c.created_at, c.rowid, s.key LIMIT 1)`,
    })
    .from(video)
    .leftJoin(
      videoDraft,
      and(eq(videoDraft.videoId, video.id), eq(videoDraft.versionNumber, sql`(SELECT max(d.version_number) FROM video_draft d WHERE d.video_id = ${video.id})`)),
    )
    .where(and(eq(video.brandId, owned.id), eq(video.status, input.status)))
    .orderBy(desc(video.updatedAt), desc(video.id))
  const videos = rows.map(({ draftId, versionNumber, posterKey, thumbnail, ...row }) => ({
    ...row,
    thumbnail: thumbnail ? VideoCover.parse(JSON.parse(thumbnail)) : null,
    latestDraft: draftId && versionNumber ? { id: draftId, versionNumber, hasPoster: posterKey !== null } : null,
  }))
  return { ok: true, brandId: owned.id, videos } as const
}
export type VideoListItem = Extract<Awaited<ReturnType<typeof listVideos>>, { ok: true }>['videos'][number]

export const ASSET_VIEW = {
  id: videoAsset.id,
  fileName: videoAsset.fileName,
  kind: videoAsset.kind,
  contentType: videoAsset.contentType,
  sizeBytes: videoAsset.sizeBytes,
  durationMs: videoAsset.durationMs,
  width: videoAsset.width,
  height: videoAsset.height,
  notes: videoAsset.notes,
  status: videoAsset.status,
  createdAt: videoAsset.createdAt,
}

export const DRAFT_VIEW = {
  id: videoDraft.id,
  versionNumber: videoDraft.versionNumber,
  title: videoDraft.title,
  changeNote: videoDraft.changeNote,
  prompt: videoDraft.prompt,
  commentIds: videoDraft.commentIds,
  parentDraftId: videoDraft.parentDraftId,
  branchName: videoDraft.branchName,
  fileName: videoDraft.fileName,
  contentType: videoDraft.contentType,
  sizeBytes: videoDraft.sizeBytes,
  durationMs: videoDraft.durationMs,
  width: videoDraft.width,
  height: videoDraft.height,
  hasPoster: sql<boolean>`${videoDraft.posterKey} IS NOT NULL`.mapWith(Boolean),
  status: videoDraft.status,
  // Threads not resolved yet. The table is named by hand: a query on one table leaves it out of a column.
  openComments: sql<number>`(SELECT count(*) FROM video_comment c WHERE c.draft_id = video_draft.id AND c.parent_id IS NULL AND c.resolved_at IS NULL)`,
  createdAt: videoDraft.createdAt,
}

const assetsOf = (videoId: string) =>
  db.select(ASSET_VIEW).from(videoAsset).where(eq(videoAsset.videoId, videoId)).orderBy(desc(videoAsset.createdAt), desc(videoAsset.id))
/** Newest version first. One the browser is still uploading has no version yet, and sorts last. A review key gets no prompts: they are from the creator's private chat. */
const draftsOf = async (actor: VideoActor, videoId: string) => {
  const drafts = await db.select(DRAFT_VIEW).from(videoDraft).where(eq(videoDraft.videoId, videoId)).orderBy(desc(videoDraft.versionNumber), desc(videoDraft.createdAt))
  return actor.onlyVideoId ? drafts.map((draft) => ({ ...draft, prompt: null })) : drafts
}

/** The boards of the video's thumbnails, oldest first. Each slide is one thumbnail; blank ones, still to be designed, are left out. `ordinals` says where each one is on the board. */
const thumbnailsOf = async (videoId: string) => {
  const rows = await db
    .select({ carouselId: carousel.id, conversionId: carousel.conversionId, title: carousel.title, doc: carousel.doc })
    .from(carousel)
    .where(eq(carousel.videoId, videoId))
    .orderBy(carousel.createdAt, sql`${carousel}.rowid`)
  return rows.flatMap(({ doc, ...board }) => {
    if (!doc) return []
    const ordinals = doc.slides.flatMap((slide, ordinal) => (slide.layers.length > 0 ? [ordinal] : []))
    return [{ ...board, aspect: doc.aspect, slides: ordinals.map((ordinal) => doc.slides[ordinal]), ordinals }]
  })
}

export type VideoThumbnails = Awaited<ReturnType<typeof thumbnailsOf>>[number]
export type VideoAssetView = Awaited<ReturnType<typeof assetsOf>>[number]
export type VideoDraftView = Awaited<ReturnType<typeof draftsOf>>[number]

export async function listVideoAssets(actor: VideoActor, { videoId }: z.infer<typeof videoIdInput>) {
  if (!(await ownedVideo(actor, videoId))) return NOT_FOUND
  return { ok: true, assets: await assetsOf(videoId) } as const
}

export async function listVideoDrafts(actor: VideoActor, { videoId }: z.infer<typeof videoIdInput>) {
  if (!(await ownedVideo(actor, videoId))) return NOT_FOUND
  return { ok: true, drafts: await draftsOf(actor, videoId) } as const
}

/** A video with its files, its drafts and its thumbnails. A review key's page doesn't show the thumbnails. `shared`: its link is for more people than the team. */
export async function getVideo(actor: VideoActor, { videoId }: z.infer<typeof videoIdInput>) {
  const owned = await ownedVideo(actor, videoId)
  if (!owned) return NOT_FOUND
  // Who may see it and who asks to is for the team, not for whoever holds a review key.
  const waitingFor = actor.onlyVideoId ? 0 : db.$count(videoAccessRequest, waiting(videoId))
  const sharedWith = actor.onlyVideoId ? 0 : db.$count(videoShare, and(eq(videoShare.videoId, videoId), ne(videoShare.access, 'team')))
  const [assets, drafts, thumbnails, accessRequestCount, shares] = await Promise.all([
    assetsOf(videoId),
    draftsOf(actor, videoId),
    actor.onlyVideoId ? [] : thumbnailsOf(videoId),
    waitingFor,
    sharedWith,
  ])
  return { ok: true, video: owned, assets, drafts, thumbnails, shared: shares > 0, accessRequestCount } as const
}
