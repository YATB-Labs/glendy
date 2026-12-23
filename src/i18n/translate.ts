import type { ReactNode } from 'react'
import { createElement, Fragment } from 'react'
import { CATALOGS, type Catalog, type Message, type Plural } from './catalogs'
import type { Locale } from './config'
import { htmlAttributes } from './resolve'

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
  locale: Locale
  /** A message as text, for example `t('common.stepOf', { step: 1, total: 3 })`. */
  t: <K extends TextKey>(key: K, ...params: [K] extends [PlainKey] ? [] : [TextParams<K>]) => string
  /** A message with elements in it: `<link>words</link>` calls `link('words')`, and a `{name}` can be an element. */
  rich: <K extends MessageKey>(key: K, params: RichParams<K>) => ReactNode
}

const PARTS = /<(\w+)>(.*?)<\/\1>|\{(\w+)\}/gs

export function createI18n(locale: Locale, catalog: Record<string, Record<string, Message>>): I18n {
  const plurals = new Intl.PluralRules(locale)
  const textOf = (key: string, params?: Record<string, unknown>) => {
    const [file, name] = key.split('.')
    const message: string | Plural = catalog[file][name]
    return typeof message === 'string' ? message : (message[plurals.select(Number(params?.count))] ?? message.other)
  }
  // In a right-to-left sentence a value keeps its own direction, or "@ana" would show as "ana@".
  const rtl = htmlAttributes(locale).dir === 'rtl'
  const isolate = (value: string) => (rtl ? `\u2068${value}\u2069` : value)
  const fill = (text: string, params?: Record<string, unknown>) => text.replace(/\{(\w+)\}/g, (_, name: string) => isolate(String(params?.[name])))

  return {
    locale,
    t: (key, ...[params]) => fill(textOf(key, params), params),
    rich: (key, params) => {
      const values = params as Record<string, unknown>
      const text = textOf(key, values)
      const nodes: ReactNode[] = []
      let at = 0
      for (const match of text.matchAll(PARTS)) {
        const [whole, tag, words, name] = match
        nodes.push(text.slice(at, match.index))
        nodes.push(tag ? (values[tag] as (words: string) => ReactNode)(fill(words, values)) : rtl ? createElement('bdi', null, values[name] as ReactNode) : (values[name] as ReactNode))
        at = match.index + whole.length
      }
      nodes.push(text.slice(at))
      return createElement(Fragment, null, ...nodes)
    },
  }
}

export const loadI18n = async (locale: Locale) => createI18n(locale, (await CATALOGS[locale]()).default)
