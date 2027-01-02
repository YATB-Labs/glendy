import { globSync, readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CATALOGS, type Message, type Messages, type Translation } from './catalogs'
import { LOCALE_CODES, type Locale } from './config'
import { formsOf, gapsIn } from './gaps'
import { createI18n, loadI18n, type I18n } from './translate'

const plain = { test: { text: 'Hi {name}, {name}', slides: { one: '{count} slide', other: '{count} slides' }, link: 'By {name}, see <a>the {name} terms</a>.' } }
// The keys are this test's own, so the typed keys are set aside.
const say = (locale: Locale, catalog: Messages, english?: Messages) =>
  createI18n(locale, catalog, english) as unknown as { partial: boolean; t: (key: string, params?: object) => string; rich: (key: string, params: object) => ReturnType<I18n['rich']> }
const i18n = say('en', plain)

it('fills every placeholder', () => expect(i18n.t('test.text', { name: '$& Ana' })).toBe('Hi $& Ana, $& Ana'))

it('picks the plural the language uses', () => {
  expect([0, 1, 2].map((count) => i18n.t('test.slides', { count }))).toEqual(['0 slides', '1 slide', '2 slides'])
})

it('joins names in the direction the language reads', () => {
  const names = ['Instagram', 'TikTok']
  expect([createI18n('en', {}).list(names), createI18n('en', {}).list(names, 'disjunction')]).toEqual(['Instagram and TikTok', 'Instagram or TikTok'])
  // `t` isolates a value, whose first strong character sets its direction: here the right-to-left mark, not the Latin name.
  expect(say('ar', { test: { text: '{names}.' } }).t('test.text', { names: createI18n('ar', {}).list(names) })).toBe('\u2068\u200f\u2068Instagram\u2069 و\u2068TikTok\u2069\u2069.')
})

it('puts elements where the tags and placeholders are', () => {
  const node = i18n.rich('test.link', { name: 'Glendy', a: (words: string) => createElement('a', { href: '/terms' }, words) })
  expect(renderToStaticMarkup(node)).toBe('By Glendy, see <a href="/terms">the Glendy terms</a>.')
})

describe('a message with no translation', () => {
  const a = (words: string) => createElement('a', { href: '/terms' }, words)
  const html = (from: typeof i18n) => renderToStaticMarkup(from.rich('test.link', { name: 'Glendy', a }))

  it.each<[string, Messages]>([
    ['its key is missing', { test: {} }],
    ['its whole file is missing', {}],
    ['it is empty', { test: { text: '', slides: { one: '', other: '' }, link: '' } }],
    ['it is only spaces', { test: { text: ' \n', slides: { other: ' ' }, link: '\t' } }],
  ])('shows in English, filled in, when %s', (_, catalog) => {
    const de = say('de', catalog, plain)
    expect(de.t('test.text', { name: 'Ana' })).toBe('Hi Ana, Ana')
    expect([1, 2].map((count) => de.t('test.slides', { count }))).toEqual(['1 slide', '2 slides'])
    expect(html(de)).toBe('By Glendy, see <a href="/terms">the Glendy terms</a>.')
    expect(de.partial).toBe(true)
  })

  it('takes a plural form from the language’s “other” first, then from English by English’s rules', () => {
    const pl = (slides: Message) => [1, 2, 5].map((count) => say('pl', { test: { slides } }, plain).t('test.slides', { count }))
    expect(pl({ one: '{count} slajd', few: ' ', other: '{count} slajdu' })).toEqual(['1 slajd', '2 slajdu', '5 slajdu'])
    expect(pl({ few: '{count} slajdy' })).toEqual(['1 slide', '2 slajdy', '5 slides'])
    // English has no form for its own “one”.
    expect(say('pl', {}, { test: { slides: { other: '{count} slides' } } }).t('test.slides', { count: 1 })).toBe('1 slides')
  })

  it('leaves the translated ones alone', () => {
    const catalog = { test: { text: 'Hallo {name}', slides: { one: '{count} Folie', other: '{count} Folien' }, link: 'Von {name}, siehe <a>Bedingungen</a>.' } }
    const de = say('de', catalog, plain)
    expect([de.t('test.text', { name: 'Ana' }), de.t('test.slides', { count: 1 }), de.t('test.slides', { count: 2 })]).toEqual(['Hallo Ana', '1 Folie', '2 Folien'])
    expect(html(de)).toBe('Von Glendy, siehe <a href="/terms">Bedingungen</a>.')
    expect(de.partial).toBe(false)
  })

  it('reads left to right on a right-to-left page', () => {
    const ar = say('ar', {}, plain)
    expect(ar.t('test.text', { name: 'Ana' })).toBe('\u2066Hi \u2068Ana\u2069, \u2068Ana\u2069\u2069')
    expect(html(ar)).toBe('<span lang="en" dir="ltr">By <bdi>Glendy</bdi>, see <a href="/terms">the \u2068Glendy\u2069 terms</a>.</span>')
  })
})

describe('loadI18n', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  const inBrowser = (dataset: object) => vi.stubGlobal('document', { documentElement: { dataset } })

  it('fills a language’s gaps on the server, and marks it partial', async () => {
    vi.spyOn(CATALOGS, 'de').mockResolvedValue({ default: { common: { saving: 'Wird gespeichert …' } } })
    const { t, partial } = await loadI18n('de')
    expect([t('common.saving'), t('common.previewOption', { option: 'Post' }), partial]).toEqual(['Wird gespeichert …', 'Preview Post', true])
  })

  it('downloads English in a browser only for a page marked partial', async () => {
    const english = vi.spyOn(CATALOGS, 'en')
    inBrowser({})
    expect((await loadI18n('de')).partial).toBe(false)
    expect(english).not.toHaveBeenCalled()
    inBrowser({ partial: 'true' })
    vi.spyOn(CATALOGS, 'de').mockResolvedValue({ default: {} })
    const { t, partial } = await loadI18n('de')
    expect([t('common.saving'), partial]).toEqual(['Saving…', true])
  })
})

