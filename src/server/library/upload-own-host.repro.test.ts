// upload_media refused Glendy's own public starter-style JPEGs on 2026-12-24: validateRemoteUrl blocks this deployment's host.
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))
vi.mock('#/server/carousel/browser', () => ({ screenshotPages: () => Promise.reject(new Error('Browser Run is not used here')) }))

const { executeMcpTool } = await import('#/server/mcp/tools')

const dana = { userId: 'u1', via: 'mcp' } as unknown as Parameters<typeof executeMcpTool>[0]
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64')
const SLIDES: Record<string, Uint8Array> = {
  'starter-styles/editorial-guide/v2/slide-03.jpg': JPEG,
  'starter-styles/editorial-spotlight/v2/slide-03.jpg': JPEG,
  'starter-styles/scrapbook-editorial/slide-09.jpg': JPEG,
}
const SOURCE_URLS = [
  'https://glendy.ai/starter-styles/editorial-guide/v2/slide-03.jpg',
  'https://glendy.ai/starter-styles/editorial-spotlight/v2/slide-03.jpg',
  'https://glendy.ai/starter-styles/scrapbook-editorial/slide-09.jpg',
] as const

const bucket = new Map<string, { bytes: Uint8Array; contentType?: string }>()

beforeEach(() => {
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
  `)
  Object.assign(env, {
    BETTER_AUTH_URL: 'https://glendy.ai',
    BILLING_ENABLED: 'false',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    ASSET_ANALYZE: { create: async () => undefined },
    MEDIA: {
      get: async (key: string) => {
        const bytes = SLIDES[key] ?? bucket.get(key)?.bytes
        if (!bytes) return null
        return {
          body: new Response(bytes.slice()).body,
          arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          httpMetadata: { contentType: 'image/jpeg' },
          size: bytes.byteLength,
        }
      },
      put: async (key: string, bytes: Uint8Array, options?: { httpMetadata?: { contentType?: string } }) =>
        void bucket.set(key, { bytes, contentType: options?.httpMetadata?.contentType }),
      delete: async (keys: string | string[]) => [keys].flat().forEach((key) => bucket.delete(key)),
    },
    CAROUSEL_LIVE: { getByName: () => ({ publish: async () => undefined, closeAll: async () => undefined }) },
  })
})

async function upload(sourceUrl: string) {
  const executed = await executeMcpTool(dana, 'upload_media', { brandId: 'b1', fileName: 'slide.jpg', name: 'Reference slide', sourceUrl })
  if (executed.kind !== 'result') throw new Error('unknown tool')
  return executed
}

describe('upload_media of this deployment\'s public starter-style URLs', () => {
  it('saves the three Dec 24 starter-style JPEGs instead of answering blocked_url', async () => {
    for (const sourceUrl of SOURCE_URLS) {
      const uploaded = await upload(sourceUrl)
      expect(uploaded.isError, JSON.stringify(uploaded.result)).toBe(false)
      expect(uploaded.result).toMatchObject({ ok: true, brandId: 'b1', contentType: 'image/jpeg' })
    }
  })

  it('still refuses this deployment\'s API URLs', async () => {
    const refused = await upload('https://glendy.ai/api/mcp')
    expect(refused.isError).toBe(true)
    expect(refused.result).toMatchObject({
      ok: false,
      error: 'blocked_url',
      message: 'That URL is on this Glendy site, and it is not a public file. Use a public image URL, a starter-style slide, or a file under /site/ or /blog-media/. Or download it yourself and send it with request_media_upload.',
    })
  })
})
