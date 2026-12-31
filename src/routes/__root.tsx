import { PostHogProvider } from '@posthog/react'
import { HeadContent, Scripts, createRootRouteWithContext, useMatches } from '@tanstack/react-router'
import { useEffect, type ReactNode } from 'react'
import { useI18n } from '#/i18n/react'
import { htmlAttributes } from '#/i18n/resolve'
import type { I18n } from '#/i18n/translate'
import '#/lib/cloudflare-web-analytics'
import { identifyUser, posthog } from '#/lib/posthog'
import { siteConfig } from '#/lib/site'
import { getUserId } from '#/server/viewer'
import appCss from '../styles.css?url'

// Social crawlers need absolute URLs, so the card always points at production.
const ogImage = `${siteConfig.url}/og-image.png`

export const Route = createRootRouteWithContext<{ i18n: I18n }>()({
  head: ({ match: { context: { i18n: { t } } } }) => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: siteConfig.name },
      { name: 'description', content: t('landing.pageDescription') },
      { name: 'theme-color', content: '#548CFF' },
      { property: 'og:type', content: 'website' },
      { property: 'og:site_name', content: siteConfig.name },
      { property: 'og:url', content: siteConfig.url },
      { property: 'og:title', content: siteConfig.name },
      { property: 'og:description', content: t('landing.pageDescription') },
      { property: 'og:image', content: ogImage },
      { property: 'og:image:width', content: '1200' },
      { property: 'og:image:height', content: '630' },
      { property: 'og:image:alt', content: t('common.ogImageAlt') },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:title', content: siteConfig.name },
      { name: 'twitter:description', content: t('landing.pageDescription') },
      { name: 'twitter:image', content: ogImage },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32.png' },
      { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/favicon-16.png' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      { rel: 'manifest', href: '/site.webmanifest' },
    ],
  }),
  // Once per document: pages that poll invalidate every loader. A later sign-in lands on a page whose guard gives a viewer.
  // The footer year is stamped here so SSR and hydration print the same digits. The Worker is UTC; a visitor past local midnight can already be in the next year.
  loader: async () => ({
    userId: import.meta.env.SSR ? await getUserId().catch(() => null) : null,
    year: new Date().getUTCFullYear(),
  }),
  shellComponent: RootDocument,
})

/** Identifies the signed-in user on every page, public ones included. */
function PostHogIdentity() {
  const { userId: documentUserId } = Route.useLoaderData()
  const viewerId = useMatches({
    select: (matches) => {
      const context = matches.at(-1)?.context
      return context && 'viewer' in context && context.viewer.status !== 'anonymous' ? context.viewer.userId : undefined
    },
  })
  // Two effects, so that after Log out the document's user, by then signed out, isn't identified again.
  useEffect(() => {
    if (documentUserId) identifyUser(documentUserId)
  }, [documentUserId])
  useEffect(() => {
    if (viewerId) identifyUser(viewerId)
  }, [viewerId])
  return null
}

function RootDocument({ children }: { children: ReactNode }) {
  const { lang, partial } = useI18n()
  return (
    <html {...htmlAttributes(lang)} data-partial={partial || undefined}>
      <head>
        <HeadContent />
      </head>
      <body className="min-h-dvh">
        {/* Before the page, so its effect runs first and the page's own events carry the user. */}
        <PostHogIdentity />
        <PostHogProvider client={posthog}>{children}</PostHogProvider>
        <Scripts />
      </body>
    </html>
  )
}
