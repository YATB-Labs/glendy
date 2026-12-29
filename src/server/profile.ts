import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { createdBrand, ownedBrand } from './brands'
import { db } from './db/client'
import { profile, REFERRAL_SOURCES, USE_CASES, user } from './db/schema'
import { loopsReady, syncProductUpdates } from './loops'
import { hasVerifiedAgent } from './mcp/oauth'
import { captureUserEvent } from './posthog'

export const saveProfileInput = z
  .object({
    displayName: z.string().trim().min(1).max(80),
    useCase: z.enum(USE_CASES).exclude(['invited']),
    referralSource: z.enum(REFERRAL_SOURCES),
    referralDetail: z.string().trim().max(200),
    // Whether to email them product updates and tips. Left out where the form doesn't ask.
    productUpdates: z.boolean().default(true),
  })
  .transform(({ referralDetail, ...rest }) => ({
    ...rest,
    referralDetail: rest.referralSource === 'other' && referralDetail ? referralDetail : null,
  }))

/** Saves onboarding's About you answers. */
export async function saveProfile(actor: { userId: string }, input: z.output<typeof saveProfileInput>) {
  const [account, before] = await Promise.all([
    db.select({ email: user.email }).from(user).where(eq(user.id, actor.userId)).get(),
    db.select({ productUpdates: profile.productUpdates }).from(profile).where(eq(profile.userId, actor.userId)).get(),
  ])
  await db
    .insert(profile)
    .values({ userId: actor.userId, ...input })
    .onConflictDoUpdate({ target: profile.userId, set: { ...input, updatedAt: new Date() } })
  if (account) syncProductUpdates({ userId: actor.userId, email: account.email, name: input.displayName, wanted: input.productUpdates, resubscribe: before?.productUpdates === false })
  captureUserEvent(actor.userId, { event: 'onboarding_step_completed', properties: { step: 'you', use_case: input.useCase, referral_source: input.referralSource } })
  return { ok: true as const }
}

/** Saved answers for prefilling onboarding's steps. */
export async function onboardingAnswers(actor: { userId: string }) {
  const [person, row, ownBrand] = await Promise.all([
    db.select({ name: user.name }).from(user).where(eq(user.id, actor.userId)).get(),
    db.select().from(profile).where(eq(profile.userId, actor.userId)).get(),
    createdBrand(actor.userId),
  ])
  return {
    displayName: row?.displayName ?? person?.name ?? '',
    useCase: row && row.useCase !== 'invited' ? row.useCase : null,
    referralSource: row?.referralSource ?? null,
    referralDetail: row?.referralDetail ?? '',
    brandName: ownBrand?.name ?? null,
    // Null where nothing sends product updates, so the form doesn't ask.
    productUpdates: loopsReady() ? (row?.productUpdates ?? true) : null,
  }
}

export type FinishOnboardingError = 'no_brand' | 'no_agent' | 'no_profile'

/** Finishes onboarding, which opens the app. It needs an agent with a verified connection. Connecting a social account is optional: the creator can do it later under Accounts. */
export async function finishOnboarding(actor: { userId: string }) {
  if (!(await ownedBrand(actor))) return { ok: false as const, error: 'no_brand' as const }
  if (!(await hasVerifiedAgent(actor))) return { ok: false as const, error: 'no_agent' as const }
  const updated = await db
    .update(profile)
    .set({ onboardingCompletedAt: new Date(), updatedAt: new Date() })
    .where(eq(profile.userId, actor.userId))
    .returning({ userId: profile.userId })
  if (updated.length > 0) {
    captureUserEvent(actor.userId, { event: 'onboarding_completed' })
    return { ok: true as const }
  }
  return { ok: false as const, error: 'no_profile' as const }
}
