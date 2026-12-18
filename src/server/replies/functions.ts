// Server functions for auto replies: thin adapters over the operations in this folder, kept in their own module so
// the client bundle only sees the RPC stubs.
import { createServerFn } from '@tanstack/react-start'
import { glendyAgentEnabled } from '#/server/glendy-agent'
import { walletBalanceForNav } from '#/server/billing/wallet'
import { requireVerifiedUser, verifiedUser } from '#/server/session'
import { repliesConnectionInput, retryRepliesSubscription } from './access'
import { listReplyActivity, listReplyActivityInput } from './activity'
import {
  createReplyRule,
  createReplyRuleInput,
  deleteReplyRule,
  getReplyRule,
  listReplyPosts,
  listReplyPostsInput,
  replyRuleIdInput,
  setReplyRuleStatus,
  setReplyRuleStatusInput,
  updateReplyRule,
  updateReplyRuleInput,
} from './rules'
import { commentAutoReplyEnabledForUser } from './flag'
import { getRepliesOverview, repliesOverviewInput } from './overview'

export const getRepliesPage = createServerFn({ method: 'GET' })
  .validator(repliesOverviewInput)
  .handler(async ({ data }) => {
    const user = await requireVerifiedUser()
    return getRepliesOverview({ userId: user.id }, data)
  })

/** What the app shell shows for the signed-in user. */
export const getAppNav = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await verifiedUser()
  const [autoReplies, walletBalanceMicros] = await Promise.all([
    commentAutoReplyEnabledForUser(user?.id),
    user ? walletBalanceForNav({ userId: user.id }) : null,
  ])
  // Null while billing is off: no Billing item.
  return { autoReplies, walletBalanceMicros, glendyAgent: glendyAgentEnabled() }
})

export const retrySubscription = createServerFn({ method: 'POST' })
  .validator(repliesConnectionInput)
  .handler(async ({ data }) => {
    const user = await requireVerifiedUser()
    return retryRepliesSubscription({ userId: user.id }, data)
  })

export const createRule = createServerFn({ method: 'POST' })
  .validator(createReplyRuleInput)
  .handler(async ({ data }) => createReplyRule({ userId: (await requireVerifiedUser()).id }, data))

export const updateRule = createServerFn({ method: 'POST' })
  .validator(updateReplyRuleInput)
  .handler(async ({ data }) => updateReplyRule({ userId: (await requireVerifiedUser()).id }, data))

export const setRuleStatus = createServerFn({ method: 'POST' })
  .validator(setReplyRuleStatusInput)
  .handler(async ({ data }) => setReplyRuleStatus({ userId: (await requireVerifiedUser()).id }, data))

export const deleteRule = createServerFn({ method: 'POST' })
  .validator(replyRuleIdInput)
  .handler(async ({ data }) => deleteReplyRule({ userId: (await requireVerifiedUser()).id }, data))

export const getRule = createServerFn({ method: 'GET' })
  .validator(replyRuleIdInput)
  .handler(async ({ data }) => getReplyRule({ userId: (await requireVerifiedUser()).id }, data))

export const getReplyPosts = createServerFn({ method: 'GET' })
  .validator(listReplyPostsInput)
  .handler(async ({ data }) => listReplyPosts({ userId: (await requireVerifiedUser()).id }, data))

export const getActivity = createServerFn({ method: 'GET' })
  .validator(listReplyActivityInput)
  .handler(async ({ data }) => listReplyActivity({ userId: (await requireVerifiedUser()).id }, data))
