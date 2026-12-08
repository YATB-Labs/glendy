import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

// The embedding model is faked at the ai module's boundary: every text embeds as the same vector.
vi.mock('#/server/carousel/ai', async (original) => ({ ...(await original<object>()), embedTexts: async (texts: string[]) => texts.map(() => [0.5, 0.5]) }))

const { brandAssetFile, listBrandAssets, removeBrandAsset, renameBrandAsset, restoreBrandAsset, searchBrandAssets, uploadBrandAsset } = await import('./assets')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const bucket = new Map<string, { bytes: Uint8Array; contentType?: string }>()
const index = vi.hoisted(() => ({
  started: [] as { id: string; params: unknown }[],
  startFails: false,
  matches: [] as { id: string; score: number }[],
  queries: [] as { namespace?: string; topK?: number }[],
  upserts: [] as { id: string; namespace?: string }[],
}))
Object.assign(env, {
  ASSET_ANALYZE: {
    create: async (instance: { id: string; params: unknown }) => {
      if (index.startFails) throw new Error('Workflows is down')
      index.started.push(instance)
    },
  },
  ASSET_INDEX: {
    query: async (_: number[], options: { namespace?: string; topK?: number }) => (index.queries.push(options), { matches: index.matches, count: index.matches.length }),
    upsert: async (vectors: { id: string; namespace?: string }[]) => void index.upserts.push(...vectors),
  },
  MEDIA: {
    put: async (key: string, bytes: Uint8Array, options?: { httpMetadata?: { contentType?: string } }) => void bucket.set(key, { bytes, contentType: options?.httpMetadata?.contentType }),
    delete: async (key: string) => void bucket.delete(key),
  },
})

const png = (fileName = 'a.png') => ({ brandId: 'b1', fileName, contentType: 'image/png', bytes: new Uint8Array([1, 2, 3]) })
const upload = async (fileName?: string) => {
  const result = await uploadBrandAsset(dana, png(fileName))
  if (!result.ok) throw new Error(result.error)
  return result.asset
}
const ids = async (input: Parameters<typeof listBrandAssets>[1] = { brandId: 'b1' }) => {
  const result = await listBrandAssets(dana, input)
  if (!result.ok) throw new Error(result.error)
  return result
}

