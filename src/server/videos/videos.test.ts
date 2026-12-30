import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Aspect } from '#/lib/carousel-doc'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
const getServerPostHog = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', () => ({ getServerPostHog, captureServerException: vi.fn() }))
/** What the ffmpeg container answers, by path. */
const container = vi.hoisted(() => ({ answer: (path: string): Response => new Response(path) }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: async (_key: string, path: string) => container.answer(path) }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { createVideo, getVideo, listVideoAssets, listVideoDrafts, listVideos, listVideosInput, updateVideo } = await import('./videos')
const files = await import('./files')
const agent = await import('./agent-upload')
const comments = await import('./comments')
const review = await import('./review')
const { createVideoThumbnail } = await import('./thumbnails')
const { applyCarouselOps, createScratchCarousel, deleteCarousel, duplicateCarousel, listCarousels, planCarousel } = await import('#/server/carousel/carousels')
const { listConversions } = await import('#/server/carousel/conversions')
const { defaultTextLayer } = await import('#/lib/carousel-doc')
const library = await import('#/server/library/files')
const { deleteBrandAssets, listBrandAssets } = await import('#/server/library/assets')
const { PART_BYTES } = await import('#/server/publish/media')

/** An in-memory stand-in for the parts of the R2 binding that files.ts uses. */
const objects = new Map<string, Uint8Array<ArrayBuffer>>()
const pending = new Map<string, Map<number, Uint8Array<ArrayBuffer>>>()
const etags = new Map<string, string>()
const partEtags = new Map<string, string>()
let sentCount = 0
const multipart = (key: string) => ({
  uploadId: key,
  uploadPart: async (partNumber: number, body: ReadableStream) => {
    if (!pending.has(key)) throw new Error('uploadPart: The specified multipart upload does not exist. (10024)')
    pending.get(key)!.set(partNumber, new Uint8Array(await new Response(body).arrayBuffer()))
    // A part sent again has another etag, and only the last one counts.
    const etag = `etag-${++sentCount}`
    partEtags.set(`${key}/${partNumber}`, etag)
    return { partNumber, etag }
  },
  complete: async (parts: { partNumber: number; etag: string }[]) => {
    const upload = pending.get(key)
    if (!upload) throw new Error('completeMultipartUpload: The specified multipart upload does not exist. (10024)')
    if (parts.some((p) => partEtags.get(`${key}/${p.partNumber}`) !== p.etag)) throw new Error('completeMultipartUpload: One or more of the specified parts could not be found. (10025)')
    objects.set(key, new Uint8Array(await new Blob(parts.map((p) => upload.get(p.partNumber)!)).arrayBuffer()))
    pending.delete(key)
  },
  abort: async () => void pending.delete(key),
})
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'https://glendy.test',
  ASSET_ANALYZE: { create: async () => ({}) },
  ASSET_INDEX: { deleteByIds: async () => ({}) },
  IMAGES: { input: () => ({ transform: () => ({ output: async () => ({ response: () => new Response(new Uint8Array([0xff, 0xd8, 1])) }) }) }) },
  MEDIA: {
    createMultipartUpload: async (key: string) => (pending.set(key, new Map()), multipart(key)),
    resumeMultipartUpload: multipart,
    delete: async (keys: string | string[]) => void [keys].flat().forEach((key) => (objects.delete(key), etags.delete(key))),
    put: async (key: string, body: ArrayBuffer, options?: { customMetadata?: { etag: string } }) =>
      void (options?.customMetadata ? etags.set(key, options.customMetadata.etag) : objects.set(key, new Uint8Array(body))),
    // One key a page, as R2 may answer.
    list: async ({ prefix, cursor }: { prefix: string; cursor?: string }) => {
      const all = [...etags].filter(([key]) => key.startsWith(prefix))
      const at = Number(cursor ?? 0)
      return { objects: all.slice(at, at + 1).map(([key, etag]) => ({ key, customMetadata: { etag } })), truncated: at + 1 < all.length, cursor: String(at + 1) }
    },
    head: async (key: string) => (objects.has(key) ? { size: objects.get(key)!.length } : null),
    get: async (key: string, options?: { range: { offset: number; length: number } }) => {
      const data = objects.get(key)
      if (!data) return null
      const { offset, length } = options?.range ?? { offset: 0, length: data.length }
      return { size: data.length, httpMetadata: { contentType: 'video/mp4' }, body: new Response(data.slice(offset, offset + length)).body }
    },
  },
})

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const NOT_FOUND = { ok: false, error: 'not_found' }
const readable = (path: string) =>
  path === '/probe'
    ? Response.json({ durationMs: 6000, hasAudio: true, fps: 24 })
    : Response.json({ frames: [{ timeMs: 100, width: 1080, height: 1920, jpeg: 'AAAA' }] })
type Result = { ok: true } | { ok: false; error: string }
function must<T extends Result>(result: T) {
  if (!result.ok) throw new Error(result.error)
  return result as Extract<T, { ok: true }>
}

