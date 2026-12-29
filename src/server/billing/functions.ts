// The web app's adapter for billing: server functions that resolve the signed-in user and call billing operations.
import { createServerFn } from '@tanstack/react-start'
import { commentAutoReplyEnabledForUser } from '#/server/replies/flag'
import { webActor } from '#/server/session'
import { listMembers } from '#/server/team/members'
import { canManage } from '#/lib/team'
import { getBrandCallsOverview, getBrandCallsOverviewInput } from './agent-calls'
import {
  callPlanBrandInput,
  getCallPlan,
  openCallPlanPortal,
  openCallPlanPortalInput,
  recordCheckoutCanceled,
  recordCheckoutCanceledInput,
  refreshCallPlan,
  startCallPlanCheckout,
  startCallPlanCheckoutInput,
} from './call-plan'
import { billingEnabled } from './flags'
import { raiseCallPlanUnits, raiseCallPlanUnitsInput, setAutoReplyAddon, setAutoReplyAddonInput } from './subscription-changes'
import { getWallet, getWalletInput, startTopup, startTopupInput } from './wallet'

export const fetchBillingPage = createServerFn({ method: 'GET' })
  .validator(getBrandCallsOverviewInput.extend({ topupId: getWalletInput.shape.topupId }))
  .handler(async ({ data }) => {
    if (!billingEnabled()) return { ok: false as const, error: 'billing_off' as const }
    const who = await webActor()
    const calls = await getBrandCallsOverview(who, data)
    if (!calls.ok) return { ok: false as const, error: calls.error }
    const brandId = calls.selectedBrandId
    const [plan, wallet, autoReplies] = await Promise.all([
      getCallPlan(who, { brandId }),
      getWallet(who, { brandId, topupId: data.topupId }),
      commentAutoReplyEnabledForUser(who.userId),
    ])
    // A member learns who to ask.
    if (!wallet.ok && wallet.error === 'forbidden') {
      const team = await listMembers(who, { brandId })
      return { ok: false as const, error: 'forbidden' as const, managers: team.ok ? team.members.filter((m) => canManage(m.role)).map((m) => m.name) : [] }
    }
    if (!wallet.ok) return { ok: false as const, error: wallet.error }
    return { ok: true as const, calls, plan: plan.ok ? plan.plan : null, wallet: wallet.wallet, autoReplies }
  })

export const fetchCallPlan = createServerFn({ method: 'GET' })
  .validator(callPlanBrandInput)
  .handler(async ({ data }) => {
    const result = await getCallPlan(await webActor(), data)
    return result.ok ? result.plan : null
  })

export const subscribeCallPlan = createServerFn({ method: 'POST' })
  .validator(startCallPlanCheckoutInput)
  .handler(async ({ data }) => startCallPlanCheckout(await webActor(), data))

export const manageCallPlan = createServerFn({ method: 'POST' })
  .validator(openCallPlanPortalInput)
  .handler(async ({ data }) => openCallPlanPortal(await webActor(), data))

export const switchAutoReplyAddon = createServerFn({ method: 'POST' })
  .validator(setAutoReplyAddonInput)
  .handler(async ({ data }) => setAutoReplyAddon(await webActor(), data))

export const raiseUnits = createServerFn({ method: 'POST' })
  .validator(raiseCallPlanUnitsInput)
  .handler(async ({ data }) => raiseCallPlanUnits(await webActor(), data))

export const recordCancel = createServerFn({ method: 'POST' })
  .validator(recordCheckoutCanceledInput)
  .handler(async ({ data }) => recordCheckoutCanceled(await webActor(), data))

export const refreshPlan = createServerFn({ method: 'POST' })
  .validator(callPlanBrandInput)
  .handler(async ({ data }) => refreshCallPlan(await webActor(), data))

export const topUpWallet = createServerFn({ method: 'POST' })
  .validator(startTopupInput)
  .handler(async ({ data }) => startTopup(await webActor(), data))
