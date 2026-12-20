import { Link, Outlet, createFileRoute, useMatch, useNavigate, useRouterState, type LinkProps } from '@tanstack/react-router'
import { useState } from 'react'
import { NavSlotContext } from '#/components/app-nav'
import { WhatsNew } from '#/components/changelog'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, GlendyLogo } from '#/components/ui'
import { siteConfig } from '#/lib/site'
import { authClient } from '#/lib/auth-client'
import { guard } from '#/lib/guard'
import { resetPostHogIdentity, usePostHogIdentity } from '#/lib/posthog'
import { getAppNav } from '#/server/replies/functions'

// Every signed-in page is a file under src/routes/_app/ and one entry here.
type NavItem = { label: string; to: NonNullable<LinkProps['to']>; badge?: string } | { label: string; soon: true }

const NAV: readonly NavItem[] = [
  { label: 'Content calendar', to: '/calendar' },
  { label: 'Posts', to: '/posts' },
  { label: 'Carousels', to: '/carousels' },
  { label: 'Carousel Styles', to: '/styles' },
  { label: 'Uploads', to: '/uploads' },
  { label: 'Brand kit', to: '/brand' },
  { label: 'MCP', to: '/mcp' },
]
// Only while COMMENT_AUTO_REPLY_ENABLED is on.
const AUTO_REPLIES: NavItem = { label: 'Auto replies', to: '/replies' }

export const Route = createFileRoute('/_app')({
  beforeLoad: guard('app'),
  loader: () => getAppNav(),
  component: AppShell,
})

const ITEM = 'flex h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors md:h-10'

function AppShell() {
  const { viewer } = Route.useRouteContext()
  usePostHogIdentity(viewer.status === 'ready' ? viewer.userId : undefined)
  const { autoReplies, billingNav, glendyAgent } = Route.useLoaderData()
  const nav: NavItem[] = [
    ...NAV,
    ...(autoReplies ? [AUTO_REPLIES] : []),
    ...(billingNav ? [{ label: 'Billing', to: '/billing' as const, ...(billingNav.badge ? { badge: billingNav.badge } : {}) }] : []),
  ]
  const navigate = useNavigate()
  const [pending, setPending] = useState(false)
  // At lg and up the carousel editor shows Glendy's panel in the nav's place, until its Back asks for the nav. The
  // ask holds for that page only, so the next carousel opens on Glendy again.
  const editor = useMatch({ from: '/_app/carousels/$conversionId_/$carouselId', shouldThrow: false })
  const focusRoom = useMatch({ from: '/_app/carousels/$conversionId_/$carouselId_/slides/$slideId', shouldThrow: false })
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [navAt, setNavAt] = useState<string | null>(null)
  const navShown = !(editor || focusRoom) || navAt === pathname

  async function signOut() {
    setPending(true)
    await authClient.signOut({ fetchOptions: { onSuccess: resetPostHogIdentity } })
    await navigate({ to: '/' })
  }

  return (
    <NavSlotContext value={{ navShown, showNav: () => setNavAt(pathname), hideNav: () => setNavAt(null) }}>
      <div className="min-h-dvh md:flex">
        <aside
          className={`sticky top-0 z-10 flex flex-wrap items-center gap-y-2 border-b border-zinc-200 bg-white px-4 pt-3 pb-2 md:h-dvh md:w-60 md:shrink-0 md:flex-col md:flex-nowrap md:items-stretch md:border-r md:border-b-0 md:px-3 md:py-4 ${navShown ? '' : 'lg:hidden'}`}
        >
          <div className="md:px-3 md:pb-4">
            <GlendyLogo />
          </div>
          {editor && (
            <button
              type="button"
              onClick={() => setNavAt(null)}
              className={`${ITEM} mb-2 hidden border border-zinc-200 text-zinc-700 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 lg:flex`}
            >
              {glendyAgent ? (
                <>
                  <GlendyMark size={22} animated={false} />
                  Back to {siteConfig.name}
                </>
              ) : (
                <>
                  <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
                    <path d="M5 12h14" />
                    <path d="m12 5 7 7-7 7" />
                  </svg>
                  Back to board
                </>
              )}
            </button>
          )}
          <nav aria-label="App" className="order-last w-full md:order-none">
            <ul className="-mx-1 flex gap-1 overflow-x-auto md:mx-0 md:flex-col">
              {nav.map((item) => (
                <li key={item.label}>
                  {'to' in item ? (
                    <Link
                      to={item.to}
                      className={`${ITEM} text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 aria-[current=page]:bg-brand-50 aria-[current=page]:text-brand-700`}
                    >
                      {item.label}
                      {item.badge && <span className="ml-auto rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-zinc-700 tabular-nums ring-1 ring-zinc-200">{item.badge}</span>}
                    </Link>
                  ) : (
                    <span className={`${ITEM} cursor-default text-zinc-400`}>
                      {item.label}
                      <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-500">Soon</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </nav>
          <div className="mr-3 ml-auto md:mt-auto md:mr-0 md:ml-0 md:pb-3">
            <WhatsNew />
          </div>
          <div className="flex items-center gap-3 md:flex-col md:items-stretch md:border-t md:border-zinc-200 md:px-3 md:pt-4">
            {viewer.status === 'ready' && (
              <div className="hidden min-w-0 text-sm md:block">
                <p className="truncate font-medium">{viewer.displayName}</p>
                <p className="truncate text-zinc-500">{viewer.email}</p>
              </div>
            )}
            <Button variant="secondary" size="sm" className="w-auto! md:w-full!" onClick={signOut} disabled={pending}>
              Log out
            </Button>
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          <Outlet />
        </div>
      </div>
    </NavSlotContext>
  )
}