beforeEach(() => {
  objects.clear()
  pending.clear()
  etags.clear()
  container.answer = readable
  getServerPostHog.mockReset()
  Object.assign(env, { VIDEO_EDITING_ENABLED: 'true' })
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'd@x.co', 1), ('u2', 'Eve', 'e@x.co', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
  `)
})

const make = async (title = 'Launch day') => must(await createVideo(dana, { title })).video
const list = () => listVideos(dana, listVideosInput.parse({}))

async function sent(type: 'asset' | 'draft', opened: { fileId: string; partCount: number }, file: Uint8Array<ArrayBuffer>) {
  const parts = []
  for (let partNumber = 1; partNumber <= opened.partCount; partNumber++) {
    const chunk = file.slice((partNumber - 1) * PART_BYTES, partNumber * PART_BYTES)
    parts.push(must(await files.uploadVideoPart(dana, { type, fileId: opened.fileId, partNumber, contentLength: chunk.length }, new Response(chunk).body!)).part)
  }
  return { fileId: opened.fileId, parts }
}
async function openDraft(videoId: string, changeNote = '', file = new Uint8Array(100)) {
  const input = files.startDraftUploadInput.parse({ videoId, fileName: 'cut.mp4', contentType: 'video/mp4', sizeBytes: file.length, changeNote })
  return sent('draft', must(await files.startDraftUpload(dana, input)), file)
}
async function addAsset(videoId: string, fields: { fileName: string; contentType?: string }, file = new Uint8Array(100)) {
  const input = files.startAssetUploadInput.parse({ videoId, sizeBytes: file.length, ...fields })
  const upload = await sent('asset', must(await files.startAssetUpload(dana, input)), file)
  return must(await files.completeAssetUpload(dana, upload)).asset
}

describe('the video-editing flag', () => {
  /** Every operation, on a video, an asset and a draft that Dana owns. */
  async function everything() {
    const { id: videoId } = await make()
    const asset = await addAsset(videoId, { fileName: 'a.mov', contentType: 'video/quicktime' })
    const upload = await openDraft(videoId)
    must(await files.completeDraftUpload(dana, upload))
    const url = must(await files.getVideoFileUrl(dana, { type: 'asset', fileId: asset.id })).url
    must(await files.saveDraftPoster(dana, upload.fileId, new Uint8Array([0xff, 0xd8]).buffer))
    const posterUrl = must(await files.getVideoFileUrl(dana, { type: 'draft', fileId: upload.fileId })).posterUrl!
    const draft = { type: 'draft', fileId: upload.fileId } as const
    const { thread } = must(await comments.createVideoComment(dana, comments.createVideoCommentInput.parse({ draftId: upload.fileId, body: 'Trim this' })))
    const file = { videoId, fileName: 'b.mp4', contentType: 'video/mp4', sizeBytes: 1 }
    return (actor: typeof dana) => ({
      operations: [
        () => createVideo(actor, { brandId: 'b1', title: 'X' }),
        () => listVideos(actor, listVideosInput.parse({ brandId: 'b1' })),
        () => getVideo(actor, { videoId }),
        () => listVideoAssets(actor, { videoId }),
        () => listVideoDrafts(actor, { videoId }),
        () => updateVideo(actor, { videoId, title: 'X' }),
        () => createVideoThumbnail(actor, { videoId, aspect: '16:9', title: 'X' }),
        () => files.startAssetUpload(actor, files.startAssetUploadInput.parse(file)),
        () => files.startDraftUpload(actor, files.startDraftUploadInput.parse(file)),
        () => files.uploadVideoPart(actor, { ...draft, partNumber: 1, contentLength: 1 }, new Response('x').body!),
        () => files.completeAssetUpload(actor, { fileId: asset.id, parts: upload.parts }),
        () => files.completeDraftUpload(actor, upload),
        () => agent.requestAssetUpload(actor, agent.requestAssetUploadInput.parse(file)),
        () => agent.requestDraftUpload(actor, agent.requestDraftUploadInput.parse(file)),
        () => agent.requestFileUpload(actor, { ...draft, fileName: 'b.mp4', sizeBytes: 1 }),
        () => agent.finalizeVideoFileUpload(actor, draft),
        () => files.saveDraftPoster(actor, upload.fileId, new Uint8Array([0xff, 0xd8]).buffer),
        () => files.getVideoFileUrl(actor, draft),
        () => files.deleteAsset(actor, { assetId: asset.id }),
        () => review.requestVideoReview(actor, { videoId, files: [] }),
        () => review.getVideoReview(actor, { videoId, onDisk: [] }),
        () => comments.listVideoComments(actor, { videoId, status: 'all' }),
        () => comments.createVideoComment(actor, comments.createVideoCommentInput.parse({ draftId: upload.fileId, body: 'X' })),
        () => comments.createVideoCommentReply(actor, { commentId: thread.id, body: 'X' }),
        () => comments.requestVideoCommentAttachments(actor, { commentId: thread.id, files: [{ fileName: 'a.png', contentType: 'image/png', sizeBytes: 1 }] }),
        () => comments.setVideoCommentResolved(actor, { commentId: thread.id, resolved: true }),
        () => comments.deleteVideoComment(actor, { commentId: thread.id }),
      ],
      pages: [
        () => files.serveVideoFile(actor, draft, new Request('https://glendy.test/f')),
        () => files.serveDraftPoster(actor, upload.fileId, new Request('https://glendy.test/p')),
      ],
      signed: [
        () => files.serveVideoFile(null, { type: 'asset', fileId: asset.id }, new Request(url)),
        () => files.serveDraftPoster(null, upload.fileId, new Request(posterUrl)),
      ],
    })
  }

  it('refuses every operation, file and signed URL while it is off, and when PostHog fails', async () => {
    const as = await everything()
    for (const run of as(dana).signed) expect((await run()).status, String(run)).toBe(200)
    for (const [value, client] of [['false', undefined], [undefined, undefined], [undefined, { evaluateFlags: async () => Promise.reject(new Error('down')) }]] as const) {
      Object.assign(env, { VIDEO_EDITING_ENABLED: value })
      getServerPostHog.mockReturnValue(client)
      const { operations, pages, signed } = as(dana)
      for (const run of operations) expect(await run(), String(run)).toEqual(NOT_FOUND)
      for (const run of [...pages, ...signed]) expect((await run()).status, String(run)).toBe(404)
    }
  })

  it('opens for the users PostHog names, by the video-editing key', async () => {
    Object.assign(env, { VIDEO_EDITING_ENABLED: undefined })
    const evaluateFlags = vi.fn(async (id: string) => ({ getFlag: () => id === 'u1' }))
    getServerPostHog.mockReturnValue({ evaluateFlags })
    expect(await list()).toMatchObject({ ok: true, videos: [] })
    expect(await listVideos(eve, listVideosInput.parse({}))).toEqual(NOT_FOUND)
    expect(evaluateFlags).toHaveBeenCalledWith('u1', { flagKeys: ['video-editing'], personProperties: { glendy_user_id: 'u1', email: 'd@x.co' } })
  })

  it('refuses a review key for another video everywhere, the same user’s own', async () => {
    const as = await everything()
    const { operations, pages } = as({ ...dana, onlyVideoId: (await make('Other')).id } as typeof dana)
    for (const run of operations) expect(await run(), String(run)).toEqual(NOT_FOUND)
    for (const run of pages) expect((await run()).status, String(run)).toBe(404)
  })

  it('refuses another user everywhere while it is on', async () => {
    const { operations, pages } = (await everything())(eve)
    for (const run of operations) expect(await run(), String(run)).toEqual(NOT_FOUND)
    for (const run of pages) expect((await run()).status, String(run)).toBe(404)
  })
})

describe('a review key', () => {
  const keyIn = (command: string) => /'(u1\.[^']+)'/.exec(command)![1]
  const HOUR = 3_600_000

  it('opens its own video for a day, for watching and commenting', async () => {
    const { id: videoId } = await make()
    const { fileId } = await openDraft(videoId)
    const { draft } = must(await files.createDraft(dana, files.createDraftInput.parse({ videoId, fileName: 'c.mp4', contentType: 'video/mp4', sizeBytes: 100 })))
    const now = Date.now()
    const { command, expiresAt } = must(await review.requestVideoReview(dana, { videoId, files: [{ fileId, path: "/cuts/it's $(1).mp4" }] }, now))
    expect(command).toContain(`'https://glendy.test/video-review.mjs' && mv`)
    expect(command.endsWith(` '${fileId}' '/cuts/it'\\''s $(1).mp4'`)).toBe(true)
    expect(Date.parse(expiresAt) - now).toBeGreaterThan(23.9 * HOUR)

    const holder = await review.reviewKeyActor(keyIn(command), now + 23 * HOUR)
    expect(holder).toEqual({ userId: 'u1', onlyVideoId: videoId })
    must(await comments.createVideoComment(holder!, comments.createVideoCommentInput.parse({ draftId: draft.id, body: 'Tighter' })))
    // The page asks every few seconds, so that asks PostHog nothing.
    Object.assign(env, { VIDEO_EDITING_ENABLED: undefined })
    const shown = must(await review.getVideoReview(holder!, { videoId, onDisk: [draft.id] }))
    expect(getServerPostHog).not.toHaveBeenCalled()
    expect(shown.comments.map((c) => c.body)).toEqual(['Tighter'])
    expect(shown.drafts.map((d) => [d.id, d.status, 'onDisk' in d])).toEqual([[draft.id, 'ready', true], [fileId, 'uploading', false]])
  })

  it('is refused once it ends, when changed, and when made by nobody', async () => {
    const { id: videoId } = await make()
    const { id: other } = await make('Other')
    const now = Date.now()
    const key = keyIn(must(await review.requestVideoReview(dana, { videoId, files: [] }, now)).command)
    expect(await review.reviewKeyActor(key, now + 25 * HOUR)).toBeNull()
    for (const forged of [key.replace(videoId, other), key.replace('u1', 'u2'), `${key}x`, `${key}.x`, 'u1', '', null]) expect(await review.reviewKeyActor(forged, now), String(forged)).toBeNull()
  })

  it('names only files of the video', async () => {
    const [{ id: videoId }, { id: other }] = [await make(), await make('Other')]
    const { fileId } = await openDraft(other)
    expect(await review.requestVideoReview(dana, { videoId, files: [{ fileId, path: '/a.mp4' }] })).toEqual(NOT_FOUND)
  })
})