describe('gapsIn', () => {
  it('lists what a language has to translate, down to the plural form', () => {
    expect(gapsIn('pl', { test: { text: ' ', slides: { one: 'x', few: '', other: 'x' } } }, plain)).toEqual(['test.text', 'test.slides.many', 'test.slides.few', 'test.link'])
    expect(gapsIn('en', plain, plain)).toEqual([])
  })
  // Every other language falls back to it.
  it('finds none in English', async () => expect(gapsIn('en', await load('en'), await load('en'))).toEqual([]))
})

// tsc checks these: an expected error that isn't one fails `npm run typecheck`.
export function typeErrors({ t }: I18n, key: 'common.saving' | 'common.previewOption') {
  // @ts-expect-error an unknown key
  t('common.nope')
  // @ts-expect-error a missing param
  t('common.previewOption')
  // @ts-expect-error a param with another name
  t('common.previewOption', { name: 'x' })
  // @ts-expect-error a param the message doesn't take
  t('common.saving', { name: 'x' })
  // @ts-expect-error one of two messages, where one needs a param
  t(key)
  type File = { a: 'A'; b: 'B' }
  // A translation may lag behind English: a key missing, or one English no longer has.
  void ({ a: 'x', c: 'x' } satisfies Translation<File>)
  // @ts-expect-error a count where English has a text
  void ({ a: { other: 'x' } } satisfies Translation<File>)
}

it('has no English message that nothing shows', async () => {
  const code = globSync('src/**/*.{ts,tsx}', { exclude: ['src/i18n/**'] }).map((file) => readFileSync(file, 'utf8')).join('\n')
  const shown = new Set(code.match(/\b[a-zA-Z]+\.\w+\b/g))
  const keys = Object.entries(await load('en')).flatMap(([file, messages]) => Object.keys(messages).map((key) => `${file}.${key}`))
  expect(keys.filter((key) => !shown.has(key))).toEqual([])
})

type Loaded = Record<string, Record<string, Message>>
const load = async (locale: Locale) => (await CATALOGS[locale]()).default as Loaded
/** A message's texts. A blank one is a gap, which `npm run i18n:gaps` reports. */
const textsOf = (message: Message) => (typeof message === 'string' ? [message] : Object.values(message)).filter((text) => text.trim())
/** The `{name}`s, `<tag>`s and `</tag>`s of a text, sorted. */
const slots = (text: string) => (text.match(/\{\w+\}|<\/?\w+>/g) ?? []).sort()

describe.each(LOCALE_CODES)('the %s catalog', (locale) => {
  // Only the localization workflow needs this: `npm run check:translations`.
  it.runIf(process.env.CHECK_TRANSLATIONS)('says everything English does, and nothing more', async () => {
    const [english, translated] = await Promise.all([load('en'), load(locale)])
    const extra = Object.entries(translated).flatMap(([file, messages]) => Object.keys(messages).filter((key) => !english[file]?.[key]).map((key) => `${file}.${key}`))
    expect({ missing: gapsIn(locale, translated, english), extra }).toEqual({ missing: [], extra: [] })
  })

  it('has English’s placeholders and tags in every text it translates', async () => {
    const [english, translated] = await Promise.all([load('en'), load(locale)])
    const problems: string[] = []
    for (const [file, messages] of Object.entries(translated)) {
      for (const [key, to] of Object.entries(messages)) {
        const from = english[file]?.[key]
        if (from) {
          const wanted = slots(textsOf(from).at(-1)!).join(' ')
          // A plural's own number may go unsaid ("one slide"), and in English too.
          const same = (text: string) => typeof from !== 'string' || slots(text).join(' ') === wanted
          for (const text of textsOf(to)) {
            if (!same(text)) problems.push(`${file}.${key} has ${slots(text).join(' ') || 'no placeholders'}, English has ${wanted || 'none'}`)
          }
        }
      }
    }
    expect(problems).toEqual([])
  })

  it('says the count in a plural form that covers several', async () => {
    const english = await load('en')
    const problems = Object.entries(await load(locale)).flatMap(([file, messages]) =>
      Object.entries(messages).flatMap(([key, message]) => {
        if (typeof message === 'string' || !english[file]?.[key]) return []
        const says = textsOf(english[file][key]).at(-1)!.includes('{count}')
        return [...formsOf(locale)].filter(([form, numbers]) => says && numbers > 1 && message[form]?.trim() && !message[form].includes('{count}')).map(([form]) => `${file}.${key}.${form}`)
      }),
    )
    expect(problems).toEqual([])
  })

  it('has no period after a date that already ends in one', async () => {
    const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' })
    if (!Array.from({ length: 12 }, (_, month) => date.format(new Date(2027, month, 15))).some((text) => text.endsWith('.'))) return
    // "until 15 janv.. Then": end the sentence with other words.
    expect(Object.values(await load(locale)).flatMap((file) => Object.values(file).flatMap(textsOf)).filter((text) => text.includes('{date}.'))).toEqual([])
  })

  it('has no brace or angle bracket that isn’t a placeholder or a tag', async () => {
    const stray = Object.values(await load(locale)).flatMap((file) => Object.values(file).flatMap(textsOf)).filter((text) => /[{}<>]/.test(text.replace(/<(\w+)>[^<>]*<\/\1>/g, (whole) => whole.replace(/<\/?\w+>/g, '')).replace(/\{\w+\}/g, '')))
    expect(stray).toEqual([])
  })
})
