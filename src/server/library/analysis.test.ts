import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import type { ImageDescription } from '#/server/carousel/ai'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
// The models are faked at the ai module's boundary.
const fake = vi.hoisted(() => ({ described: [] as { contentType: string; fileName: string }[], embedded: [] as string[] }))
vi.mock('#/server/carousel/ai', async (original) => ({
  ...(await original<object>()),
  describeImage: async (image: { contentType: string }, fileName: string) => (fake.described.push({ contentType: image.contentType, fileName }), description()),
  embedTexts: async (texts: string[]) => (fake.embedded.push(...texts), texts.map(() => [0.1, 0.2])),
}))

vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { analysisForRun, describeAsset, indexAsset, makeSmallCopy, saveDescription, searchText } = await import('./analysis')

const description = (patch: Partial<ImageDescription> = {}): ImageDescription => ({
  title: 'GitHub contributions 2024',
  nameIsDescriptive: false,
  description: 'A dark contribution graph with green squares.',
  tags: ['github', 'contributions'],
  colors: ['black', 'green'],
  visibleText: '3,171 contributions in 2024',
  ...patch,
})

const bucket = new Map<string, Uint8Array>()
const upserts: { id: string; namespace?: string; values: number[] }[] = []
Object.assign(env, {
  MEDIA: {
    get: async (key: string) => {
      const bytes = bucket.get(key)
      return bytes && { arrayBuffer: async () => bytes.buffer }
    },
    put: async (key: string, bytes: ArrayBuffer) => void bucket.set(key, new Uint8Array(bytes)),
  },
  // The small copy is the original's bytes reversed, so a test can tell them apart.
  IMAGES: {
    info: async () => ({ format: 'image/png', fileSize: 3, width: 4000, height: 3000 }),
    input: (stream: ReadableStream<Uint8Array>) => ({
      transform: () => ({
        output: async () => {
          const reversed = new Uint8Array(await new Response(stream).arrayBuffer()).reverse()
          return { response: () => new Response(reversed) }
        },
      }),
    }),
  },
  ASSET_INDEX: { upsert: async (vectors: typeof upserts) => void upserts.push(...vectors) },
})

const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const key = 'brands/b1/library/as_1'

beforeEach(() => {
  bucket.clear()
  upserts.length = 0
  fake.described.length = 0
  fake.embedded.length = 0
  bucket.set(key, new Uint8Array([1, 2, 3]))
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
    INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key)
      VALUES ('as_1', 'b1', 'u1', 'photo', 'upload', 'ready', 'Screenshot 2026-12-07 at 9.30.41 PM.png', 'image/png', 3, '${key}');
    INSERT INTO brand_asset_analysis (asset_id, status) VALUES ('as_1', 'queued');
  `)
})

const run = async () => {
  const r = await analysisForRun({ assetId: 'as_1', attempt: 1 })
  if (!r) throw new Error('no run')
  return r
}

describe('the analysis steps', () => {
  it('make a small copy, describe it, rename the asset and index it in the brand’s namespace', async () => {
    const r = await run()
    expect(rows(`SELECT status FROM brand_asset_analysis`)).toEqual([{ status: 'working' }])
    const small = await makeSmallCopy('as_1', r)
    expect(small).toBe(`${key}.small.webp`)
    expect(bucket.get(small)).toEqual(new Uint8Array([3, 2, 1]))
    expect(rows(`SELECT thumbnail_r2_key, width, height FROM brand_asset`)).toEqual([{ thumbnail_r2_key: small, width: 4000, height: 3000 }])
    // A retried step reuses the copy.
    expect(await makeSmallCopy('as_1', { ...r, thumbnailR2Key: small })).toBe(small)

    await saveDescription('as_1', await describeAsset(r, small))
    expect(fake.described).toEqual([{ contentType: 'image/webp', fileName: 'Screenshot 2026-12-07 at 9.30.41 PM.png' }])
    expect(rows(`SELECT name, name_source FROM brand_asset`)).toEqual([{ name: 'GitHub contributions 2024', name_source: 'generated' }])

    await indexAsset('as_1')
    expect(upserts).toEqual([{ id: 'as_1', namespace: 'b1', values: [0.1, 0.2] }])
    expect(fake.embedded).toEqual([
      'GitHub contributions 2024\nA dark contribution graph with green squares.\nTags: github, contributions\nColors: black, green\nText in the picture: 3,171 contributions in 2024',
    ])
    expect(rows(`SELECT status, model, embedding_model, indexed_at IS NOT NULL AS indexed FROM brand_asset_analysis`)).toEqual([
      { status: 'ready', model: 'claude-haiku-5-5', embedding_model: '@cf/baai/bge-m3', indexed: 1 },
    ])
  })

  it('keep a descriptive file name, and never rename an asset the creator named', async () => {
    await saveDescription('as_1', description({ nameIsDescriptive: true }))
    expect(rows(`SELECT name, name_source FROM brand_asset`)).toEqual([{ name: null, name_source: null }])
    harness.current.sqlite.exec(`UPDATE brand_asset SET name = 'Milo', name_source = 'user'`)
    await saveDescription('as_1', description())
    expect(rows(`SELECT name, name_source FROM brand_asset`)).toEqual([{ name: 'Milo', name_source: 'user' }])
  })

  it('skip a stale attempt and an analysis that already ended', async () => {
    expect(await analysisForRun({ assetId: 'as_1', attempt: 2 })).toBeNull()
    harness.current.sqlite.exec(`UPDATE brand_asset_analysis SET status = 'ready'`)
    expect(await analysisForRun({ assetId: 'as_1', attempt: 1 })).toBeNull()
  })

  it('index nothing before there is a description', async () => {
    await indexAsset('as_1')
    expect(upserts).toEqual([])
    expect(rows(`SELECT status FROM brand_asset_analysis`)).toEqual([{ status: 'queued' }])
  })
})

describe('searchText', () => {
  it('leaves out what the model did not find', () => {
    expect(searchText({ name: 'Latte', description: 'A latte.', tags: [], colors: null, visibleText: '' })).toBe('Latte\nA latte.')
  })
})
