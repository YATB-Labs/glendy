import { Link, Outlet, createFileRoute, useNavigate, type LinkProps } from '@tanstack/react-router'
import { useState } from 'react'
import { WhatsNew } from '#/components/changelog'
import { LanguagePicker } from '#/components/language-picker'
import { Button, GlendyLogo } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { authClient } from '#/lib/auth-client'
import { guard } from '#/lib/guard'
import { resetPostHogIdentity } from '#/lib/posthog'
import { fetchReleases } from '#/server/changelog-functions'
import { getAppNav } from '#/server/replies/functions'

// Every signed-in page is a file under src/routes/_app/ and one entry here.
type NavItem = { label: PlainKey; to: NonNullable<LinkProps['to']> } | { label: PlainKey; soon: true }

const NAV: readonly NavItem[] = [
  { label: 'common.navCalendar', to: '/calendar' },
  { label: 'common.navPosts', to: '/posts' },
  { label: 'common.navCarousels', to: '/carousels' },
  { label: 'common.navStyles', to: '/styles' },
  { label: 'common.navUploads', to: '/uploads' },
  { label: 'common.navBrand', to: '/brand' },
  { label: 'common.navMcp', to: '/mcp' },
]
// Only while COMMENT_AUTO_REPLY_ENABLED is on.
const AUTO_REPLIES: NavItem = { label: 'common.navReplies', to: '/replies' }

export const Route = createFileRoute('/_app')({
  beforeLoad: guard('app'),
  loader: async () => {
    const [nav, releases] = await Promise.all([getAppNav(), fetchReleases({ data: { inApp: true, limit: 4 } })])
    return { ...nav, releases }
  },
  component: AppShell,
})

const ITEM = 'flex h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors md:h-10'

function AppShell() {
  const { t } = useI18n()
  const { viewer } = Route.useRouteContext()
  const { autoReplies, billingNav, releases } = Route.useLoaderData()
  const nav: NavItem[] = [
    ...NAV,
    ...(autoReplies ? [AUTO_REPLIES] : []),
    ...(billingNav ? [{ label: 'common.navBilling', to: '/billing' } as const] : []),
  ]
  const navigate = useNavigate()
  const [pending, setPending] = useState(false)

  async function signOut() {
    setPending(true)
    await authClient.signOut({ fetchOptions: { onSuccess: resetPostHogIdentity } })
    await navigate({ to: '/' })
  }

  return (
    <div className="min-h-dvh md:flex">
      <aside
        className="sticky top-0 z-10 flex flex-wrap items-center gap-y-2 border-b border-zinc-200 bg-white px-4 pt-3 pb-2 md:h-dvh md:w-60 md:shrink-0 md:flex-col md:flex-nowrap md:items-stretch md:border-e md:border-b-0 md:px-3 md:py-4"
      >
        <div className="md:px-3 md:pb-4">
          <GlendyLogo />
        </div>
        <nav aria-label={t('common.navApp')} className="order-last w-full md:order-none">
          <ul className="-mx-1 flex gap-1 overflow-x-auto md:mx-0 md:flex-col">
            {nav.map((item) => (
              <li key={item.label}>
                {'to' in item ? (
                  <Link
                    to={item.to}
                    className={`${ITEM} text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 aria-[current=page]:bg-brand-50 aria-[current=page]:text-brand-700`}
                  >
                    {t(item.label)}
                  </Link>
                ) : (
                  <span className={`${ITEM} cursor-default text-zinc-400`}>
                    {t(item.label)}
                    <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-500">{t('common.soon')}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </nav>
        <div className="me-3 ms-auto md:mt-auto md:me-0 md:ms-0 md:pb-3">
          {releases.length > 0 && <WhatsNew releases={releases} />}
        </div>
        <div className="flex items-center gap-3 md:flex-col md:items-stretch md:border-t md:border-zinc-200 md:px-3 md:pt-4">
          {viewer.status === 'ready' && (
            <div className="hidden min-w-0 text-sm md:block">
              <p className="truncate font-medium">{viewer.displayName}</p>
              <p className="truncate text-zinc-500 rtl:text-end" dir="ltr">{viewer.email}</p>
            </div>
          )}
          <LanguagePicker />
          <Button variant="secondary" size="sm" className="w-auto! md:w-full!" onClick={signOut} disabled={pending}>
            {t('common.logOut')}
          </Button>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <Outlet />
      </div>
    </div>
  )
}
