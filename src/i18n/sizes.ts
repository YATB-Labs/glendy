import { LOCALES, type Locale } from './config.ts'

/** Keeps a size such as 1080×1350 in order: right-to-left text shows the two numbers swapped, as 1350×1080. */
export const keepSizes = (text: string, lang: Locale) => (LOCALES[lang].dir === 'rtl' ? text.replace(/\d+×\d+/g, '\u2066$&\u2069') : text)
