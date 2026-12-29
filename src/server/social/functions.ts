// Server functions for managing connected accounts: thin adapters over accounts.ts, kept in their own module so
// the client bundle only sees the RPC stubs.
import { createServerFn } from '@tanstack/react-start'
import { ExpectedError } from '#/server/expected-error'
import { webActor } from '#/server/session'
import { disconnectAccount, disconnectAccountInput, listAccounts, listAccountsInput, setFeature, setFeatureInput } from './accounts'

export const getAccounts = createServerFn({ method: 'GET' })
  .validator(listAccountsInput)
  .handler(async ({ data }) => {
    const result = await listAccounts(await webActor(), data)
    if (!result.ok) throw new ExpectedError('No brand')
    return result
  })

export const disconnect = createServerFn({ method: 'POST' })
  .validator(disconnectAccountInput)
  .handler(async ({ data }) => {
    return disconnectAccount(await webActor(), data)
  })

export const switchFeature = createServerFn({ method: 'POST' })
  .validator(setFeatureInput)
  .handler(async ({ data }) => {
    return setFeature(await webActor(), data)
  })
