import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { siteConfig } from './site'

it('names the installed app the way the site names itself', () => {
  const manifest = JSON.parse(readFileSync('public/site.webmanifest', 'utf8'))
  expect([manifest.name, manifest.short_name]).toEqual([siteConfig.name, siteConfig.name])
})
