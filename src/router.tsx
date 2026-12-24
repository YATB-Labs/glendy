import { Link, createRouter as createTanStackRouter } from '@tanstack/react-router'
import { createIsomorphicFn } from '@tanstack/react-start'
import { getCookie, getRequestHeader, getRequestUrl } from '@tanstack/react-start/server'
import { LOCALE_COOKIE } from '#/i18n/config'
import { I18nContext, useI18n } from '#/i18n/react'
import { resolveLocale } from '#/i18n/resolve'
import { loadI18n } from '#/i18n/translate'
import { localeRewrite, readLocalizedPath } from '#/i18n/urls'
import { posthog } from '#/lib/posthog'
import { routeTree } from './routeTree.gen'

function NotFound() {
  const { t } = useI18n()
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
      <meta name="robots" content="noindex, nofollow" />
      <h1 className="text-2xl font-semibold tracking-tight">{t('common.notFoundTitle')}</h1>
      <Link to="/" reloadDocument className="text-sm font-medium text-brand-600 hover:text-brand-700">
        {t('common.notFoundHome')}
      </Link>
    </div>
  )
}

// The browser takes the language the server wrote on <html>, so hydration renders the same words.
const requestLocale = createIsomorphicFn()
  .server(() => readLocalizedPath(getRequestUrl().pathname)?.lang ?? resolveLocale({ cookie: getCookie(LOCALE_COOKIE), acceptLanguage: getRequestHeader('accept-language') }))
  .client(() => resolveLocale({ cookie: document.documentElement.lang }))

/** Start awaits this before it renders on the server and before it hydrates in the browser, so the messages are always there. */
export async function getRouter() {
  const i18n = await loadI18n(requestLocale())
  return createTanStackRouter({
    routeTree,
    rewrite: localeRewrite(i18n.lang),
    context: { i18n },
    Wrap: ({ children }) => <I18nContext value={i18n}>{children}</I18nContext>,
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    defaultNotFoundComponent: NotFound,
    defaultOnCatch: (error) => posthog.captureException(error),
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: Awaited<ReturnType<typeof getRouter>>
  }
}
