import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { APIError } from 'better-auth/api'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Viewer } from '#/lib/access'
import { auth, googleEnabled, MIN_PASSWORD_LENGTH } from './auth'
import { db } from './db/client'
import { profile, USE_CASES } from './db/schema'

/**
 * The signed-in user, or null. Unverified emails count as signed out (e.g. a Google account whose
 * provider did not vouch for the address). `fresh` skips the 5-minute session cookie cache, so writes
 * never act on a session that was revoked in the meantime.
 */
async function verifiedUser({ fresh = false } = {}) {
  const session = await auth.api.getSession({
    headers: getRequestHeaders(),
    query: { disableCookieCache: fresh },
  })
  return session?.user.emailVerified ? session.user : null
}

async function requireVerifiedUser() {
  const user = await verifiedUser({ fresh: true })
  if (!user) throw new Error('Not signed in')
  return user
}

async function loadViewer(): Promise<Viewer> {
  const user = await verifiedUser()
  if (!user) return { status: 'anonymous' }
  const row = await db.query.profile.findFirst({ where: eq(profile.userId, user.id) })
  if (!row?.onboardingCompletedAt) {
    return { status: 'needs-onboarding', userId: user.id, email: user.email, name: user.name }
  }
  return { status: 'ready', userId: user.id, email: user.email, displayName: row.displayName }
}

export const getViewer = createServerFn({ method: 'GET' }).handler(loadViewer)

export const getPublicConfig = createServerFn({ method: 'GET' }).handler(() => ({
  turnstileSiteKey: env.TURNSTILE_SITE_KEY,
  googleEnabled,
}))

/** Attaches a password to the just-verified account. Accounts that already have one keep it. */
export const setInitialPassword = createServerFn({ method: 'POST' })
  .validator(z.object({ password: z.string().min(MIN_PASSWORD_LENGTH).max(128) }))
  .handler(async ({ data }) => {
    await requireVerifiedUser()
    try {
      await auth.api.setPassword({ body: { newPassword: data.password }, headers: getRequestHeaders() })
      return { passwordSet: true }
    } catch (error) {
      if (error instanceof APIError && error.body?.code === 'PASSWORD_ALREADY_SET') return { passwordSet: false }
      throw error
    }
  })

const onboardingInput = z.object({
  displayName: z.string().trim().min(1).max(80),
  useCase: z.enum(USE_CASES),
  productUpdates: z.boolean(),
})

export const completeOnboarding = createServerFn({ method: 'POST' })
  .validator(onboardingInput)
  .handler(async ({ data }) => {
    const user = await requireVerifiedUser()
    const values = { ...data, onboardingCompletedAt: new Date() }
    await db
      .insert(profile)
      .values({ userId: user.id, ...values })
      .onConflictDoUpdate({ target: profile.userId, set: values })
    return { ok: true as const }
  })
