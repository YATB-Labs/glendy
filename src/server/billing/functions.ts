// The web app's adapter for billing: server functions that resolve the signed-in user and call the operations.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import { getCarouselBilling, getCarouselPurchase, getCarouselPurchaseInput, startCarouselPurchase, startCarouselPurchaseInput } from './carousels'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const fetchCarouselBilling = createServerFn({ method: 'GET' }).handler(async () => getCarouselBilling(await actor()))

export const fetchCarouselPurchase = createServerFn({ method: 'GET' })
  .validator(getCarouselPurchaseInput)
  .handler(async ({ data }) => getCarouselPurchase(await actor(), data))

export const buyCarousels = createServerFn({ method: 'POST' })
  .validator(startCarouselPurchaseInput)
  .handler(async ({ data }) => startCarouselPurchase(await actor(), data))