beforeEach(() => {
  bucket.clear()
  Object.assign(index, { started: [], startFails: false, matches: [], queries: [], upserts: [] })
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
  `)
})

describe('uploadBrandAsset', () => {
  it('stores the bytes under the brand and returns a ready photo with its file url', async () => {
    const result = await uploadBrandAsset(dana, { ...png('cat.png'), width: 640, height: 480 })
    if (!result.ok) throw new Error(result.error)
    const { asset } = result
    expect(asset).toMatchObject({ brandId: 'b1', kind: 'photo', fileName: 'cat.png', contentType: 'image/png', sizeBytes: 3, width: 640, height: 480 })
    expect(asset.id).toMatch(/^as_[0-9a-f]{12}$/)
    expect(asset.url).toBe(`/api/brands/b1/assets/${asset.id}/file`)
    expect([...bucket.keys()]).toEqual([`brands/b1/library/${asset.id}`])
    expect(bucket.get(`brands/b1/library/${asset.id}`)?.contentType).toBe('image/png')
    expect(rows(`SELECT origin, status, uploaded_by_user_id, r2_key, deleted_at FROM brand_asset`)).toEqual([
      { origin: 'upload', status: 'ready', uploaded_by_user_id: 'u1', r2_key: `brands/b1/library/${asset.id}`, deleted_at: null },
    ])
  })

  it('accepts any image type, ignoring parameters and case', async () => {
    const result = await uploadBrandAsset(dana, { ...png('a.heic'), contentType: 'Image/HEIC; charset=binary' })
    expect(result.ok && result.asset.contentType).toBe('image/heic')
  })

  it('refuses a file that is not an image, an empty file, and a brand that is not the actor’s', async () => {
    expect(await uploadBrandAsset(dana, { ...png(), contentType: 'video/mp4' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(await uploadBrandAsset(dana, { ...png(), bytes: new Uint8Array() })).toEqual({ ok: false, error: 'empty_file' })
    expect(await uploadBrandAsset(eve, png())).toEqual({ ok: false, error: 'not_found' })
    expect(bucket.size).toBe(0)
    expect(rows(`SELECT id FROM brand_asset`)).toEqual([])
  })
})

describe('listBrandAssets', () => {
  it('lists newest first, ties broken by id, and pages with a cursor', async () => {
    const a = await upload('a.png')
    const b = await upload('b.png')
    const c = await upload('c.png')
    harness.current.sqlite.exec(`UPDATE brand_asset SET created_at = 1000 WHERE id = '${a.id}'`)
    harness.current.sqlite.exec(`UPDATE brand_asset SET created_at = 3000 WHERE id IN ('${b.id}', '${c.id}')`)
    const [tied, older] = [b.id, c.id].sort().reverse()
    const first = await ids({ brandId: 'b1', limit: 2 })
    expect(first.assets.map((x) => x.id)).toEqual([tied, older])
    expect(first.next).not.toBeNull()
    const second = await ids({ brandId: 'b1', limit: 2, cursor: first.next! })
    expect(second.assets.map((x) => x.id)).toEqual([a.id])
    expect(second.next).toBeNull()
  })

  it('leaves out removed assets and assets that are not ready, filters by kind, and is the owner’s only', async () => {
    const kept = await upload('kept.png')
    const removed = await upload('removed.png')
    const processing = await upload('processing.png')
    await removeBrandAsset(dana, { brandId: 'b1', assetId: removed.id })
    harness.current.sqlite.exec(`UPDATE brand_asset SET status = 'processing' WHERE id = '${processing.id}'`)
    expect((await ids()).assets.map((x) => x.id)).toEqual([kept.id])
    expect((await ids({ brandId: 'b1', kind: 'photo' })).assets).toHaveLength(1)
    expect(await listBrandAssets(eve, { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('removeBrandAsset and restoreBrandAsset', () => {
  it('soft-deletes and restores, each idempotent, and keeps the file', async () => {
    const asset = await upload()
    const target = { brandId: 'b1', assetId: asset.id }
    expect(await removeBrandAsset(dana, target)).toEqual({ ok: true })
    const [{ deleted_at }] = rows(`SELECT deleted_at FROM brand_asset`) as { deleted_at: number }[]
    expect(deleted_at).toBeGreaterThan(0)
    expect(await removeBrandAsset(dana, target)).toEqual({ ok: true })
    expect(rows(`SELECT deleted_at FROM brand_asset`)).toEqual([{ deleted_at }])
    expect((await ids()).assets).toEqual([])
    expect(bucket.size).toBe(1)

    expect(await restoreBrandAsset(dana, target)).toEqual({ ok: true })
    expect(await restoreBrandAsset(dana, target)).toEqual({ ok: true })
    expect((await ids()).assets.map((x) => x.id)).toEqual([asset.id])
  })

  it('answers not_found for a missing asset, another brand’s asset and another actor', async () => {
    const asset = await upload()
    expect(await removeBrandAsset(dana, { brandId: 'b1', assetId: 'as_missing000' })).toEqual({ ok: false, error: 'not_found' })
    expect(await removeBrandAsset(dana, { brandId: 'b2', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
    expect(await removeBrandAsset(eve, { brandId: 'b1', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
    expect(await restoreBrandAsset(eve, { brandId: 'b1', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT deleted_at FROM brand_asset`)).toEqual([{ deleted_at: null }])
  })
})

