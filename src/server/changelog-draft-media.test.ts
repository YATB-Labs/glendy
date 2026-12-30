import { beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({
  INTERNAL_ADMIN_EMAILS: 'staff@glendy.test',
  MEDIA: {
    get: vi.fn(),
    head: vi.fn(),
  },
}))
const user = vi.hoisted(() => ({ current: null as { email: string } | null }))

vi.mock('cloudflare:workers', () => ({ env }))
vi.mock('#/server/session', () => ({
  verifiedUserFromHeaders: async () => user.current,
}))

const { Route } = await import('#/routes/changelog-draft-media.$')
const GET = (Route.options.server!.handlers as { GET: (opts: { params: { _splat?: string }; request: Request }) => Promise<Response> }).GET

const request = (path = '/changelog-draft-media/v1-6/a.webp') => new Request(`https://glendy.ai${path}`)

describe('changelog draft media', () => {
  beforeEach(() => {
    user.current = null
    env.INTERNAL_ADMIN_EMAILS = 'staff@glendy.test'
    env.MEDIA.get.mockReset()
    env.MEDIA.head.mockReset()
  })

  it('returns 404 with private no-store for anonymous, a customer, and a missing key', async () => {
    env.MEDIA.get.mockResolvedValue({ body: new Uint8Array([1]), size: 1, httpMetadata: { contentType: 'image/webp' } })
    const anon = await GET({ params: { _splat: 'v1-6/a.webp' }, request: request() })
    expect(anon.status).toBe(404)
    expect(anon.headers.get('cache-control')).toBe('private, no-store')

    user.current = { email: 'owner@brand.test' }
    const customer = await GET({ params: { _splat: 'v1-6/a.webp' }, request: request() })
    expect(customer.status).toBe(404)

    user.current = { email: 'staff@glendy.test' }
    env.MEDIA.get.mockResolvedValue(null)
    const missing = await GET({ params: { _splat: 'v1-6/a.webp' }, request: request() })
    expect(missing.status).toBe(404)
  })

  it('serves the R2 object to an internal admin with private no-store, and rejects path escape', async () => {
    user.current = { email: 'staff@glendy.test' }
    env.MEDIA.get.mockResolvedValue({ body: new Uint8Array([9, 8]), size: 2, httpMetadata: { contentType: 'image/webp' } })
    const ok = await GET({ params: { _splat: 'v1-6/a.webp' }, request: request() })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('private, no-store')
    expect(env.MEDIA.get).toHaveBeenCalledWith('changelog-drafts/v1-6/a.webp')

    expect((await GET({ params: { _splat: '../site/secret.webp' }, request: request('/changelog-draft-media/../site/secret.webp') })).status).toBe(404)
    expect(env.MEDIA.get).toHaveBeenCalledTimes(1)
  })
})
