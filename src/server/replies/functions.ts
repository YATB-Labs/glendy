// Server functions for auto replies: thin adapters over the operations in this folder, kept in their own module so
// the client bundle only sees the RPC stubs.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import { repliesConnectionInput, retryRepliesSubscription } from './access'
import { commentAutoReplyEnabled } from './flag'
import { getRepliesOverview, repliesOverviewInput } from './overview'

export const getRepliesPage = createServerFn({ method: 'GET' })
  .validator(repliesOverviewInput)
  .handler(async ({ data }) => {
    const user = await requireVerifiedUser()
    return getRepliesOverview({ userId: user.id }, data)
  })

/** What the app shell shows. A flag value, so it needs no session. */
export const getAppNav = createServerFn({ method: 'GET' }).handler(() => ({ autoReplies: commentAutoReplyEnabled() }))

export const retrySubscription = createServerFn({ method: 'POST' })
  .validator(repliesConnectionInput)
  .handler(async ({ data }) => {
    const user = await requireVerifiedUser()
    return retryRepliesSubscription({ userId: user.id }, data)
  })
