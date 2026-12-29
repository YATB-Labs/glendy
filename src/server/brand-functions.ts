import { createServerFn } from '@tanstack/react-start'
import { getBrandKit, getBrandKitInput, updateBrandKit, updateBrandKitInput } from './brands'
import { webActor } from './session'

export const fetchBrandKit = createServerFn({ method: 'GET' })
  .validator(getBrandKitInput)
  .handler(async ({ data }) => getBrandKit(await webActor(), data))

export const saveBrandKit = createServerFn({ method: 'POST' })
  .validator(updateBrandKitInput)
  .handler(async ({ data }) => updateBrandKit(await webActor(), data))
