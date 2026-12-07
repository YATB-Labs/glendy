import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_IMAGE_BYTES } from '#/lib/styles'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { boardPhotoKey, uploadPhoto } = await import('./photos')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

const bucket = new Map<string, { bytes: number; contentType: string | undefined }>()
Object.assign(env, {
  MEDIA: {
    put: async (key: string, body: Uint8Array, options?: { httpMetadata?: { contentType?: string } }) =>
      void bucket.set(key, { bytes: body.byteLength, contentType: options?.httpMetadata?.contentType }),
    delete: async (keys: string | string[]) => [keys].flat().forEach((k) => bucket.delete(k)),
  },
})

// A PNG's signature and IHDR: 1080 by 1350.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 4, 0x38, 0, 0, 5, 0x46, 8, 6, 0, 0, 0])

const upload = (over: Partial<Parameters<typeof uploadPhoto>[1]> = {}, actor = dana) =>
  uploadPhoto(actor, { boardId: 'bd1', photoId: 'ph_upload0001', contentType: 'image/png', bytes: PNG, ...over })

beforeEach(() => {
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO board (id, brand_id, created_by_user_id) VALUES ('bd1', 'b1', 'u1'), ('bd2', 'b2', 'u2');
  `)
})

describe('uploadPhoto', () => {
  it('saves the file in R2 under the board and a photo row with origin upload, no source and no moment', async () => {
    expect(await upload()).toEqual({ ok: true, photo: { id: 'ph_upload0001', width: 1080, height: 1350 }, created: true })
    const key = 'brands/b1/boards/bd1/photos/ph_upload0001.png'
    expect(rows(`SELECT id, board_id, brand_id, origin, source_id, asset_id, time_ms, r2_key, width, height FROM photo`)).toEqual([
      { id: 'ph_upload0001', board_id: 'bd1', brand_id: 'b1', origin: 'upload', source_id: null, asset_id: null, time_ms: null, r2_key: key, width: 1080, height: 1350 },
    ])
    expect([...bucket]).toEqual([[key, { bytes: PNG.byteLength, contentType: 'image/png' }]])
    expect(await boardPhotoKey(dana, { boardId: 'bd1', photoId: 'ph_upload0001' })).toEqual({ ok: true, key, contentType: 'image/png' })
  })

  it('returns the same photo when retried with the same id', async () => {
    await upload()
    expect(await upload()).toEqual({ ok: true, photo: { id: 'ph_upload0001', width: 1080, height: 1350 }, created: false })
    expect(rows(`SELECT count(*) AS n FROM photo`)).toEqual([{ n: 1 }])
    expect(bucket.size).toBe(1)
  })

  it('refuses a type other than JPEG, PNG or WebP, bytes that are not the type they claim, and a file over 10 MB', async () => {
    expect(await upload({ contentType: 'image/gif' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(await upload({ contentType: 'image/jpeg' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(await upload({ bytes: new Uint8Array(MAX_IMAGE_BYTES + 1) })).toEqual({ ok: false, error: 'too_large' })
    expect(await upload({ bytes: new Uint8Array() })).toEqual({ ok: false, error: 'too_large' })
    expect(rows(`SELECT count(*) AS n FROM photo`)).toEqual([{ n: 0 }])
    expect(bucket.size).toBe(0)
  })

  it("refuses another user's board, and an id another board's photo has", async () => {
    expect(await upload({}, eve)).toEqual({ ok: false, error: 'not_found' })
    expect(await upload({ boardId: 'missing' })).toEqual({ ok: false, error: 'not_found' })
    await upload()
    expect(await upload({ boardId: 'bd2' }, eve)).toEqual({ ok: false, error: 'not_found' })
    expect(await boardPhotoKey(eve, { boardId: 'bd1', photoId: 'ph_upload0001' })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT board_id FROM photo`)).toEqual([{ board_id: 'bd1' }])
  })
})
