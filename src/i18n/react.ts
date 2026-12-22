import { createContext, use } from 'react'
import type { I18n } from './translate'

export const I18nContext = createContext<I18n | null>(null)

/** The visitor's language and its messages. A route's `head` and loaders read `context.i18n` instead. */
export function useI18n() {
  const i18n = use(I18nContext)
  if (!i18n) throw new Error('useI18n needs the router around it (src/router.tsx)')
  return i18n
}