describe('videos', () => {
  it('gives each video of a brand its own slug, and keeps it when the title changes', async () => {
    const [first, second, other] = [await make('Café: Launch day!'), await make('Café: Launch day!'), await make('発売日')]
    expect([first.slug, other.slug]).toEqual(['cafe-launch-day', 'video'])
    expect(second.slug).toMatch(/^cafe-launch-day-[0-9a-f]{8}$/)
    expect(must(await updateVideo(dana, { videoId: first.id, title: 'Teaser' })).video).toMatchObject({ title: 'Teaser', slug: 'cafe-launch-day' })
  })

  it('makes one video for a retried request', async () => {
    const request = { title: 'Launch day', requestId: crypto.randomUUID() }
    const first = must(await createVideo(dana, request)).video
    expect(must(await createVideo(dana, { ...request, title: 'Launch week' })).video).toMatchObject({ id: first.id, slug: first.slug, title: 'Launch week' })
    expect(must(await list()).videos).toHaveLength(1)
  })

  it('lists the last one worked on first, with its latest ready version and its ready files', async () => {
    const [a, b] = [await make('A'), await make('B')]
    harness.current.sqlite.exec('UPDATE video SET updated_at = 1')
    must(await files.completeDraftUpload(dana, await openDraft(a.id)))
    must(await files.completeDraftUpload(dana, await openDraft(a.id)))
    await openDraft(a.id) // never completed
    await addAsset(a.id, { fileName: 'a.wav', contentType: 'audio/wav' })
    must(await files.startAssetUpload(dana, files.startAssetUploadInput.parse({ videoId: a.id, fileName: 'x', sizeBytes: 5 })))
    expect(must(await list()).videos.map((v) => [v.id, v.latestDraft?.versionNumber ?? null, v.assetCount])).toEqual([[a.id, 2, 1], [b.id, null, 0]])
  })

  it('leaves archived videos out unless asked for them', async () => {
    const { id: videoId } = await make()
    must(await updateVideo(dana, { videoId, status: 'archived' }))
    expect(must(await list()).videos).toEqual([])
    expect(must(await listVideos(dana, { status: 'archived' })).videos.map((v) => v.id)).toEqual([videoId])
  })
})

describe('thumbnails', () => {
  const board = async (videoId: string, title: string, aspect: Aspect = '16:9', requestId?: string) => must(await createVideoThumbnail(dana, { videoId, aspect, title, requestId })).carousel
  const slide = (id: string, text: string) => ({ id, layers: [defaultTextLayer({ id: `ly_${id.slice(3)}`, text })] })
  /** Puts a thumbnail with these words on the board, before its blank slide. */
  const design = async (carouselId: string, id: string, text = 'Hook') =>
    must(await applyCarouselOps(dana, { carouselId, batchId: crypto.randomUUID(), ops: [{ op: 'slide.add', after: null, slide: slide(id, text) }] }))
  const onVideo = async (videoId: string) => must(await getVideo(dana, { videoId })).thumbnails.map((b) => [b.title, b.aspect, b.slides.map((s) => s.id)])

  it('has any number of boards, each with any number of thumbnails, and shows the first on the list', async () => {
    const { id: videoId } = await make()
    const wide = await board(videoId, 'Close-ups')
    expect(await onVideo(videoId)).toEqual([['Close-ups', '16:9', []]])
    expect(must(await list()).videos[0].thumbnail).toBeNull()
    const tall = await board(videoId, 'Reel cover', '9:16')
    await design(tall.id, 'sl_tall00001')
    expect(must(await list()).videos[0].thumbnail).toMatchObject({ cover: { aspect: '9:16', slide: { id: 'sl_tall00001' } } })
    await design(wide.id, 'sl_wide00001')
    await design(wide.id, 'sl_wide00002')
    expect(await onVideo(videoId)).toEqual([
      ['Close-ups', '16:9', ['sl_wide00002', 'sl_wide00001']],
      ['Reel cover', '9:16', ['sl_tall00001']],
    ])
    expect(must(await list()).videos[0].thumbnail).toMatchObject({ cover: { aspect: '16:9', slide: { id: 'sl_wide00002' } } })
  })

  it('passes over a blank slide, wherever it is on the board', async () => {
    const { id: videoId } = await make()
    const { id: carouselId } = await board(videoId, 'Close-ups')
    const blank = must(await applyCarouselOps(dana, { carouselId, batchId: crypto.randomUUID(), ops: [{ op: 'doc.setTitle', title: 'Close-ups' }] })).doc.slides[0]
    must(await applyCarouselOps(dana, { carouselId, batchId: crypto.randomUUID(), ops: [{ op: 'slide.add', after: blank.id, slide: slide('sl_wide00001', 'Hook') }] }))
    expect(must(await getVideo(dana, { videoId })).thumbnails).toMatchObject([{ slides: [{ id: 'sl_wide00001' }], ordinals: [1] }])
    expect(must(await list()).videos[0].thumbnail).toMatchObject({ cover: { slide: { id: 'sl_wide00001' } } })
  })

  it('brings its video to the top of the list', async () => {
    const { id: older } = await make('Older')
    const { id: newer } = await make('Newer')
    harness.current.sqlite.exec(`UPDATE video SET updated_at = updated_at - 5000`)
    await board(older, 'Close-ups')
    expect(must(await list()).videos.map((v) => v.id)).toEqual([older, newer])
  })

  it('keeps boards made in the same second in the order they were made', async () => {
    const { id: videoId } = await make()
    const titles = ['A', 'B', 'C', 'D', 'E', 'F']
    for (const title of titles) await design((await board(videoId, title)).id, `sl_board0000${title}`)
    expect((await onVideo(videoId)).map(([title]) => title)).toEqual(titles)
    expect(must(await list()).videos[0].thumbnail).toMatchObject({ cover: { slide: { id: 'sl_board0000A' } } })
  })

  it('makes one board for a retried request', async () => {
    const { id: videoId } = await make()
    const requestId = crypto.randomUUID()
    const first = await board(videoId, 'Close-ups', '16:9', requestId)
    expect((await board(videoId, 'Again', '16:9', requestId)).id).toBe(first.id)
    expect(await onVideo(videoId)).toHaveLength(1)
  })

  it('stays off the Carousels page and the calendar', async () => {
    const { id: videoId } = await make()
    const { id, conversionId } = await board(videoId, 'Close-ups')
    const other = must(await createScratchCarousel(dana, { title: 'A carousel' }))
    expect(must(await listCarousels(dana, {})).carousels.map((c) => c.id)).toEqual([other.carousel.id])
    expect(must(await listConversions(dana, {})).conversions.map((c) => c.id)).toEqual([other.conversionId])
    expect(must(await listCarousels(dana, { conversionId })).carousels.map((c) => c.id)).toEqual([id])
    expect(await planCarousel(dana, { carouselId: id, day: '2027-01-19' })).toEqual({ ok: false, error: 'video_thumbnail' })
  })

  it('keeps a copy on the video, and leaves nothing behind when the last board is deleted', async () => {
    const { id: videoId } = await make()
    const { id, conversionId } = await board(videoId, 'Close-ups')
    const copy = must(await duplicateCarousel(dana, { carouselId: id })).carousel
    expect(await onVideo(videoId)).toHaveLength(2)
    await deleteCarousel(dana, { carouselId: id })
    expect(must(await getVideo(dana, { videoId })).thumbnails.map((b) => b.carouselId)).toEqual([copy.id])
    await deleteCarousel(dana, { carouselId: copy.id })
    expect(await onVideo(videoId)).toEqual([])
    expect(harness.current.sqlite.prepare('SELECT count(*) AS n FROM video_conversion WHERE id = ?').get(conversionId)).toEqual({ n: 0 })
  })

  it('is not for a review key, which reads the video without them', async () => {
    const { id: videoId } = await make()
    await board(videoId, 'Close-ups')
    const key = { ...dana, onlyVideoId: videoId }
    expect(await createVideoThumbnail(key, { videoId, aspect: '16:9', title: 'X' })).toEqual(NOT_FOUND)
    expect(must(await getVideo(key, { videoId })).thumbnails).toEqual([])
  })
})

