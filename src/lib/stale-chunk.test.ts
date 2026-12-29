import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const memory = () => {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }
}

const reloads = { n: 0 }
const listeners = new Map<string, Set<(event: Event) => void>>()

beforeEach(() => {
  reloads.n = 0
  listeners.clear()
  vi.resetModules()
  vi.stubGlobal('window', {
    sessionStorage: memory(),
    location: { reload: () => void reloads.n++ },
    addEventListener: (type: string, listener: (event: Event) => void) => {
      const set = listeners.get(type) ?? new Set()
      set.add(listener)
      listeners.set(type, set)
    },
  })
})
afterEach(() => vi.unstubAllGlobals())

const load = () => import('./stale-chunk')

it('reloads once when a hashed chunk from the previous build is gone', async () => {
  const { reloadForStaleChunk } = await load()
  expect(reloadForStaleChunk()).toBe(true)
  expect(reloads.n).toBe(1)
  expect(reloadForStaleChunk()).toBe(false)
  expect(reloads.n).toBe(1)
})

it('can recover again after the new build has loaded', async () => {
  const { clearStaleChunkReload, reloadForStaleChunk } = await load()
  expect(reloadForStaleChunk()).toBe(true)
  clearStaleChunkReload()
  expect(reloadForStaleChunk()).toBe(true)
  expect(reloads.n).toBe(2)
})

it('reloads from vite:preloadError and keeps the failure from going unhandled', async () => {
  const { staleChunkReloadPending } = await load()
  const event = new Event('vite:preloadError', { cancelable: true })
  for (const listener of listeners.get('vite:preloadError') ?? []) listener(event)
  expect(event.defaultPrevented).toBe(true)
  expect(reloads.n).toBe(1)
  expect(staleChunkReloadPending()).toBe(true)
})

it('leaves a second preload failure unhandled so the tab does not loop', async () => {
  await load()
  const first = new Event('vite:preloadError', { cancelable: true })
  for (const listener of listeners.get('vite:preloadError') ?? []) listener(first)
  const second = new Event('vite:preloadError', { cancelable: true })
  for (const listener of listeners.get('vite:preloadError') ?? []) listener(second)
  expect(second.defaultPrevented).toBe(false)
  expect(reloads.n).toBe(1)
})
