import type { ReactNode } from 'react'
import { createElement, Fragment } from 'react'
import { clearStaleChunkReload, staleChunkReloadPending } from '#/lib/stale-chunk'
import { CATALOGS, type Catalog, type Message, type Messages } from './catalogs'
import { DEFAULT_LOCALE, LOCALES, type Locale } from './config'

type KeyOf<N extends keyof Catalog> = N extends string ? `${N}.${Extract<keyof Catalog[N], string>}` : never
/** Every message, as "file.key". */
export type MessageKey = KeyOf<keyof Catalog>

type MessageOf<K extends MessageKey> = K extends `${infer N extends Extract<keyof Catalog, string>}.${infer M}` ? (M extends keyof Catalog[N] ? Catalog[N][M] : never) : never
type TextOf<M> = M extends string ? M : M[keyof M]
/** The `{name}`s in a text. */
type Names<S> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never
/** The `<name>…</name>`s in a text. */
type Tags<S> = S extends `${string}</${infer Name}>${infer Rest}` ? Name | Tags<Rest> : never

type CountOf<K extends MessageKey> = MessageOf<K> extends string ? unknown : { count: number }
type TextParams<K extends MessageKey> = Record<Names<TextOf<MessageOf<K>>>, string | number> & CountOf<K>
type RichParams<K extends MessageKey> = Record<Names<TextOf<MessageOf<K>>>, ReactNode> & Record<Tags<TextOf<MessageOf<K>>>, (words: string) => ReactNode> & CountOf<K>

type HasTags<K extends MessageKey> = K extends MessageKey ? ([Tags<TextOf<MessageOf<K>>>] extends [never] ? never : K) : never
type HasParams<K extends MessageKey> = K extends MessageKey ? (MessageOf<K> extends string ? ([Names<MessageOf<K>>] extends [never] ? never : K) : K) : never
/** A message `t` can write: one without tags. */
export type TextKey = Exclude<MessageKey, HasTags<MessageKey>>
/** A message that needs nothing filled in, for a table from a code or a status to its words. */
export type PlainKey = Exclude<TextKey, HasParams<TextKey>>

export type I18n = {
  /** The language, as `<html lang>` and the picker name it. */
  lang: Locale
  /** The language for `Intl`: dates in the calendar that posts are scheduled in, and the digits that `{count}` has. */
  locale: string
  /** Some messages show in English. The server says so on `<html>`, and only then does the browser load English too. */
  partial: boolean
  /** A message as text, for example `t('common.stepOf', { step: 1, total: 3 })`. */
  t: <K extends TextKey>(key: K, ...params: [K] extends [PlainKey] ? [] : [TextParams<K>]) => string
  /** Names in one phrase, for a message's value: "A, B, and C", or "A, B, or C" for a `disjunction`. */
  list: (names: string[], type?: 'conjunction' | 'disjunction') => string
  /** A message with elements in it: `<link>words</link>` calls `link('words')`, and a `{name}` can be an element. */
  rich: <K extends MessageKey>(key: K, params: RichParams<K>) => ReactNode
}

const PARTS = /<(\w+)>(.*?)<\/\1>|\{(\w+)\}/gs

const hasWords = (text: string | undefined) => Boolean(text?.trim())
/** A message's words for a count, or undefined when it has none. */
const wordsOf = (message: Message | undefined, plurals: Intl.PluralRules, count: unknown) =>
  typeof message === 'object' ? [message[plurals.select(Number(count))], message.other].find(hasWords) : hasWords(message) ? message : undefined
const mayNeedEnglish = (message: Message | undefined) => !hasWords(typeof message === 'object' ? message.other : message)

/** `english` fills in for each message that `catalog` has no words for. */
export function createI18n(lang: Locale, catalog: Messages, english: Messages = {}): I18n {
  const { dir, intl = lang }: { dir: string; intl?: string } = LOCALES[lang]
  const plurals = new Intl.PluralRules(intl)
  const englishPlurals = new Intl.PluralRules(DEFAULT_LOCALE)
  const rtl = dir === 'rtl'
  // `ltr`: it is an English sentence on a right-to-left page, which would put its full stop at the wrong end.
  const textOf = (key: string, params?: Record<string, unknown>) => {
    const [file, name] = key.split('.')
    const own = wordsOf(catalog[file]?.[name], plurals, params?.count)
    if (own !== undefined) return { text: own, ltr: false }
    return { text: wordsOf(english[file]?.[name], englishPlurals, params?.count) ?? '', ltr: rtl }
  }
  // In a right-to-left sentence a value keeps its own direction, or "@ana" would show as "ana@".
  const isolate = (value: string) => (rtl ? `\u2068${value}\u2069` : value)
  const fill = (text: string, params?: Record<string, unknown>) => text.replace(/\{(\w+)\}/g, (_, name: string) => isolate(String(params?.[name])))

  return {
    lang,
    locale: `${intl}-u-ca-gregory-nu-latn`,
    partial: Object.entries(english).some(([file, messages]) => Object.keys(messages ?? {}).some((name) => mayNeedEnglish(catalog[file]?.[name]))),
    t: (key, ...[params]) => {
      const { text, ltr } = textOf(key, params)
      return ltr ? `\u2066${fill(text, params)}\u2069` : fill(text, params)
    },
    // The mark keeps Latin names in a right-to-left order, or the "and" would join the wrong one.
    list: (names, type = 'conjunction') => (rtl ? '\u200f' : '') + new Intl.ListFormat(intl, { type }).format(names.map(isolate)),
    rich: (key, params) => {
      const values = params as Record<string, unknown>
      const { text, ltr } = textOf(key, values)
      const nodes: ReactNode[] = []
      let at = 0
      for (const match of text.matchAll(PARTS)) {
        const [whole, tag, words, name] = match
        nodes.push(text.slice(at, match.index))
        nodes.push(tag ? (values[tag] as (words: string) => ReactNode)(fill(words, values)) : rtl ? createElement('bdi', null, values[name] as ReactNode) : (values[name] as ReactNode))
        at = match.index + whole.length
      }
      nodes.push(text.slice(at))
      // An element, since the marks `t` uses end at a line break.
      return ltr ? createElement('span', { lang: DEFAULT_LOCALE, dir: 'ltr' }, ...nodes) : createElement(Fragment, null, ...nodes)
    },
  }
}

/** The Worker holds every language, so it compares with English. A browser downloads English only for a page the server marked `partial`. */
export async function loadI18n(locale: Locale) {
  const withEnglish = locale !== DEFAULT_LOCALE && (typeof document === 'undefined' || 'partial' in document.documentElement.dataset)
  const [own, english] = await Promise.all([CATALOGS[locale](), withEnglish ? CATALOGS[DEFAULT_LOCALE]() : undefined])
  if (!own?.default || (withEnglish && !english?.default)) {
    if (staleChunkReloadPending()) return new Promise<never>(() => {})
    throw new Error('locale catalog failed to load')
  }
  clearStaleChunkReload()
  return createI18n(locale, own.default, english?.default)
}
