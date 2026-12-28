import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
const getServerPostHog = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', () => ({ getServerPostHog }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { createVideo, getVideo, listVideoAssets, listVideoDrafts, listVideos, listVideosInput, updateVideo } = await import('./videos')
const files = await import('./files')
const { PART_BYTES } = await import('#/server/publish/media')

/** An in-memory stand-in for the parts of the R2 binding that files.ts uses. */
const objects = new Map<string, Uint8Array<ArrayBuffer>>()
const pending = new Map<string, Map<number, Uint8Array<ArrayBuffer>>>()
const multipart = (key: string) => ({
  uploadId: key,
  uploadPart: async (partNumber: number, body: ReadableStream) => {
    pending.get(key)!.set(partNumber, new Uint8Array(await new Response(body).arrayBuffer()))
    return { partNumber, etag: `etag-${partNumber}` }
  },
  complete: async (parts: { partNumber: number }[]) => {
    const upload = pending.get(key)
    if (!upload) throw new Error('NoSuchUpload')
    objects.set(key, new Uint8Array(await new Blob(parts.map((p) => upload.get(p.partNumber)!)).arrayBuffer()))
    pending.delete(key)
  },
  abort: async () => void pending.delete(key),
})
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'https://glendy.test',
  MEDIA: {
    createMultipartUpload: async (key: string) => (pending.set(key, new Map()), multipart(key)),
    resumeMultipartUpload: multipart,
    delete: async (keys: string | string[]) => void [keys].flat().forEach((key) => objects.delete(key)),
    put: async (key: string, body: ArrayBuffer) => void objects.set(key, new Uint8Array(body)),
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
type Result = { ok: true } | { ok: false; error: string }
function must<T extends Result>(result: T) {
  if (!result.ok) throw new Error(result.error)
  return result as Extract<T, { ok: true }>
}

beforeEach(() => {
  objects.clear()
  pending.clear()
  getServerPostHog.mockReset()
  Object.assign(env, { VIDEO_EDITING_ENABLED: 'true' })
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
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
    const draft = { type: 'draft', fileId: upload.fileId } as const
    const file = { videoId, fileName: 'b.mp4', contentType: 'video/mp4', sizeBytes: 1 }
    return (actor: typeof dana) => ({
      operations: [
        () => createVideo(actor, { brandId: 'b1', title: 'X' }),
        () => listVideos(actor, listVideosInput.parse({ brandId: 'b1' })),
        () => getVideo(actor, { videoId }),
        () => listVideoAssets(actor, { videoId }),
        () => listVideoDrafts(actor, { videoId }),
        () => updateVideo(actor, { videoId, title: 'X' }),
        () => files.startAssetUpload(actor, files.startAssetUploadInput.parse(file)),
        () => files.startDraftUpload(actor, files.startDraftUploadInput.parse(file)),
        () => files.uploadVideoPart(actor, { ...draft, partNumber: 1, contentLength: 1 }, new Response('x').body!),
        () => files.completeAssetUpload(actor, { fileId: asset.id, parts: upload.parts }),
        () => files.completeDraftUpload(actor, upload),
        () => files.saveDraftPoster(actor, upload.fileId, new Uint8Array([0xff, 0xd8]).buffer),
        () => files.getVideoFileUrl(actor, draft),
        () => files.deleteAsset(actor, { assetId: asset.id }),
      ],
      pages: [
        () => files.serveVideoFile(actor, draft, new Request('https://glendy.test/f')),
        () => files.serveDraftPoster(actor, upload.fileId),
      ],
      signed: () => files.serveVideoFile(null, { type: 'asset', fileId: asset.id }, new Request(url)),
    })
  }

  it('refuses every operation, file and signed URL while it is off, and when PostHog fails', async () => {
    const as = await everything()
    expect((await as(dana).signed()).status).toBe(200)
    for (const [value, client] of [['false', undefined], [undefined, undefined], [undefined, { evaluateFlags: async () => Promise.reject(new Error('down')) }]] as const) {
      Object.assign(env, { VIDEO_EDITING_ENABLED: value })
      getServerPostHog.mockReturnValue(client)
      const { operations, pages, signed } = as(dana)
      for (const run of operations) expect(await run(), String(run)).toEqual(NOT_FOUND)
      for (const run of [...pages, signed]) expect((await run()).status, String(run)).toBe(404)
    }
  })

  it('opens for the users PostHog names, by the video-editing key', async () => {
    Object.assign(env, { VIDEO_EDITING_ENABLED: undefined })
    const evaluateFlags = vi.fn(async (id: string) => ({ getFlag: () => id === 'u1' }))
    getServerPostHog.mockReturnValue({ evaluateFlags })
    expect(await list()).toMatchObject({ ok: true, videos: [] })
    expect(await listVideos(eve, listVideosInput.parse({}))).toEqual(NOT_FOUND)
    expect(evaluateFlags).toHaveBeenCalledWith('u1', { flagKeys: ['video-editing'], personProperties: { glendy_user_id: 'u1' } })
  })

  it('refuses another user everywhere while it is on', async () => {
    const { operations, pages } = (await everything())(eve)
    for (const run of operations) expect(await run(), String(run)).toEqual(NOT_FOUND)
    for (const run of pages) expect((await run()).status, String(run)).toBe(404)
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

  it('takes videos only', () => {
    expect(files.startDraftUploadInput.safeParse({ videoId: 'v', fileName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1 }).success).toBe(false)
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

it('prunes uploads left unfinished for a week, and nothing else', async () => {
  const { id: videoId } = await make()
  must(await files.completeDraftUpload(dana, await openDraft(videoId)))
  await openDraft(videoId)
  must(await files.startAssetUpload(dana, files.startAssetUploadInput.parse({ videoId, fileName: 'x', sizeBytes: 100 })))
  const left = async () => {
    const { assets, drafts } = must(await getVideo(dana, { videoId }))
    return [assets.length, drafts.length]
  }
  await files.pruneVideoFiles()
  expect(await left()).toEqual([1, 2])
  await files.pruneVideoFiles(new Date(Date.now() + 8 * 86_400_000))
  expect(await left()).toEqual([0, 1])
})
