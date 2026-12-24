import { describe, expect, it } from 'vitest'
import { languageHead, listLanguages, ogLocale } from './seo'

describe('languageHead', () => {
  it('links every language of a translated page, with English as the default', () => {
    const { url, meta, links } = languageHead('/blog/x', 'es', ['ar', 'en', 'es'])
    expect(url).toBe('https://glendy.ai/es/blog/x')
    expect(meta).toEqual([{ property: 'og:url', content: url }, { property: 'og:locale', content: 'es_ES' }])
    expect(links).toEqual([
      { rel: 'canonical', href: url },
      { rel: 'alternate', hrefLang: 'ar', href: 'https://glendy.ai/ar/blog/x' },
      { rel: 'alternate', hrefLang: 'en', href: 'https://glendy.ai/blog/x' },
      { rel: 'alternate', hrefLang: 'es', href: 'https://glendy.ai/es/blog/x' },
      { rel: 'alternate', hrefLang: 'x-default', href: 'https://glendy.ai/blog/x' },
    ])
  })

  it('keeps a page without a translation out of the index, and names the English one', () => {
    const { meta, links } = languageHead('/blog/x', 'ja', ['ar', 'en', 'es'])
    expect(meta).toContainEqual({ name: 'robots', content: 'noindex, follow' })
    expect(links).toEqual([{ rel: 'canonical', href: 'https://glendy.ai/blog/x' }])
  })
})

it('a list exists in English and in each language something on it has', () => {
  expect(listLanguages([])).toEqual(['en'])
  expect(listLanguages([{ langs: ['en', 'es'] }, { langs: ['en', 'ar'] }])).toEqual(['en', 'es', 'ar'])
})

it('names a language the way Open Graph does', () => expect((['en', 'ja', 'zh-Hant'] as const).map(ogLocale)).toEqual(['en_US', 'ja_JP', 'zh_TW']))