describe('drafts', () => {
  it('numbers versions in the order they finish, newest first, each following the one before', async () => {
    const { id: videoId } = await make()
    const [slow, fast] = [await openDraft(videoId, 'Tighter intro'), await openDraft(videoId, 'First cut')]
    const v1 = must(await files.completeDraftUpload(dana, fast)).draft
    const v2 = must(await files.completeDraftUpload(dana, slow)).draft
    const { drafts } = must(await getVideo(dana, { videoId }))
    expect(drafts.map((d) => [d.versionNumber, d.changeNote, d.parentDraftId])).toEqual([[2, 'Tighter intro', v1.id], [1, 'First cut', null]])
    // A retried completion is the same version.
    expect(must(await files.completeDraftUpload(dana, slow)).draft).toEqual(v2)
  })

  it('finishes when an earlier completion joined the file and stopped', async () => {
    const { id: videoId } = await make()
    const upload = await openDraft(videoId)
    const key = [...pending.keys()][0]
    await multipart(key).complete(upload.parts)
    expect(must(await files.completeDraftUpload(dana, upload)).draft).toMatchObject({ versionNumber: 1, status: 'ready' })
  })

  it("keeps the creator's prompt as written, apart from the change note, and not for a review key", async () => {
    const { id: videoId } = await make()
    const cut = { videoId, fileName: 'cut.mp4', contentType: 'video/mp4', sizeBytes: 100 }
    const prompt = 'make the intro shorter pls\n\nand  loose the logo'
    must(await files.createDraft(dana, files.createDraftInput.parse({ ...cut, prompt, changeNote: 'Trimmed the intro' })))
    must(await files.createDraft(dana, files.createDraftInput.parse({ ...cut, prompt: '  ', changeNote: 'From an older agent' })))
    const read = async (actor: Parameters<typeof getVideo>[0]) => must(await getVideo(actor, { videoId })).drafts.map((d) => [d.prompt, d.changeNote])
    expect(await read(dana)).toEqual([[null, 'From an older agent'], [prompt, 'Trimmed the intro']])
    const key = { ...dana, onlyVideoId: videoId }
    expect(await read(key)).toEqual([[null, 'From an older agent'], [null, 'Trimmed the intro']])
    expect(must(await listVideoDrafts(key, { videoId })).drafts.map((d) => d.prompt)).toEqual([null, null])
  })

  it("keeps the comments it was to address, and refuses a reply's id or another video's comment", async () => {
    const { id: videoId } = await make()
    const draftOf = (id: string, commentIds?: string[]) => files.createDraft(dana, files.createDraftInput.parse({ videoId: id, fileName: 'cut.mp4', contentType: 'video/mp4', sizeBytes: 100, commentIds }))
    const v1 = must(await draftOf(videoId)).draft
    const other = must(await draftOf((await make('Other')).id)).draft
    const ask = async (draftId: string) => must(await comments.createVideoComment(dana, comments.createVideoCommentInput.parse({ draftId, body: 'Trim this' }))).thread
    const [asked, foreign] = [await ask(v1.id), await ask(other.id)]
    const { replies } = must(await comments.createVideoCommentReply(dana, comments.createVideoCommentReplyInput.parse({ commentId: asked.id, body: 'Ok' }))).thread
    expect(v1.commentIds).toEqual([])
    expect(await draftOf(videoId, [asked.id, foreign.id, replies[0].id])).toEqual({ ok: false, error: 'comment_not_found', commentIds: [foreign.id, replies[0].id] })
    expect(must(await draftOf(videoId, [asked.id])).draft).toMatchObject({ versionNumber: 2, commentIds: [asked.id] })
  })

  it('takes videos only', () => {
    expect(files.startDraftUploadInput.safeParse({ videoId: 'v', fileName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1 }).success).toBe(false)
  })
})

