import { Link, Outlet, createFileRoute } from '@tanstack/react-router'
import { SiteFooter } from '#/components/site-footer'
import { GlendyLogo } from '#/components/ui'

export const Route = createFileRoute('/blog')({ component: BlogLayout })

function BlogLayout() {
  return (
    <div className="flex min-h-dvh flex-col bg-white text-zinc-950">
      <header className="border-b border-zinc-100">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <GlendyLogo />
          <Link to="/blog" className="font-display text-sm font-semibold text-zinc-600 hover:text-zinc-950">
            Blog
          </Link>
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  )
}
