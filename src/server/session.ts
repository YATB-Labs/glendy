import { getCookie, getRequestHeaders } from '@tanstack/react-start/server'
import { ExpectedError } from '#/server/expected-error'
import { auth } from './auth'
import type { SessionActor } from './password'

/**
 * The signed-in user from raw request headers, or null. Used by Worker handlers outside TanStack Start's
 * AsyncLocalStorage context (such as WebSocket upgrades).
 */
export async function verifiedUserFromHeaders(headers: Headers, { fresh = false } = {}) {
  return (await verifiedSession(headers, fresh))?.user ?? null
}

async function verifiedSession(headers: Headers, fresh: boolean) {
  const found = await auth.api.getSession({ headers, query: { disableCookieCache: fresh } })
  return found?.user.emailVerified ? found : null
}

/**
 * The signed-in user, or null. Unverified emails count as signed out (e.g. a Google account whose
 * provider did not vouch for the address). `fresh` skips the 5-minute session cookie cache, so writes
 * never act on a session that was revoked in the meantime.
 */
export async function verifiedUser({ fresh = false } = {}) {
  return verifiedUserFromHeaders(getRequestHeaders(), { fresh })
}

/** Whether a cookie-authenticated API write comes from our own pages. A browser too old for Sec-Fetch-Site still sends Origin. */
export function isSameOrigin(request: Request) {
  const site = request.headers.get('sec-fetch-site')
  return site ? site === 'same-origin' : request.headers.get('origin') === new URL(request.url).origin
}

export async function requireVerifiedUser() {
  const user = await verifiedUser({ fresh: true })
  if (!user) throw new ExpectedError('Not signed in')
  return user
}

/** The signed-in user and their session, for operations on the account itself. */
export async function sessionActor(): Promise<SessionActor> {
  const found = await verifiedSession(getRequestHeaders(), true)
  if (!found) throw new ExpectedError('Not signed in')
  return { userId: found.user.id, sessionId: found.session.id, signedInAt: found.session.createdAt }
}

/** Holds the id of the brand the web app shows. Operations check the user is in it, so it can hold anything. */
export const ACTIVE_BRAND_COOKIE = 'glendy_active_brand'

/** The signed-in user as an operation's actor, working in the brand the app shows. */
export async function webActor() {
  return { userId: (await requireVerifiedUser()).id, activeBrandId: getCookie(ACTIVE_BRAND_COOKIE) }
}
