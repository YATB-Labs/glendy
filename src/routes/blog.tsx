import { Link, Outlet, createFileRoute } from '@tanstack/react-router'
import { GlendyLogo } from '#/components/ui'
import { siteConfig } from '#/lib/site'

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
      <footer className="border-t border-zinc-200">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-zinc-500">
          <span>
            © {new Date().getFullYear()} {siteConfig.name}
          </span>
          <nav className="flex gap-4">
            <Link to="/privacy" className="hover:text-zinc-900">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-zinc-900">
              Terms
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  )
}
