import { Link, createFileRoute } from '@tanstack/react-router'
import { GlendyLogo, GlendyMark } from '#/components/ui'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/')({ component: Landing })

const primaryCta =
  'inline-flex h-11 items-center justify-center rounded-lg bg-brand-600 px-5 text-sm font-medium text-white hover:bg-brand-700'
const secondaryCta =
  'inline-flex h-11 items-center justify-center rounded-lg border border-zinc-300 px-5 text-sm font-medium text-zinc-900 hover:bg-zinc-50'

function Landing() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between px-4">
        <GlendyLogo />
        <nav className="flex items-center gap-4 text-sm">
          <Link to="/login" className="font-medium text-zinc-700 hover:text-zinc-900">
            Log in
          </Link>
          <Link to="/signup" className="font-medium text-brand-600 hover:text-brand-700">
            Sign up
          </Link>
        </nav>
      </header>

      <main className="flex-1">
        <section className="mx-auto max-w-5xl px-4 pt-16 pb-20 text-center sm:pt-28">
          <GlendyMark size={112} className="mx-auto mb-8" />
          <h1 className="mx-auto max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-6xl">
            {siteConfig.tagline}
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-lg text-pretty text-zinc-600">{siteConfig.description}</p>
          <div className="mt-10 flex flex-col justify-center gap-3 sm:flex-row">
            <Link to="/signup" className={primaryCta}>
              Get started
            </Link>
            <Link to="/login" className={secondaryCta}>
              Log in
            </Link>
          </div>
        </section>

        <section className="border-t border-zinc-200 bg-zinc-50">
          <div className="mx-auto grid max-w-5xl gap-6 px-4 py-16 sm:grid-cols-3">
            {siteConfig.highlights.map((item) => (
              <div key={item.title}>
                <h2 className="font-medium">{item.title}</h2>
                <p className="mt-2 text-sm text-zinc-600">{item.body}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-200">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-zinc-500">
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
