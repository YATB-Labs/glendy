// Server functions for the analytics page: thin adapters over overview.ts, kept in their own module so the
// client bundle only sees the RPC stubs.
import { createServerFn } from '@tanstack/react-start'
import { ExpectedError } from '#/server/expected-error'
import { requireVerifiedUser } from '#/server/session'
import { brandOverview } from './overview'

export const getBrandOverview = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await requireVerifiedUser()
  const result = await brandOverview({ userId: user.id }, {})
  if (!result.ok) throw new ExpectedError('No brand')
  return result
})
