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

const { brandAssetFile, deleteBrandAsset, getBrandAsset, listBrandAssets, renameBrandAsset, searchBrandAssets, uploadBrandAsset } = await import('./assets')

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
  deleted: [] as string[],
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
    deleteByIds: async (ids: string[]) => void index.deleted.push(...ids),
  },
  MEDIA: {
    put: async (key: string, bytes: Uint8Array, options?: { httpMetadata?: { contentType?: string } }) => void bucket.set(key, { bytes, contentType: options?.httpMetadata?.contentType }),
    delete: async (keys: string | string[]) => [keys].flat().forEach((key) => bucket.delete(key)),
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
  Object.assign(index, { started: [], startFails: false, matches: [], queries: [], upserts: [], deleted: [] })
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
    expect(rows(`SELECT origin, status, uploaded_by_user_id, r2_key FROM brand_asset`)).toEqual([
      { origin: 'upload', status: 'ready', uploaded_by_user_id: 'u1', r2_key: `brands/b1/library/${asset.id}` },
    ])
  })

  it('accepts any image type, ignoring parameters and case', async () => {
    const result = await uploadBrandAsset(dana, { ...png('a.heic'), contentType: 'Image/HEIC; charset=binary' })
    expect(result.ok && result.asset.contentType).toBe('image/heic')
  })

  it('refuses a file that is not an image, svg, an empty file, an oversized file, and a brand that is not the actor’s', async () => {
    expect(await uploadBrandAsset(dana, { ...png(), contentType: 'video/mp4' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(await uploadBrandAsset(dana, { ...png('x.svg'), contentType: 'image/svg+xml' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(await uploadBrandAsset(dana, { ...png(), bytes: new Uint8Array() })).toEqual({ ok: false, error: 'empty_file' })
    expect(await uploadBrandAsset(dana, { ...png(), bytes: new Uint8Array(10 * 1024 * 1024 + 1) })).toEqual({ ok: false, error: 'too_large' })
    expect(await uploadBrandAsset(eve, png())).toEqual({ ok: false, error: 'not_found' })
    expect(bucket.size).toBe(0)
    expect(rows(`SELECT id FROM brand_asset`)).toEqual([])
  })

  it('stores an explicit user name and detects PNG dimensions when width and height are omitted', async () => {
    // Minimal 1x2 PNG header (signature + IHDR chunk)
    const header = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x02,
    ])
    const result = await uploadBrandAsset(dana, { brandId: 'b1', fileName: 'IMG_0001.png', contentType: 'image/png', bytes: header, name: 'Studio cover' })
    if (!result.ok) throw new Error(result.error)
    expect(result.asset).toMatchObject({ name: 'Studio cover', nameSource: 'user', width: 1, height: 2 })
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

  it('leaves out assets that are not ready, filters by kind, and is the owner’s only', async () => {
    const kept = await upload('kept.png')
    const processing = await upload('processing.png')
    harness.current.sqlite.exec(`UPDATE brand_asset SET status = 'processing' WHERE id = '${processing.id}'`)
    harness.current.sqlite.exec(`UPDATE brand_asset_analysis SET status = 'ready', description = 'Fresh sourdough loaf', tags = '["bread","bakery"]' WHERE asset_id = '${kept.id}'`)
    const listed = await ids()
    expect(listed.assets.map((x) => x.id)).toEqual([kept.id])
    expect(listed.assets[0]).toMatchObject({ description: 'Fresh sourdough loaf', tags: ['bread', 'bakery'] })
    expect((await ids({ brandId: 'b1', kind: 'photo' })).assets).toHaveLength(1)
    expect(await listBrandAssets(eve, { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('getBrandAsset', () => {
  it('returns one ready asset with its analysis details, and refuses another user, another brand, or non-ready assets', async () => {
    const asset = await upload('latte.png')
    harness.current.sqlite.exec(`
      UPDATE brand_asset SET width = 1200, height = 1600 WHERE id = '${asset.id}';
      UPDATE brand_asset_analysis
        SET status = 'ready', description = 'Iced latte on oak desk', tags = '["coffee","desk"]', colors = '["brown","cream"]', visible_text = 'OPEN'
        WHERE asset_id = '${asset.id}';
    `)
    expect(await getBrandAsset(dana, { brandId: 'b1', assetId: asset.id })).toMatchObject({
      ok: true,
      asset: {
        id: asset.id,
        name: 'latte',
        kind: 'photo',
        width: 1200,
        height: 1600,
        description: 'Iced latte on oak desk',
        tags: ['coffee', 'desk'],
        colors: ['brown', 'cream'],
        visibleText: 'OPEN',
      },
    })
    expect(await getBrandAsset(eve, { brandId: 'b1', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
    expect(await getBrandAsset(dana, { brandId: 'b2', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
    expect(await getBrandAsset(dana, { brandId: 'b1', assetId: 'as_missing000' })).toEqual({ ok: false, error: 'not_found' })
    harness.current.sqlite.exec(`UPDATE brand_asset SET status = 'processing' WHERE id = '${asset.id}'`)
    expect(await getBrandAsset(dana, { brandId: 'b1', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('deleteBrandAsset', () => {
  it('deletes the vector, the picture and its small copy, and the row with its analysis', async () => {
    const [asset, kept] = [await upload('gone.png'), await upload('kept.png')]
    const key = `brands/b1/library/${asset.id}`
    bucket.set(`${key}.small.webp`, { bytes: new Uint8Array([1]) })
    expect(await deleteBrandAsset(dana, { brandId: 'b1', assetId: asset.id })).toEqual({ ok: true })
    expect(index.deleted).toEqual([asset.id])
    expect([...bucket.keys()]).toEqual([`brands/b1/library/${kept.id}`])
    expect(rows(`SELECT id FROM brand_asset`)).toEqual([{ id: kept.id }])
    expect(rows(`SELECT asset_id FROM brand_asset_analysis`)).toEqual([{ asset_id: kept.id }])
    expect(await deleteBrandAsset(dana, { brandId: 'b1', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
  })

  it('answers not_found for a missing asset, another brand’s asset and another actor, and deletes nothing', async () => {
    const asset = await upload()
    expect(await deleteBrandAsset(dana, { brandId: 'b1', assetId: 'as_missing000' })).toEqual({ ok: false, error: 'not_found' })
    expect(await deleteBrandAsset(dana, { brandId: 'b2', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
    expect(await deleteBrandAsset(eve, { brandId: 'b1', assetId: asset.id })).toEqual({ ok: false, error: 'not_found' })
    expect(index.deleted).toEqual([])
    expect(bucket.size).toBe(1)
    expect(rows(`SELECT id FROM brand_asset`)).toEqual([{ id: asset.id }])
  })
})

describe('brandAssetFile', () => {
  it('locates an asset until it is deleted', async () => {
    const asset = await upload()
    const target = { brandId: 'b1', assetId: asset.id }
    expect(await brandAssetFile(dana, target)).toEqual({ ok: true, key: `brands/b1/library/${asset.id}`, contentType: 'image/png' })
    await deleteBrandAsset(dana, target)
    expect(await brandAssetFile(dana, target)).toEqual({ ok: false, error: 'not_found' })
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
  it('finds in the brand’s namespace, best first, without weak matches, deleted assets or other brands’ assets', async () => {
    const [a, b, gone, weak] = [await upload('a.png'), await upload('b.png'), await upload('c.png'), await upload('d.png')]
    harness.current.sqlite.exec(`INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key)
      VALUES ('as_eve', 'b2', 'u2', 'photo', 'upload', 'ready', 'e.png', 'image/png', 1, 'brands/b2/library/as_eve')`)
    await deleteBrandAsset(dana, { brandId: 'b1', assetId: gone.id })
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
