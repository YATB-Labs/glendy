// Boards and their sources (docs/design/carousel-boards.md): the operations behind every client. A board is a brand's
// workspace; a source is a hub post Glendy reads, and a board has any number of them, none included. A source has no status of its own: it shows its post's processing,
// which a turn of Glendy's starts and waits for (./turns.ts). functions.ts and the media routes are thin adapters.
import { env } from 'cloudflare:workers'
import { and, asc, desc, eq, inArray, isNotNull, lt, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { blockReason, carouselRequest, MAX_BOARD_SOURCES, MAX_REQUEST_CHARS, type BlockReason, type PostProcessStatus, type SourceError, type SourceStatus } from '#/lib/carousel'
import type { Aspect, Slide } from '#/lib/carousel-doc'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { viewGranted } from '#/server/social/features'
import { ACTIVE_TURN_STATUSES, board, boardSource, brand, carousel, glendyTurn, post, postAsset, socialAccount, socialConnection, storyboardSheet, videoTranscript, type TranscriptSegment } from '#/server/db/schema'
import type { Platform } from '#/server/social/types'
import { instanceId, stopIfRunning } from '#/server/workflows'
import { CoverSlide, stopRuns } from './carousels'
import { isActiveTurn, newTurnWrites, startTurnWorkflow } from './chat'
import { cursor, cursorOf, decode } from './cursor'
import { boardPrefix, deleteAll } from './keys'
import { coverOf } from './slides'

type Actor = { userId: string }

// The posts a brand sees: its accounts until it disconnects them, as on /posts.
const VISIBLE = ['active', 'needs_reauth', 'revoked'] as const

const visibleTo = (brandId: string) =>
  db
    .select({ accountId: socialConnection.socialAccountId })
    .from(socialConnection)
    .where(and(eq(socialConnection.brandId, brandId), inArray(socialConnection.status, VISIBLE), viewGranted()))

const POST_FIELDS = {
  id: post.id,
  platform: socialAccount.platform,
  accountId: socialAccount.id,
  handle: socialAccount.handle,
  displayName: socialAccount.displayName,
  caption: post.caption,
  title: post.title,
  mediaType: post.mediaType,
  surface: post.surface,
  durationMs: post.durationMs,
  permalink: post.permalink,
  postedAt: post.postedAt,
  hasCover: sql<boolean>`${post.coverKey} IS NOT NULL`.mapWith(Boolean),
}

type PostRow = {
  id: string
  platform: Platform
  accountId: string
  handle: string | null
  displayName: string | null
  caption: string | null
  title: string | null
  mediaType: (typeof post.$inferSelect)['mediaType']
  surface: (typeof post.$inferSelect)['surface']
  durationMs: number | null
  permalink: string
  postedAt: Date | null
  hasCover: boolean
}

export type PostSummary = Omit<PostRow, 'handle' | 'displayName' | 'title'> & { accountName: string | null }

const toPost = ({ handle, displayName, title, caption, ...row }: PostRow): PostSummary => ({
  ...row,
  caption: caption ?? title,
  accountName: handle ?? displayName,
})

/** The brand's newest board with this post as a source, for a list of posts. */
export const newestBoardOf = (brandId: string) =>
  sql<
    string | null
  >`(select b.id from ${boardSource} s join ${board} b on b.id = s.board_id where s.post_id = ${post.id} and b.brand_id = ${brandId} order by b.created_at desc, b.id desc limit 1)`

export const listConvertiblePostsInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
  accountId: z.string().min(1).optional(),
  before: cursor.optional(),
  limit: z.number().int().min(1).max(48).default(24),
})

/** A post a board could use, with why it can't when it can't, and the brand's newest board that already uses it. */
export type ConvertiblePost = PostSummary & { blocked: BlockReason | null; boardId: string | null }

