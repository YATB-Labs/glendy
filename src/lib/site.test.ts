import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { siteConfig } from './site'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

it('names the installed app the way the site names itself', () => {
  const manifest = JSON.parse(readFileSync('public/site.webmanifest', 'utf8'))
  expect([manifest.name, manifest.short_name]).toEqual([siteConfig.name, siteConfig.name])
})

it.each([
  ['open metrics: glendy.ai without the variable counts from its launch', 'https://glendy.ai', undefined, '2026-12-22'],
  ['open metrics: another deployment publishes nothing unasked', 'https://studio.example.com', undefined, null],
  ['open metrics: another deployment names its own day', 'https://studio.example.com', '2027-03-01', '2027-03-01'],
  ['open metrics: an empty variable turns it off, on glendy.ai too', 'https://glendy.ai', '', null],
])('%s', async (_, url, since, expected) => {
  vi.stubEnv('VITE_PUBLIC_SITE_URL', url)
  vi.stubEnv('VITE_PUBLIC_OPEN_METRICS_SINCE', since)
  vi.resetModules()
  expect((await import('./site')).siteConfig.openMetricsSince).toBe(expected)
})
