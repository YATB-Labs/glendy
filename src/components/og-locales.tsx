import { useI18n } from '#/i18n/react'
import type { Locale } from '#/i18n/config'
import { ogLocale } from '#/lib/seo'

/** The page's other languages for Open Graph. React moves these to <head>. A route's `head` can't list them, since the router keeps one tag per property. */
export function OgLocales({ langs }: { langs: Locale[] }) {
  const { lang } = useI18n()
  if (!langs.includes(lang)) return null
  return langs.filter((l) => l !== lang).map((l) => <meta key={l} property="og:locale:alternate" content={ogLocale(l)} />)
}
