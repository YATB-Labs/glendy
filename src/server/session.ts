import { getRequestHeaders } from '@tanstack/react-start/server'
import { ExpectedError } from '#/server/expected-error'
import { auth } from './auth'

/**
 * The signed-in user from raw request headers, or null. Used by Worker handlers outside TanStack Start's
 * AsyncLocalStorage context (such as WebSocket upgrades).
 */
export async function verifiedUserFromHeaders(headers: Headers, { fresh = false } = {}) {
  const session = await auth.api.getSession({
    headers,
    query: { disableCookieCache: fresh },
  })
  return session?.user.emailVerified ? session.user : null
}

/**
 * The signed-in user, or null. Unverified emails count as signed out (e.g. a Google account whose
 * provider did not vouch for the address). `fresh` skips the 5-minute session cookie cache, so writes
 * never act on a session that was revoked in the meantime.
 */
export async function verifiedUser({ fresh = false } = {}) {
  return verifiedUserFromHeaders(getRequestHeaders(), { fresh })
}

export async function requireVerifiedUser() {
  const user = await verifiedUser({ fresh: true })
  if (!user) throw new ExpectedError('Not signed in')
  return user
}
