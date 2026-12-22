import { expect, it, vi } from 'vitest'

vi.mock('./auth', () => ({ auth: {} }))
const { isSameOrigin } = await import('./session')

it('accepts a write only from our own pages', () => {
  const from = (headers: Record<string, string>) => isSameOrigin(new Request('https://glendy.example.com/api/media/m1/poster', { method: 'PUT', headers }))
  expect(from({ 'sec-fetch-site': 'same-origin' })).toBe(true)
  expect(from({ 'sec-fetch-site': 'cross-site', origin: 'https://glendy.example.com' })).toBe(false)
  expect(from({ 'sec-fetch-site': 'same-site' })).toBe(false)
  expect(from({ origin: 'https://glendy.example.com' })).toBe(true)
  expect(from({ origin: 'https://evil.example' })).toBe(false)
  expect(from({})).toBe(false)
})