describe('brandAssetFile', () => {
  it('locates an asset, a removed one included, so a carousel that shows it still renders', async () => {
    const asset = await upload()
    const target = { brandId: 'b1', assetId: asset.id }
    const located = { ok: true, key: `brands/b1/library/${asset.id}`, contentType: 'image/png' }
    expect(await brandAssetFile(dana, target)).toEqual(located)
    await removeBrandAsset(dana, target)
    expect(await brandAssetFile(dana, target)).toEqual(located)
  })

  it('is not_found for another actor, another brand and an asset that is not ready', async () => {
    const asset = await upload()
    expect(await brandAssetFile(eve, { brandId: 'b1', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
    expect(await brandAssetFile(dana, { brandId: 'b2', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
    harness.current.sqlite.exec(`UPDATE brand_asset SET status = 'failed'`)
    expect(await brandAssetFile(dana, { brandId: 'b1', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('analysis on upload', () => {
  it('queues the analysis, starts its Workflow once, and shows the file name until Glendy names it', async () => {
    const asset = await upload('IMG_4821.JPG')
    expect(asset).toMatchObject({ name: 'IMG_4821', nameSource: null, analysis: 'queued', thumbnailUrl: asset.url })
    expect(index.started).toEqual([{ id: `${asset.id}-1`, params: { assetId: asset.id, attempt: 1 } }])
    expect(rows(`SELECT status, attempt FROM brand_asset_analysis`)).toEqual([{ status: 'queued', attempt: 1 }])
  })

  it('keeps the upload when the Workflow cannot start, with the analysis failed', async () => {
    index.startFails = true
    const asset = await upload()
    expect(asset.analysis).toBe('failed')
    expect(rows(`SELECT error_code FROM brand_asset_analysis`)).toEqual([{ error_code: 'start_failed' }])
    expect((await ids()).assets.map((a) => a.id)).toEqual([asset.id])
  })
})

describe('searchBrandAssets', () => {
  it('finds in the brand’s namespace, best first, without weak matches, removed assets or other brands’ assets', async () => {
    const [a, b, gone, weak] = [await upload('a.png'), await upload('b.png'), await upload('c.png'), await upload('d.png')]
    harness.current.sqlite.exec(`INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key)
      VALUES ('as_eve', 'b2', 'u2', 'photo', 'upload', 'ready', 'e.png', 'image/png', 1, 'brands/b2/library/as_eve')`)
    await removeBrandAsset(dana, { brandId: 'b1', assetId: gone.id })
    index.matches = [
      { id: a.id, score: 0.6 },
      { id: b.id, score: 0.9 },
      { id: gone.id, score: 0.95 },
      { id: weak.id, score: 0.2 },
      { id: 'as_eve', score: 0.99 },
    ]
    const result = await searchBrandAssets(dana, { brandId: 'b1', query: 'github screenshot', limit: 10 })
    if (!result.ok) throw new Error(result.error)
    expect(result.assets.map((x) => x.id)).toEqual([b.id, a.id])
    expect(index.queries).toEqual([{ namespace: 'b1', topK: 10 }])
  })

  it('is not_found for a brand that is not the actor’s', async () => {
    expect(await searchBrandAssets(eve, { brandId: 'b1', query: 'cat' })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('renameBrandAsset', () => {
  it('names the asset as the creator chose and embeds it again once it is analyzed', async () => {
    const asset = await upload('IMG_1.png')
    harness.current.sqlite.exec(`UPDATE brand_asset_analysis SET status = 'ready', description = 'A cat on a sofa.'`)
    expect(await renameBrandAsset(dana, { brandId: 'b1', assetId: asset.id, name: '  Milo napping ' })).toEqual({ ok: true })
    expect(rows(`SELECT name, name_source FROM brand_asset`)).toEqual([{ name: 'Milo napping', name_source: 'user' }])
    expect(index.upserts).toEqual([{ id: asset.id, namespace: 'b1', values: [0.5, 0.5] }])
  })

  it('answers not_found for another actor and another brand’s asset', async () => {
    const asset = await upload()
    expect(await renameBrandAsset(eve, { brandId: 'b1', assetId: asset.id, name: 'x' })).toEqual({ ok: false, error: 'not_found' })
    expect(await renameBrandAsset(eve, { brandId: 'b2', assetId: asset.id, name: 'x' })).toEqual({ ok: false, error: 'not_found' })
  })
})
