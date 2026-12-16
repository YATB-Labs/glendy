// The web app's adapter for wallet billing: server functions that resolve the signed-in user and call wallet operations.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import { getWalletOverview, getWalletTopup, getWalletTopupInput, startWalletTopup, startWalletTopupInput } from './wallet'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const fetchWalletBilling = createServerFn({ method: 'GET' }).handler(async () => getWalletOverview(await actor()))

export const fetchWalletTopup = createServerFn({ method: 'GET' })
  .validator(getWalletTopupInput)
  .handler(async ({ data }) => getWalletTopup(await actor(), data))

export const topUpWallet = createServerFn({ method: 'POST' })
  .validator(startWalletTopupInput)
  .handler(async ({ data }) => startWalletTopup(await actor(), data))
