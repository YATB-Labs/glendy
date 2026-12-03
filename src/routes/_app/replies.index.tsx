import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { GlendyMark } from '#/components/glendy-mark'
import { buttonClass } from '#/components/ui'
import { siteConfig } from '#/lib/site'
import { getRepliesPage } from '#/server/replies/functions'

export const Route = createFileRoute('/_app/replies/')({
  head: () => ({ meta: [{ title: 'Auto replies' }] }),
  loader: async () => {
    const result = await getRepliesPage({ data: {} })
    // Off (COMMENT_AUTO_REPLY_ENABLED) or no brand: the page doesn't exist.
    if (!result.ok) throw notFound()
    return result
  },
  gcTime: 0,
  component: RepliesPage,
})

function RepliesPage() {
  const { accounts } = Route.useLoaderData()
  return (
    <main className="mx-auto max-w-5xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">Auto replies</h1>
      <p className="mt-1 text-sm text-zinc-600">
        {siteConfig.name} answers comments on your Instagram posts while you make the next one.
      </p>
      <div className="mt-10 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-12 text-center">
        <GlendyMark size={72} mood={accounts.length ? 'happy' : 'idle'} className="mx-auto" />
        {accounts.length === 0 ? (
          <>
            <h2 className="mt-4 text-lg font-semibold tracking-tight">No Instagram account yet</h2>
            <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-600">
              Connect an Instagram professional account, and {siteConfig.name} can answer the comments it gets.
            </p>
            <div className="mt-6">
              <Link to="/posts" className={buttonClass()}>
                Connect Instagram
              </Link>
            </div>
          </>
        ) : (
          <>
            <h2 className="mt-4 text-lg font-semibold tracking-tight">Nobody’s said the magic word yet</h2>
            <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-600">
              A rule answers comments that contain a keyword, with a reply under the comment and a private message.
            </p>
          </>
        )}
      </div>
    </main>
  )
}
