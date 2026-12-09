import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

// exports.ts reaches the ffmpeg container through carousels.ts; nothing here uses it.
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { mediaFromExport, mediaFromExportInput } = await import('./from-export')

const bucket = new Map<string, Uint8Array>()
const puts: string[] = []
Object.assign(env, {
  MEDIA: {
    get: async (key: string) => {
      const body = bucket.get(key)
      return body ? { arrayBuffer: async () => body.slice().buffer } : null
    },
    put: async (key: string, body: ArrayBuffer, options: { httpMetadata: { contentType: string } }) => {
      expect(options.httpMetadata.contentType).toBe('image/jpeg')
      puts.push(key)
      bucket.set(key, new Uint8Array(body))
    },
  },
})

const dana = { userId: 'u1' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const prefix = 'brands/b1/carousels/c1/exports/e1'
const slides = { exportId: 'e1', ordinals: [2, 0] }

beforeEach(() => {
  bucket.clear()
  puts.length = 0
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000),
      ('p2', 'tiktok', 'a1', 'v2', 'https://www.tiktok.com/@dana.cooks/video/v2', 'video', 2000);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES
      ('vc1', 'b1', 'p1', 'u1', 'ready'), ('vc2', 'b2', 'p2', 'u2', 'ready');
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title) VALUES
      ('c1', 'vc1', 'b1', 'u1', 'draft', 'Week in the Bay: São Paulo!'), ('c2', 'vc2', 'b2', 'u2', 'draft', 'Eve');
    INSERT INTO carousel_export (id, carousel_id, revision, aspect, status, finished_at) VALUES
      ('e1', 'c1', 1, '4:5', 'ready', 1), ('e2', 'c1', 2, '4:5', 'rendering', NULL), ('e3', 'c2', 1, '4:5', 'ready', 1);
    INSERT INTO carousel_export_image (export_id, ordinal, r2_key, width, height) VALUES
      ('e1', 0, '${prefix}/01.jpg', 1080, 1350), ('e1', 1, '${prefix}/02.jpg', 1080, 1350), ('e1', 2, '${prefix}/03.jpg', 1080, 1350),
      ('e3', 0, 'brands/b2/carousels/c2/exports/e3/01.jpg', 1080, 1350);
  `)
  for (const n of [1, 2, 3]) bucket.set(`${prefix}/0${n}.jpg`, new Uint8Array(n * 10).fill(n))
  bucket.set('brands/b2/carousels/c2/exports/e3/01.jpg', new Uint8Array(5))
})

describe('mediaFromExport', () => {
  it('copies the chosen slides into the brand as ready JPEG media, in the order asked for', async () => {
    const result = await mediaFromExport(dana, slides)
    expect(result).toEqual({
      ok: true,
      media: [
        { id: 'e1-2', kind: 'image', status: 'ready', fileName: 'Week in the Bay São Paulo-03.jpg', contentType: 'image/jpeg', sizeBytes: 30, durationMs: null, width: 1080, height: 1350 },
        { id: 'e1-0', kind: 'image', status: 'ready', fileName: 'Week in the Bay São Paulo-01.jpg', contentType: 'image/jpeg', sizeBytes: 10, durationMs: null, width: 1080, height: 1350 },
      ],
    })
    expect(rows(`SELECT id, brand_id, uploaded_by_user_id, upload_id FROM media ORDER BY id`)).toEqual([
      { id: 'e1-0', brand_id: 'b1', uploaded_by_user_id: 'u1', upload_id: null },
      { id: 'e1-2', brand_id: 'b1', uploaded_by_user_id: 'u1', upload_id: null },
    ])
    expect(bucket.get('brands/b1/media/e1-2')).toEqual(new Uint8Array(30).fill(3))
    expect(bucket.get('brands/b1/media/e1-0')).toEqual(new Uint8Array(10).fill(1))
  })

  it('returns the same media and copies nothing when asked again, or for more of the slides', async () => {
    const first = await mediaFromExport(dana, slides)
    expect(puts).toHaveLength(2)
    expect(await mediaFromExport(dana, slides)).toEqual(first)
    expect(await Promise.all([mediaFromExport(dana, slides), mediaFromExport(dana, slides)])).toEqual([first, first])
    expect(puts).toHaveLength(2)
    expect(await mediaFromExport(dana, { exportId: 'e1', ordinals: [0, 1, 2] })).toMatchObject({ ok: true, media: [{ id: 'e1-0' }, { id: 'e1-1' }, { id: 'e1-2' }] })
    expect(puts).toHaveLength(3)
    expect(rows(`SELECT count(*) AS n FROM media`)).toEqual([{ n: 3 }])
  })

  it.each([
    ['an export of another user', { userId: 'u2' }, slides],
    ['an export still rendering', dana, { exportId: 'e2', ordinals: [0] }],
    ['an export nobody made', dana, { exportId: 'nope', ordinals: [0] }],
    ['a slide the export does not have', dana, { exportId: 'e1', ordinals: [0, 3] }],
  ])('refuses %s, and copies nothing', async (_, actor, input) => {
    expect(await mediaFromExport(actor, input)).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT count(*) AS n FROM media`)).toEqual([{ n: 0 }])
    expect(puts).toEqual([])
  })

  it('takes 1 to 20 distinct slides', () => {
    const parse = (ordinals: number[]) => mediaFromExportInput.safeParse({ exportId: 'e1', ordinals }).success
    const many = (n: number) => Array.from({ length: n }, (_, i) => i)
    expect([parse([]), parse([0]), parse(many(20)), parse(many(21)), parse([1, 1]), parse([-1])]).toEqual([false, true, true, false, false, false])
  })
})
