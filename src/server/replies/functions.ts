// Server functions for auto replies: thin adapters over the operations in this folder, kept in their own module so
// the client bundle only sees the RPC stubs.
import { createServerFn } from '@tanstack/react-start'
import { getCookie } from '@tanstack/react-start/server'
import { billingEnabled } from '#/server/billing/flags'
import { ACTIVE_BRAND_COOKIE, verifiedUser, webActor } from '#/server/session'
import { SIDEBAR_COOKIE } from '#/server/sidebar'
import { repliesConnectionInput, retryRepliesSubscription } from './access'
import { listReplyActivity, listReplyActivityInput } from './activity'
import { deletePublicReply, getPublicReply, publicReplyInput, writePublicReply, writePublicReplyInput } from './public-reply'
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
import { canManage } from '#/lib/team'
import { listBrands } from '#/server/brands'
import { listMyInvites } from '#/server/team/invites'
import { commentAutoReplyEnabledForUser } from './flag'
import { getRepliesOverview, repliesOverviewInput } from './overview'
import { flagEnabledForUser } from '#/server/feature-flags'

export const getRepliesPage = createServerFn({ method: 'GET' })
  .validator(repliesOverviewInput)
  .handler(async ({ data }) => {
    return getRepliesOverview(await webActor(), data)
  })

/** What the app shell shows for the signed-in user. */
export const getAppNav = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await verifiedUser()
  const [autoReplies, videos, brands, waiting] = await Promise.all([
    commentAutoReplyEnabledForUser(user?.id),
    flagEnabledForUser('videoEditing', user?.id),
    user ? listBrands({ userId: user.id, activeBrandId: getCookie(ACTIVE_BRAND_COOKIE) }) : null,
    user ? listMyInvites({ userId: user.id }) : null,
  ])
  const teams = (brands?.brands ?? []).map(({ id, name, role, active }) => ({ id, name, role, active }))
  // billingNav shows the Billing item, to those who can open it.
  const billingNav = billingEnabled() && teams.some((team) => team.active && canManage(team.role))
  return { autoReplies, videos, sidebarCollapsed: getCookie(SIDEBAR_COOKIE) === '1', billingNav, teams, invites: waiting?.invites ?? [] }
})

export const retrySubscription = createServerFn({ method: 'POST' })
  .validator(repliesConnectionInput)
  .handler(async ({ data }) => {
    return retryRepliesSubscription(await webActor(), data)
  })

export const createRule = createServerFn({ method: 'POST' })
  .validator(createReplyRuleInput)
  .handler(async ({ data }) => createReplyRule(await webActor(), data))

export const updateRule = createServerFn({ method: 'POST' })
  .validator(updateReplyRuleInput)
  .handler(async ({ data }) => updateReplyRule(await webActor(), data))

export const setRuleStatus = createServerFn({ method: 'POST' })
  .validator(setReplyRuleStatusInput)
  .handler(async ({ data }) => setReplyRuleStatus(await webActor(), data))

export const deleteRule = createServerFn({ method: 'POST' })
  .validator(replyRuleIdInput)
  .handler(async ({ data }) => deleteReplyRule(await webActor(), data))

export const getRule = createServerFn({ method: 'GET' })
  .validator(replyRuleIdInput)
  .handler(async ({ data }) => getReplyRule(await webActor(), data))

export const getReplyPosts = createServerFn({ method: 'GET' })
  .validator(listReplyPostsInput)
  .handler(async ({ data }) => listReplyPosts(await webActor(), data))

export const getActivity = createServerFn({ method: 'GET' })
  .validator(listReplyActivityInput)
  .handler(async ({ data }) => listReplyActivity(await webActor(), data))

export const readReply = createServerFn({ method: 'GET' })
  .validator(publicReplyInput)
  .handler(async ({ data }) => getPublicReply(await webActor(), data))

export const writeReply = createServerFn({ method: 'POST' })
  .validator(writePublicReplyInput)
  .handler(async ({ data }) => writePublicReply(await webActor(), data))

export const deleteReply = createServerFn({ method: 'POST' })
  .validator(publicReplyInput)
  .handler(async ({ data }) => deletePublicReply(await webActor(), data))
