import { describe, expect, it } from 'vitest'
import en from '#/i18n/locales/en'
import { createI18n } from '#/i18n/translate'
import { siteConfig } from '#/lib/site'
import { connectNotice, parseConnectReturn } from './connect-card'

const i18n = createI18n('en', en)
const notice = (search: Record<string, string>) => connectNotice(i18n, 'instagram', parseConnectReturn({ platform: 'instagram', ...search }))

describe('connectNotice after a reconnect', () => {
  it('says what it turned on instead of "already connected"', () => {
    expect(notice({ error: 'already_connected', handle: 'dana', on: 'publish' })).toEqual({ tone: 'good', text: 'Publish posts is on for @dana.' })
  })

  it('says what the platform left out, with what came on', () => {
    expect(notice({ error: 'already_connected', handle: 'dana', on: 'publish', missing: 'view' })).toEqual({
      tone: 'warn',
      text: `Publish posts is on for @dana. Instagram didn't give ${siteConfig.name} View posts, so it's off.`,
    })
    expect(notice({ error: 'already_connected', handle: 'dana', missing: 'view,publish' })?.text).toBe(
      `Instagram didn't give ${siteConfig.name} View posts and Publish posts, so they're off. Try again and keep everything it lists switched on.`,
    )
    expect(notice({ connected: 'dana', missing: 'publish' })?.text).toBe(`@dana is connected. Instagram didn't give ${siteConfig.name} Publish posts, so it's off.`)
  })

  it('reads as before without either (the picker off)', () => {
    expect(notice({ error: 'already_connected', handle: 'dana' })).toEqual({ tone: 'neutral', text: '@dana is already connected to this brand.' })
    expect(notice({ connected: 'dana' })).toEqual({ tone: 'good', text: '@dana is connected.' })
  })
})
