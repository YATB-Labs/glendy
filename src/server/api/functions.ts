// The web app's adapter for API keys and the API docs page.
import { createServerFn } from '@tanstack/react-start'
import { ownedBrand } from '#/server/brands'
import { webActor } from '#/server/session'
import { createApiKey, createApiKeyInput, listApiKeys, revokeApiKey, revokeApiKeyInput } from './keys'
import { apiReference } from './openapi'

/** The keys the user sees, and the team that a new one would be for. */
export const fetchApiKeys = createServerFn({ method: 'GET' }).handler(async () => {
  const who = await webActor()
  const [{ keys }, team] = await Promise.all([listApiKeys(who), ownedBrand(who)])
  return { keys, team: team ? { brandId: team.id, name: team.name } : null }
})

export const makeApiKey = createServerFn({ method: 'POST' })
  .validator(createApiKeyInput)
  .handler(async ({ data }) => createApiKey(await webActor(), data))

export const endApiKey = createServerFn({ method: 'POST' })
  .validator(revokeApiKeyInput)
  .handler(async ({ data }) => revokeApiKey(await webActor(), data))

export const fetchApiReference = createServerFn({ method: 'GET' }).handler(() => apiReference())
