// Server functions for auto replies: thin adapters over the operations in this folder, kept in their own module so
// the client bundle only sees the RPC stubs.
import { createServerFn } from '@tanstack/react-start'
import { glendyAgentEnabled } from '#/server/glendy-agent'
import { formatBalance, formatCallsCompact } from '#/lib/billing'
import { listBrandCallBalances } from '#/server/billing/agent-calls'
import { agentCallsEnabled, aiWalletEnabled, billingEnabled, byomEnabled } from '#/server/billing/flags'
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

async function billingNavForUser(userId: string): Promise<{ show: true; badge: string | null } | null> {
  if (!billingEnabled()) return null
  if (agentCallsEnabled()) {
    const brands = await listBrandCallBalances({ userId })
    // Show a compact badge for single-brand accounts; omit for multi-brand so it never implies a pooled balance.
    const badge = brands && brands.length === 1 ? formatCallsCompact(brands[0].calls) : null
    return { show: true, badge }
  }
  if (aiWalletEnabled()) {
    const micros = await walletBalanceForNav({ userId })
    return { show: true, badge: micros === null ? null : formatBalance(micros) }
  }
  if (byomEnabled()) return { show: true, badge: null }
  return null
}

/** What the app shell shows for the signed-in user. */
export const getAppNav = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await verifiedUser()
  const [autoReplies, billingNav] = await Promise.all([
    commentAutoReplyEnabledForUser(user?.id),
    user ? billingNavForUser(user.id) : null,
  ])
  // Null while billing is off: no Billing item.
  return { autoReplies, billingNav, glendyAgent: glendyAgentEnabled() }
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
