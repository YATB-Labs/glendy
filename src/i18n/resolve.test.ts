import { expect, it, vi } from 'vitest'
import type { Locale } from './config'
import { htmlAttributes, resolveLocale } from './resolve'
import { createI18n } from './translate'

// A made-up right-to-left language (qaa is a private-use code), added to the config alone: that is all its direction needs.
vi.mock(import('./config'), async (original) => {
  const config = await original()
  return { ...config, LOCALES: { ...config.LOCALES, qaa: { label: 'Made up', dir: 'rtl' } } }
})

it('takes the visitor’s choice over their browser’s language', () => {
  expect(resolveLocale({ cookie: 'es', acceptLanguage: 'en-US,en;q=0.9' })).toBe('es')
  expect(resolveLocale({ cookie: 'en', acceptLanguage: 'es' })).toBe('en')
})

it.each(['', 'cy', 'ES', '../es', 'toString', '__proto__'])('ignores the cookie %j and reads the browser’s language', (cookie) => {
  expect(resolveLocale({ cookie, acceptLanguage: 'es' })).toBe('es')
})

it.each([
  ['es', 'es'],
  ['es-MX,es;q=0.9,en;q=0.8', 'es'],
  ['en;q=0.5, ES-ar;q=0.9', 'es'],
  ['cy-GB,cy;q=0.9,es;q=0.4', 'es'],
  ['es;q=0,cy', 'en'],
  ['cy,*;q=0.5', 'en'],
  ['zh-CN', 'zh-Hans'],
  ['zh', 'zh-Hans'],
  ['zh-TW', 'zh-Hant'],
  ['zh-HK', 'zh-Hant'],
  ['no', 'nb'],
  ['nn-NO', 'nb'],
  ['iw', 'he'],
  ['tl', 'fil'],
  [';;q=,', 'en'],
  [null, 'en'],
])('reads Accept-Language %j as %s', (acceptLanguage, locale) => {
  expect(resolveLocale({ acceptLanguage })).toBe(locale)
})

it('gives <html> the language and its direction', () => {
  expect(htmlAttributes('en')).toEqual({ lang: 'en', dir: 'ltr' })
  expect(htmlAttributes('es')).toEqual({ lang: 'es', dir: 'ltr' })
  expect(htmlAttributes(resolveLocale({ acceptLanguage: 'qaa-EG' }))).toEqual({ lang: 'qaa', dir: 'rtl' })
})

it('keeps a value’s own direction in a right-to-left sentence', () => {
  const say = (locale: string) => (createI18n(locale as Locale, { test: { by: 'By {name}' } }).t as unknown as (key: string, params: object) => string)('test.by', { name: '@ana' })
  expect(say('qaa')).toBe('By \u2068@ana\u2069')
  expect(say('en')).toBe('By @ana')
})
