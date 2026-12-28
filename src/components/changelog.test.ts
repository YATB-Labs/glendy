import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { I18nContext } from '#/i18n/react'
import { loadI18n } from '#/i18n/translate'
import type { LocalizedRelease } from '#/lib/changelog'
import { siteConfig } from '#/lib/site'
import { ReleaseBody } from './changelog'

vi.mock('#/server/changelog-functions', () => ({ markWhatsNewRead: vi.fn() }))

const render = async (body: string) => {
  const release = { body, lang: 'es' } as LocalizedRelease
  return renderToString(createElement(I18nContext, { value: await loadI18n('es') }, createElement(ReleaseBody, { release, className: '' })))
}

describe('ReleaseBody links', () => {
  it.each([
    ['https://a.test', 'href="https://a.test" target="_blank" rel="noopener noreferrer"'],
    [`${siteConfig.url}/pricing`, `href="${siteConfig.url}/pricing" class=`],
    ['/pricing', 'href="/pricing" class='],
    ['/changelog', 'href="/es/changelog" class='],
  ])('renders %s', async (href, attributes) => expect(await render(`[x](${href})`)).toContain(`<a ${attributes}`))
})
