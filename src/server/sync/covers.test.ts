import type { AddressInfo } from 'node:net'
import { env } from 'cloudflare:workers'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import type { SocialAccountId } from '#/server/social/types'
import { FAKE_COVER, startFakeTiktok } from '../../../scripts/fake-tiktok'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { coverKey, isPhotoType, storeCovers } = await import('./covers')

const server = await startFakeTiktok(0)
const origin = `http://localhost:${(server.address() as AddressInfo).port}`
afterAll(() => {
  server.close()
})

const bucket = new Map<string, { body: ArrayBuffer; contentType?: string }>()
Object.assign(env, {
  // The test server stands in for the platform, as the fake ones do in local development.
  TIKTOK_API_ORIGIN: origin,
  MEDIA: {
    put: async (key: string, body: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }) => {
      bucket.set(key, { body, contentType: options?.httpMetadata?.contentType })
    },
  },
})

const account = 'a1' as SocialAccountId
const now = new Date('2026-11-14T00:00:00Z')
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

function addPost(id: string, coverUrl: string | null, expiresAt = now.getTime() + 60_000) {
  harness.current.sqlite
    .prepare(`INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at, cover_url, cover_url_expires_at)
              VALUES (?, 'tiktok', 'a1', ?, 'https://t.co/x', 'video', 1, ?, ?)`)
    .run(id, `tt-${id}`, coverUrl, coverUrl ? expiresAt : null)
}

beforeEach(() => {
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a1', 'tiktok', 'union-dana')`)
})

describe('isPhotoType', () => {
  it('takes photos and refuses what could run script from our origin', () => {
    expect(['image/jpeg', 'image/webp; charset=binary', 'IMAGE/PNG', 'image/heic'].filter(isPhotoType)).toHaveLength(4)
    expect(['image/svg+xml', 'text/html', 'image/svg', 'image/pngx', ''].filter(isPhotoType)).toEqual([])
  })
})

describe('storeCovers', () => {
  it('copies each cover into the bucket and records its key on the post', async () => {
    addPost('p1', `${origin}/__fake/cover/1.png`)
    addPost('p2', `${origin}/__fake/cover/2.png`)
    expect(await storeCovers(account, ['tt-p1', 'tt-p2'], now)).toBe(2)
    expect(rows(`SELECT id, cover_key AS key FROM post ORDER BY id`)).toEqual([
      { id: 'p1', key: coverKey(account, 'p1') },
      { id: 'p2', key: coverKey(account, 'p2') },
    ])
    const object = bucket.get(coverKey(account, 'p1'))
    expect(object?.contentType).toBe('image/png')
    expect(Buffer.from(object?.body ?? new ArrayBuffer(0))).toEqual(FAKE_COVER)
  })

  it('downloads a cover only once', async () => {
    addPost('p1', `${origin}/__fake/cover/1.png`)
    await storeCovers(account, ['tt-p1'], now)
    bucket.clear()
    expect(await storeCovers(account, ['tt-p1'], now)).toBe(0)
    expect(bucket.size).toBe(0)
  })

  it('leaves the key null when the URL is not an image, has expired, or is missing, without throwing', async () => {
    addPost('p1', `${origin}/not-an-image`)
    addPost('p2', `${origin}/__fake/cover/2.png`, now.getTime() - 1)
    addPost('p3', null)
    addPost('p4', 'http://127.0.0.1:1/unreachable.png')
    expect(await storeCovers(account, ['tt-p1', 'tt-p2', 'tt-p3', 'tt-p4'], now)).toBe(0)
    expect(rows(`SELECT count(*) AS n FROM post WHERE cover_key IS NOT NULL`)).toEqual([{ n: 0 }])
    expect(bucket.size).toBe(0)
  })
})
