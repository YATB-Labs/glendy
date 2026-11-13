import { getRequestHeaders } from '@tanstack/react-start/server'
import { auth } from './auth'

/**
 * The signed-in user, or null. Unverified emails count as signed out (e.g. a Google account whose
 * provider did not vouch for the address). `fresh` skips the 5-minute session cookie cache, so writes
 * never act on a session that was revoked in the meantime.
 */
export async function verifiedUser({ fresh = false } = {}) {
  const session = await auth.api.getSession({
    headers: getRequestHeaders(),
    query: { disableCookieCache: fresh },
  })
  return session?.user.emailVerified ? session.user : null
}

export async function requireVerifiedUser() {
  const user = await verifiedUser({ fresh: true })
  if (!user) throw new Error('Not signed in')
  return user
}
