import { env } from 'cloudflare:workers'
import { expect, it, vi } from 'vitest'
import { fetchRemote } from './remote-file'

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
Object.assign(env, {
  BETTER_AUTH_URL: 'https://glendy.example.com',
  TIKTOK_API_ORIGIN: 'http://localhost:3101',
  MEDIA: {
    get: async (key: string) =>
      key === 'starter-styles/editorial-guide/v2/slide-03.jpg'
        ? { body: new Response(JPEG).body, httpMetadata: { contentType: 'image/jpeg' } }
        : null,
  },
})
const options = { accept: '*/*', timeoutMs: 1000 }

it('downloads platform media from a public host or the platform API itself, and never from an internal address', async () => {
  const fetchImpl = vi.fn(async (url: RequestInfo | URL) =>
    String(url).endsWith('/moved') ? new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } }) : new Response('ok'),
  )
  const get = (url: string, platform = true) => fetchRemote(url, { ...options, fetchImpl, platform })

  expect(await get('https://p16.tiktokcdn.com/cover.jpg')).toMatchObject({ ok: true })
  expect(await get('http://localhost:3101/__fake/cover/1.png')).toMatchObject({ ok: true })
  expect(await get('https://p16.tiktokcdn.com/moved')).toEqual({ ok: false, error: 'blocked_url' })

  fetchImpl.mockClear()
  for (const url of ['http://localhost:9999/x', 'http://10.0.0.1/x', 'https://glendy.example.com/api/me', 'file:///etc/passwd']) {
    expect(await get(url), url).toEqual({ ok: false, error: 'blocked_url' })
  }
  // A URL an agent gives gets no exception for the platform's origin.
  expect(await get('http://localhost:3101/__fake/cover/1.png', false)).toEqual({ ok: false, error: 'blocked_url' })
  expect(fetchImpl).not.toHaveBeenCalled()
})

it('reads this deployment\'s public starter-style slide from R2 and still refuses its API', async () => {
  const fetchImpl = vi.fn(async () => new Response('fetched'))
  const slide = await fetchRemote('https://glendy.example.com/starter-styles/editorial-guide/v2/slide-03.jpg', { ...options, fetchImpl })
  expect(slide.ok).toBe(true)
  if (!slide.ok) throw new Error(slide.error)
  expect(new Uint8Array(await slide.response.arrayBuffer())).toEqual(JPEG)
  expect(fetchImpl).not.toHaveBeenCalled()
  expect(await fetchRemote('https://glendy.example.com/api/me', { ...options, fetchImpl })).toEqual({ ok: false, error: 'blocked_url' })
  expect(fetchImpl).not.toHaveBeenCalled()
})
