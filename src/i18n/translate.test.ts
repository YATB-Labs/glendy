import { globSync, readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGS, type Message, type Translation } from './catalogs'
import { LOCALE_CODES } from './config'
import { createI18n, withEnglish, type I18n } from './translate'

const plain = { test: { text: 'Hi {name}, {name}', slides: { one: '{count} slide', other: '{count} slides' }, link: 'By {name}, see <a>the {name} terms</a>.' } }
// The keys are this test's own, so the typed keys are set aside.
const i18n = createI18n('en', plain) as unknown as { t: (key: string, params?: object) => string; rich: (key: string, params: object) => ReturnType<I18n['rich']> }

it('fills every placeholder', () => expect(i18n.t('test.text', { name: '$& Ana' })).toBe('Hi $& Ana, $& Ana'))

it('picks the plural the language uses', () => {
  expect([0, 1, 2].map((count) => i18n.t('test.slides', { count }))).toEqual(['0 slides', '1 slide', '2 slides'])
})

it('puts elements where the tags and placeholders are', () => {
  const node = i18n.rich('test.link', { name: 'Glendy', a: (words: string) => createElement('a', { href: '/terms' }, words) })
  expect(renderToStaticMarkup(node)).toBe('By Glendy, see <a href="/terms">the Glendy terms</a>.')
})

it('says a message in English until it is translated', () => {
  const english = { test: { a: 'A', slides: { one: '{count} slide', other: '{count} slides' } }, added: { b: 'B' } }
  const catalog = withEnglish(english, { test: { a: 'Ä' } })
  expect(catalog).toEqual({ test: { ...english.test, a: 'Ä' }, added: { b: 'B' } })
  const { t } = createI18n('ar', catalog) as unknown as { t: (key: string, params?: object) => string }
  expect(t('test.slides', { count: 3 })).toContain('slides')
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
const load = async (locale: (typeof LOCALE_CODES)[number]): Promise<Loaded> => (await CATALOGS[locale]()).default as Loaded
const textsOf = (message: Message) => (typeof message === 'string' ? [message] : Object.values(message))
/** The `{name}`s, `<tag>`s and `</tag>`s of a text, sorted. */
const slots = (text: string) => (text.match(/\{\w+\}|<\/?\w+>/g) ?? []).sort()

describe.each(LOCALE_CODES)('the %s catalog', (locale) => {
  // Only the localization workflow needs this: `npm run check:translations`.
  it.runIf(process.env.CHECK_TRANSLATIONS)('has English’s keys, no more and no fewer', async () => {
    const keysOf = (catalog: Loaded) => Object.entries(catalog).flatMap(([file, messages]) => Object.keys(messages).map((key) => `${file}.${key}`))
    const [english, translated] = (await Promise.all([load('en'), load(locale)])).map(keysOf)
    expect({ missing: english.filter((key) => !translated.includes(key)), extra: translated.filter((key) => !english.includes(key)) }).toEqual({ missing: [], extra: [] })
  })

  it('has English’s placeholders and tags in every text it translates', async () => {
    const [english, translated] = await Promise.all([load('en'), load(locale)])
    const problems: string[] = []
    for (const [file, messages] of Object.entries(english)) {
      for (const [key, from] of Object.entries(messages)) {
        const to = translated[file]?.[key]
        if (to !== undefined) {
          const wanted = slots(textsOf(from).at(-1)!).join(' ')
          // A plural's own number may go unsaid ("one slide"), and in English too.
          const same = (text: string) => typeof from !== 'string' || slots(text).join(' ') === wanted
          for (const text of textsOf(to)) {
            if (!text.trim()) problems.push(`${file}.${key} is empty`)
            if (!same(text)) problems.push(`${file}.${key} has ${slots(text).join(' ') || 'no placeholders'}, English has ${wanted || 'none'}`)
          }
        }
      }
    }
    expect(problems).toEqual([])
  })

  it('has each plural form the language uses for a count, and says the count in a form that covers several', async () => {
    const rules = new Intl.PluralRules(locale)
    const counts = new Map<Intl.LDMLPluralRule, number>()
    for (let n = 0; n <= 200; n++) counts.set(rules.select(n), (counts.get(rules.select(n)) ?? 0) + 1)
    const english = await load('en')
    const problems = Object.entries(await load(locale)).flatMap(([file, messages]) =>
      Object.entries(messages).flatMap(([key, message]) => {
        if (typeof message === 'string' || !english[file]?.[key]) return []
        const says = textsOf(english[file][key]).at(-1)!.includes('{count}')
        return [...counts].filter(([form, numbers]) => !message[form] || (says && numbers > 1 && !message[form].includes('{count}'))).map(([form]) => `${file}.${key}.${form}`)
      }),
    )
    expect(problems).toEqual([])
  })

  it('has no brace or angle bracket that isn’t a placeholder or a tag', async () => {
    const stray = Object.values(await load(locale)).flatMap((file) => Object.values(file).flatMap(textsOf)).filter((text) => /[{}<>]/.test(text.replace(/<(\w+)>[^<>]*<\/\1>/g, (whole) => whole.replace(/<\/?\w+>/g, '')).replace(/\{\w+\}/g, '')))
    expect(stray).toEqual([])
  })
})
