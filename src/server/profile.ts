import { eq } from 'drizzle-orm'
import { ownedBrand } from './brands'
import { db } from './db/client'
import { profile } from './db/schema'

/** Finishes onboarding. Connecting an account is optional: the creator can connect one later under Accounts. */
export async function finishOnboarding(actor: { userId: string }) {
  if (!(await ownedBrand(actor.userId))) return { ok: false as const, error: 'no_brand' as const }
  const updated = await db
    .update(profile)
    .set({ onboardingCompletedAt: new Date(), updatedAt: new Date() })
    .where(eq(profile.userId, actor.userId))
    .returning({ userId: profile.userId })
  return updated.length > 0 ? { ok: true as const } : { ok: false as const, error: 'no_profile' as const }
}
