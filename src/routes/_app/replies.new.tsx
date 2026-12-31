import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { useI18n } from '#/i18n/react'
import { platformId } from '#/lib/replies'
import { RuleEditor } from '#/components/reply-rules'
import { fetchCallPlan } from '#/server/billing/functions'
import { getRepliesPage } from '#/server/replies/functions'

export const Route = createFileRoute('/_app/replies/new')({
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
    const billing = page.canRemoveWatermark || !page.canManageBilling ? null : await fetchCallPlan({ data: { brandId: page.brand.id } })
    // A post belongs to the account it came with; without that account, start from all posts.
    return { brand: page.brand, canRemoveWatermark: page.canRemoveWatermark, canManageBilling: page.canManageBilling, billing, accounts, connectionId: (named ?? accounts[0]).connectionId, mediaId: (named && deps.media) || null }
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('replies.newRule') }] }),
  component: NewRulePage,
})

function NewRulePage() {
  const { brand, canRemoveWatermark, canManageBilling, billing, accounts, connectionId, mediaId } = Route.useLoaderData()
  const { t } = useI18n()
  return (
    <RuleEditor
      brand={brand}
      canRemoveWatermark={canRemoveWatermark}
      canManageBilling={canManageBilling}
      billing={billing}
      accounts={accounts}
      initial={{
        connectionId,
        target: mediaId ? 'post' : 'all_posts',
        mediaId,
        trigger: 'keywords',
        keywords: [],
        excludeKeywords: [],
        // Three, because identical replies under every comment look like spam.
        publicReplies: [t('replies.defaultReplyThanks'), t('replies.defaultReplyGlad'), t('replies.defaultReplyAppreciate')],
        dmText: null,
        linkUrl: null,
      }}
    />
  )
}
