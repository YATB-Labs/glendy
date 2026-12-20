// The web app's adapter for billing: server functions that resolve the signed-in user and call billing operations.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import { getBrandCallsOverview, getBrandCallsOverviewInput } from './agent-calls'
import {
  getAgentCallPurchase,
  getAgentCallPurchaseInput,
  startAgentCallPurchase,
  startAgentCallPurchaseInput,
} from './agent-calls-checkout'
import {
  callPlanBrandInput,
  getCallPlan,
  openCallPlanPortal,
  setCallPlanCancelAtPeriodEnd,
  setCallPlanCancelInput,
  setCallPlanQuantity,
  setCallPlanQuantityInput,
  startCallPlanCheckout,
  startCallPlanCheckoutInput,
} from './call-plan'
import { agentCallsEnabled, aiWalletEnabled, billingEnabled, byomEnabled } from './flags'
import {
  createByomPortalSession,
  getByomSubscription,
  setByomCancelAtPeriodEnd,
  setByomCancelInput,
  startByomCheckout,
  startByomCheckoutInput,
} from './subscription'
import { getWalletOverview, getWalletTopup, getWalletTopupInput, startWalletTopup, startWalletTopupInput } from './wallet'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const fetchBillingPage = createServerFn({ method: 'GET' })
  .validator(getBrandCallsOverviewInput)
  .handler(async ({ data }) => {
    if (!billingEnabled()) return { ok: false as const, error: 'billing_off' as const }
    const who = await actor()
    const [calls, wallet, byom] = await Promise.all([
      agentCallsEnabled() ? getBrandCallsOverview(who, data) : Promise.resolve(null),
      aiWalletEnabled() ? getWalletOverview(who) : Promise.resolve(null),
      byomEnabled() ? getByomSubscription(who) : Promise.resolve(null),
    ])
    if (calls && !calls.ok && calls.error === 'not_found') return { ok: false as const, error: 'not_found' as const }
    const callsOk = calls && calls.ok ? calls : null
    const walletOk = wallet && wallet.ok ? wallet : null
    const byomOk = byom && byom.ok ? { subscription: byom.subscription } : null
    if (!callsOk && !walletOk && !byomOk) return { ok: false as const, error: 'billing_off' as const }
    const plan = callsOk ? await getCallPlan(who, { brandId: callsOk.selectedBrandId }) : null
    return { ok: true as const, calls: callsOk, plan: plan?.ok ? plan.plan : null, wallet: walletOk, byom: byomOk }
  })

export const fetchAgentCallPurchase = createServerFn({ method: 'GET' })
  .validator(getAgentCallPurchaseInput)
  .handler(async ({ data }) => getAgentCallPurchase(await actor(), data))

export const buyAgentCallPack = createServerFn({ method: 'POST' })
  .validator(startAgentCallPurchaseInput)
  .handler(async ({ data }) => startAgentCallPurchase(await actor(), data))

export const fetchWalletTopup = createServerFn({ method: 'GET' })
  .validator(getWalletTopupInput)
  .handler(async ({ data }) => getWalletTopup(await actor(), data))

export const topUpWallet = createServerFn({ method: 'POST' })
  .validator(startWalletTopupInput)
  .handler(async ({ data }) => startWalletTopup(await actor(), data))

export const subscribeByom = createServerFn({ method: 'POST' })
  .validator(startByomCheckoutInput)
  .handler(async ({ data }) => startByomCheckout(await actor(), data))

export const toggleByomCancel = createServerFn({ method: 'POST' })
  .validator(setByomCancelInput)
  .handler(async ({ data }) => setByomCancelAtPeriodEnd(await actor(), data))

export const openByomPortal = createServerFn({ method: 'POST' }).handler(async () => createByomPortalSession(await actor()))

export const subscribeCallPlan = createServerFn({ method: 'POST' })
  .validator(startCallPlanCheckoutInput)
  .handler(async ({ data }) => startCallPlanCheckout(await actor(), data))

export const changeCallPlanQuantity = createServerFn({ method: 'POST' })
  .validator(setCallPlanQuantityInput)
  .handler(async ({ data }) => setCallPlanQuantity(await actor(), data))

export const toggleCallPlanCancel = createServerFn({ method: 'POST' })
  .validator(setCallPlanCancelInput)
  .handler(async ({ data }) => setCallPlanCancelAtPeriodEnd(await actor(), data))

export const manageCallPlan = createServerFn({ method: 'POST' })
  .validator(callPlanBrandInput)
  .handler(async ({ data }) => openCallPlanPortal(await actor(), data))
