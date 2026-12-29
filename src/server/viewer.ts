import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { APIError } from 'better-auth/api'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { deriveStep, type Viewer } from '#/lib/access'
import { auth, googleEnabled, MIN_PASSWORD_LENGTH } from './auth'
import { ownedBrand } from './brands'
import { db } from './db/client'
import { profile } from './db/schema'
import { requireVerifiedUser, verifiedUser } from './session'

async function loadViewer(): Promise<Viewer> {
  const user = await verifiedUser()
  if (!user) return { status: 'anonymous' }
  const [row, ownBrand] = await Promise.all([
    db.query.profile.findFirst({ where: eq(profile.userId, user.id) }),
    ownedBrand({ userId: user.id }),
  ])
  // Someone who left their last team makes a new one before the app opens.
  if (!row?.onboardingCompletedAt || !ownBrand) {
    const step = deriveStep({ hasProfile: Boolean(row), hasBrand: Boolean(ownBrand) })
    return { status: 'needs-onboarding', step, userId: user.id, email: user.email, name: user.name }
  }
  return { status: 'ready', userId: user.id, email: user.email, displayName: row.displayName }
}

export const getViewer = createServerFn({ method: 'GET' }).handler(loadViewer)

/** Who is signed in, for pages that load no viewer. */
export const getUserId = createServerFn({ method: 'GET' }).handler(async () => (await verifiedUser())?.id ?? null)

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
