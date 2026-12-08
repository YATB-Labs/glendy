import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { brandAssetFile, listBrandAssets, removeBrandAsset, restoreBrandAsset, uploadBrandAsset } = await import('./assets')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const bucket = new Map<string, { bytes: Uint8Array; contentType?: string }>()
Object.assign(env, {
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
