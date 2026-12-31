import { expect, it } from 'vitest'
import { sharedRequest, sharedResponse } from './shared-page'

const visit = (path: string, init?: RequestInit) => sharedRequest(new Request(`https://a.test${path}`, init))

it('drops everything about the visitor', () => {
  const shared = visit('/es/open?utm_source=x', { headers: { cookie: 'session=1', authorization: 'Bearer x', 'accept-language': 'fr' } })!
  expect(shared.url).toBe('https://a.test/es/open')
  expect([...shared.headers]).toEqual([])
})

it.each(['/', '/open/x', '/xx/open', '/opened', '/accounts', '/api/open/x', '/blog', '/es/api/open'])('leaves %s alone', (path) => expect(visit(path)).toBeNull())

it('shares reads only', () => {
  expect(visit('/open', { method: 'HEAD' })?.method).toBe('HEAD')
  expect(visit('/api/open')).not.toBeNull()
  expect(visit('/open', { method: 'POST' })).toBeNull()
})

it('lets only a good answer without a cookie be kept', () => {
  const headers = (response: Response) => ['cache-control', 'cloudflare-cdn-cache-control'].map((name) => sharedResponse(response).headers.get(name))
  expect(headers(new Response('ok'))).toEqual(['public, max-age=300', 'public, max-age=3600, stale-while-revalidate=3600, stale-if-error=86400'])
  for (const refused of [new Response('', { status: 404 }), new Response('', { status: 500 }), new Response('ok', { headers: { 'set-cookie': 'a=1' } })]) {
    expect(headers(refused)).toEqual(['no-store', null])
  }
})
