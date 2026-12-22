import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGS, type Message, type Translation } from './catalogs'
import { LOCALE_CODES } from './config'
import { createI18n, type I18n } from './translate'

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

// tsc checks these: an expected error that isn't one fails `npm run typecheck`.
export function typeErrors({ t }: I18n) {
  // @ts-expect-error an unknown key
  t('common.nope')
  // @ts-expect-error a missing param
  t('common.previewOption')
  // @ts-expect-error a param with another name
  t('common.previewOption', { name: 'x' })
  // @ts-expect-error a param the message doesn't take
  t('common.save', { name: 'x' })
  type File = { a: 'A'; b: 'B' }
  // @ts-expect-error a translation with a key missing
  void ({ a: 'x' } satisfies Translation<File>)
  // @ts-expect-error a translation with a key English doesn't have
  void ({ a: 'x', b: 'x', c: 'x' } satisfies Translation<File>)
}

type Loaded = Record<string, Record<string, Message>>
const load = async (locale: (typeof LOCALE_CODES)[number]): Promise<Loaded> => (await CATALOGS[locale]()).default
const textsOf = (message: Message) => (typeof message === 'string' ? [message] : Object.values(message))
/** The `{name}`s, `<tag>`s and `</tag>`s of a text, sorted. */
const slots = (text: string) => (text.match(/\{\w+\}|<\/?\w+>/g) ?? []).sort()

describe.each(LOCALE_CODES)('the %s catalog', (locale) => {
  it('has English’s keys, with the same placeholders and tags in every text', async () => {
    const [english, translated] = await Promise.all([load('en'), load(locale)])
    const problems: string[] = []
    for (const file of new Set([...Object.keys(english), ...Object.keys(translated)])) {
      for (const key of new Set([...Object.keys(english[file] ?? {}), ...Object.keys(translated[file] ?? {})])) {
        const [from, to] = [english[file]?.[key], translated[file]?.[key]]
        if (!from || !to) problems.push(`${file}.${key} is missing in ${from ? locale : 'en'}`)
        else {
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

  it('has no brace or angle bracket that isn’t a placeholder or a tag', async () => {
    const stray = Object.values(await load(locale)).flatMap((file) => Object.values(file).flatMap(textsOf)).filter((text) => /[{}<>]/.test(text.replace(/<(\w+)>[^<>]*<\/\1>/g, (whole) => whole.replace(/<\/?\w+>/g, '')).replace(/\{\w+\}/g, '')))
    expect(stray).toEqual([])
  })
})
