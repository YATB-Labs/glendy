import { env } from 'cloudflare:workers'
import { expect, it, vi } from 'vitest'
import { fetchRemote } from './remote-file'

Object.assign(env, { BETTER_AUTH_URL: 'https://glendy.example.com', TIKTOK_API_ORIGIN: 'http://localhost:3101' })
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