describe("an agent's upload", () => {
  const put = (opened: { type: 'asset' | 'draft'; fileId: string; partUrl: string }, partNumber: number, body: Uint8Array<ArrayBuffer>, fileId = opened.fileId, now?: number) =>
    agent.receiveVideoFilePart({ type: opened.type, fileId, partNumber, contentLength: body.length }, opened.partUrl.replace('{partNumber}', String(partNumber)), new Response(body).body!, now)
  const ref = ({ type, fileId }: { type: 'asset' | 'draft'; fileId: string }) => ({ type, fileId })
  const finalize = (opened: { type: 'asset' | 'draft'; fileId: string }) => agent.finalizeVideoFileUpload(dana, ref(opened))
  const requestDraft = async (videoId: string, sizeBytes = 100) =>
    must(await agent.requestDraftUpload(dana, agent.requestDraftUploadInput.parse({ videoId, fileName: "/Users/dana/it's a cut.mp4", contentType: 'video/mp4', sizeBytes, changeNote: 'First cut' })))
  const again = (opened: { type: 'asset' | 'draft'; fileId: string }, sizeBytes = 100) => agent.requestFileUpload(dana, { ...ref(opened), fileName: 'cut.mp4', sizeBytes })
  const facts = 'SELECT version_number AS v, duration_ms AS ms, width, height, status FROM video_draft'
  const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

  it('sends a draft in parts to a signed URL, and finalizing adds what ffmpeg read', async () => {
    const { id: videoId } = await make()
    const file = Uint8Array.from({ length: PART_BYTES + 10 }, (_, i) => i % 251)
    const opened = await requestDraft(videoId, file.length)
    expect(opened).toMatchObject({ type: 'draft', partCount: 2, partBytes: PART_BYTES })
    expect(opened.uploadCommand).toContain(String.raw`if='/Users/dana/it'\''s a cut.mp4'`)
    must(await put(opened, 2, file.slice(PART_BYTES)))
    expect(await finalize(opened)).toEqual({ ok: false, error: 'not_uploaded', missingParts: [1] })
    must(await put(opened, 1, file.slice(0, PART_BYTES)))

    const done = await finalize(opened)
    expect(done).toMatchObject({ ok: true, draft: { id: opened.fileId, versionNumber: 1, fileName: "it's a cut.mp4", changeNote: 'First cut', durationMs: 6000, width: 1080, height: 1920, hasPoster: true, status: 'ready' } })
    expect(Buffer.from(await (await files.serveVideoFile(dana, ref(opened), new Request('https://glendy.test/f'))).arrayBuffer()).equals(file)).toBe(true)
    expect(await finalize(opened)).toEqual(done)
    expect(await put(opened, 1, file.slice(0, PART_BYTES))).toEqual(NOT_FOUND)
  })

  it('is a version to comment on before its file is here, once for a retried request, and keeps its place when the file comes', async () => {
    const { id: videoId } = await make()
    const input = agent.requestDraftUploadInput.parse({ videoId, fileName: 'a.mp4', contentType: 'video/mp4', sizeBytes: 100, durationMs: 6000, requestId: crypto.randomUUID() })
    const first = must(await agent.requestDraftUpload(dana, input))
    expect(must(await agent.requestDraftUpload(dana, input))).toMatchObject({ fileId: first.fileId, versionNumber: 1 })
    const second = await requestDraft(videoId)
    expect(second.versionNumber).toBe(2)
    const note = (timeMs: number) => comments.createVideoComment(dana, comments.createVideoCommentInput.parse({ draftId: first.fileId, body: 'Trim', timeMs }))
    must(await note(4000))
    expect(await note(6001)).toMatchObject({ error: 'past_end' })
    expect(await files.getVideoFileUrl(dana, ref(first))).toEqual({ ok: false, error: 'not_uploaded' })
    // The newer one arrives first.
    for (const opened of [second, first]) {
      must(await put(opened, 1, new Uint8Array(100)))
      must(await finalize(opened))
    }
    expect(must(await getVideo(dana, { videoId })).drafts.map((d) => [d.versionNumber, d.parentDraftId, d.status, d.openComments])).toEqual([[2, first.fileId, 'ready', 0], [1, null, 'ready', 1]])
    expect(etags.size).toBe(0)
  })

  it('goes on with only the missing parts, and starts over when R2 dropped the upload', async () => {
    const { id: videoId } = await make()
    const size = PART_BYTES + 10
    const opened = await requestDraft(videoId, size)
    const [one, two] = [new Uint8Array(PART_BYTES), new Uint8Array(10)]
    must(await put(opened, 1, one))
    const more = must(await again(opened, size))
    expect([more.missingParts, more.uploadCommand.includes('for n in 2; do')]).toEqual([[2], true])
    pending.clear()
    expect(await put(more, 2, two)).toEqual({ ok: false, error: 'upload_expired' })
    expect(must(await again(opened, size)).missingParts).toEqual([1, 2])
    must(await put(more, 1, one))
    must(await put(more, 2, two))
    // Dropped again, with every part sent.
    pending.clear()
    expect(await finalize(opened)).toEqual({ ok: false, error: 'not_uploaded', missingParts: [1, 2] })
    must(await again(opened, size))
    must(await put(more, 1, one))
    must(await put(more, 2, two))
    expect(await finalize(opened)).toMatchObject({ ok: true, draft: { versionNumber: 1 } })
    expect(await again(opened, size)).toEqual({ ok: false, error: 'already_uploaded' })
  })

  it('never mixes two files: a command still sending the old cut is refused once another takes its place', async () => {
    const { id: videoId } = await make()
    const old = await requestDraft(videoId, PART_BYTES + 10)
    must(await put(old, 1, new Uint8Array(PART_BYTES)))
    const next = must(await again(old, PART_BYTES + 20))
    expect([next.missingParts, await put(old, 1, new Uint8Array(PART_BYTES))]).toEqual([[1, 2], { ok: false, error: 'forbidden' }])
    must(await put(next, 1, new Uint8Array(PART_BYTES).fill(7)))
    must(await put(next, 2, new Uint8Array(20).fill(7)))
    must(await finalize(next))
    expect([...objects.entries()].filter(([key]) => !key.endsWith('.jpg')).map(([, data]) => [data.length, data.every((b) => b === 7)])).toEqual([[PART_BYTES + 20, true]])
  })

  it('keeps the right file when an earlier, slower finalize calls the one before it invalid', async () => {
    const { id: videoId } = await make()
    const bad = await requestDraft(videoId)
    must(await put(bad, 1, new Uint8Array(100)))
    let answer!: (r: Response) => void
    const asked = new Promise<void>((resolve) => {
      container.answer = () => new Promise<Response>((r) => ((answer = r), resolve())) as unknown as Response
    })
    const slow = finalize(bad)
    await asked
    container.answer = readable
    const right = must(await again(bad, 120))
    must(await put(right, 1, new Uint8Array(120)))
    const done = must(await finalize(right))
    answer(Response.json({ error: 'ffmpeg_failed' }, { status: 500 }))
    expect(await slow).toEqual({ ok: false, error: 'invalid_video' })
    expect(await finalize(right)).toEqual(done)
    expect((await files.serveVideoFile(dana, ref(right), new Request('https://glendy.test/f'))).status).toBe(200)
  })

  it('sends every part again when R2 has none of the etags it was given', async () => {
    const opened = await requestDraft((await make()).id)
    must(await put(opened, 1, new Uint8Array(100)))
    for (const key of etags.keys()) etags.set(key, 'from a request that lost')
    expect(await finalize(opened)).toEqual({ ok: false, error: 'not_uploaded', missingParts: [1] })
    must(await put(must(await again(opened)), 1, new Uint8Array(100)))
    expect(await finalize(opened)).toMatchObject({ ok: true })
  })

  it('takes a part only from its own URL, until it expires', async () => {
    const { id: videoId } = await make()
    const [a, b] = [await requestDraft(videoId), await requestDraft(videoId)]
    const body = new Uint8Array(100)
    const forbidden = { ok: false, error: 'forbidden' }
    expect(await put(a, 1, body, b.fileId)).toEqual(forbidden)
    expect(await put({ ...a, type: 'asset' }, 1, body)).toEqual(forbidden)
    expect(await put(a, 1, body, a.fileId, Date.now() + 7 * 3600_000)).toEqual(forbidden)
    expect(await put(a, 1, new Uint8Array(99))).toEqual({ ok: false, error: 'bad_part' })
    expect([etags.size, (await put(a, 1, body)).ok]).toEqual([0, true])
  })

  it('refuses a file that is no video, takes the right one for the same version, and never reads an asset', async () => {
    container.answer = () => Response.json({ error: 'ffmpeg_failed' }, { status: 500 })
    const { id: videoId } = await make()
    const draft = await requestDraft(videoId)
    must(await put(draft, 1, new Uint8Array(100)))
    expect(await finalize(draft)).toEqual({ ok: false, error: 'invalid_video' })
    expect(rows(facts)).toEqual([{ v: 1, ms: null, width: null, height: null, status: 'uploading' }])
    container.answer = readable
    harness.current.sqlite.exec('UPDATE video_draft SET duration_ms = 5')
    const right = must(await again(draft, 120))
    expect(rows(facts)).toMatchObject([{ v: 1, ms: null }])
    must(await put(right, 1, new Uint8Array(120)))
    expect(await finalize(right)).toMatchObject({ ok: true, draft: { id: draft.fileId, versionNumber: 1, fileName: 'cut.mp4', sizeBytes: 120, status: 'ready' } })
    const asset = must(await agent.requestAssetUpload(dana, agent.requestAssetUploadInput.parse({ videoId, fileName: 'a.braw', contentType: 'video/x-braw', sizeBytes: 100, durationMs: 9000 })))
    must(await put(asset, 1, new Uint8Array(100)))
    expect(await finalize(asset)).toMatchObject({ ok: true, asset: { kind: 'raw_footage', status: 'ready', durationMs: 9000 } })
  })

  it('stays unfinished while the container is down, and finishes when finalized again, with nothing to send', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    container.answer = () => new Response('starting', { status: 503 })
    const opened = await requestDraft((await make()).id)
    must(await put(opened, 1, new Uint8Array(100)))
    expect(await finalize(opened)).toEqual({ ok: false, error: 'processing_failed' })
    expect(must(await again(opened)).missingParts).toEqual([])
    container.answer = readable
    expect(await finalize(opened)).toMatchObject({ ok: true, draft: { versionNumber: 1, durationMs: 6000, hasPoster: true } })
  })
})

