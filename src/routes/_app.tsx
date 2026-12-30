import { Link, Outlet, createFileRoute, useRouter, type LinkProps } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { AccountMenu } from '#/components/account-menu'
import { WhatsNew } from '#/components/changelog'
import { TeamSwitcher } from '#/components/team/switcher'
import { GlendyLogo, RAIL_LABEL } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { guard } from '#/lib/guard'
import { siteConfig } from '#/lib/site'
import { fetchWhatsNew } from '#/server/changelog-functions'
import { getAppNav } from '#/server/replies/functions'
import { setSidebarCollapsed } from '#/server/sidebar'

// Every signed-in page is a file under src/routes/_app/ and one entry here.
type NavItem = { label: PlainKey; icon: ReactNode } & ({ to: NonNullable<LinkProps['to']> } | { soon: true })

const NAV: readonly NavItem[] = [
  { label: 'common.navCalendar', icon: <><rect x="3" y="4" width="18" height="17" rx="3" /><path d="M8 2v4M16 2v4M3 10h18" /></>, to: '/calendar' },
  { label: 'common.navPosts', icon: <><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></>, to: '/posts' },
  { label: 'common.navCarousels', icon: <><rect x="7" y="4" width="10" height="16" rx="2" /><path d="M4 7v10M20 7v10" /></>, to: '/carousels' },
  { label: 'common.navStyles', icon: <><path d="m14.6 17.9-10.7-2.9" /><path d="M18.4 2.6a1 1 0 0 1 3 3l-4 4a.5.5 0 0 0 0 .7l.9.9a2.4 2.4 0 0 1 0 3.4l-.9.9a.5.5 0 0 1-.7 0L8.4 7.3a.5.5 0 0 1 0-.7l.9-.9a2.4 2.4 0 0 1 3.4 0l.9.9a.5.5 0 0 0 .7 0z" /><path d="M9 8c-1.8 2.7-4 3.5-6.6 3.9a.5.5 0 0 0-.3.8l7.3 8.9a1 1 0 0 0 1.2.2C12.6 20.4 16 16.8 16 15" /></>, to: '/styles' },
  { label: 'common.navUploads', icon: <><path d="M7 18a4.5 4.5 0 1 1 .9-8.9A6 6 0 0 1 19 11a3.5 3.5 0 0 1-1 6.9" /><path d="M12 12v8" /><path d="m9 15 3-3 3 3" /></>, to: '/uploads' },
  { label: 'common.navBrand', icon: <><path d="M12 22a10 10 0 1 1 10-10c0 2.8-2.2 4-4.5 4H15a2 2 0 0 0-1.4 3.4c.9 1 .1 2.6-1.6 2.6Z" /><path d="M7.5 12h.01M9.5 7.5h.01M14.5 7.5h.01M17 11.5h.01" /></>, to: '/brand' },
  { label: 'team.title', icon: <><circle cx="9" cy="8" r="4" /><path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M19 21a7 7 0 0 0-3-5.7" /></>, to: '/team' },
  { label: 'common.navMcp', icon: <><path d="M12 22v-5M9 8V2M15 8V2" /><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" /></>, to: '/mcp' },
]
// Only while COMMENT_AUTO_REPLY_ENABLED is on.
const AUTO_REPLIES: NavItem = { label: 'common.navReplies', icon: <><path d="M21 15a3 3 0 0 1-3 3H8l-5 4V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3Z" /><path d="M8 8.5h8M8 12.5h5" /></>, to: '/replies' }
// Only while the video-editing flag is on for the user.
const VIDEOS: NavItem = { label: 'common.navVideos', icon: <><rect x="3" y="5" width="13" height="14" rx="3" /><path d="m16 10.5 5-3v9l-5-3" /></>, to: '/videos' }
const BILLING: NavItem = { label: 'common.navBilling', icon: <><rect x="2" y="5" width="20" height="14" rx="3" /><path d="M2 10h20" /></>, to: '/billing' }
// Only when the deployment names a support address.
const SUPPORT: NavItem = { label: 'common.navSupport', icon: <><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="4" /><path d="m4.9 4.9 4.3 4.3M14.8 9.2l4.3-4.3M14.8 14.8l4.3 4.3M9.2 14.8l-4.3 4.3" /></>, to: '/support' }

export const Route = createFileRoute('/_app')({
  beforeLoad: guard('app'),
  loader: async ({ context: { i18n } }) => {
    const [nav, whatsNew] = await Promise.all([getAppNav(), fetchWhatsNew({ data: { lang: i18n.lang } })])
    return { ...nav, ...whatsNew }
  },
  component: AppShell,
})

const ITEM = 'group/item relative flex h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors md:h-10 md:px-3 rail:min-h-0 rail:shrink rail:w-10 rail:justify-center rail:px-0'

function Icon({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`size-5 flex-none fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${className}`}>
      {children}
    </svg>
  )
}

function AppShell() {
  const { t } = useI18n()
  const { viewer } = Route.useRouteContext()
  // The notifications there are today are all about videos.
  const { autoReplies, videos, billingNav, releases, sidebarCollapsed, unread, teams, invites } = Route.useLoaderData()
  const nav: NavItem[] = [
    ...NAV,
    ...(videos ? [VIDEOS] : []),
    ...(autoReplies ? [AUTO_REPLIES] : []),
    ...(billingNav ? [BILLING] : []),
    ...(siteConfig.support ? [SUPPORT] : []),
  ]
  const router = useRouter()
  const [picked, setPicked] = useState<boolean>()
  const collapsed = picked ?? sidebarCollapsed
  const toggleLabel = t(collapsed ? 'common.sidebarExpand' : 'common.sidebarCollapse')

  async function toggleSidebar() {
    setPicked(!collapsed)
    try {
      await setSidebarCollapsed({ data: !collapsed })
      // The cached loader data still holds the old choice, for a return from a page outside the app shell.
      await router.invalidate({ filter: (match) => match.routeId === Route.id })
    } catch {
      // The request failed: the choice lasts until a reload.
    }
  }

  return (
    <div className="min-h-dvh md:flex">
      {/* Above the page while in use, so the rail's tooltips and the account menu clear the editor's panels. */}
      <aside
        data-rail={collapsed || undefined}
        className="sticky top-0 z-10 flex flex-wrap items-center gap-y-2 border-b border-zinc-200 bg-white px-4 pt-3 pb-2 md:h-dvh md:w-60 md:shrink-0 md:flex-col md:flex-nowrap md:items-stretch md:border-e md:border-b-0 md:px-3 md:py-4 rail:w-16 rail:items-center rail:px-0 rail:hover:z-40 rail:has-[:focus-visible]:z-40 has-[[role=menu]]:z-40"
      >
        <div className="md:flex md:items-center md:justify-between md:ps-3 md:pb-4 rail:flex-col rail:gap-3 rail:ps-0">
          <GlendyLogo />
          <button
            type="button"
            aria-label={toggleLabel}
            aria-expanded={!collapsed}
            title={collapsed ? undefined : toggleLabel}
            onClick={toggleSidebar}
            className="group/item relative hidden size-10 cursor-pointer place-items-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-50 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 md:grid"
          >
            <Icon className="rtl:-scale-x-100">
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <path d="M9 4v16" />
              <path d={collapsed ? 'm14 9 3 3-3 3' : 'm16 9-3 3 3 3'} />
            </Icon>
            <span className={`hidden rail:block ${RAIL_LABEL}`}>{toggleLabel}</span>
          </button>
        </div>
        <TeamSwitcher teams={teams} invites={invites} />
        <nav aria-label={t('common.navApp')} className="order-last w-full md:order-none md:min-h-0 md:overflow-y-auto rail:flex rail:w-auto rail:flex-col rail:overflow-visible">
          {/* The rail can't scroll, since that would cut its tooltips off: its rows shrink to fit a short window. */}
          <ul className="-mx-1 flex gap-1 overflow-x-auto md:mx-0 md:flex-col rail:min-h-0 rail:gap-0.5 rail:overflow-visible">
            {nav.map((item) => (
              <li key={item.label} className="rail:flex rail:min-h-0 rail:flex-col">
                {'to' in item ? (
                  <Link
                    to={item.to}
                    className={`${ITEM} text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 aria-[current=page]:bg-brand-50 aria-[current=page]:text-brand-700`}
                  >
                    <Icon className="hidden md:block">{item.icon}</Icon>
                    <span className={RAIL_LABEL}>{t(item.label)}</span>
                  </Link>
                ) : (
                  <span className={`${ITEM} cursor-default text-zinc-400`}>
                    <Icon className="hidden md:block">{item.icon}</Icon>
                    <span className={RAIL_LABEL}>{t(item.label)}</span>
                    <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-500 rail:hidden">{t('common.soon')}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </nav>
        <div className="me-3 ms-auto md:mt-auto md:me-0 md:ms-0 md:pb-3">
          {releases.length > 0 && <WhatsNew releases={releases} unread={unread} />}
        </div>
        <div className="md:border-t md:border-zinc-200 md:pt-3">
          {viewer.status === 'ready' && <AccountMenu name={viewer.displayName} email={viewer.email} notifications={videos} />}
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <Outlet />
      </div>
    </div>
  )
}
