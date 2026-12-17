import { createServerFn } from '@tanstack/react-start'
import { getBrandKit, getBrandKitInput, listBrands, updateBrandKit, updateBrandKitInput } from './brands'
import { requireVerifiedUser } from './session'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const fetchBrandKit = createServerFn({ method: 'GET' })
  .validator(getBrandKitInput)
  .handler(async ({ data }) => getBrandKit(await actor(), data))

export const saveBrandKit = createServerFn({ method: 'POST' })
  .validator(updateBrandKitInput)
  .handler(async ({ data }) => updateBrandKit(await actor(), data))

export const fetchBrands = createServerFn({ method: 'GET' }).handler(async () => listBrands(await actor()))
