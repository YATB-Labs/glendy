import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { env } from 'cloudflare:workers'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import type { SocialAccountId } from '#/server/social/types'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { accountAvatarUrl, avatarKey, storeAvatar } = await import('./avatars')

const AVATAR_V1 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
const AVATAR_V2 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 6])

const server = createServer((req, res) => {
  if (req.url === '/v1.png') {
    res.writeHead(200, { 'content-type': 'image/png' }).end(AVATAR_V1)
  } else if (req.url === '/v2.jpg') {
    res.writeHead(200, { 'content-type': 'image/jpeg' }).end(AVATAR_V2)
  } else if (req.url === '/not-an-image') {
    res.writeHead(200, { 'content-type': 'text/html' }).end('<html>nope</html>')
  } else if (req.url === '/expired') {
    res.writeHead(403, { 'content-type': 'text/plain' }).end('URL signature expired')
  } else {
    res.writeHead(404).end('Not found')
  }
})
await new Promise<void>((resolve) => server.listen(0, resolve))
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
    delete: async (key: string) => {
      bucket.delete(key)
    },
  },
})

const account = 'a1' as SocialAccountId
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

beforeEach(() => {
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a1', 'tiktok', 'union-dana')`)
})

describe('storeAvatar', () => {
  it('downloads the profile picture into R2 and overwrites it on re-sync with a fresh timestamp', async () => {
    const t1 = new Date('2026-12-19T00:00:00Z')
    const t2 = new Date('2026-12-19T08:00:00Z')

    expect(await storeAvatar(account, `${origin}/v1.png`, t1)).toBe(true)
    expect(rows(`SELECT avatar_key AS key, avatar_updated_at AS updatedAt FROM social_account WHERE id = 'a1'`)).toEqual([
      { key: avatarKey(account), updatedAt: t1.getTime() },
    ])
    expect(bucket.get(avatarKey(account))?.contentType).toBe('image/png')
    expect(Buffer.from(bucket.get(avatarKey(account))?.body ?? new ArrayBuffer(0))).toEqual(AVATAR_V1)

    // On re-sync, a changed profile picture replaces the stored copy and advances avatar_updated_at.
    expect(await storeAvatar(account, `${origin}/v2.jpg`, t2)).toBe(true)
    expect(rows(`SELECT avatar_key AS key, avatar_updated_at AS updatedAt FROM social_account WHERE id = 'a1'`)).toEqual([
      { key: avatarKey(account), updatedAt: t2.getTime() },
    ])
    expect(bucket.get(avatarKey(account))?.contentType).toBe('image/jpeg')
    expect(Buffer.from(bucket.get(avatarKey(account))?.body ?? new ArrayBuffer(0))).toEqual(AVATAR_V2)
    expect(bucket.size).toBe(1)
  })

  it('keeps an existing R2 copy intact when a later download fails, without throwing', async () => {
    const t1 = new Date('2026-12-19T00:00:00Z')
    const t2 = new Date('2026-12-19T08:00:00Z')
    await storeAvatar(account, `${origin}/v1.png`, t1)

    expect(await storeAvatar(account, `${origin}/expired`, t2)).toBe(false)
    expect(await storeAvatar(account, `${origin}/not-an-image`, t2)).toBe(false)
    expect(await storeAvatar(account, 'http://127.0.0.1:1/unreachable.png', t2)).toBe(false)

    expect(rows(`SELECT avatar_key AS key, avatar_updated_at AS updatedAt FROM social_account WHERE id = 'a1'`)).toEqual([
      { key: avatarKey(account), updatedAt: t1.getTime() },
    ])
    expect(Buffer.from(bucket.get(avatarKey(account))?.body ?? new ArrayBuffer(0))).toEqual(AVATAR_V1)
  })

  it('clears the stored key and deletes the R2 object when the platform returns no avatar', async () => {
    const t1 = new Date('2026-12-19T00:00:00Z')
    await storeAvatar(account, `${origin}/v1.png`, t1)
    expect(bucket.has(avatarKey(account))).toBe(true)

    expect(await storeAvatar(account, null)).toBe(false)
    expect(rows(`SELECT avatar_key AS key, avatar_updated_at AS updatedAt FROM social_account WHERE id = 'a1'`)).toEqual([
      { key: null, updatedAt: null },
    ])
    expect(bucket.has(avatarKey(account))).toBe(false)
  })
})

describe('accountAvatarUrl', () => {
  it('builds a cache-busted same-origin URL when stored and null otherwise', () => {
    expect(accountAvatarUrl('a1', null, null)).toBeNull()
    expect(accountAvatarUrl('a1', 'accounts/a1/avatar', null)).toBe('/api/accounts/a1/avatar')
    expect(accountAvatarUrl('a1', 'accounts/a1/avatar', new Date(12345))).toBe('/api/accounts/a1/avatar?v=12345')
  })
})