/** The brand's posts newest first, each with whether it can be a board's source and the newest board using it. */
export async function listConvertiblePosts(
  actor: Actor,
  input: z.input<typeof listConvertiblePostsInput>,
): Promise<{ ok: true; brandId: string; posts: ConvertiblePost[]; next: string | null } | { ok: false; error: 'not_found' }> {
  const { brandId, accountId, before: after, limit } = listConvertiblePostsInput.parse(input)
  const before = after ? decode(after) : undefined
  const owned = await ownedBrand(actor.userId, brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const rows = await db
    .select({ ...POST_FIELDS, boardId: newestBoardOf(owned.id) })
    .from(post)
    .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .where(
      and(
        inArray(post.socialAccountId, visibleTo(owned.id)),
        accountId ? eq(post.socialAccountId, accountId) : undefined,
        // A synced post always has one; the cursor needs it.
        isNotNull(post.postedAt),
        before ? or(lt(post.postedAt, before.at), and(eq(post.postedAt, before.at), lt(post.id, before.id))) : undefined,
      ),
    )
    .orderBy(desc(post.postedAt), desc(post.id))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return {
    ok: true,
    brandId: owned.id,
    posts: page.map(({ boardId, ...row }) => ({ ...toPost(row), blocked: blockReason(row.mediaType, row.durationMs), boardId })),
    next: rows.length > limit && last?.postedAt ? cursorOf(last.postedAt, last.id) : null,
  }
}

/** A source as clients see it: its post, and how far the post's processing has come. */
export type SourceView = { id: string; kind: 'post'; post: PostSummary; status: SourceStatus; errorCode: SourceError | null; createdAt: Date }

/** Clients see the post's stage, the same whichever board started the processing. */
const STAGE: Record<PostProcessStatus, SourceStatus> = {
  queued: 'queued',
  scraping: 'downloading',
  downloading: 'downloading',
  transcribing: 'transcribing',
  storyboarding: 'storyboarding',
  ready: 'ready',
  failed: 'failed',
}

const SOURCE_FIELDS = {
  id: boardSource.id,
  boardId: boardSource.boardId,
  createdAt: boardSource.createdAt,
  processStatus: post.processStatus,
  processErrorCode: post.processErrorCode,
  post: POST_FIELDS,
}

type SourceRow = { id: string; boardId: string; createdAt: Date; processStatus: PostProcessStatus | null; processErrorCode: SourceError | null; post: PostRow }

/** A source's status: queued before anyone asked to process its post, then the post's stage, and a post that isn't a video fails. */
function toSource({ id, createdAt, processStatus, processErrorCode, post: row }: SourceRow): SourceView {
  const status = processStatus ? STAGE[processStatus] : 'queued'
  const notVideo = status === 'ready' && row.mediaType !== 'video'
  return {
    id,
    kind: 'post',
    post: toPost(row),
    status: notVideo ? 'failed' : status,
    errorCode: notVideo ? 'not_a_video' : status === 'failed' ? (processErrorCode ?? 'unknown') : null,
    createdAt,
  }
}

/** The sources of these boards, oldest first. */
async function sourcesOf(boardIds: string[]) {
  if (boardIds.length === 0) return new Map<string, SourceView[]>()
  const rows = await db
    .select(SOURCE_FIELDS)
    .from(boardSource)
    .innerJoin(post, eq(post.id, boardSource.postId))
    .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .where(inArray(boardSource.boardId, boardIds))
    .orderBy(asc(boardSource.createdAt), asc(boardSource.id))
  const by = new Map<string, SourceView[]>()
  for (const row of rows) by.set(row.boardId, [...(by.get(row.boardId) ?? []), toSource(row)])
  return by
}

export type BoardView = { id: string; brandId: string; title: string; sources: SourceView[]; createdAt: Date; updatedAt: Date }

const BOARD_FIELDS = { id: board.id, brandId: board.brandId, title: board.title, createdAt: board.createdAt, updatedAt: board.updatedAt }

/** The actor's board, without its sources, or undefined when it is missing or someone else's. */
export const ownedBoard = (actor: Actor, boardId: string) =>
  db
    .select(BOARD_FIELDS)
    .from(board)
    .innerJoin(brand, eq(brand.id, board.brandId))
    .where(and(eq(board.id, boardId), eq(brand.ownerUserId, actor.userId)))
    .get()

export const listBoardsInput = z.object({
  brandId: z.string().min(1).optional(),
  before: cursor.optional(),
  limit: z.number().int().min(1).max(100).default(30),
})

/** A board in the list, with how many carousels it has and the first slide of its newest one, its cover. */
export type BoardListItem = BoardView & { carouselCount: number; cover: { aspect: Aspect; slide: Slide } | null }

/** The brand's boards, most recently updated first. */
export async function listBoards(
  actor: Actor,
  input: z.input<typeof listBoardsInput>,
): Promise<{ ok: true; brandId: string; boards: BoardListItem[]; next: string | null } | { ok: false; error: 'not_found' }> {
  const { brandId, before: after, limit } = listBoardsInput.parse(input)
  const before = after ? decode(after) : undefined
  const owned = await ownedBrand(actor.userId, brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const rows = await db
    .select({
      ...BOARD_FIELDS,
      // Spelled out: drizzle writes no table alias in a subquery, and c.id would shadow board.id.
      carouselCount: sql<number>`(select count(*) from ${carousel} c where c.board_id = board.id)`,
      // The newest carousel whose draft is saved (revision 1 on).
      cover: sql<string | null>`(select ${coverOf(sql.raw('c.id'), sql.raw('c.aspect'))} from ${carousel} c where c.board_id = board.id and c.revision > 0 order by c.created_at desc limit 1)`,
    })
    .from(board)
    .where(
      and(
        eq(board.brandId, owned.id),
        before ? or(lt(board.updatedAt, before.at), and(eq(board.updatedAt, before.at), lt(board.id, before.id))) : undefined,
      ),
    )
    .orderBy(desc(board.updatedAt), desc(board.id))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const sources = await sourcesOf(page.map((b) => b.id))
  const last = page.at(-1)
  return {
    ok: true,
    brandId: owned.id,
    boards: page.map(({ cover, ...row }) => ({ ...row, sources: sources.get(row.id) ?? [], cover: cover ? CoverSlide.parse(JSON.parse(cover)) : null })),
    next: rows.length > limit && last ? cursorOf(last.updatedAt, last.id) : null,
  }
}

export const getBoardInput = z.object({ boardId: z.string().min(1) })

/** One of the actor's boards with its sources, for polling their processing. */
export async function getBoard(actor: Actor, input: z.infer<typeof getBoardInput>): Promise<{ ok: true; board: BoardView } | { ok: false; error: 'not_found' }> {
  const row = await ownedBoard(actor, input.boardId)
  if (!row) return { ok: false, error: 'not_found' }
  const sources = await sourcesOf([row.id])
  return { ok: true, board: { ...row, sources: sources.get(row.id) ?? [] } }
}

export type AssetView = { id: string; role: 'video' | 'image' | 'audio' | 'cover'; ordinal: number; contentType: string; sizeBytes: number; durationMs: number | null }

export type TranscriptView = { language: string | null; hasSpeech: boolean; text: string; srt: string; segments: TranscriptSegment[] }

/** A storyboard image. Frame i is at startMs + i × intervalMs, in cell (i mod columns, i div columns). */
export type SheetView = {
  sheet: number
  startMs: number
  intervalMs: number
  columns: number
  rows: number
  frameCount: number
  tileWidth: number
  tileHeight: number
}

export const getSourceInput = z.object({ boardId: z.string().min(1), sourceId: z.string().min(1) })

/** One source of the actor's board, with what is prepared so far: its post's files, transcript and storyboard sheets. */
export async function getSource(
  actor: Actor,
  input: z.infer<typeof getSourceInput>,
): Promise<{ ok: true; source: SourceView; assets: AssetView[]; transcript: TranscriptView | null; sheets: SheetView[] } | { ok: false; error: 'not_found' }> {
  const row = await db
    .select(SOURCE_FIELDS)
    .from(boardSource)
    .innerJoin(board, eq(board.id, boardSource.boardId))
    .innerJoin(brand, eq(brand.id, board.brandId))
    .innerJoin(post, eq(post.id, boardSource.postId))
    .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .where(and(eq(boardSource.id, input.sourceId), eq(boardSource.boardId, input.boardId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!row) return { ok: false, error: 'not_found' }
  const assets = await db
    .select({
      id: postAsset.id,
      role: postAsset.role,
      ordinal: postAsset.ordinal,
      contentType: postAsset.contentType,
      sizeBytes: postAsset.sizeBytes,
      durationMs: postAsset.durationMs,
    })
    .from(postAsset)
    .where(eq(postAsset.postId, row.post.id))
    .orderBy(postAsset.ordinal, postAsset.role)
  const video = assets.find((a) => a.role === 'video' && a.ordinal === 0)
  const [transcript, sheets] = video
    ? await Promise.all([
        db
          .select({ language: videoTranscript.language, hasSpeech: videoTranscript.hasSpeech, text: videoTranscript.text, srt: videoTranscript.srt, segments: videoTranscript.segments })
          .from(videoTranscript)
          .where(eq(videoTranscript.assetId, video.id))
          .get(),
        db
          .select({
            sheet: storyboardSheet.sheet,
            startMs: storyboardSheet.startMs,
            intervalMs: storyboardSheet.intervalMs,
            columns: storyboardSheet.columns,
            rows: storyboardSheet.rows,
            frameCount: storyboardSheet.frameCount,
            tileWidth: storyboardSheet.tileWidth,
            tileHeight: storyboardSheet.tileHeight,
          })
          .from(storyboardSheet)
          .where(eq(storyboardSheet.assetId, video.id))
          .orderBy(storyboardSheet.sheet),
      ])
    : [undefined, []]
  return { ok: true, source: toSource(row), assets, transcript: transcript ?? null, sheets }
}


export const createBoardInput = z.object({
  /** The client's id for the board: a retried create returns the same board. */
  boardId: z.uuid().optional(),
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
  /** The board's sources, in the order the creator picked them; a repeat counts once. None starts from scratch. */
  postIds: z.array(z.string().min(1)).max(MAX_BOARD_SOURCES),
  /**
   * What the creator asks Glendy for: the chat's first message, such as "Turn this video into an Instagram carousel in
   * my style, Cozy.". Absent is the default request, which needs a source: a board with none needs the creator's words.
   */
  message: z.string().trim().min(1).max(MAX_REQUEST_CHARS).optional(),
})

/** Why the brand can't use these posts as sources: one it doesn't see, or one Glendy can't read. Null when it can use them all. */
export async function refusedPosts(brandId: string, postIds: string[]): Promise<'not_found' | BlockReason | null> {
  if (postIds.length === 0) return null
  const targets = await db
    .select({ id: post.id, mediaType: post.mediaType, durationMs: post.durationMs })
    .from(post)
    .where(and(inArray(post.id, postIds), inArray(post.socialAccountId, visibleTo(brandId))))
  const byId = new Map(targets.map((t) => [t.id, t]))
  for (const id of postIds) {
    const target = byId.get(id)
    if (!target) return 'not_found'
    const blocked = blockReason(target.mediaType, target.durationMs)
    if (blocked) return blocked
  }
  return null
}

type CreateBoardResult =
  /** `turnId` is the board's first turn: getBoardChat follows it and the carousels its tasks draft. */
  | { ok: true; board: BoardView; created: boolean; turnId: string }
  /** `message_required`: a board with no sources needs the creator's words. A post refused refuses the whole create. */
  | { ok: false; error: 'not_found' | 'message_required' | BlockReason }

/**
 * Makes a board with these posts as its sources, in order, and the creator's message as its chat's first, and starts
 * Glendy's turn on it, which has the posts processed and drafts the board's first carousels. With no posts, Glendy
 * works from the message alone. Every post must be one the brand sees and a video Glendy can read, or nothing is made.
 * Every call makes a new board, unless `boardId` names one already made: then it returns that one and starts its first
 * turn again if a crash stopped it. A post another board uses is never processed again.
 */
export async function createBoard(actor: Actor, input: z.infer<typeof createBoardInput>): Promise<CreateBoardResult> {
  const owned = await ownedBrand(actor.userId, input.brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const postIds = [...new Set(input.postIds)]
  if (postIds.length === 0 && !input.message) return { ok: false, error: 'message_required' }
  const refused = await refusedPosts(owned.id, postIds)
  if (refused) return { ok: false, error: refused }

  const boardId = input.boardId ?? crypto.randomUUID()
  let created = true
  try {
    const first = newTurnWrites({ boardId, messageId: crypto.randomUUID(), text: input.message ?? carouselRequest([], postIds.length) })
    // Created a millisecond apart, so the sources keep the creator's order.
    const at = Date.now()
    // One batch, so a board always has its sources and first turn. The board's primary key fails a retry's batch.
    await db.batch([
      db.insert(board).values({ id: boardId, brandId: owned.id, createdByUserId: actor.userId }),
      ...postIds.map((postId, i) =>
        db.insert(boardSource).values({ id: crypto.randomUUID(), boardId, kind: 'post', postId, addedByUserId: actor.userId, createdAt: new Date(at + i) }),
      ),
      ...first.writes,
    ])
  } catch (error) {
    if (!(await db.select({ id: board.id }).from(board).where(eq(board.id, boardId)).get())) throw error
    created = false
  }
  const made = await getBoard(actor, { boardId })
  // A retry names the board it made: one of another brand of the actor's is not it.
  if (!made.ok || made.board.brandId !== owned.id) return { ok: false, error: 'not_found' }
  const first = await db
    .select({ id: glendyTurn.id, status: glendyTurn.status, attempt: glendyTurn.attempt })
    .from(glendyTurn)
    .where(eq(glendyTurn.boardId, boardId))
    .orderBy(asc(glendyTurn.createdAt), asc(glendyTurn.id))
    .get()
  if (!first) return { ok: false, error: 'not_found' }
  // Also starts an instance a crashed earlier call saved but never started; a running one is found, not doubled.
  if (isActiveTurn(first.status)) await startTurnWorkflow({ turnId: first.id, attempt: first.attempt })
  return { ok: true, board: made.board, created, turnId: first.id }
}

export const deleteBoardInput = z.object({ boardId: z.string().min(1) })

/**
 * Deletes a board with its sources, photos and carousels, and every file under its prefix. The posts' files stay: the
 * post, the hub, owns them. Idempotent: a board that is already gone, or was never the actor's, returns ok without a
 * trace of whether it existed.
 */
export async function deleteBoard(actor: Actor, input: z.infer<typeof deleteBoardInput>): Promise<{ ok: true }> {
  const row = await ownedBoard(actor, input.boardId)
  if (!row) return { ok: true }
  // Its turns' and carousels' runs stop first, and its files go before the rows, so a failure leaves what a retry needs.
  const [carousels, turns] = await Promise.all([
    db.select({ id: carousel.id }).from(carousel).where(eq(carousel.boardId, row.id)),
    db
      .select({ id: glendyTurn.id, attempt: glendyTurn.attempt })
      .from(glendyTurn)
      .where(and(eq(glendyTurn.boardId, row.id), inArray(glendyTurn.status, ACTIVE_TURN_STATUSES))),
  ])
  await Promise.all(turns.map((t) => stopIfRunning(env.TURN, instanceId(t.id, t.attempt))))
  // A stopped turn ends with it, so a delete that fails after this leaves a board that takes a message again.
  if (turns.length) {
    await db
      .update(glendyTurn)
      .set({ status: 'failed', errorCode: 'cancelled', errorDetail: 'its board is being deleted', live: null, finishedAt: new Date() })
      .where(and(inArray(glendyTurn.id, turns.map((t) => t.id)), inArray(glendyTurn.status, ACTIVE_TURN_STATUSES)))
  }
  await stopRuns(carousels.map((c) => c.id))
  const prefix = boardPrefix({ brandId: row.brandId, boardId: row.id })
  await deleteAll(prefix)
  await db.delete(board).where(eq(board.id, row.id))
  // Again, for a file a request stored between the first sweep and the delete; it finds nothing in the common case.
  await deleteAll(prefix)
  return { ok: true }
}

/** The post asset rows a source of the actor's board may stream. */
const sourceAsset = (actor: Actor, boardId: string, sourceId: string) =>
  and(eq(boardSource.id, sourceId), eq(boardSource.boardId, boardId), eq(brand.ownerUserId, actor.userId))

export const getStoryboardInput = z.object({ boardId: z.string().min(1), sourceId: z.string().min(1), sheet: z.coerce.number().int().min(0) })

/** Where a storyboard sheet of a source of the actor's board lives in R2, for the route that streams it. */
export async function sourceStoryboardKey(actor: Actor, input: z.input<typeof getStoryboardInput>) {
  const parsed = getStoryboardInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'not_found' } as const
  const { boardId, sourceId, sheet } = parsed.data
  const row = await db
    .select({ key: storyboardSheet.r2Key })
    .from(storyboardSheet)
    .innerJoin(postAsset, eq(postAsset.id, storyboardSheet.assetId))
    .innerJoin(boardSource, eq(boardSource.postId, postAsset.postId))
    .innerJoin(board, eq(board.id, boardSource.boardId))
    .innerJoin(brand, eq(brand.id, board.brandId))
    .where(and(eq(storyboardSheet.sheet, sheet), sourceAsset(actor, boardId, sourceId)))
    .get()
  return row ? ({ ok: true, key: row.key, contentType: 'image/jpeg' } as const) : ({ ok: false, error: 'not_found' } as const)
}

export const getSourceAssetInput = z.object({ boardId: z.string().min(1), sourceId: z.string().min(1), assetId: z.string().min(1) })

/** Where a file of a source of the actor's board lives in R2, for the route that streams it. */
export async function sourceAssetKey(actor: Actor, input: z.infer<typeof getSourceAssetInput>) {
  const row = await db
    .select({ key: postAsset.r2Key, contentType: postAsset.contentType })
    .from(postAsset)
    .innerJoin(boardSource, eq(boardSource.postId, postAsset.postId))
    .innerJoin(board, eq(board.id, boardSource.boardId))
    .innerJoin(brand, eq(brand.id, board.brandId))
    .where(and(eq(postAsset.id, input.assetId), sourceAsset(actor, input.boardId, input.sourceId)))
    .get()
  return row ? ({ ok: true, ...row } as const) : ({ ok: false, error: 'not_found' } as const)
}
