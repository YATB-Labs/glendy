import { createServerFn } from '@tanstack/react-start'
import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from './db/client'
import { brand, profile, REFERRAL_SOURCES, USE_CASES } from './db/schema'
import { requireVerifiedUser } from './session'
import { listLiveConnections } from './social/connections'
import { commentAutoReplyEnabledForEmail } from './replies/flag'
import { connectablePlatforms, connectOptions } from './social/connect'
import type { Platform } from './social/types'
import { saveBrand, saveBrandInput } from './brands'

function firstBrand(userId: string) {
  return db.select().from(brand).where(eq(brand.ownerUserId, userId)).orderBy(asc(brand.createdAt)).limit(1).get()
}

/** Saved answers for prefilling the steps. */
export const getOnboardingAnswers = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await requireVerifiedUser()
  const [row, ownBrand] = await Promise.all([
    db.query.profile.findFirst({ where: eq(profile.userId, user.id) }),
    firstBrand(user.id),
  ])
  return {
    displayName: row?.displayName ?? user.name,
    useCase: row?.useCase ?? null,
    referralSource: row?.referralSource ?? null,
    referralDetail: row?.referralDetail ?? '',
    brandName: ownBrand?.name ?? null,
  }
})

const aboutYouInput = z
  .object({
    displayName: z.string().trim().min(1).max(80),
    useCase: z.enum(USE_CASES),
    referralSource: z.enum(REFERRAL_SOURCES),
    referralDetail: z.string().trim().max(200),
  })
  .transform(({ referralDetail, ...rest }) => ({
    ...rest,
    referralDetail: rest.referralSource === 'other' && referralDetail ? referralDetail : null,
  }))

export const saveAboutYou = createServerFn({ method: 'POST' })
  .validator(aboutYouInput)
  .handler(async ({ data }) => {
    const user = await requireVerifiedUser()
    await db
      .insert(profile)
      // New users get product updates; they opt out from the emails. A later save keeps their choice.
      .values({ userId: user.id, ...data, productUpdates: true })
      .onConflictDoUpdate({ target: profile.userId, set: { ...data, updatedAt: new Date() } })
    return { ok: true as const }
  })

export const saveBrandName = createServerFn({ method: 'POST' })
  .validator(saveBrandInput)
  .handler(async ({ data }) => saveBrand({ userId: (await requireVerifiedUser()).id }, data))

/** Platforms whose app credentials are set. A platform without them has no connect card. */
function enabledPlatforms(): Platform[] {
  return connectablePlatforms()
}

/** The connect step: the brand, the platforms that can be connected, and what is connected so far. */
export const getConnectStep = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await requireVerifiedUser()
  const ownBrand = await firstBrand(user.id)
  if (!ownBrand) throw new Error('Onboarding is missing a brand')
  return {
    brand: { id: ownBrand.id, name: ownBrand.name },
    platforms: enabledPlatforms(),
    options: connectOptions(await commentAutoReplyEnabledForEmail(user.email, user.id)),
    connections: await listLiveConnections(ownBrand.id),
  }
})

/** Finishing needs a connected account, unless no platform can be connected yet (credentials not set). */
export const completeOnboarding = createServerFn({ method: 'POST' }).handler(async () => {
  const user = await requireVerifiedUser()
  const ownBrand = await firstBrand(user.id)
  if (!ownBrand) throw new Error('Onboarding is missing a brand')
  if (enabledPlatforms().length > 0 && (await listLiveConnections(ownBrand.id)).length === 0) {
    throw new Error('Connect at least one account first')
  }
  const updated = await db
    .update(profile)
    .set({ onboardingCompletedAt: new Date(), updatedAt: new Date() })
    .where(eq(profile.userId, user.id))
    .returning({ userId: profile.userId })
  if (updated.length === 0) throw new Error('Onboarding is missing a profile')
  return { ok: true as const }
})
