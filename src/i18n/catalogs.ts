import type { Locale } from './config'
import type en from './locales/en'

/** A message whose words depend on `count`: one entry per plural category the language has, `other` for the rest. */
export type Plural = Partial<Record<Intl.LDMLPluralRule, string>>
export type Message = string | Plural
/** A language's messages by file and key. What isn't there is shown in English. */
export type Messages = { readonly [file: string]: { readonly [key: string]: Message | undefined } | undefined }

/** English, the source of truth for which messages exist. */
export type Catalog = typeof en
/** A translation of one English file. It may lag behind English, by keys it lacks or still has, until the localization workflow runs. */
export type Translation<File> = { [K in keyof File]?: File[K] extends string ? string : Plural } & Record<string, Message | undefined>

// One chunk per language, so a visitor downloads only their own, and English for what it lacks.
export const CATALOGS: Record<Locale, () => Promise<{ default: { [N in keyof Catalog]?: Translation<Catalog[N]> } }>> = {
  ca: () => import('./locales/ca'),
  cs: () => import('./locales/cs'),
  da: () => import('./locales/da'),
  de: () => import('./locales/de'),
  en: () => import('./locales/en'),
  es: () => import('./locales/es'),
  fil: () => import('./locales/fil'),
  fr: () => import('./locales/fr'),
  hr: () => import('./locales/hr'),
  id: () => import('./locales/id'),
  it: () => import('./locales/it'),
  sw: () => import('./locales/sw'),
  hu: () => import('./locales/hu'),
  ms: () => import('./locales/ms'),
  nl: () => import('./locales/nl'),
  nb: () => import('./locales/nb'),
  uz: () => import('./locales/uz'),
  pl: () => import('./locales/pl'),
  pt: () => import('./locales/pt'),
  ro: () => import('./locales/ro'),
  sk: () => import('./locales/sk'),
  fi: () => import('./locales/fi'),
  sv: () => import('./locales/sv'),
  vi: () => import('./locales/vi'),
  tr: () => import('./locales/tr'),
  el: () => import('./locales/el'),
  bg: () => import('./locales/bg'),
  ru: () => import('./locales/ru'),
  sr: () => import('./locales/sr'),
  uk: () => import('./locales/uk'),
  he: () => import('./locales/he'),
  ar: () => import('./locales/ar'),
  ur: () => import('./locales/ur'),
  fa: () => import('./locales/fa'),
  am: () => import('./locales/am'),
  hi: () => import('./locales/hi'),
  mr: () => import('./locales/mr'),
  bn: () => import('./locales/bn'),
  pa: () => import('./locales/pa'),
  gu: () => import('./locales/gu'),
  ta: () => import('./locales/ta'),
  te: () => import('./locales/te'),
  kn: () => import('./locales/kn'),
  ml: () => import('./locales/ml'),
  th: () => import('./locales/th'),
  my: () => import('./locales/my'),
  ko: () => import('./locales/ko'),
  ja: () => import('./locales/ja'),
  'zh-Hans': () => import('./locales/zh-Hans'),
  'zh-Hant': () => import('./locales/zh-Hant'),
}
