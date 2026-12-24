// The web app's adapter for billing: server functions that resolve the signed-in user and call billing operations.
import { createServerFn } from '@tanstack/react-start'
import { commentAutoReplyEnabledForUser } from '#/server/replies/flag'
import { requireVerifiedUser } from '#/server/session'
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

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const fetchBillingPage = createServerFn({ method: 'GET' })
  .validator(getBrandCallsOverviewInput.extend(getWalletInput.shape))
  .handler(async ({ data }) => {
    if (!billingEnabled()) return { ok: false as const, error: 'billing_off' as const }
    const who = await actor()
    const calls = await getBrandCallsOverview(who, data)
    if (!calls.ok) return { ok: false as const, error: calls.error }
    const [plan, wallet, autoReplies] = await Promise.all([
      getCallPlan(who, { brandId: calls.selectedBrandId }),
      getWallet(who, data),
      commentAutoReplyEnabledForUser(who.userId),
    ])
    if (!wallet.ok) return wallet
    return { ok: true as const, calls, plan: plan.ok ? plan.plan : null, wallet: wallet.wallet, autoReplies }
  })

export const fetchCallPlan = createServerFn({ method: 'GET' })
  .validator(callPlanBrandInput)
  .handler(async ({ data }) => {
    const result = await getCallPlan(await actor(), data)
    return result.ok ? result.plan : null
  })

export const subscribeCallPlan = createServerFn({ method: 'POST' })
  .validator(startCallPlanCheckoutInput)
  .handler(async ({ data }) => startCallPlanCheckout(await actor(), data))

export const manageCallPlan = createServerFn({ method: 'POST' })
  .validator(openCallPlanPortalInput)
  .handler(async ({ data }) => openCallPlanPortal(await actor(), data))

export const switchAutoReplyAddon = createServerFn({ method: 'POST' })
  .validator(setAutoReplyAddonInput)
  .handler(async ({ data }) => setAutoReplyAddon(await actor(), data))

export const raiseUnits = createServerFn({ method: 'POST' })
  .validator(raiseCallPlanUnitsInput)
  .handler(async ({ data }) => raiseCallPlanUnits(await actor(), data))

export const recordCancel = createServerFn({ method: 'POST' })
  .validator(recordCheckoutCanceledInput)
  .handler(async ({ data }) => recordCheckoutCanceled(await actor(), data))

export const refreshPlan = createServerFn({ method: 'POST' })
  .validator(callPlanBrandInput)
  .handler(async ({ data }) => refreshCallPlan(await actor(), data))

export const topUpWallet = createServerFn({ method: 'POST' })
  .validator(startTopupInput)
  .handler(async ({ data }) => startTopup(await actor(), data))