describe('assets', () => {
  it('takes any file type and sorts it by content type', async () => {
    const { id: videoId } = await make()
    const kinds = []
    for (const contentType of ['video/quicktime', 'audio/mpeg', 'image/heic', 'application/pdf', 'text/markdown', 'application/zip', undefined]) {
      kinds.push((await addAsset(videoId, { fileName: 'f', contentType })).kind)
    }
    expect(kinds).toEqual(['raw_footage', 'audio', 'image', 'document', 'document', 'other', 'other'])
  })

  it('joins a file of several parts, refuses a wrong one, and serves ranges of it', async () => {
    const { id: videoId } = await make()
    const file = Uint8Array.from({ length: PART_BYTES + 10 }, (_, i) => i % 251)
    const { id: fileId } = await addAsset(videoId, { fileName: 'Día 1.mp4', contentType: 'video/mp4' }, file)
    const ref = { type: 'asset', fileId } as const
    const get = (query = '', headers = {}) => files.serveVideoFile(dana, ref, new Request(`https://glendy.test/f${query}`, { headers }))
    expect(Buffer.from(await (await get()).arrayBuffer()).equals(file)).toBe(true)
    const part = await get('', { range: `bytes=${PART_BYTES - 2}-${PART_BYTES + 1}` })
    expect([part.status, part.headers.get('content-range')]).toEqual([206, `bytes ${PART_BYTES - 2}-${PART_BYTES + 1}/${file.length}`])
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(file.slice(PART_BYTES - 2, PART_BYTES + 2))
    // A stored HTML or SVG file opened directly must not run on our origin.
    expect(part.headers.get('content-security-policy')).toContain('sandbox')
    expect((await get('?download=1')).headers.get('content-disposition')).toContain("filename*=UTF-8''D%C3%ADa%201.mp4")

    const opened = must(await files.startAssetUpload(dana, files.startAssetUploadInput.parse({ videoId, fileName: 'x', sizeBytes: 100 })))
    const bad = (partNumber: number, contentLength: number) => files.uploadVideoPart(dana, { type: 'asset', fileId: opened.fileId, partNumber, contentLength }, new Response('x').body!)
    expect([await bad(1, 99), await bad(2, 100)]).toEqual([{ ok: false, error: 'bad_part' }, { ok: false, error: 'bad_part' }])
    expect(await files.completeAssetUpload(dana, { fileId: opened.fileId, parts: [{ partNumber: 2, etag: 'x' }] })).toEqual({ ok: false, error: 'bad_part' })
    expect((await files.serveVideoFile(dana, { type: 'asset', fileId: opened.fileId }, new Request('https://glendy.test/f'))).status).toBe(404)
  })

  it('serves a signed URL for an hour, for that file only', async () => {
    const { id: videoId } = await make()
    const [a, b] = [await addAsset(videoId, { fileName: 'a' }), await addAsset(videoId, { fileName: 'b' })]
    const { url } = must(await files.getVideoFileUrl(dana, { type: 'asset', fileId: a.id }))
    const get = async (fileId: string, now?: number) => (await files.serveVideoFile(null, { type: 'asset', fileId }, new Request(url), now)).status
    expect([await get(a.id), await get(b.id), await get(a.id, Date.now() + 61 * 60_000)]).toEqual([200, 404, 404])
  })

  it('deletes the file with the row, and an unfinished upload', async () => {
    const { id: videoId } = await make()
    const { id: assetId } = await addAsset(videoId, { fileName: 'a' })
    const opened = must(await files.startAssetUpload(dana, files.startAssetUploadInput.parse({ videoId, fileName: 'x', sizeBytes: 100 })))
    for (const id of [assetId, opened.fileId]) must(await files.deleteAsset(dana, { assetId: id }))
    expect([objects.size, pending.size, must(await getVideo(dana, { videoId })).assets]).toEqual([0, 0, []])
  })
})

