import type { Locale } from './config'
import type en from './locales/en'

/** A message whose words depend on `count`: one entry per plural category the language has, `other` for the rest. */
export type Plural = { other: string } & Partial<Record<Intl.LDMLPluralRule, string>>
export type Message = string | Plural

/** English, the source of truth for which messages exist. */
export type Catalog = typeof en
/** The shape a translation of one English file must have: the same keys, no more and no fewer. */
export type Translation<File> = { [K in keyof File]: File[K] extends string ? string : Plural }

// One chunk per language, so a visitor downloads only their own.
export const CATALOGS: Record<Locale, () => Promise<{ default: { [N in keyof Catalog]: Translation<Catalog[N]> } }>> = {
  en: () => import('./locales/en'),
  es: () => import('./locales/es'),
}
