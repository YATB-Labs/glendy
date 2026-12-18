// The web app's adapter for billing: server functions that resolve the signed-in user and call billing operations.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import { aiWalletEnabled, byomEnabled } from './flags'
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

export const fetchWalletBilling = createServerFn({ method: 'GET' }).handler(async () => {
  if (!aiWalletEnabled() && !byomEnabled()) return { ok: false as const, error: 'billing_off' as const }
  const who = await actor()
  const [wallet, byom] = await Promise.all([
    aiWalletEnabled() ? getWalletOverview(who) : Promise.resolve(null),
    byomEnabled() ? getByomSubscription(who) : Promise.resolve(null),
  ])
  return {
    ok: true as const,
    wallet: wallet && wallet.ok ? wallet : null,
    byom: byom && byom.ok ? { subscription: byom.subscription } : null,
  }
})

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
