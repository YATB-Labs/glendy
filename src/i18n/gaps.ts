import { CATALOGS, type Messages } from './catalogs'
import { LOCALE_CODES, type Locale } from './config'

/** The plural forms a language uses for whole numbers, and how many of 0 to 200 each covers. */
export function formsOf(locale: Locale) {
  const rules = new Intl.PluralRules(locale)
  const forms = new Map<Intl.LDMLPluralRule, number>()
  for (let n = 0; n <= 200; n++) forms.set(rules.select(n), (forms.get(rules.select(n)) ?? 0) + 1)
  return forms
}

/** What a language still has to translate, as "file.key", or "file.key.form" for one plural form. */
export function gapsIn(locale: Locale, catalog: Messages, english: Messages): string[] {
  return Object.entries(english).flatMap(([file, messages]) =>
    Object.keys(messages ?? {}).flatMap((name) => {
      const [key, message] = [`${file}.${name}`, catalog[file]?.[name]]
      if (typeof message !== 'object') return message?.trim() ? [] : [key]
      const missing = [...new Set([...formsOf(locale).keys(), 'other' as const])].filter((form) => !message[form]?.trim())
      return missing.map((form) => `${key}.${form}`)
    }),
  )
}

/** Every language's gaps. */
export async function allGaps(): Promise<[Locale, string[]][]> {
  const english = (await CATALOGS.en()).default
  return Promise.all(LOCALE_CODES.map(async (locale) => [locale, gapsIn(locale, (await CATALOGS[locale]()).default, english)]))
}
