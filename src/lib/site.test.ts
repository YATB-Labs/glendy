import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { CAROUSEL_ENGAGEMENT_CLAIM, siteConfig } from './site'

it('names the installed app the way the site names itself', () => {
  const manifest = JSON.parse(readFileSync('public/site.webmanifest', 'utf8'))
  expect([manifest.name, manifest.short_name]).toEqual([siteConfig.name, siteConfig.name])
})

it('keeps the hero headline aligned with the site tagline and avoids unsourced stats', () => {
  const heroHeadline = `${siteConfig.landing.hero.headlineLead} ${siteConfig.landing.hero.headlineHighlight}`
  expect(heroHeadline).toBe(siteConfig.tagline)
  expect(CAROUSEL_ENGAGEMENT_CLAIM).not.toMatch(/\d+%/)
  expect(JSON.stringify(siteConfig.landing.whyItWorks)).not.toMatch(/\d+%/)
})