describe('review comments', () => {
  async function reviewed() {
    const { id: videoId } = await make()
    const drafts = []
    for (let n = 0; n < 2; n++) drafts.push(must(await files.completeDraftUpload(dana, await openDraft(videoId))).draft.id)
    harness.current.sqlite.exec('UPDATE video_draft SET duration_ms = 6000')
    return { videoId, v1: drafts[0], v2: drafts[1] }
  }
  const add = (draftId: string, fields: object, actor: Parameters<typeof comments.createVideoComment>[0] = dana) => comments.createVideoComment(actor, comments.createVideoCommentInput.parse({ draftId, ...fields }))
  const claude = { ...dana, via: 'mcp' as const, client: { name: 'claude-code' } }

  it('lists threads by version, then by moment, with replies in order and who wrote them', async () => {
    const { videoId, v1, v2 } = await reviewed()
    await add(v1, { body: 'Old cut', timeMs: 100 })
    const late = must(await add(v2, { body: 'Too long', timeMs: 6000 })).thread
    await add(v2, { body: 'Title is hard to read', timeMs: 0 })
    await add(v2, { body: 'Great pace' })
    const reply = must(await comments.createVideoCommentReply(claude, { commentId: late.id, body: 'Cut 2 seconds' })).thread.replies[0]
    // A reply to a reply joins the same thread, in the order they came, also within one second.
    await new Promise((resolve) => setTimeout(resolve, 2))
    must(await comments.createVideoCommentReply(dana, { commentId: reply.id, body: 'Thanks' }))
    const all = must(await comments.listVideoComments(dana, { videoId, status: 'all' })).comments
    expect(all.map((c) => [c.versionNumber, c.timeMs, c.body])).toEqual([[2, null, 'Great pace'], [2, 0, 'Title is hard to read'], [2, 6000, 'Too long'], [1, 100, 'Old cut']])
    expect(all[2].replies.map((r) => [r.agent, r.body])).toEqual([['Claude', 'Cut 2 seconds'], [null, 'Thanks']])
    expect(must(await comments.listVideoComments(dana, { videoId, draftId: v1, status: 'all' })).comments).toHaveLength(1)
  })

  it('resolves the thread of any comment in it, opens it again, and counts the open ones on each draft', async () => {
    const { videoId, v2 } = await reviewed()
    const { thread } = must(await add(v2, { body: 'Too long' }))
    await add(v2, { body: 'Too loud' })
    const reply = must(await comments.createVideoCommentReply(dana, { commentId: thread.id, body: 'By a lot' })).thread.replies[0]
    const open = async () => must(await getVideo(dana, { videoId })).drafts.map((d) => d.openComments)
    expect(await open()).toEqual([2, 0])
    const { resolvedAt } = must(await comments.setVideoCommentResolved(dana, { commentId: reply.id, resolved: true })).thread
    expect(resolvedAt).toBeInstanceOf(Date)
    expect(await open()).toEqual([1, 0])
    expect(must(await comments.listVideoComments(dana, { videoId, status: 'open' })).comments.map((c) => c.body)).toEqual(['Too loud'])
    expect(must(await comments.listVideoComments(dana, { videoId, status: 'resolved' })).comments.map((c) => c.body)).toEqual(['Too long'])
    expect(must(await comments.setVideoCommentResolved(dana, { commentId: thread.id, resolved: true })).thread.resolvedAt).toEqual(resolvedAt)
    must(await comments.setVideoCommentResolved(dana, { commentId: thread.id, resolved: false }))
    expect(await open()).toEqual([2, 0])
  })

  it('posts a retried comment once, with its latest words, and never touches a comment the id belongs to elsewhere', async () => {
    const { videoId, v1, v2 } = await reviewed()
    const requestId = crypto.randomUUID()
    const first = must(await add(v2, { body: 'Too long', requestId })).thread
    expect(must(await add(v2, { body: 'Too long', requestId })).thread).toEqual(first)
    const edited = { ...first, body: 'Too long by half', timeMs: 500 }
    expect(must(await add(v2, { body: edited.body, timeMs: 500, requestId })).thread).toEqual(edited)
    expect(await add(v1, { body: 'Other draft', requestId })).toEqual(NOT_FOUND)
    expect(await add(v2, { body: 'Another author', requestId }, claude)).toEqual(NOT_FOUND)
    expect(await comments.createVideoCommentReply(dana, { commentId: first.id, body: 'A reply', requestId })).toEqual(NOT_FOUND)
    expect(must(await comments.listVideoComments(dana, { videoId, status: 'all' })).comments).toEqual([edited])
  })

  it('takes a moment inside a finished draft only', async () => {
    const { videoId, v2 } = await reviewed()
    expect(await add(v2, { body: 'X', timeMs: 6001 })).toEqual({ ok: false, error: 'past_end', durationMs: 6000 })
    const unfinished = await openDraft(videoId)
    expect(await add(unfinished.fileId, { body: 'X' })).toEqual(NOT_FOUND)
  })

  it('takes a reply with the moment its change shows, in any version of the same video', async () => {
    const { videoId, v1, v2 } = await reviewed()
    const { thread } = must(await add(v1, { body: 'Too long', timeMs: 100 }))
    const answer = (draftId: string, timeMs: number, requestId?: string) => comments.createVideoCommentReply(claude, { commentId: thread.id, body: 'Shorter now', moment: { draftId, timeMs }, requestId })
    const requestId = crypto.randomUUID()
    const first = must(await answer(v2, 1200, requestId))
    expect(first.commentId).toBe(requestId)
    expect(first.thread).toMatchObject({ timeMs: 100, replies: [{ id: requestId, moment: { draftId: v2, versionNumber: 2, timeMs: 1200 } }] })
    expect(must(await answer(v2, 1500, requestId)).thread.replies.map((r) => r.moment?.timeMs)).toEqual([1500])
    expect(await answer(v2, 6001)).toEqual({ ok: false, error: 'past_end', durationMs: 6000 })
    // Another video's draft, and one of this video that is no version yet.
    const other = must(await files.completeDraftUpload(dana, await openDraft((await make('Other')).id))).draft.id
    for (const draftId of [other, (await openDraft(videoId)).fileId, 'nope']) expect(await answer(draftId, 0)).toEqual(NOT_FOUND)
  })

  const ask = (commentId: string, names: string[], actor: typeof dana = claude) =>
    comments.requestVideoCommentAttachments(actor, { commentId, files: names.map((fileName) => ({ fileName, contentType: 'image/png', sizeBytes: 100 })) })
  /** Sends a part to its signed URL, as uploadCommand does. */
  const send = (uploadId: string, partUrl: string, partNumber: number, chunk: Uint8Array<ArrayBuffer>) =>
    library.receiveUploadPart(null, { uploadId, partNumber, contentLength: chunk.length }, partUrl.replace('{partNumber}', String(partNumber)), new Response(chunk).body!)
  const uploads = async () => must(await listBrandAssets(dana, { brandId: 'b1' })).assets.map((a) => a.fileName).sort()

  it('attaches any number of files to a comment or a reply at once, and puts each in Uploads when it is here', async () => {
    const { videoId, v2 } = await reviewed()
    const { thread } = must(await add(v2, { body: 'Like this photo' }))
    const { commentId } = must(await comments.createVideoCommentReply(claude, { commentId: thread.id, body: 'Done' }))
    must(await ask(thread.id, ['/shots/like-this.png']))
    const { uploads: opened } = must(await ask(commentId, ['c.png', 'a.png']))
    must(await ask(commentId, ['b.png']))
    const read = async () => must(await comments.listVideoComments(dana, { videoId, status: 'open' })).comments[0]
    expect((await read()).attachments).toMatchObject([{ fileName: 'like-this.png', status: 'uploading' }])
    expect((await read()).replies[0].attachments.map((f) => f.fileName)).toEqual(['c.png', 'a.png', 'b.png'])
    expect(await uploads()).toEqual([])
    expect(must(await getVideo(dana, { videoId })).assets).toEqual([])

    // The review page plays it from the creator's disk meanwhile.
    const { uploadId, partUrl } = opened[0]
    must(await review.requestVideoReview(dana, { videoId, files: [{ fileId: uploadId, path: '/c.png' }] }))
    const [onPage] = must(await review.getVideoReview(dana, { videoId, onDisk: [uploadId] })).comments[0].replies[0].attachments
    expect(onPage).toMatchObject({ id: uploadId, status: 'ready', onDisk: true })

    expect(await library.finishUpload(dana, uploadId)).toEqual({ ok: false, error: 'not_uploaded', missingParts: [1] })
    must(await send(uploadId, partUrl, 1, new Uint8Array(100)))
    for (let again = 0; again < 2; again++) must(await library.finishUpload(dana, uploadId))
    expect((await read()).replies[0].attachments.map((f) => f.status)).toEqual(['ready', 'uploading', 'uploading'])
    expect(await uploads()).toEqual(['c.png'])
    for (const refused of [ask(thread.id, ['x'], eve), ask('nope', ['x']), library.finishUpload(eve, opened[1].uploadId)]) expect(await refused).toEqual(NOT_FOUND)
  })

  it('goes on with an attachment that stopped, with the parts still missing', async () => {
    const { v2 } = await reviewed()
    const { thread } = must(await add(v2, { body: 'Show me' }))
    const file = new Uint8Array(PART_BYTES + 1)
    const { uploadId, partUrl } = must(await comments.requestVideoCommentAttachments(claude, { commentId: thread.id, files: [{ fileName: 'clip.mov', contentType: 'video/quicktime', sizeBytes: file.length }] })).uploads[0]
    must(await send(uploadId, partUrl, 1, file.slice(0, PART_BYTES)))
    const resume = (actor: typeof dana, sizeBytes = file.length) => library.resumeUpload(actor, { uploadId, fileName: 'clip.mov', sizeBytes })
    const rest = must(await resume(dana))
    expect(rest.missingParts).toEqual([2])
    expect(rest.uploadCommand).toContain('for n in 2;')
    expect(await resume(eve)).toEqual(NOT_FOUND)
    expect(await resume(dana, 5)).toEqual({ ok: false, error: 'other_size', sizeBytes: file.length })
    must(await send(uploadId, rest.partUrl, 2, file.slice(PART_BYTES)))
    must(await library.finishUpload(dana, uploadId))
    expect(await resume(dana)).toEqual({ ok: false, error: 'already_uploaded' })
  })

  it('serves a review key the files on its own video’s comments, and no other upload', async () => {
    const [mine, other] = [await reviewed(), await reviewed()]
    const attached = async (draftId: string) => {
      const { uploadId, partUrl } = must(await ask(must(await add(draftId, { body: 'Look' })).thread.id, ['a.png'])).uploads[0]
      must(await send(uploadId, partUrl, 1, new Uint8Array(100)))
      must(await library.finishUpload(dana, uploadId))
      return uploadId
    }
    const [here, there] = [await attached(mine.v2), await attached(other.v2)]
    const loose = must(await library.requestUploads(dana, 'b1', [{ fileName: 'private.png', contentType: 'image/png', sizeBytes: 100 }])).uploads[0]
    must(await send(loose.uploadId, loose.partUrl, 1, new Uint8Array(100)))
    must(await library.finishUpload(dana, loose.uploadId))
    const status = async (actor: Parameters<typeof comments.serveCommentFile>[0], id: string) => (await comments.serveCommentFile(actor, id, new Request('https://glendy.test/f'))).status
    const key = { ...dana, onlyVideoId: mine.videoId }
    expect(await Promise.all([here, there, loose.uploadId].map((id) => status(key, id)))).toEqual([200, 404, 404])
    expect(await Promise.all([dana, eve, null].map((actor) => status(actor, here)))).toEqual([200, 404, 404])
    Object.assign(env, { VIDEO_EDITING_ENABLED: 'false' })
    expect(await status(dana, here)).toBe(404)
  })

  it('keeps a deleted comment’s files in Uploads, and takes a deleted upload off its comment', async () => {
    const { videoId, v2 } = await reviewed()
    const { thread } = must(await add(v2, { body: 'Too long' }))
    const { commentId } = must(await comments.createVideoCommentReply(claude, { commentId: thread.id, body: 'Done' }))
    const { uploads: opened } = must(await ask(commentId, ['a.png', 'b.png']))
    for (const { uploadId, partUrl } of opened) {
      must(await send(uploadId, partUrl, 1, new Uint8Array(100)))
      must(await library.finishUpload(dana, uploadId))
    }
    must(await deleteBrandAssets(dana, { assetIds: [opened[0].uploadId] }))
    expect(must(await comments.listVideoComments(dana, { videoId, status: 'open' })).comments[0].replies[0].attachments.map((f) => f.fileName)).toEqual(['b.png'])
    must(await comments.deleteVideoComment(dana, { commentId: thread.id }))
    expect(await uploads()).toEqual(['b.png'])
    expect(harness.current.sqlite.prepare('SELECT * FROM video_comment_attachment').all()).toEqual([])
  })

  it('deletes a reply alone, and a thread with its replies', async () => {
    const { videoId, v2 } = await reviewed()
    const { thread } = must(await add(v2, { body: 'Too long' }))
    const answer = async (body: string) => must(await comments.createVideoCommentReply(dana, { commentId: thread.id, body })).thread
    const [reply] = (await answer('One')).replies
    await answer('Two')
    must(await comments.deleteVideoComment(dana, { commentId: reply.id }))
    expect(must(await comments.listVideoComments(dana, { videoId, status: 'all' })).comments[0].replies.map((r) => r.body)).toEqual(['Two'])
    must(await comments.deleteVideoComment(dana, { commentId: thread.id }))
    expect(harness.current.sqlite.prepare('SELECT count(*) AS n FROM video_comment').get()).toEqual({ n: 0 })
    expect(await comments.deleteVideoComment(dana, { commentId: thread.id })).toEqual(NOT_FOUND)
  })
})

it('prunes uploads left unfinished for a week, and never a version', async () => {
  const { id: videoId } = await make()
  must(await files.completeDraftUpload(dana, await openDraft(videoId)))
  await openDraft(videoId)
  must(await files.createDraft(dana, files.createDraftInput.parse({ videoId, fileName: 'x', contentType: 'video/mp4', sizeBytes: 100 })))
  must(await files.startAssetUpload(dana, files.startAssetUploadInput.parse({ videoId, fileName: 'x', sizeBytes: 100 })))
  const left = async () => {
    const { assets, drafts } = must(await getVideo(dana, { videoId }))
    return [assets.length, drafts.length]
  }
  await files.pruneVideoFiles()
  expect(await left()).toEqual([1, 3])
  await files.pruneVideoFiles(new Date(Date.now() + 8 * 86_400_000))
  expect(await left()).toEqual([0, 2])
})
