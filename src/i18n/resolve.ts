import { DEFAULT_LOCALE, LOCALES, type Locale } from './config'

export const isLocale = (value: unknown): value is Locale => typeof value === 'string' && Object.hasOwn(LOCALES, value)

/** A tag with its script, so "zh-TW" is looked up as "zh-Hant-TW". "no" and "nn" read Norwegian as we have it, Bokmål. */
function withScript(tag: string) {
  try {
    return new Intl.Locale(tag).maximize().toString().replace(/^n[no]-/, 'nb-')
  } catch {
    return ''
  }
}

/** The best supported language in an Accept-Language header: by weight, then "es-Latn-MX" falls back to "es" (RFC 4647 lookup). */
function fromAcceptLanguage(header: string): Locale | null {
  const ranges = header
    .split(',')
    .map((part) => {
      const [tag, ...params] = part.trim().split(/\s*;\s*/)
      const q = params.find((p) => p.startsWith('q='))
      return { tag, weight: q ? Number(q.slice(2)) : 1 }
    })
    .filter((range) => range.weight > 0)
    .sort((a, b) => b.weight - a.weight)
  const codes = Object.keys(LOCALES) as Locale[]
  for (const { tag } of ranges) {
    for (let parts = withScript(tag).toLowerCase().split('-'); parts.length > 0; parts = parts.slice(0, -1)) {
      const match = codes.find((code) => code.toLowerCase() === parts.join('-'))
      if (match) return match
    }
  }
  return null
}

/** The visitor's own choice (the cookie), then their browser's languages, then English. */
export function resolveLocale({ cookie, acceptLanguage }: { cookie?: string | null; acceptLanguage?: string | null }): Locale {
  if (isLocale(cookie)) return cookie
  return fromAcceptLanguage(acceptLanguage ?? '') ?? DEFAULT_LOCALE
}

/** What `<html>` carries, on the server and the client alike. */
export const htmlAttributes = (locale: Locale): { lang: Locale; dir: 'ltr' | 'rtl' } => ({ lang: locale, dir: LOCALES[locale].dir })

/** For words in `lang` on a page in another language, such as a post with no translation: their own `lang` and `dir`. */
export const wordsIn = (lang: Locale, page: Locale) => (lang === page ? undefined : htmlAttributes(lang))
