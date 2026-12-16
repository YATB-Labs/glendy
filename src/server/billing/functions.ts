// The web app's adapter for billing: server functions that resolve the signed-in user and call wallet & BYOM operations.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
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
  const who = await actor()
  const [wallet, byom] = await Promise.all([getWalletOverview(who), getByomSubscription(who)])
  if (!wallet.ok) return wallet
  return { ...wallet, byom: byom.ok ? byom.subscription : null }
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
