// Server functions for managing connected accounts: thin adapters over accounts.ts, kept in their own module so
// the client bundle only sees the RPC stubs.
import { createServerFn } from '@tanstack/react-start'
import { ExpectedError } from '#/server/expected-error'
import { requireVerifiedUser } from '#/server/session'
import { disconnectAccount, disconnectAccountInput, listAccounts, listAccountsInput, setFeature, setFeatureInput } from './accounts'

export const getAccounts = createServerFn({ method: 'GET' })
  .validator(listAccountsInput)
  .handler(async ({ data }) => {
    const user = await requireVerifiedUser()
    const result = await listAccounts({ userId: user.id }, data)
    if (!result.ok) throw new ExpectedError('No brand')
    return result
  })

export const disconnect = createServerFn({ method: 'POST' })
  .validator(disconnectAccountInput)
  .handler(async ({ data }) => {
    const user = await requireVerifiedUser()
    return disconnectAccount({ userId: user.id }, data)
  })

export const switchFeature = createServerFn({ method: 'POST' })
  .validator(setFeatureInput)
  .handler(async ({ data }) => {
    const user = await requireVerifiedUser()
    return setFeature({ userId: user.id }, data)
  })
