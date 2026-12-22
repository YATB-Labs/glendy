import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { DEFAULT_PUBLIC_REPLIES, platformId } from '#/lib/replies'
import { RuleEditor } from '#/components/reply-rules'
import { getRepliesPage } from '#/server/replies/functions'

export const Route = createFileRoute('/_app/replies/new')({
  head: () => ({ meta: [{ title: 'New rule' }] }),
  // ?connection= picks the account, ?media= the post (from "Reply to comments" on a published post).
  validateSearch: z.object({ connection: z.string().optional().catch(undefined), media: platformId.optional().catch(undefined) }),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const page = await getRepliesPage({ data: {} })
    if (!page.ok) throw notFound()
    const accounts = page.accounts.filter((a) => a.replies === 'on' || a.replies === 'pending')
    if (accounts.length === 0) throw redirect({ to: '/replies' })
    const named = accounts.find((a) => a.connectionId === deps.connection)
    // An account named that can't answer comments yet: /replies says why, with Allow replies.
    if (deps.connection && !named) throw redirect({ to: '/replies' })
    // A post belongs to the account it came with; without that account, start from all posts.
    return { brandId: page.brand.id, canRemoveWatermark: page.canRemoveWatermark, accounts, connectionId: (named ?? accounts[0]).connectionId, mediaId: (named && deps.media) || null }
  },
  gcTime: 0,
  component: NewRulePage,
})

function NewRulePage() {
  const { brandId, canRemoveWatermark, accounts, connectionId, mediaId } = Route.useLoaderData()
  return (
    <RuleEditor
      brandId={brandId}
      canRemoveWatermark={canRemoveWatermark}
      accounts={accounts}
      initial={{
        connectionId,
        target: mediaId ? 'post' : 'all_posts',
        mediaId,
        trigger: 'keywords',
        keywords: [],
        excludeKeywords: [],
        publicReplies: DEFAULT_PUBLIC_REPLIES,
        dmText: null,
        linkUrl: null,
      }}
    />
  )
}
