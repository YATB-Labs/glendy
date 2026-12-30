import { createServerFn } from '@tanstack/react-start'
import { ownedBrand } from './brands'
import { webActor } from './session'

/** The id of the brand the app shows, or null for someone in none. */
export const fetchActiveBrandId = createServerFn({ method: 'GET' }).handler(async () => (await ownedBrand(await webActor()))?.id ?? null)
