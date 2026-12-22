// The languages the app speaks. To add one: an entry here, its catalog in ./locales/<code>/ and its loader in ./catalogs.ts.
// The compiler asks for the last two, and `dir` alone sets the page's direction.
export const LOCALES = {
  en: { label: 'English', dir: 'ltr' },
  es: { label: 'Español', dir: 'ltr' },
} as const satisfies Record<string, { label: string; dir: 'ltr' | 'rtl' }>

export type Locale = keyof typeof LOCALES
export const LOCALE_CODES = Object.keys(LOCALES) as [Locale, ...Locale[]]
export const DEFAULT_LOCALE = 'en' satisfies Locale
/** Holds the language the visitor picked. Unset until they pick one. */
export const LOCALE_COOKIE = 'glendy_locale'
