import { createServerFn } from '@tanstack/react-start'
import { asc, eq } from 'drizzle-orm'
import { db } from './db/client'
import { brand, profile } from './db/schema'
import { requireVerifiedUser } from './session'
import { connectStep } from './social/connect'
import { saveBrand, saveBrandInput } from './brands'
import { log } from './log'
import { loopsReady } from './loops'
import { finishOnboarding, saveProfile, saveProfileInput } from './profile'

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
    // Null where nothing sends product updates, so the form doesn't ask.
    productUpdates: loopsReady() ? (row?.productUpdates ?? true) : null,
  }
})

export const saveAboutYou = createServerFn({ method: 'POST' })
  .validator(saveProfileInput)
  .handler(async ({ data }) => saveProfile({ userId: (await requireVerifiedUser()).id }, data))

export const saveBrandName = createServerFn({ method: 'POST' })
  .validator(saveBrandInput)
  .handler(async ({ data }) => saveBrand({ userId: (await requireVerifiedUser()).id }, data))

export const getConnectStep = createServerFn({ method: 'GET' }).handler(async () => {
  const step = await connectStep({ userId: (await requireVerifiedUser()).id })
  if (!step.ok) throw new Error('Onboarding is missing a brand')
  return step
})

export const completeOnboarding = createServerFn({ method: 'POST' }).handler(async () => {
  const userId = (await requireVerifiedUser()).id
  const result = await finishOnboarding({ userId })
  if (!result.ok) log('warn', 'Onboarding cannot finish', { reason: result.error, user_id: userId })
  return result
})
